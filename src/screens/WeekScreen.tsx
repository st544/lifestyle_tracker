import React, { useCallback, useMemo, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, RefreshControl, Pressable, Modal, TextInput } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import { format, addDays } from 'date-fns';

import { colors, spacing, fontSize, radius, typeColors, zelda } from '../theme';
import { Session, SessionType, Settings, DEFAULT_SETTINGS, WeeklyChecklist, DailyLog } from '../types';
import {
  getSessions, getSettings, getWeeklyChecklist, setMealPrepDone, getDailyLogs, saveSettings,
} from '../storage';
import { toast } from '../toast';
import { calculateWeeklyLoad, getLoadZone, isCompletedSession } from '../load';
import { calculateLoadForm } from '../load-form';
import { weekRange, isInRange, parseDateString, toDateString } from '../dates';
import { Section, Card } from '../components/Section';
import { LoadBar } from '../components/LoadBar';
import { SessionCard } from '../components/SessionCard';
import { AcwrCard } from '../components/AcwrCard';
import { BarChart, BarPoint } from '../components/BarChart';
import { LineChart, LineSeries, LinePoint } from '../components/LineChart';
import { InfoModal, InfoSection, infoStyles } from '../components/InfoModal';
import * as haptics from '../haptics';
import { RootStackParamList } from '../navigation';

type Nav = NativeStackNavigationProp<RootStackParamList>;

const MS_PER_DAY = 86_400_000;

