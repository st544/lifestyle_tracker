import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TextInput, Pressable, Platform } from 'react-native';
import DateTimePicker from '@react-native-community/datetimepicker';
import { useNavigation, useRoute, RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';

import { colors, spacing, fontSize, radius, zelda } from '../theme';
import { DailyLog, DEFAULT_SETTINGS, Session, Settings } from '../types';
import {
  getDailyLog, upsertDailyLog, getDailyLogs, getSessions, getSettings,
} from '../storage';
import {
  todayString, parseDateString, toDateString, formatLong,
} from '../dates';
import { calculateWellness } from '../wellness';
import { Section, Card } from '../components/Section';
import { SupplementsRow } from '../components/SupplementsRow';
import { WellnessRing } from '../components/WellnessRing';
import { DurationInput } from '../components/DurationInput';
import { InfoModal, InfoSection, infoStyles } from '../components/InfoModal';
import { wellnessBand } from '../wellness';
import * as haptics from '../haptics';
import { RootStackParamList } from '../navigation';

type Nav = NativeStackNavigationProp<RootStackParamList, 'DailyLog'>;
type R = RouteProp<RootStackParamList, 'DailyLog'>;

export default function DailyLogScreen() {
  const nav = useNavigation<Nav>();
  const route = useRoute<R>();
  const initialDate = route.params?.date ?? todayString();

  const [date, setDate] = useState<string>(initialDate);
  const [log, setLog] = useState<DailyLog | undefined>(undefined);
  const [allLogs, setAllLogs] = useState<DailyLog[]>([]);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);

  const [hrv, setHrv] = useState<string>('');
  const [restingHr, setRestingHr] = useState<string>('');
  const [quality, setQuality] = useState<string>('');
  const [notes, setNotes] = useState<string>('');
  const [showDate, setShowDate] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);

  const load = useCallback(async (d: string) => {
    const [l, all, ss, st] = await Promise.all([
      getDailyLog(d), getDailyLogs(), getSessions(), getSettings(),
    ]);
    setLog(l);
    setAllLogs(all);
    setSessions(ss);
    setSettings(st);
    setHrv(l?.hrv != null ? String(l.hrv) : '');
    setRestingHr(l?.restingHr != null ? String(l.restingHr) : '');
    setQuality(l?.sleepQuality != null ? String(l.sleepQuality) : '');
    setNotes(l?.notes ?? '');
  }, []);

  useEffect(() => { load(date); }, [date, load]);

  const wellness = calculateWellness(
    date, log, allLogs, sessions,
    settings.defaultWeeklyTargetLoad, settings.weekStartsOn,
  );

  const onCommitField = async (patch: Partial<DailyLog>) => {
    const updated = await upsertDailyLog({ date, ...patch });
    setLog(updated);
    const refreshed = await getDailyLogs();
    setAllLogs(refreshed);
  };

  const save = async () => {
    haptics.success();
    const hrvN = parseFloat(hrv);
    const qualityN = parseInt(quality, 10);
    await upsertDailyLog({
      date,
      hrv: isNaN(hrvN) ? undefined : hrvN,
      sleepQuality: isNaN(qualityN) ? undefined : Math.max(1, Math.min(100, qualityN)),
      notes: notes.trim() || undefined,
    });
    nav.goBack();
  };

  const wBand = wellness.score != null ? wellnessBand(wellness.score) : { color: colors.primary, label: 'No data' };

  // Actual readings shown beneath each rating.
  const hrvActual = wellness.hrvRaw != null
    ? `${Math.round(wellness.hrvRaw)}ms${wellness.hrvBaseline ? ` · base ${Math.round(wellness.hrvBaseline)}ms` : ''}`
    : 'no HRV logged';
  const sleepActual = (wellness.sleepHoursRaw != null || wellness.sleepQualityRaw != null)
    ? [
        wellness.sleepHoursRaw != null ? `${wellness.sleepHoursRaw.toFixed(1)}h` : null,
        wellness.sleepQualityRaw != null ? `Q${Math.round(wellness.sleepQualityRaw)}` : null,
      ].filter(Boolean).join(' · ')
    : 'no sleep logged';
  const loadActual = wellness.loadAcwr != null
    ? `ACWR ${wellness.loadAcwr.toFixed(2)}`
    : 'no baseline yet';

  return (
    <ScrollView style={styles.scroll} contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
      <Section
        title="Daily log"
        subtitle={formatLong(date)}
        right={(
          <Pressable onPress={() => { haptics.tap(); setInfoOpen(true); }} hitSlop={8}>
            <Ionicons name="information-circle-outline" size={20} color={colors.textDim} />
          </Pressable>
        )}
      >
        <Card>
          <View style={styles.dateRow}>
            <Pressable style={styles.dateBtn} onPress={() => setShowDate(true)}>
              <Ionicons name="calendar-outline" size={16} color={colors.textDim} />
              <Text style={styles.dateBtnText}>{formatLong(date)}</Text>
            </Pressable>
          </View>
          {showDate && (
            <DateTimePicker
              value={parseDateString(date)}
              mode="date"
              display={Platform.OS === 'ios' ? 'inline' : 'default'}
              onChange={(_, d) => {
                setShowDate(Platform.OS === 'ios');
                if (d) setDate(toDateString(d));
              }}
            />
          )}

          <View style={styles.ringRow}>
            <WellnessRing score={wellness.score} size={120} stroke={11} />
            <View style={styles.breakdown}>
              <BreakdownLine label="HRV Rating" value={wellness.hrv} actual={hrvActual} />
              <BreakdownLine label="Sleep Rating" value={wellness.sleep} actual={sleepActual} />
              <BreakdownLine label="Load Rating" value={wellness.load} actual={loadActual} />
            </View>
          </View>
        </Card>
      </Section>

      <InfoModal
        visible={infoOpen}
        onClose={() => setInfoOpen(false)}
        title="How wellness is scored"
        accent={wBand.color}
      >
        <InfoSection>
          A <Text style={infoStyles.bold}>0–100</Text> snapshot of today's recovery state. Each
          input becomes its own 0–100 rating, then they're blended. The "rating" is an arbitrary
          0–100 scale — not the raw HRV/sleep number, which is shown beneath each rating.
        </InfoSection>
        <InfoSection heading="Weighting">
          <Text style={infoStyles.body}>
            <Text style={infoStyles.bold}>HRV 40% · Sleep 40% · Load balance 20%.</Text> Missing
            inputs drop out and the rest renormalize. With no HRV AND no sleep, there's no score
            (load alone isn't "wellness").
          </Text>
        </InfoSection>
        <InfoSection heading="HRV Rating">
          Overnight HRV vs your rolling 14-day baseline. At or above baseline = 100; 25% below ≈ 50;
          50%+ below = 0.
        </InfoSection>
        <InfoSection heading="Sleep Rating">
          8–9h scores 100; 7h ≈ 85; under 7h is penalized; oversleeping mildly so. Blended 60/40
          with your sleep-quality score.
        </InfoSection>
        <InfoSection heading="Load Rating">
          From your ACWR (acute:chronic workload ratio). The 0.8–1.3 sweet spot = 100; being very
          fresh dips slightly; overreaching / load spikes are penalized.
        </InfoSection>
        <InfoSection heading="Note">
          This is distinct from <Text style={infoStyles.bold}>Training Readiness</Text>, which is
          forward-looking and weighted differently. Strain is a separate, independent metric.
        </InfoSection>
      </InfoModal>

      <Section title="HRV & sleep">
        <Card>
          <Text style={styles.label}>Overnight HRV (ms)</Text>
          <TextInput
            style={styles.textInput}
            placeholder="e.g. 58"
            placeholderTextColor={colors.textFaint}
            keyboardType="number-pad"
            value={hrv}
            onChangeText={setHrv}
            onBlur={() => {
              const n = parseFloat(hrv);
              onCommitField({ hrv: isNaN(n) ? undefined : n });
            }}
          />
          <Text style={styles.label}>Resting HR (bpm)</Text>
          <TextInput
            style={styles.textInput}
            placeholder="e.g. 52"
            placeholderTextColor={colors.textFaint}
            keyboardType="number-pad"
            value={restingHr}
            onChangeText={setRestingHr}
            onBlur={() => {
              const n = parseInt(restingHr, 10);
              onCommitField({ restingHr: isNaN(n) ? undefined : n });
            }}
          />
          <Text style={styles.label}>Sleep duration</Text>
          <DurationInput
            hours={log?.sleepHours}
            onChange={(h) => onCommitField({ sleepHours: h })}
            variant="full"
          />
          <Text style={styles.label}>Sleep quality (1-100)</Text>
          <TextInput
            style={styles.textInput}
            placeholder="e.g. 80"
            placeholderTextColor={colors.textFaint}
            keyboardType="number-pad"
            value={quality}
            onChangeText={setQuality}
            maxLength={3}
            onBlur={() => {
              const n = parseInt(quality, 10);
              onCommitField({
                sleepQuality: isNaN(n) ? undefined : Math.max(1, Math.min(100, n)),
              });
            }}
          />
        </Card>
      </Section>

      <Section title="Supplements taken">
        <Card>
          <SupplementsRow
            values={log?.supplements ?? {}}
            onToggle={(k, next) => onCommitField({
              supplements: { ...(log?.supplements ?? {}), [k]: next },
            })}
          />
        </Card>
      </Section>

      <Section title="Notes">
        <Card>
          <TextInput
            style={[styles.textInput, styles.textArea]}
            placeholder="How did the day feel?"
            placeholderTextColor={colors.textFaint}
            multiline
            value={notes}
            onChangeText={setNotes}
            onBlur={() => onCommitField({ notes: notes.trim() || undefined })}
          />
        </Card>
      </Section>

      <Pressable style={styles.saveBtn} onPress={save}>
        <Ionicons name="checkmark" size={18} color="#0B0F14" />
        <Text style={styles.saveBtnText}>Done</Text>
      </Pressable>
      <View style={{ height: spacing.xxl }} />
    </ScrollView>
  );
}

