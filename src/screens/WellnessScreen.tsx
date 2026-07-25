import React, { useCallback, useMemo, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { format, subDays } from 'date-fns';

import { colors, spacing, fontSize, radius, zelda } from '../theme';
import { DailyLog, Session, Settings, DEFAULT_SETTINGS } from '../types';
import { getDailyLogs, getSessions, getSettings } from '../storage';
import { calculateWellness, wellnessBand } from '../wellness';
import { rollingHrvBaseline } from '../hrv';
import { toDateString } from '../dates';
import { generateWellnessInsight, InsightTone } from '../wellness-insight';
import { Section, Card } from '../components/Section';
import { BarChart } from '../components/BarChart';
import { LineChart, LineSeries } from '../components/LineChart';
import { WellnessRing } from '../components/WellnessRing';
import { RootStackParamList } from '../navigation';

type Nav = NativeStackNavigationProp<RootStackParamList, 'Wellness'>;

const WINDOW_DAYS = 7;

export default function WellnessScreen() {
  const nav = useNavigation<Nav>();
  const [dailyLogs, setDailyLogs] = useState<DailyLog[]>([]);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  // 0 = the current 7-day window (ending today); 1 = the 7 days before, etc.
  // One offset drives ALL charts so the page reads as one time period.
  const [weekOffset, setWeekOffset] = useState(0);

  const load = useCallback(async () => {
    const [logs, sess, st] = await Promise.all([
      getDailyLogs(), getSessions(), getSettings(),
    ]);
    setDailyLogs(logs);
    setSessions(sess);
    setSettings(st);
  }, []);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  // Build the displayed 7-day window, oldest → newest, missing days undefined.
  const dailySeries = useMemo(() => {
    const now = new Date();
    const out: Array<{
      date: string;
      label: string;
      log: DailyLog | undefined;
      wellness: number | null;
    }> = [];
    for (let i = WINDOW_DAYS - 1; i >= 0; i--) {
      const d = subDays(now, i + weekOffset * 7);
      const dateStr = toDateString(d);
      const log = dailyLogs.find((l) => l.date === dateStr);
      const wellness = log
        ? calculateWellness(
            dateStr, log, dailyLogs, sessions,
            settings.defaultWeeklyTargetLoad, settings.weekStartsOn,
          ).score
        : null;
      out.push({
        date: dateStr,
        label: format(d, weekOffset === 0 ? 'EEE' : 'M/d'),
        log,
        wellness,
      });
    }
    return out;
  }, [dailyLogs, sessions, settings.defaultWeeklyTargetLoad, settings.weekStartsOn, weekOffset]);

  const windowLabel = useMemo(() => {
    const now = new Date();
    const start = subDays(now, WINDOW_DAYS - 1 + weekOffset * 7);
    const end = subDays(now, weekOffset * 7);
    return weekOffset === 0
      ? 'Last 7 days'
      : `${format(start, 'MMM d')} – ${format(end, 'MMM d')}`;
  }, [weekOffset]);

  // Latest + average for each chart's series in the displayed window.
  const seriesStats = (vals: Array<number | null | undefined>) => {
    const nums = vals.filter((v): v is number => typeof v === 'number' && v > 0);
    const latest = [...vals].reverse().find((v): v is number => typeof v === 'number' && v > 0);
    const avg = nums.length > 0 ? nums.reduce((a, b) => a + b, 0) / nums.length : undefined;
    return { latest, avg };
  };
  const wellnessStats = seriesStats(dailySeries.map((d) => d.wellness));
  const hrvStatsRow = seriesStats(dailySeries.map((d) => d.log?.hrv));
  const sleepStatsRow = seriesStats(dailySeries.map((d) => d.log?.sleepHours));
  const qualityStatsRow = seriesStats(dailySeries.map((d) => d.log?.sleepQuality));

  const stepWeek = (delta: number) => setWeekOffset((o) => Math.max(0, o + delta));

  const today = toDateString(new Date());
  // Baseline is the 14-day rolling mean ending TODAY (excludes today itself).
  const hrvBaseline = useMemo(() => rollingHrvBaseline(dailyLogs, today) ?? null, [dailyLogs, today]);

  const insight = useMemo(
    () =>
      generateWellnessInsight({
        last7: dailySeries.map((d) => d.log),
        hrvBaseline,
        wellnessScores: dailySeries.map((d) => d.wellness),
      }),
    [dailySeries, hrvBaseline],
  );

  // Null-tolerant series — gaps in data render as gaps in the line.
  const hrvSeries: LineSeries[] = [{
    name: 'HRV (ms)',
    color: zelda.skyTeal,
    data: dailySeries.map((d) => ({ label: d.label, value: d.log?.hrv ?? null })),
    yAxis: 'left',
    format: (v) => `${Math.round(v)} ms`,
  }];
  const sleepHoursData = dailySeries.map((d) => ({
    label: d.label,
    value: d.log?.sleepHours ?? 0,
  }));
  const sleepQualitySeries: LineSeries[] = [{
    name: 'Quality',
    color: zelda.rupeePurple,
    data: dailySeries.map((d) => ({ label: d.label, value: d.log?.sleepQuality ?? null })),
    yAxis: 'left',
    format: (v) => `${Math.round(v)}`,
  }];
  const wellnessSeries: LineSeries[] = [{
    name: 'Wellness',
    color: zelda.triforceGold,
    data: dailySeries.map((d) => ({ label: d.label, value: d.wellness })),
    yAxis: 'left',
    format: (v) => `${Math.round(v)}`,
  }];

  // Hero shows the MOST RECENT day's wellness score, not the 7-day average.
  // Walk backward through the series and take the first non-null score.
  const summaryScore: number | null =
    [...dailySeries].reverse().find((d) => d.wellness != null)?.wellness ?? null;
  const summaryBand =
    summaryScore != null ? wellnessBand(summaryScore) : { color: colors.textFaint, label: 'No data' };

  const toneColor = toneToColor(insight.tone);
  const toneIcon = toneToIcon(insight.tone);

  return (
    <ScrollView style={styles.scroll} contentContainerStyle={styles.container}>
      {/* Summary hero */}
      <View style={styles.summaryWrap}>
        <LinearGradient
          colors={[summaryBand.color + '22', colors.surface]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.summaryGradient}
        >
          <Text style={styles.eyebrow}>WELLNESS · TODAY'S SCORE</Text>
          <View style={styles.summaryBody}>
            <WellnessRing score={summaryScore} size={108} stroke={10} />
            <View style={styles.summaryStats}>
              <StatLine
                label="HRV avg"
                value={insight.stats.avgHrv != null ? `${Math.round(insight.stats.avgHrv)} ms` : '—'}
                hint={
                  insight.stats.hrvBaseline != null
                    ? `baseline ${Math.round(insight.stats.hrvBaseline)}ms`
                    : 'no baseline yet'
                }
              />
              <StatLine
                label="Sleep avg"
                value={insight.stats.avgSleepHours != null ? `${insight.stats.avgSleepHours.toFixed(1)} h` : '—'}
                hint="goal 7-9h"
              />
              <StatLine
                label="Quality avg"
                value={insight.stats.avgSleepQuality != null ? `${Math.round(insight.stats.avgSleepQuality)}/100` : '—'}
                hint="goal 75+"
              />
              <StatLine
                label="Days logged"
                value={`${insight.stats.daysLogged}/7`}
                hint=""
              />
            </View>
          </View>
        </LinearGradient>
      </View>

      {/* Insight card */}
      <View style={[styles.insightOuter, { borderColor: toneColor + '66' }]}>
        <LinearGradient
          colors={[toneColor + '22', colors.surface]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.insightGradient}
        >
          <View style={styles.insightHeader}>
            <Ionicons name={toneIcon as any} size={18} color={toneColor} />
            <Text style={[styles.insightHeadline, { color: toneColor }]}>
              {insight.headline}
            </Text>
          </View>
          <Text style={styles.insightBody}>{insight.body}</Text>
        </LinearGradient>
      </View>

      {/* Charts — all four share one ‹ › week window */}
      <Section title="Wellness score" subtitle={windowLabel}>
        <WeekNav
          label={windowLabel} onStep={stepWeek} atCurrent={weekOffset === 0}
          latest={wellnessStats.latest != null ? `${Math.round(wellnessStats.latest)}` : '—'}
          avg={wellnessStats.avg != null ? `${Math.round(wellnessStats.avg)}` : '—'}
        />
        <LineChart
          title="Wellness score"
          subtitle="Composite: HRV + sleep + load"
          series={wellnessSeries}
          height={200}
          targetLeft={75}
          emptyMessage="No wellness data in this window."
        />
      </Section>

      <Section title="HRV" subtitle="Daily overnight HRV (ms)">
        <WeekNav
          label={windowLabel} onStep={stepWeek} atCurrent={weekOffset === 0}
          latest={hrvStatsRow.latest != null ? `${Math.round(hrvStatsRow.latest)} ms` : '—'}
          avg={hrvStatsRow.avg != null ? `${Math.round(hrvStatsRow.avg)} ms` : '—'}
        />
        <LineChart
          title="HRV"
          subtitle={hrvBaseline ? `Baseline ${Math.round(hrvBaseline)} ms` : 'No baseline yet'}
          series={hrvSeries}
          height={200}
          targetLeft={hrvBaseline ?? undefined}
          emptyMessage="No HRV logged in this window."
        />
      </Section>

      <Section title="Sleep duration" subtitle="Hours slept per night">
        <WeekNav
          label={windowLabel} onStep={stepWeek} atCurrent={weekOffset === 0}
          latest={sleepStatsRow.latest != null ? `${sleepStatsRow.latest.toFixed(1)}h` : '—'}
          avg={sleepStatsRow.avg != null ? `${sleepStatsRow.avg.toFixed(1)}h` : '—'}
        />
        <BarChart
          title="Sleep duration"
          data={sleepHoursData}
          color={zelda.rupeeBlue}
          format={(v) => (v === 0 ? '—' : `${v.toFixed(1)}h`)}
          target={8}
          showTotal={false}
          emptyMessage="No sleep logged in this window."
        />
      </Section>

      <Section title="Sleep quality" subtitle="0-100">
        <WeekNav
          label={windowLabel} onStep={stepWeek} atCurrent={weekOffset === 0}
          latest={qualityStatsRow.latest != null ? `${Math.round(qualityStatsRow.latest)}` : '—'}
          avg={qualityStatsRow.avg != null ? `${Math.round(qualityStatsRow.avg)}` : '—'}
        />
        <LineChart
          title="Sleep quality"
          series={sleepQualitySeries}
          height={200}
          targetLeft={80}
          emptyMessage="No quality scores logged in this window."
        />
      </Section>

      <Pressable style={styles.doneBtn} onPress={() => nav.goBack()}>
        <Text style={styles.doneBtnText}>Done</Text>
      </Pressable>
      <View style={{ height: spacing.xxl }} />
    </ScrollView>
  );
}

/** ‹ › week stepper + latest/avg readout, rendered above each chart. */
function WeekNav({
  label, onStep, atCurrent, latest, avg,
}: {
  label: string; onStep: (delta: number) => void; atCurrent: boolean;
  latest: string; avg: string;
}) {
  return (
    <View style={styles.weekNav}>
      <View style={styles.weekNavArrows}>
        <Pressable style={styles.weekNavBtn} onPress={() => onStep(1)} hitSlop={8}>
          <Ionicons name="chevron-back" size={15} color={colors.text} />
        </Pressable>
        <Text style={styles.weekNavLabel}>{label}</Text>
        <Pressable
          style={[styles.weekNavBtn, atCurrent && { opacity: 0.35 }]}
          onPress={() => { if (!atCurrent) onStep(-1); }}
          hitSlop={8}
          disabled={atCurrent}
        >
          <Ionicons name="chevron-forward" size={15} color={colors.text} />
        </Pressable>
      </View>
      <Text style={styles.weekNavStats}>
        Latest <Text style={styles.weekNavStatVal}>{latest}</Text>
        {'  ·  '}Avg <Text style={styles.weekNavStatVal}>{avg}</Text>
      </Text>
    </View>
  );
}

function StatLine({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <View style={styles.statLine}>
      <Text style={styles.statLabel}>{label}</Text>
      <View style={styles.statRight}>
        <Text style={styles.statValue}>{value}</Text>
        {hint ? <Text style={styles.statHint}>{hint}</Text> : null}
      </View>
    </View>
  );
}

function toneToColor(tone: InsightTone): string {
  switch (tone) {
    case 'good':    return zelda.rupeeGreen;
    case 'caution': return zelda.triforceGold;
    case 'warn':    return colors.danger;
    default:        return colors.primary;
  }
}
function toneToIcon(tone: InsightTone): string {
  switch (tone) {
    case 'good':    return 'checkmark-circle';
    case 'caution': return 'alert-circle';
    case 'warn':    return 'warning';
    default:        return 'information-circle';
  }
}

const styles = StyleSheet.create({
  scroll: { backgroundColor: colors.bg },
  container: { padding: spacing.lg, gap: spacing.md },

  summaryWrap: {
    borderRadius: radius.lg, overflow: 'hidden',
    borderWidth: 1, borderColor: colors.border,
  },
  summaryGradient: { padding: spacing.md },
  eyebrow: {
    color: colors.textDim, fontSize: 10, fontWeight: '800',
    letterSpacing: 1.5, marginBottom: spacing.sm,
  },
  summaryBody: { flexDirection: 'row', gap: spacing.md, alignItems: 'center' },
  summaryStats: { flex: 1, gap: 6 },
  statLine: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  statLabel: { color: colors.textDim, fontSize: fontSize.sm, fontWeight: '700' },
  statRight: { flexDirection: 'row', alignItems: 'baseline', gap: 6 },
  statValue: { color: colors.text, fontSize: fontSize.md, fontWeight: '800' },
  statHint: { color: colors.textFaint, fontSize: fontSize.xs },

  insightOuter: {
    borderRadius: radius.lg, overflow: 'hidden',
    borderWidth: 1.5,
  },
  insightGradient: { padding: spacing.md, gap: spacing.sm },
  insightHeader: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  insightHeadline: { fontSize: fontSize.md, fontWeight: '800', letterSpacing: 0.3 },
  insightBody: { color: colors.text, fontSize: fontSize.sm, lineHeight: 20 },

  doneBtn: {
    paddingVertical: 14, alignItems: 'center', justifyContent: 'center',
    backgroundColor: colors.surface, borderRadius: radius.pill,
    borderWidth: 1, borderColor: colors.border, marginTop: spacing.md,
  },
  doneBtnText: { color: colors.text, fontWeight: '700' },

  weekNav: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    marginBottom: spacing.sm,
  },
  weekNavArrows: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  weekNavBtn: {
    width: 26, height: 26, borderRadius: 13,
    alignItems: 'center', justifyContent: 'center',
    backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border,
  },
  weekNavLabel: { color: colors.textDim, fontSize: fontSize.xs, fontWeight: '700', minWidth: 86, textAlign: 'center' },
  weekNavStats: { color: colors.textDim, fontSize: fontSize.xs },
  weekNavStatVal: { color: colors.text, fontWeight: '800' },
});