export default function WeekScreen() {
  const nav = useNavigation<Nav>();
  const [sessions, setSessions] = useState<Session[]>([]);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [dailyLogs, setDailyLogs] = useState<DailyLog[]>([]);
  const [checklist, setChecklist] = useState<WeeklyChecklist | undefined>(undefined);
  const [refreshing, setRefreshing] = useState(false);
  const [editTarget, setEditTarget] = useState(false);
  const [targetInput, setTargetInput] = useState('');
  const [loadInfo, setLoadInfo] = useState(false);

  // The "reference date" that determines which week is displayed.
  // Defaults to today; chevrons shift it ±7 days.
  const [referenceDate, setReferenceDate] = useState<Date>(() => new Date());

  // Compute the currently-displayed week + the *current* week, both in
  // terms of the user's `weekStartsOn` setting.
  const displayedWeek = useMemo(
    () => weekRange(referenceDate, settings.weekStartsOn),
    [referenceDate, settings.weekStartsOn],
  );
  const currentWeek = useMemo(
    () => weekRange(new Date(), settings.weekStartsOn),
    [settings.weekStartsOn],
  );

  const isCurrentWeek = displayedWeek.startStr === currentWeek.startStr;

  // "0 weeks ago" = this week, negative = future, positive = past.
  // Computed off the start-of-week dates so it's always an integer.
  const weeksAgo = Math.round(
    (currentWeek.start.getTime() - displayedWeek.start.getTime()) / (MS_PER_DAY * 7),
  );

  const loadSessionsAndSettings = useCallback(async () => {
    const [s, st, logs] = await Promise.all([getSessions(), getSettings(), getDailyLogs()]);
    setSessions(s);
    setSettings(st);
    setDailyLogs(logs);
  }, []);

  // Whenever the displayed week changes, refresh the checklist for that week.
  const loadChecklistForDisplayed = useCallback(async (startStr: string) => {
    const cl = await getWeeklyChecklist(startStr);
    setChecklist(cl);
  }, []);

  useFocusEffect(useCallback(() => { loadSessionsAndSettings(); }, [loadSessionsAndSettings]));

  // Re-fetch the checklist whenever the displayed week's start date changes.
  React.useEffect(() => {
    loadChecklistForDisplayed(displayedWeek.startStr);
  }, [displayedWeek.startStr, loadChecklistForDisplayed]);

  const goPrev = () => {
    haptics.tap();
    setReferenceDate((d) => addDays(d, -7));
  };
  const goNext = () => {
    if (isCurrentWeek) return;
    haptics.tap();
    setReferenceDate((d) => addDays(d, 7));
  };
  const goToday = () => {
    haptics.tick();
    setReferenceDate(new Date());
  };

  const weekSessions = sessions
    .filter((s) => isInRange(s.date, displayedWeek.startStr, displayedWeek.endStr))
    .sort((a, b) => (a.date + (a.startTime ?? '')).localeCompare(b.date + (b.startTime ?? '')));
  const weekly = calculateWeeklyLoad(weekSessions, settings.defaultWeeklyTargetLoad, settings.bodyWeightKg);
  const zone = getLoadZone(weekly.percentProjected);

  const openTargetEditor = () => {
    haptics.tap();
    setTargetInput(String(settings.defaultWeeklyTargetLoad));
    setEditTarget(true);
  };
  const saveTarget = async () => {
    const n = parseInt(targetInput, 10);
    if (!n || n <= 0) { setEditTarget(false); return; }
    const next = { ...settings, defaultWeeklyTargetLoad: n };
    await saveSettings(next);
    setSettings(next);
    setEditTarget(false);
    haptics.success();
    toast.success(`Weekly target set to ${n}`);
  };

  // 7-day averages for the displayed week
  const weekLogs = useMemo(
    () => dailyLogs.filter((l) => isInRange(l.date, displayedWeek.startStr, displayedWeek.endStr)),
    [dailyLogs, displayedWeek.startStr, displayedWeek.endStr],
  );
  const weekAverages = useMemo(() => {
    const mean = (arr: number[]) => arr.length === 0 ? null : arr.reduce((a, b) => a + b, 0) / arr.length;
    return {
      avgHrv: mean(weekLogs.map((l) => l.hrv).filter((v): v is number => typeof v === 'number' && v > 0)),
      avgSleep: mean(weekLogs.map((l) => l.sleepHours).filter((v): v is number => typeof v === 'number' && v > 0)),
      avgQuality: mean(weekLogs.map((l) => l.sleepQuality).filter((v): v is number => typeof v === 'number' && v > 0)),
      daysLogged: weekLogs.length,
    };
  }, [weekLogs]);

  // ACWR (acute:chronic workload ratio) — uses sessions ending at the
  // displayed week's END date, so navigating back in time shows the form
  // ratio as it was at that point.
  const loadForm = useMemo(
    () => calculateLoadForm(sessions, dailyLogs, displayedWeek.end),
    [sessions, dailyLogs, displayedWeek.end],
  );
  // Per-day load. The week list alone can't show day-to-day variation, which
  // is the same information gap that makes training balance feel arbitrary —
  // monotony is computed from exactly this series.
  const dailyLoad = useMemo<BarPoint[]>(() => {
    const start = parseDateString(displayedWeek.startStr);
    return Array.from({ length: 7 }, (_, i) => {
      const d = toDateString(addDays(start, i));
      const value = weekSessions
        .filter((s) => s.date === d && isCompletedSession(s))
        .reduce((a, s) => a + (s.loadScore ?? 0), 0);
      return {
        label: format(parseDateString(d), 'EEEEE'),
        // "S" fits the axis; "Saturday" is what you want when you tap it.
        tooltipLabel: format(parseDateString(d), 'EEEE'),
        value: Math.round(value),
      };
    });
  }, [weekSessions, displayedWeek.startStr]);

  /**
   * Per-day miles and per-day BJJ load for the displayed week, in the same
   * shape as `dailyLoad`. Both are LINES rather than bars: within a week you
   * are reading the rhythm — which days carried the running, where the hard
   * mat sessions fell — and a line with an area makes an empty day read as a
   * dip rather than as missing data.
   */
  const perDay = useMemo(() => {
    const start = parseDateString(displayedWeek.startStr);
    const done = weekSessions.filter(isCompletedSession);
    const miles: LinePoint[] = [];
    const bjj: LinePoint[] = [];
    for (let i = 0; i < 7; i++) {
      const d = toDateString(addDays(start, i));
      const label = format(parseDateString(d), 'EEE');
      const onDay = done.filter((x) => x.date === d);
      miles.push({
        label,
        value: Math.round(onDay.filter((x) => x.type === 'Run')
          .reduce((a, x) => a + (x.miles ?? 0), 0) * 10) / 10,
      });
      bjj.push({
        label,
        value: Math.round(onDay.filter((x) => x.type === 'BJJ')
          .reduce((a, x) => a + (x.loadScore ?? 0), 0)),
      });
    }
    return { miles, bjj };
  }, [weekSessions, displayedWeek.startStr]);

  const milesSeries: LineSeries[] = [
    {
      name: 'Miles',
      color: typeColors.Run,
      data: perDay.miles,
      yAxis: 'left',
      format: (v) => v.toFixed(1),
      area: true,
    },
  ];
  const bjjSeries: LineSeries[] = [
    {
      name: 'BJJ load',
      color: typeColors.BJJ,
      data: perDay.bjj,
      yAxis: 'left',
      format: (v) => `${Math.round(v)}`,
      area: true,
    },
  ];

  const completed = weekSessions.filter(isCompletedSession);
  const planned = weekSessions.filter((s) => s.status === 'Planned');
  const completedByDay = useMemo(() => groupByDay(completed), [completed]);
  const plannedByDay = useMemo(() => groupByDay(planned), [planned]);

  const weekLabel = isCurrentWeek
    ? 'This week'
    : weeksAgo === 1 ? 'Last week'
    : weeksAgo > 1 ? `${weeksAgo} weeks ago`
    : weeksAgo === -1 ? 'Next week'
    : `In ${Math.abs(weeksAgo)} weeks`;

  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={styles.container}
      refreshControl={
        <RefreshControl tintColor={colors.text} refreshing={refreshing}
          onRefresh={async () => {
            setRefreshing(true);
            await loadSessionsAndSettings();
            await loadChecklistForDisplayed(displayedWeek.startStr);
            setRefreshing(false);
          }} />
      }
    >
      {/* Week navigator */}
      <View style={styles.navWrap}>
        <Pressable onPress={goPrev} style={styles.chevBtn}>
          <Ionicons name="chevron-back" size={22} color={colors.text} />
        </Pressable>

        <View style={styles.navCenter}>
          <Text style={styles.navSub}>{weekLabel}</Text>
          <Text style={styles.navH1}>
            {format(displayedWeek.start, 'MMM d')} – {format(displayedWeek.end, 'MMM d')}
          </Text>
        </View>

        <Pressable
          onPress={goNext}
          disabled={isCurrentWeek}
          style={[styles.chevBtn, isCurrentWeek && styles.chevBtnDisabled]}
        >
          <Ionicons
            name="chevron-forward"
            size={22}
            color={isCurrentWeek ? colors.textFaint : colors.text}
          />
        </Pressable>
      </View>

      {!isCurrentWeek && (
        <Pressable onPress={goToday} style={styles.todayBtn}>
          <Ionicons name="return-up-back" size={14} color={colors.text} />
          <Text style={styles.todayBtnText}>Back to current week</Text>
        </Pressable>
      )}

      <Card>
        <View style={styles.cardHeaderRow}>
          <Text style={[styles.zoneLabel, { color: zone.color }]}>{zone.label}</Text>
          <Pressable onPress={() => { haptics.tap(); setLoadInfo(true); }} hitSlop={8}>
            <Ionicons name="information-circle-outline" size={18} color={colors.textDim} />
          </Pressable>
        </View>
        <View style={{ height: spacing.sm }} />
        <LoadBar
          completedPercent={weekly.percentCompleted}
          projectedPercent={weekly.percentProjected}
        />
        <View style={styles.totalsRow}>
          <Totals label="Completed" value={weekly.completedLoad} />
          <Totals label="Planned" value={weekly.plannedLoad} />
          <Totals label="Total" value={weekly.totalProjected} />
          <Totals label="Target" value={settings.defaultWeeklyTargetLoad} onPress={openTargetEditor} />
        </View>
        <Text style={styles.loadFootnote}>
          Load points — relative training-stress units (calorie/MET-based), not calories. Tap ⓘ to learn how they're calculated.
        </Text>
      </Card>

      {/* 7-day averages (HRV, sleep, quality) */}
      <Card>
        <View style={styles.avgsRow}>
          <AvgStat
            label="HRV avg"
            value={weekAverages.avgHrv != null ? `${Math.round(weekAverages.avgHrv)}` : '—'}
            unit={weekAverages.avgHrv != null ? 'ms' : ''}
            color={zelda.skyTeal}
          />
          <AvgStat
            label="Sleep avg"
            value={weekAverages.avgSleep != null ? weekAverages.avgSleep.toFixed(1) : '—'}
            unit={weekAverages.avgSleep != null ? 'h' : ''}
            color={zelda.rupeeBlue}
          />
          <AvgStat
            label="Quality avg"
            value={weekAverages.avgQuality != null ? `${Math.round(weekAverages.avgQuality)}` : '—'}
            unit={weekAverages.avgQuality != null ? '/100' : ''}
            color={zelda.rupeePurple}
          />
        </View>
        <Text style={styles.avgsFootnote}>
          {weekAverages.daysLogged}/7 days logged
        </Text>
      </Card>

      {/* ACWR / Load form — as-of the displayed week's end, with the adaptive
          optimal band plotted against the DISPLAYED week's completed load */}
      <AcwrCard
        loadForm={loadForm}
        title={`Load form (ACWR) — ${weekLabel.toLowerCase()}`}
        weekLoad={weekly.completedLoad}
      />

      {/* The rolling last-7-days ACWR reading lives on Today only — showing it
          here as well duplicated the same card on one screen. */}

      <Card style={styles.mealPrepCard}>
        <View style={styles.mealPrepRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.mealPrepTitle}>
              Meal prep {isCurrentWeek ? 'this week' : weeksAgo === 1 ? 'last week' : `(${weekLabel.toLowerCase()})`}
            </Text>
            <Text style={styles.mealPrepSubtitle}>One tap to mark done.</Text>
          </View>
          <Pressable
            onPress={async () => {
              haptics.success();
              const cl = await setMealPrepDone(displayedWeek.startStr, !checklist?.mealPrepDone);
              setChecklist(cl);
            }}
            style={[
              styles.mealPrepBtn,
              checklist?.mealPrepDone && {
                backgroundColor: zelda.rupeeGreen + '33',
                borderColor: zelda.rupeeGreen,
              },
            ]}
          >
            <Ionicons
              name={checklist?.mealPrepDone ? 'checkmark-circle' : 'restaurant-outline'}
              size={18}
              color={checklist?.mealPrepDone ? zelda.rupeeGreen : colors.textDim}
            />
            <Text
              style={[
                styles.mealPrepBtnText,
                checklist?.mealPrepDone && { color: zelda.rupeeGreen },
              ]}
            >
              {checklist?.mealPrepDone ? 'Done' : 'Mark done'}
            </Text>
          </Pressable>
        </View>
      </Card>

      <Card>
        <View style={styles.minutesRow}>
          <MinutesStat
            label="Workout minutes"
            value={weekly.workoutMinutes}
            color={colors.primary}
          />
          <MinutesStat
            label="Recovery minutes"
            value={weekly.recoveryMinutes}
            color={typeColors['Mobility / Recovery']}
          />
          {weekly.milesRun > 0 && (
            <MinutesStat
              label="Miles run"
              value={weekly.milesRun}
              format={(v) => v.toFixed(1)}
              color={typeColors.Run}
            />
          )}
        </View>
      </Card>

      <BarChart
        title="Load by day"
        subtitle="Completed load per day · dashed line is this week's daily mean"
        data={dailyLoad}
        color={zelda.rupeeGreen}
        height={130}
        target={Math.round(weekly.completedLoad / 7)}
      />

      <LineChart
        title="Miles run"
        subtitle="Per day this week"
        series={milesSeries}
        height={160}
        showLatest
        emptyMessage="Add miles to Run sessions to see this chart fill in."
      />

      <LineChart
        title="BJJ load"
        subtitle="Mat load per day this week"
        series={bjjSeries}
        height={160}
        showLatest
        emptyMessage="No BJJ sessions logged this week."
      />

      <Section title="Counts by type" style={{ marginTop: spacing.lg }}>
        <Card>
          <View style={styles.countsGrid}>
            <Count type="BJJ" n={weekly.byType.BJJ ?? 0} />
            <Count type="Lift" n={weekly.byType.Lift ?? 0} />
            <Count type="Run" n={weekly.byType.Run ?? 0} />
            <Count type="Rock Climb" n={weekly.byType['Rock Climb'] ?? 0} />
            <Count type="Sauna" n={(weekly.byType.Sauna ?? 0) + (weekly.byType['Sauna + Cold Plunge'] ?? 0)} />
            <Count type="Cold Plunge" n={(weekly.byType['Cold Plunge'] ?? 0) + (weekly.byType['Sauna + Cold Plunge'] ?? 0)} />
            <Count type="Mobility / Recovery" n={weekly.byType['Mobility / Recovery'] ?? 0} />
            <Count type="Rest" n={weekly.byType.Rest ?? 0} />
          </View>
        </Card>
      </Section>

      {completed.length > 0 && (
        <Section title={`Completed (${completed.length})`}>
          {/* Grouped by DAY. A flat list of cards each carrying its own little
              date was hard to read as a week — the shape of the week is the
              point of this screen, so the day is a heading and everything that
              happened on it sits underneath. */}
          {completedByDay.map(({ date: d, items, load }) => (
            <View key={d} style={styles.dayGroup}>
              <View style={styles.dayHeading}>
                <Text style={styles.dayHeadingDay}>{format(parseDateString(d), 'EEEE')}</Text>
                <Text style={styles.dayHeadingDate}>{format(parseDateString(d), 'M/d')}</Text>
                <Text style={styles.dayHeadingLoad}>
                  {load}
                  <Text style={styles.dayHeadingLoadUnit}> pts</Text>
                </Text>
              </View>
              {items.map((s) => (
                <SessionCard
                  key={s.id} session={s}
                  onPress={() => nav.navigate('AddSession', { sessionId: s.id })}
                />
              ))}
            </View>
          ))}
        </Section>
      )}

      {planned.length > 0 && (
        <Section title={`Planned (${planned.length})`}>
          {plannedByDay.map(({ date: d, items, load }) => (
            <View key={d} style={styles.dayGroup}>
              <View style={styles.dayHeading}>
                <Text style={styles.dayHeadingDay}>{format(parseDateString(d), 'EEEE')}</Text>
                <Text style={styles.dayHeadingDate}>{format(parseDateString(d), 'M/d')}</Text>
                <Text style={styles.dayHeadingLoad}>
                  {load}
                  <Text style={styles.dayHeadingLoadUnit}> pts</Text>
                </Text>
              </View>
              {items.map((s) => (
                <SessionCard
                  key={s.id} session={s}
                  onPress={() => nav.navigate('AddSession', { sessionId: s.id })}
                />
              ))}
            </View>
          ))}
        </Section>
      )}

      {weekSessions.length === 0 && (
        <Card>
          <Text style={styles.dim}>
            {isCurrentWeek
              ? 'No sessions this week yet. Start with a quick-add from the Today tab.'
              : 'No sessions logged for this week.'}
          </Text>
        </Card>
      )}
      <View style={{ height: spacing.xxl }} />

      {/* Edit weekly target — applies to every week */}
      <Modal visible={editTarget} transparent animationType="fade" onRequestClose={() => setEditTarget(false)}>
        <View style={styles.modalBackdrop}>
          {/* Dismiss target behind the card, never wrapping it — see InfoModal. */}
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setEditTarget(false)} />
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Weekly load target</Text>
            <Text style={styles.modalSub}>Applies to every week. The load bar fills against this.</Text>
            <TextInput
              style={styles.modalInput}
              value={targetInput}
              onChangeText={setTargetInput}
              keyboardType="number-pad"
              placeholder="4000"
              placeholderTextColor={colors.textFaint}
              autoFocus
              selectTextOnFocus
            />
            <View style={styles.modalBtns}>
              <Pressable style={[styles.modalBtn, styles.modalCancel]} onPress={() => setEditTarget(false)}>
                <Text style={styles.modalCancelText}>Cancel</Text>
              </Pressable>
              <Pressable style={[styles.modalBtn, styles.modalSave]} onPress={saveTarget}>
                <Text style={styles.modalSaveText}>Save</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      <InfoModal
        visible={loadInfo}
        onClose={() => setLoadInfo(false)}
        title="Weekly load & load points"
        accent={zone.color}
      >
        <InfoSection>
          A <Text style={infoStyles.bold}>load point</Text> is a relative training-stress unit — a
          calorie/MET-equivalent estimate of how taxing a session was. It is NOT calories burned;
          it's a single number for comparing days and weeks.
        </InfoSection>
        <InfoSection heading="How a session scores">
          <Text style={infoStyles.body}>
            <Text style={infoStyles.bold}>load = base energy equivalent × stress multiplier.</Text>{' '}
            Active calories (when your watch provides them) or an activity-specific MET estimate
            drive the base; intensity / RPE drives the multiplier.
          </Text>
        </InfoSection>
        <InfoSection heading="The bar & totals">
          Completed + Planned = Total (projected). The bar fills against your weekly Target
          ({settings.defaultWeeklyTargetLoad} pts — tap it to change). The zone label
          (Light → Overreaching) reflects the projected % of target.
        </InfoSection>
      </InfoModal>

    </ScrollView>
  );
}