function BreakdownLine({ label, value, actual }: { label: string; value: number | null; actual: string }) {
  return (
    <View style={styles.breakdownLine}>
      <View style={styles.breakdownLeft}>
        <Text style={styles.breakdownLabel}>{label}</Text>
        <Text style={styles.breakdownActual}>{actual}</Text>
      </View>
      <View style={styles.breakdownRight}>
        <Text style={[styles.breakdownValue, value == null && { color: colors.textFaint }]}>
          {value == null ? '—' : Math.round(value)}
        </Text>
        <Text style={styles.breakdownMax}>/100</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  scroll: { backgroundColor: colors.bg },
  container: { padding: spacing.lg, gap: spacing.md },
  dateRow: { marginBottom: spacing.sm },
  dateBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    backgroundColor: colors.surfaceAlt,
    paddingHorizontal: spacing.md, paddingVertical: 10,
    borderRadius: radius.md, borderWidth: 1, borderColor: colors.border,
  },
  dateBtnText: { color: colors.text, fontWeight: '600' },

  ringRow: { flexDirection: 'row', gap: spacing.md, alignItems: 'center' },
  breakdown: { flex: 1, gap: 8 },
  breakdownLine: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  breakdownLeft: { flex: 1 },
  breakdownLabel: { color: colors.textDim, fontSize: fontSize.sm, fontWeight: '700' },
  breakdownActual: { color: colors.textFaint, fontSize: fontSize.xs, marginTop: 1 },
  breakdownRight: { flexDirection: 'row', alignItems: 'baseline', gap: 3 },
  breakdownValue: { color: colors.text, fontSize: fontSize.lg, fontWeight: '800' },
  breakdownMax: { color: colors.textFaint, fontSize: fontSize.xs, fontWeight: '600' },

  label: {
    color: colors.textDim,
    fontSize: fontSize.xs,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginTop: spacing.sm,
    marginBottom: 4,
  },
  textInput: {
    backgroundColor: colors.surfaceAlt,
    color: colors.text,
    paddingHorizontal: spacing.md, paddingVertical: 12,
    borderRadius: radius.md, borderWidth: 1, borderColor: colors.border,
    fontSize: fontSize.md,
  },
  textArea: { minHeight: 80, textAlignVertical: 'top' },
  twoCol: { flexDirection: 'row', gap: spacing.md },
  col: { flex: 1 },

  saveBtn: {
    backgroundColor: zelda.triforceGold, borderRadius: radius.pill,
    paddingVertical: 14, alignItems: 'center', justifyContent: 'center',
    flexDirection: 'row', gap: 6, marginTop: spacing.md,
  },
  saveBtnText: { color: '#0B0F14', fontWeight: '800', fontSize: fontSize.md },
});
