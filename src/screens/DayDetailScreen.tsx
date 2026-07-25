import React, { useCallback, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, Alert } from 'react-native';
import { useFocusEffect, useNavigation, useRoute, RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';

import { colors, spacing, fontSize, radius, typeColors, zelda } from '../theme';
import { Session, SessionType, DailyLog, Settings, DEFAULT_SETTINGS } from '../types';
import {
  getSessionsForDate, updateSession, deleteSession,
  getDailyLog, upsertDailyLog, getDailyLogs, getSessions, getSettings,
} from '../storage';
import { formatLong, parseDateString, toDateString, todayString } from '../dates';
import { isCompletedSession } from '../load';
import { addDays, format } from 'date-fns';
import { calculateWellness, wellnessBand } from '../wellness';
import { SessionCard } from '../components/SessionCard';
import { Section, Card } from '../components/Section';
import { QuickAddBar } from '../components/QuickAddBar';
import { DailyLogRow } from '../components/DailyLogRow';
import { PlannedSessionModal } from '../components/PlannedSessionModal';
import * as haptics from '../haptics';
import { toast } from '../toast';
import { RootStackParamList } from '../navigation';

type Nav = NativeStackNavigationProp<RootStackParamList, 'DayDetail'>;
type R = RouteProp<RootStackParamList, 'DayDetail'>;

export default function DayDetailScreen() {
  const nav = useNavigation<Nav>();
  const route = useRoute<R>();
  // Local state (seeded from the route) so the ‹ › day buttons can step
  // without re-navigating — everything below keys off `date`, and the
  // useFocusEffect re-runs when `load`'s identity changes with it.
  const [date, setDate] = useState(route.params.date);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [dailyLog, setDailyLog] = useState<DailyLog | undefined>(undefined);
  const [allDailyLogs, setAllDailyLogs] = useState<DailyLog[]>([]);
  const [allSessions, setAllSessions] = useState<Session[]>([]);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [actionSession, setActionSession] = useState<Session | null>(null);

  const load = useCallback(async () => {
    const [s, log, logs, allS, st] = await Promise.all([
      getSessionsForDate(date),
      getDailyLog(date),
      getDailyLogs(),
      getSessions(),
      getSettings(),
    ]);
    setSessions(s);
    setDailyLog(log);
    setAllDailyLogs(logs);
    setAllSessions(allS);
    setSettings(st);
  }, [date]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  React.useEffect(() => {
    nav.setOptions({ title: formatLong(date) });
  }, [nav, date]);

  const wellness = calculateWellness(
    date, dailyLog, allDailyLogs, allSessions,
    settings.defaultWeeklyTargetLoad, settings.weekStartsOn,
  );

  const updateLogPatch = async (patch: Partial<DailyLog>) => {
    haptics.tap();
    const updated = await upsertDailyLog({ date, ...patch });
    setDailyLog(updated);
    const refreshed = await getDailyLogs();
    setAllDailyLogs(refreshed);
  };

  const stepDay = (delta: number) => {
    haptics.tap();
    setDate(toDateString(addDays(parseDateString(date), delta)));
  };

  const onAdd = (type: SessionType) => {
    nav.navigate('AddSession', { type, date, startStatus: 'Completed' });
  };

  const onSessionPress = (s: Session) => {
    if (s.status === 'Planned') {
      setActionSession(s);
    } else {
      nav.navigate('AddSession', { sessionId: s.id });
    }
  };

  const onDelete = (id: string) => {
    Alert.alert('Delete session?', 'This cannot be undone.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete', style: 'destructive',
        onPress: async () => { await deleteSession(id); toast.info('Session deleted'); load(); },
      },
    ]);
  };

  const planned = sessions.filter((s) => s.status === 'Planned');
  const done = sessions.filter(isCompletedSession);
  const other = sessions.filter((s) => s.status === 'Skipped' || s.status === 'Moved');

  const hasAnyWellness =
    dailyLog?.hrv != null ||
    dailyLog?.sleepHours != null ||
    dailyLog?.sleepQuality != null;

  const wellnessSubtitle =
    wellness.score != null
      ? `Wellness ${wellness.score}/100 · ${wellnessBand(wellness.score).label}`
      : hasAnyWellness
        ? 'Add HRV or sleep for a wellness score'
        : 'Enter HRV, sleep';

  const today = todayString();
  const prevLabel = format(addDays(parseDateString(date), -1), 'MMM d');
  const nextLabel = format(addDays(parseDateString(date), 1), 'MMM d');

  return (
    <ScrollView style={styles.scroll} contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
      {/* ‹ › day stepper — browse adjacent days without bouncing back to the calendar */}
      <View style={styles.dayNav}>
        <Pressable style={styles.dayNavBtn} onPress={() => stepDay(-1)} hitSlop={8}>
          <Ionicons name="chevron-back" size={16} color={colors.text} />
          <Text style={styles.dayNavText}>{prevLabel}</Text>
        </Pressable>
        {date !== today ? (
          <Pressable
            style={styles.todayChip}
            onPress={() => { haptics.tap(); setDate(today); }}
            hitSlop={8}
          >
            <Text style={styles.todayChipText}>Today</Text>
          </Pressable>
        ) : (
          <View style={styles.todayChipGhost} />
        )}
        <Pressable style={styles.dayNavBtn} onPress={() => stepDay(1)} hitSlop={8}>
          <Text style={styles.dayNavText}>{nextLabel}</Text>
          <Ionicons name="chevron-forward" size={16} color={colors.text} />
        </Pressable>
      </View>

      <Section
        title="Daily log"
        subtitle={wellnessSubtitle}
        right={
          <Pressable
            onPress={() => nav.navigate('DailyLog', { date })}
            style={styles.editChip}
          >
            <Ionicons name="create-outline" size={14} color={colors.text} />
            <Text style={styles.editChipText}>Open editor</Text>
          </Pressable>
        }
      >
        <DailyLogRow
          log={dailyLog}
          wellness={wellness.score}
          onChange={updateLogPatch}
          onOpenFull={() => nav.navigate('DailyLog', { date })}
        />
      </Section>

      <Section title="Add session to this day">
        <QuickAddBar onPick={onAdd} />
        <Pressable
          style={styles.addBtn}
          onPress={() => nav.navigate('AddSession', { date, startStatus: 'Completed' })}
        >
          <Ionicons name="add" size={18} color="#0B0F14" />
          <Text style={styles.addBtnText}>Custom session</Text>
        </Pressable>
      </Section>

      {planned.length > 0 && (
        <Section title="Planned">
          {planned.map((s) => (
            <SessionCard key={s.id} session={s} onPress={() => onSessionPress(s)} />
          ))}
        </Section>
      )}

      {done.length > 0 && (
        <Section title="Completed">
          {done.map((s) => (
            <SessionCard key={s.id} session={s} onPress={() => onSessionPress(s)} />
          ))}
        </Section>
      )}

      {other.length > 0 && (
        <Section title="Skipped / Moved">
          {other.map((s) => (
            <SessionCard key={s.id} session={s} onPress={() => onSessionPress(s)} />
          ))}
        </Section>
      )}

      {sessions.length === 0 && (
        <Card>
          <Text style={styles.dim}>No sessions on this day yet.</Text>
        </Card>
      )}

      <View style={{ height: spacing.xxl }} />

      {actionSession && (
        <PlannedSessionModal
          session={actionSession}
          allSessions={allSessions}
          settings={settings}
          onClose={() => setActionSession(null)}
          onCompleted={async () => {
            await updateSession(actionSession.id, { status: 'Completed' });
            toast.success('Marked completed');
            setActionSession(null);
            load();
          }}
          onEdit={() => { const id = actionSession.id; setActionSession(null); nav.navigate('AddSession', { sessionId: id }); }}
          onMove={() => { const id = actionSession.id; setActionSession(null); nav.navigate('AddSession', { sessionId: id }); }}
          onSkip={async () => {
            await updateSession(actionSession.id, { status: 'Skipped' });
            toast.info('Skipped');
            setActionSession(null);
            load();
          }}
          onDelete={() => { const id = actionSession.id; setActionSession(null); onDelete(id); }}
        />
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { backgroundColor: colors.bg },
  container: { padding: spacing.lg, gap: spacing.md },
  dim: { color: colors.textDim, fontSize: fontSize.md },
  addBtn: {
    marginTop: spacing.md,
    backgroundColor: colors.primary,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.lg, paddingVertical: 12,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
  },
  addBtnText: { color: '#0B0F14', fontWeight: '700', fontSize: fontSize.md },

  editChip: {
    flexDirection: 'row', alignItems: 'center', gap: 4,
    paddingHorizontal: spacing.sm, paddingVertical: 6,
    borderRadius: radius.pill,
    borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surfaceAlt,
  },
  editChipText: { color: colors.text, fontWeight: '700', fontSize: fontSize.xs },

  dayNav: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    gap: spacing.sm,
  },
  dayNavBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 2,
    paddingHorizontal: spacing.md, paddingVertical: 8,
    borderRadius: radius.pill,
    borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface,
  },
  dayNavText: { color: colors.text, fontWeight: '700', fontSize: fontSize.sm },
  todayChip: {
    paddingHorizontal: spacing.md, paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: colors.primary + '22',
    borderWidth: 1, borderColor: colors.primary,
  },
  todayChipText: { color: colors.primary, fontWeight: '800', fontSize: fontSize.xs },
  todayChipGhost: { width: 1 },
});