function AvgStat({
  label, value, unit, color,
}: { label: string; value: string; unit: string; color: string }) {
  return (
    <View style={styles.avgStat}>
      <View style={[styles.avgDot, { backgroundColor: color }]} />
      <View>
        <View style={styles.avgValRow}>
          <Text style={styles.avgVal}>{value}</Text>
          {unit ? <Text style={styles.avgUnit}>{unit}</Text> : null}
        </View>
        <Text style={styles.avgLabel}>{label}</Text>
      </View>
    </View>
  );
}

function Totals({ label, value, onPress }: { label: string; value: number; onPress?: () => void }) {
  const content = (
    <>
      <Text style={styles.totalVal}>{value}</Text>
      <View style={styles.totalLblRow}>
        <Text style={styles.totalLbl}>{label}</Text>
        {onPress && <Ionicons name="pencil" size={10} color={colors.textDim} />}
      </View>
    </>
  );
  if (onPress) {
    return <Pressable style={styles.total} onPress={onPress}>{content}</Pressable>;
  }
  return <View style={styles.total}>{content}</View>;
}

/**
 * Bucket sessions by date, calendar order. Both week lists group by day — the
 * shape of the week is what this screen is for, and a flat list of cards each
 * carrying its own small date never read that way.
 */
function groupByDay(list: Session[]): Array<{ date: string; items: Session[]; load: number }> {
  const byDate = new Map<string, Session[]>();
  for (const s of list) {
    const arr = byDate.get(s.date);
    if (arr) arr.push(s); else byDate.set(s.date, [s]);
  }
  return [...byDate.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, items]) => ({
      date,
      items,
      // The day's total, so the heading answers "how big was Wednesday?" without
      // adding the cards up by eye. This is the same series the Load-by-day
      // chart plots, just stated numerically.
      load: Math.round(items.reduce((a, s) => a + (s.loadScore ?? 0), 0)),
    }));
}

function MinutesStat({
  label, value, color, format,
}: { label: string; value: number; color: string; format?: (v: number) => string }) {
  return (
    <View style={styles.minStat}>
      <View style={[styles.minDot, { backgroundColor: color }]} />
      <View>
        <Text style={styles.minValue}>
          {format ? format(value) : Math.round(value)}
          {!format && <Text style={styles.minUnit}> min</Text>}
        </Text>
        <Text style={styles.minLabel}>{label}</Text>
      </View>
    </View>
  );
}

function Count({ type, n }: { type: SessionType; n: number }) {
  return (
    <View style={styles.count}>
      <View style={[styles.countDot, { backgroundColor: typeColors[type] }]} />
      <View>
        <Text style={styles.countVal}>{n}</Text>
        <Text style={styles.countLbl}>{type}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  scroll: { backgroundColor: colors.bg },
  container: { padding: spacing.lg, gap: spacing.md },
  h1: { color: colors.text, fontSize: fontSize.xxl, fontWeight: '800', letterSpacing: -0.5 },
  dim: { color: colors.textDim, fontSize: fontSize.md },
  zoneLabel: { fontSize: fontSize.lg, fontWeight: '800' },
  cardHeaderRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  loadFootnote: { color: colors.textFaint, fontSize: fontSize.xs, marginTop: spacing.md, lineHeight: 16 },

  // Week navigator
  navWrap: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1, borderColor: colors.border,
    paddingHorizontal: spacing.sm, paddingVertical: spacing.sm,
    gap: spacing.sm,
  },
  chevBtn: {
    width: 40, height: 40, borderRadius: 20,
    alignItems: 'center', justifyContent: 'center',
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1, borderColor: colors.border,
  },
  chevBtnDisabled: { opacity: 0.4 },
  navCenter: { flex: 1, alignItems: 'center' },
  navSub: {
    color: colors.textDim,
    fontSize: fontSize.xs,
    fontWeight: '700',
    letterSpacing: 0.8,
    textTransform: 'uppercase',
  },
  navH1: {
    color: colors.text,
    fontSize: fontSize.lg,
    fontWeight: '800',
    letterSpacing: -0.3,
    marginTop: 2,
  },
  todayBtn: {
    alignSelf: 'center',
    flexDirection: 'row', alignItems: 'center', gap: 6,
    backgroundColor: colors.surfaceAlt, borderWidth: 1, borderColor: colors.border,
    paddingHorizontal: spacing.md, paddingVertical: 6,
    borderRadius: radius.pill,
  },
  todayBtnText: { color: colors.text, fontSize: fontSize.xs, fontWeight: '700' },

  totalsRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: spacing.md },
  total: { alignItems: 'center' },
  totalVal: { color: colors.text, fontSize: fontSize.lg, fontWeight: '800' },
  totalLblRow: { flexDirection: 'row', alignItems: 'center', gap: 3, marginTop: 2 },
  totalLbl: { color: colors.textDim, fontSize: fontSize.xs, letterSpacing: 0.5 },

  modalBackdrop: {
    flex: 1, backgroundColor: '#000000AA',
    alignItems: 'center', justifyContent: 'center',
    // NO padding here: the dismiss Pressable is absolutely positioned, and an
    // absolute child is laid out inside the parent's padding box — padding here
    // would leave a dead ring around the sheet that ignores taps. The inset
    // lives on the sheet instead.
  },
  modalCard: {
    width: '88%', backgroundColor: colors.surface,
    borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border,
    padding: spacing.lg, gap: spacing.sm,
  },
  modalTitle: { color: colors.text, fontSize: fontSize.lg, fontWeight: '800' },
  modalSub: { color: colors.textDim, fontSize: fontSize.sm },
  modalInput: {
    backgroundColor: colors.surfaceAlt, color: colors.text,
    paddingHorizontal: spacing.md, paddingVertical: 12,
    borderRadius: radius.md, borderWidth: 1, borderColor: colors.border,
    fontSize: fontSize.xl, fontWeight: '800', marginTop: spacing.xs,
  },
  modalBtns: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.sm },
  modalBtn: { flex: 1, alignItems: 'center', paddingVertical: 12, borderRadius: radius.pill },
  modalCancel: { backgroundColor: colors.surfaceAlt, borderWidth: 1, borderColor: colors.border },
  modalCancelText: { color: colors.text, fontWeight: '700' },
  modalSave: { backgroundColor: colors.primary },
  modalSaveText: { color: '#0B0F14', fontWeight: '800' },

  countsGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
  count: {
    width: '47%', flexDirection: 'row', alignItems: 'center', gap: spacing.sm,
    paddingVertical: spacing.xs,
  },
  countDot: { width: 10, height: 10, borderRadius: 5 },
  countVal: { color: colors.text, fontSize: fontSize.lg, fontWeight: '800' },
  countLbl: { color: colors.textDim, fontSize: fontSize.xs },

  minutesRow: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    flexWrap: 'wrap',
    gap: spacing.md,
  },
  minStat: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  minDot: { width: 10, height: 10, borderRadius: 5 },
  minValue: { color: colors.text, fontSize: fontSize.xl, fontWeight: '800' },
  minUnit: { color: colors.textDim, fontSize: fontSize.sm, fontWeight: '600' },
  minLabel: { color: colors.textDim, fontSize: fontSize.xs, marginTop: 2 },

  mealPrepCard: { },
  mealPrepRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  mealPrepTitle: { color: colors.text, fontSize: fontSize.md, fontWeight: '800' },
  mealPrepSubtitle: { color: colors.textDim, fontSize: fontSize.xs, marginTop: 2 },
  mealPrepBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    paddingHorizontal: spacing.md, paddingVertical: 10,
    borderRadius: radius.pill,
    borderWidth: 1.5, borderColor: colors.border,
    backgroundColor: colors.surfaceAlt,
  },
  mealPrepBtnText: { color: colors.text, fontWeight: '700', fontSize: fontSize.sm },

  avgsRow: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    gap: spacing.md,
    flexWrap: 'wrap',
  },
  avgStat: { flexDirection: 'row', alignItems: 'center', gap: 10, minWidth: 100 },
  avgDot: { width: 10, height: 10, borderRadius: 5 },
  avgValRow: { flexDirection: 'row', alignItems: 'baseline', gap: 2 },
  avgVal: { color: colors.text, fontSize: fontSize.xl, fontWeight: '800' },
  avgUnit: { color: colors.textDim, fontSize: fontSize.sm, fontWeight: '600' },
  avgLabel: { color: colors.textDim, fontSize: fontSize.xs, marginTop: 2, letterSpacing: 0.4 },
  avgsFootnote: { color: colors.textFaint, fontSize: fontSize.xs, marginTop: spacing.sm, textAlign: 'center' },

  dayGroup: { gap: spacing.sm },
  dayHeading: {
    flexDirection: 'row', alignItems: 'baseline', gap: 8,
    marginTop: spacing.xs, marginBottom: 2, paddingHorizontal: 2,
  },
  // Deliberately unlike the "Completed" section title: uppercase, tracked out,
  // smaller — a rule over the day rather than a heading competing with it.
  dayHeadingDay: {
    color: colors.text, fontSize: fontSize.xs, fontWeight: '800',
    letterSpacing: 1.1, textTransform: 'uppercase',
  },
  dayHeadingDate: { color: colors.textFaint, fontSize: fontSize.xs, fontWeight: '600' },
  dayHeadingLoad: {
    marginLeft: 'auto',
    color: colors.text, fontSize: fontSize.xs, fontWeight: '800',
  },
  dayHeadingLoadUnit: { color: colors.textFaint, fontSize: 9, fontWeight: '700' },
});
