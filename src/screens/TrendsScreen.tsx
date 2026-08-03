import React, { useCallback, useMemo, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { addDays, format, subWeeks } from 'date-fns';

import { colors, spacing, fontSize, radius, typeColors, zelda } from '../theme';
import {
  Session, SessionType, Settings, DEFAULT_SETTINGS, DailyLog,
} from '../types';
import { getSessions, getSettings, getDailyLogs } from '../storage';
import { isRecoveryType, isCompletedSession } from '../load';
import { calculateLoadForm } from '../load-form';
import { calculateMonotony } from '../training-plan';
import { calculateFitnessSeries, currentFitness, formZone } from '../fitness';
import { calculateWellness } from '../wellness';
import { calculateReadiness } from '../readiness';
import { weekRange, isInRange, toDateString, parseDateString } from '../dates';
import { Section, Card } from '../components/Section';
import { BarChart, BarPoint } from '../components/BarChart';
import { LineChart, LineSeries, LinePoint } from '../components/LineChart';
import { subDays } from 'date-fns';
import * as haptics from '../haptics';

const RANGES = [4, 8, 12, 26] as const;
type Range = typeof RANGES[number];

interface WeekStats {
  startStr: string;
  label: string;
  load: number;
  sessions: number;
  workoutMinutes: number;
  recoveryMinutes: number;
  miles: number;
  byType: Partial<Record<SessionType, number>>;
  // EWMA ACWR components as of this week's end (weekly-equivalent rates)
  acuteLoad: number;
  chronicLoad: number;
}

export default function TrendsScreen() {
  const [sessions, setSessions] = useState<Session[]>([]);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [dailyLogs, setDailyLogs] = useState<DailyLog[]>([]);
  const [range, setRange] = useState<Range>(12);

  // Line-chart view controls
  const [lineMode, setLineMode] = useState<'daily' | 'weekly'>('weekly');
  const [showHrv, setShowHrv] = useState(true);
  const [showSleep, setShowSleep] = useState(true);
  const [showQuality, setShowQuality] = useState(false);
  // Daily-mode-only range override for the Wellness-over-time chart. Resets
  // to the default (4w) whenever the mode flips back to weekly, which snaps
  // the chart back to the global range behavior.
  const [dailySpan, setDailySpan] = useState<'1w' | '4w' | '8w'>('4w');
  const DAILY_SPAN_DAYS: Record<'1w' | '4w' | '8w', number> = { '1w': 7, '4w': 28, '8w': 56 };

  const load = useCallback(async () => {
    const [s, st, logs] = await Promise.all([
      getSessions(), getSettings(), getDailyLogs(),
    ]);
    setSessions(s);
    setSettings(st);
    setDailyLogs(logs);
  }, []);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const weekly: WeekStats[] = useMemo(() => {
    const now = new Date();
    const out: WeekStats[] = [];
    for (let i = range - 1; i >= 0; i--) {
      const ref = subWeeks(now, i);
      const r = weekRange(ref, settings.weekStartsOn);
      const inWeek = sessions.filter(
        (s) => isInRange(s.date, r.startStr, r.endStr) &&
               isCompletedSession(s)
      );
      let workoutMinutes = 0;
      let recoveryMinutes = 0;
      let miles = 0;
      let load = 0;
      const byType: Partial<Record<SessionType, number>> = {};
      for (const s of inWeek) {
        load += s.loadScore ?? 0;
        byType[s.type] = (byType[s.type] ?? 0) + 1;
        if (isRecoveryType(s.type)) recoveryMinutes += s.durationMinutes;
        else workoutMinutes += s.durationMinutes;
        if (s.type === 'Run' && typeof s.miles === 'number') miles += s.miles;
      }
      // EWMA ACWR at this week's end (weekly-equivalent acute/chronic rates).
      const lf = calculateLoadForm(sessions, dailyLogs, r.end);
      out.push({
        startStr: r.startStr,
        label: format(r.start, 'M/d'),
        load,
        sessions: inWeek.length,
        workoutMinutes,
        recoveryMinutes,
        miles,
        byType,
        acuteLoad: lf.acuteEwma,
        chronicLoad: lf.chronicEwma,
      });
    }
    return out;
  }, [sessions, dailyLogs, settings.weekStartsOn, range]);

  /**
   * Foster monotony + strain per displayed week, measured at each week's end.
   * ACWR on this athlete's real data sat in "Optimal" every single week, so
   * the useful question over time is not how much load there was but how
   * evenly it was spread.
   */
  const monotonyWeekly = useMemo(
    () => weekly.map((w) => {
      const end = parseDateString(w.startStr);
      end.setDate(end.getDate() + 6);
      return calculateMonotony(sessions, end);
    }),
    [weekly, sessions],
  );

  /**
   * Fitness / Fatigue / Form sampled at each displayed week's end.
   *
   * `calculateFitnessSeries` walks the whole history ONCE and we index into
   * it — deliberately not one call per week, which is the quadratic pattern
   * `calculateLoadForm` already follows above.
   */
  const fitnessAll = useMemo(() => calculateFitnessSeries(sessions), [sessions]);
  const fitnessNow = useMemo(() => currentFitness(fitnessAll), [fitnessAll]);
  const fitnessByDate = useMemo(
    () => new Map(fitnessAll.map((p) => [p.date, p])),
    [fitnessAll],
  );
  /**
   * Point at a displayed week's end, CLAMPED to the last day the series covers.
   *
   * The current week's end date is in the future, so a naive lookup returns
   * null and the chart loses its newest — and most interesting — point at every
   * range. Clamping reads the in-progress week as "as of today".
   */
  const fitnessAtWeekEnd = useCallback((startStr: string) => {
    const end = parseDateString(startStr);
    end.setDate(end.getDate() + 6);
    const lastCovered = fitnessAll.length ? fitnessAll[fitnessAll.length - 1].date : undefined;
    if (!lastCovered) return undefined;
    const key = toDateString(end);
    return fitnessByDate.get(key > lastCovered ? lastCovered : key);
  }, [fitnessAll, fitnessByDate]);
  const fitnessSeries: LineSeries[] = [
    {
      name: 'Fitness',
      color: zelda.rupeeBlue,
      data: weekly.map((w) => ({ label: w.label, value: fitnessAtWeekEnd(w.startStr)?.fitness ?? null })),
      yAxis: 'left',
      format: (v) => v.toFixed(0),
      // Fitness is the accumulated base everything else sits on top of — the
      // fill says "this is the floor", fatigue rides over it as a bare line.
      area: true,
    },
    {
      name: 'Fatigue',
      color: zelda.rupeePurple,
      data: weekly.map((w) => ({ label: w.label, value: fitnessAtWeekEnd(w.startStr)?.fatigue ?? null })),
      yAxis: 'left',
      format: (v) => v.toFixed(0),
    },
  ];
  const formSeries: LineSeries[] = [
    {
      name: 'Form',
      color: colors.text,
      data: weekly.map((w) => ({ label: w.label, value: fitnessAtWeekEnd(w.startStr)?.form ?? null })),
      yAxis: 'left',
      format: (v) => v.toFixed(0),
      // A bare "−14" says nothing about whether that is good. The zone does.
      describe: (v) => {
        const z = formZone(v);
        return { label: z.label, color: z.color };
      },
    },
  ];

  /**
   * Friel's TSB zones behind the Form line, so the chart interprets itself.
   * Same zones and colours as the web card and `formZone` — the phone had the
   * line with nothing to read it against.
   */
  const FORM_BANDS = [
    { from: -60, to: -30, color: formZone(-45).color },
    { from: -30, to: -10, color: formZone(-20).color },
    { from: -10, to: 5, color: formZone(0).color },
    { from: 5, to: 25, color: formZone(15).color },
    { from: 25, to: 60, color: formZone(40).color },
  ];

  const monotonySeries: LineSeries[] = [
    {
      name: 'Monotony',
      color: zelda.rupeeGreen ?? colors.success,
      data: weekly.map((w, i) => ({ label: w.label, value: monotonyWeekly[i]?.monotonyIndex ?? null })),
      yAxis: 'left',
      format: (v) => v.toFixed(2),
    },
  ];

  const loadSeries: LineSeries[] = [
    {
      name: 'Load',
      color: colors.primary,
      data: weekly.map((w) => ({ label: w.label, value: w.load })),
      yAxis: 'left',
      format: (v) => `${Math.round(v)}`,
      area: true,
    },
  ];
  const sessionsData: BarPoint[] = weekly.map((w) => ({ label: w.label, value: w.sessions }));

  // Combined acute-vs-chronic EWMA line series (one chart, two lines).
  /**
   * Acute vs chronic, restyled: acute is the loud line with a filled area
   * (it is the one that moves), chronic is a cooler solid line to read it
   * against, and the RATIO rides the right axis as a dashed outline — derived
   * context rather than a third measurement, so it must not compete visually.
   */
  const acwrSeries: LineSeries[] = [
    {
      name: 'Acute',
      color: zelda.skyTeal,
      data: weekly.map((w) => ({ label: w.label, value: w.acuteLoad > 0 ? w.acuteLoad : null })),
      yAxis: 'left',
      format: (v) => `${Math.round(v)}`,
      area: true,
    },
    {
      name: 'Chronic',
      color: zelda.rupeeBlue,
      data: weekly.map((w) => ({ label: w.label, value: w.chronicLoad > 0 ? w.chronicLoad : null })),
      yAxis: 'left',
      format: (v) => `${Math.round(v)}`,
    },
    {
      name: 'Ratio',
      color: colors.textDim,
      data: weekly.map((w) => ({
        label: w.label,
        value: w.chronicLoad > 0 && w.acuteLoad > 0
          ? Math.round((w.acuteLoad / w.chronicLoad) * 100) / 100
          : null,
      })),
      yAxis: 'right',
      format: (v) => v.toFixed(2),
      dashed: true,
    },
  ];

  // Weekly-average Training Readiness (memoized — ~7 readiness calls per
  // displayed week; skip days with no recovery AND no sleep signal).
  const readinessWeekly = useMemo(() => {
    const loggedDates = new Set(dailyLogs.map((l) => l.date));
    return weekly.map((w) => {
      const scores: number[] = [];
      for (let dayIdx = 0; dayIdx < 7; dayIdx++) {
        const d = toDateString(addDays(parseDateString(w.startStr), dayIdx));
        if (!loggedDates.has(d)) continue;
        const log = dailyLogs.find((l) => l.date === d);
        if (!log) continue;
        const hasSignal = (log.hrv ?? 0) > 0 || (log.restingHr ?? 0) > 0 || (log.sleepHours ?? 0) > 0;
        if (!hasSignal) continue;
        scores.push(calculateReadiness(d, dailyLogs, sessions, settings.defaultWeeklyTargetLoad, settings.weekStartsOn,
          settings.sleepNeedHours).score);
      }
      const avg = scores.length > 0 ? scores.reduce((a, b) => a + b, 0) / scores.length : null;
      return { label: w.label, value: avg };
    });
  }, [weekly, dailyLogs, sessions, settings.defaultWeeklyTargetLoad, settings.weekStartsOn]);
  const workoutMinSeries: LineSeries[] = [
    {
      name: 'Minutes',
      color: typeColors.Lift,
      data: weekly.map((w) => ({ label: w.label, value: w.workoutMinutes })),
      yAxis: 'left',
      format: (v) => `${Math.round(v)}m`,
      area: true,
    },
  ];
  // A LINE, not bars: weekly mileage is a continuous quantity you read as a
  // trend, and zero-mileage weeks left gaps in the bar chart that looked like
  // missing data rather than weeks without a run.
  const milesSeries: LineSeries[] = [
    {
      name: 'Miles',
      color: typeColors.Run,
      data: weekly.map((w) => ({ label: w.label, value: w.miles })),
      yAxis: 'left',
      format: (v) => v.toFixed(1),
      area: true,
      hollowDots: true,
    },
  ];

  // Per-activity weekly counts (BJJ, Lift, Run, Climb)
  const perType = (t: SessionType): BarPoint[] =>
    weekly.map((w) => ({ label: w.label, value: w.byType[t] ?? 0 }));

  // --- Wellness aggregates per WEEK (same x-axis as the other charts) ----
  // Each entry uses the same week-start label as the load/sessions/minutes
  // charts so visual comparison across the page lines up.
  const wellnessWeekly = useMemo(() => {
    return weekly.map((w) => {
      // All daily logs falling within this week
      const logsInWeek: DailyLog[] = [];
      for (let dayIdx = 0; dayIdx < 7; dayIdx++) {
        const d = toDateString(addDays(parseDateString(w.startStr), dayIdx));
        const log = dailyLogs.find((l) => l.date === d);
        if (log) logsInWeek.push(log);
      }

      const mean = (arr: number[]) =>
        arr.length === 0 ? 0 : arr.reduce((a, b) => a + b, 0) / arr.length;

      const hrvVals = logsInWeek.map((l) => l.hrv).filter((v): v is number => typeof v === 'number' && v > 0);
      const hoursVals = logsInWeek.map((l) => l.sleepHours).filter((v): v is number => typeof v === 'number' && v > 0);
      const qualityVals = logsInWeek.map((l) => l.sleepQuality).filter((v): v is number => typeof v === 'number' && v > 0);

      // Wellness — average of each day's score
      const wellnessScores: number[] = [];
      for (const log of logsInWeek) {
        const score = calculateWellness(
          log.date, log, dailyLogs, sessions,
          settings.defaultWeeklyTargetLoad, settings.weekStartsOn,
        ).score;
        if (score != null && score > 0) wellnessScores.push(score);
      }

      return {
        label: w.label,
        hrv: mean(hrvVals),
        sleepHours: mean(hoursVals),
        sleepQuality: mean(qualityVals),
        wellness: mean(wellnessScores),
      };
    });
  }, [weekly, dailyLogs, sessions, settings.defaultWeeklyTargetLoad, settings.weekStartsOn]);

  const hrvData:          BarPoint[] = wellnessWeekly.map((w) => ({ label: w.label, value: w.hrv }));
  const sleepHoursData:   BarPoint[] = wellnessWeekly.map((w) => ({ label: w.label, value: w.sleepHours }));
  const sleepQualityData: BarPoint[] = wellnessWeekly.map((w) => ({ label: w.label, value: w.sleepQuality }));
  const wellnessData:     BarPoint[] = wellnessWeekly.map((w) => ({ label: w.label, value: w.wellness }));

  // --- Daily series for the line-chart view — spans the daily-mode chip
  // selection (1w/4w/8w), independent of the global weekly range selector.
  const dailySeries = useMemo(() => {
    const days = DAILY_SPAN_DAYS[dailySpan];
    const now = new Date();
    const out: Array<{ label: string; date: string; hrv: number | null; sleepHours: number | null; sleepQuality: number | null }> = [];
    for (let i = days - 1; i >= 0; i--) {
      const d = subDays(now, i);
      const dateStr = toDateString(d);
      const log = dailyLogs.find((l) => l.date === dateStr);
      out.push({
        label: format(d, 'M/d'),
        date: dateStr,
        hrv: log?.hrv ?? null,
        sleepHours: log?.sleepHours ?? null,
        sleepQuality: log?.sleepQuality ?? null,
      });
    }
    return out;
  }, [dailyLogs, dailySpan]);

  // Build LineSeries for the user's current toggles
  const lineSeries: LineSeries[] = useMemo(() => {
    const fromWeekly = (key: 'hrv' | 'sleepHours' | 'sleepQuality'): LinePoint[] =>
      wellnessWeekly.map((w) => ({ label: w.label, value: w[key] > 0 ? w[key] : null }));
    const fromDaily = (key: 'hrv' | 'sleepHours' | 'sleepQuality'): LinePoint[] =>
      dailySeries.map((d) => ({ label: d.label, value: d[key] }));
    const points = lineMode === 'weekly' ? fromWeekly : fromDaily;

    const arr: LineSeries[] = [];
    if (showHrv) {
      arr.push({
        name: 'HRV (ms)',
        color: zelda.skyTeal,
        data: points('hrv'),
        yAxis: 'left',
        format: (v) => `${Math.round(v)} ms`,
      });
    }
    if (showSleep) {
      // Sleep duration is always on the RIGHT axis when overlaid with HRV
      // and/or sleep quality (its scale, 0-12h, doesn't share with ms or 0-100).
      // Alone, it gets the left axis.
      const overlaid = showHrv || showQuality;
      arr.push({
        name: 'Sleep (h)',
        color: zelda.rupeeBlue,
        data: points('sleepHours'),
        yAxis: overlaid ? 'right' : 'left',
        format: (v) => `${v.toFixed(1)} h`,
      });
    }
    if (showQuality) {
      // Quality 0-100 lives on the left axis. (HRV ms also lives on left and
      // their scales overlap roughly, which is OK for at-a-glance comparison.)
      arr.push({
        name: 'Quality',
        color: zelda.rupeePurple,
        data: points('sleepQuality'),
        yAxis: 'left',
        format: (v) => `${Math.round(v)}`,
      });
    }
    return arr;
  }, [lineMode, showHrv, showSleep, showQuality, dailySeries, wellnessWeekly]);

  return (
    <ScrollView style={styles.scroll} contentContainerStyle={styles.container}>
      <Section title="Trends" subtitle="Completed sessions only">
        <View style={styles.rangeRow}>
          {RANGES.map((r) => {
            const active = range === r;
            return (
              <Pressable
                key={r}
                style={[styles.rangeBtn, active && { backgroundColor: colors.primary, borderColor: colors.primary }]}
                onPress={() => { haptics.tap(); setRange(r); }}
              >
                <Text style={[styles.rangeText, active && { color: '#0B0F14' }]}>{r}w</Text>
              </Pressable>
            );
          })}
        </View>
      </Section>

      <Section title="Training load" subtitle="Per week">
        <View style={{ gap: spacing.md }}>
          <LineChart
            title="Weekly load"
            subtitle="Training load points per week · dashed line is your target"
            series={loadSeries}
            height={200}
            targetLeft={settings.defaultWeeklyTargetLoad}
            showLatest
            emptyMessage="No completed sessions yet."
          />
          <LineChart
            title="Acute vs chronic load"
            subtitle="EWMA weekly rates — acute above chronic = building · dashed = their ratio (right axis)"
            series={acwrSeries}
            height={200}
            showLatest
            targetRight={1}
            emptyMessage="Log a few weeks of sessions to build a baseline."
          />
          <LineChart
            title="Fitness vs fatigue"
            subtitle={
              fitnessNow
                ? `Now: fitness ${fitnessNow.fitness} · fatigue ${fitnessNow.fatigue} · form ${fitnessNow.form > 0 ? '+' : ''}${fitnessNow.form} (${fitnessNow.zone.label})`
                : '42-day vs 7-day EWMA of training load'
            }
            series={fitnessSeries}
            height={200}
            emptyMessage="Log a few weeks of sessions to build a fitness baseline."
          />
          <LineChart
            title="Form"
            subtitle="Fitness − fatigue · negative is where fitness is built, positive is race-ready — the same value LOWERS today's readiness"
            series={formSeries}
            height={170}
            bandsLeft={FORM_BANDS}
            emptyMessage="Needs a fitness baseline first."
          />
          <LineChart
            title="Training monotony"
            subtitle="Actual vs a flat week of the same training days · 1.0 = no contrast"
            series={monotonySeries}
            height={200}
            targetLeft={1.0}
            emptyMessage="Log a couple of weeks to see how evenly your load is spread."
          />
          <BarChart
            title="Sessions per week"
            data={sessionsData}
            color={typeColors.BJJ}
            format={(v) => String(Math.round(v))}
          />
          <LineChart
            title="Workout minutes"
            subtitle="BJJ, lift, run, climb"
            series={workoutMinSeries}
            height={180}
            showLatest
          />
          <LineChart
            title="Miles run"
            subtitle="Weekly total"
            series={milesSeries}
            height={180}
            showLatest
            emptyMessage="Add miles to Run sessions to see this chart fill in."
          />
        </View>
      </Section>

      <Section
        title="Wellness over time"
        subtitle="Line view — overlay metrics, switch daily/weekly, tap chart for exact values"
        style={{ marginTop: spacing.lg }}
      >
        {/* Mode toggle */}
        <View style={styles.modeRow}>
          <Pressable
            style={[styles.modeBtn, lineMode === 'weekly' && styles.modeBtnActive]}
            onPress={() => { haptics.tap(); setLineMode('weekly'); setDailySpan('4w'); }}
          >
            <Text style={[styles.modeText, lineMode === 'weekly' && styles.modeTextActive]}>Weekly avg</Text>
          </Pressable>
          <Pressable
            style={[styles.modeBtn, lineMode === 'daily' && styles.modeBtnActive]}
            onPress={() => { haptics.tap(); setLineMode('daily'); }}
          >
            <Text style={[styles.modeText, lineMode === 'daily' && styles.modeTextActive]}>Daily</Text>
          </Pressable>
        </View>
        {/* Daily-only span chips — this chart only; weekly mode snaps back */}
        {lineMode === 'daily' && (
          <View style={styles.spanRow}>
            {(['1w', '4w', '8w'] as const).map((s) => {
              const active = dailySpan === s;
              return (
                <Pressable
                  key={s}
                  style={[styles.spanChip, active && { backgroundColor: colors.primary, borderColor: colors.primary }]}
                  onPress={() => { haptics.tap(); setDailySpan(s); }}
                >
                  <Text style={[styles.spanText, active && { color: '#0B0F14' }]}>{s}</Text>
                </Pressable>
              );
            })}
          </View>
        )}
        {/* Metric chips */}
        <View style={styles.metricRow}>
          <MetricChip label="HRV" color={zelda.skyTeal} active={showHrv}
            onToggle={() => { haptics.tap(); setShowHrv((v) => !v); }} />
          <MetricChip label="Sleep duration" color={zelda.rupeeBlue} active={showSleep}
            onToggle={() => { haptics.tap(); setShowSleep((v) => !v); }} />
          <MetricChip label="Sleep quality" color={zelda.rupeePurple} active={showQuality}
            onToggle={() => { haptics.tap(); setShowQuality((v) => !v); }} />
        </View>

        {lineSeries.length === 0 ? (
          <Card><Text style={{ color: colors.textDim, textAlign: 'center' }}>
            Select at least one metric to plot.
          </Text></Card>
        ) : (
          <LineChart
            title={lineMode === 'weekly' ? 'Weekly average' : 'Daily values'}
            series={lineSeries}
            height={240}
            emptyMessage="No data logged in this window yet."
          />
        )}
      </Section>

      <Section title="Wellness — weekly" subtitle="Same data, week-by-week comparison" style={{ marginTop: spacing.lg }}>
        <View style={{ gap: spacing.md }}>
          <LineChart
            title="HRV"
            subtitle="Avg overnight HRV per week (ms)"
            series={[{
              name: 'HRV (ms)',
              color: zelda.skyTeal,
              data: hrvData.map((p) => ({ label: p.label, value: p.value > 0 ? p.value : null })),
              yAxis: 'left',
              format: (v) => `${Math.round(v)} ms`,
            }]}
            height={200}
            emptyMessage="No HRV logged in this window yet."
          />
          <BarChart
            title="Sleep duration"
            subtitle="Avg hours per night, per week"
            data={sleepHoursData}
            color={zelda.rupeeBlue}
            format={(v) => `${v.toFixed(1)}h`}
            target={8}
            showTotal={false}
            emptyMessage="No sleep logged in this window yet."
          />
          <LineChart
            title="Sleep quality"
            subtitle="Avg quality per week (0-100)"
            series={[{
              name: 'Quality',
              color: zelda.rupeePurple,
              data: sleepQualityData.map((p) => ({ label: p.label, value: p.value > 0 ? p.value : null })),
              yAxis: 'left',
              format: (v) => `${Math.round(v)}`,
            }]}
            height={200}
            targetLeft={80}
            emptyMessage="No quality scores logged in this window yet."
          />
          <LineChart
            title="Wellness score"
            subtitle="Avg daily composite per week (HRV + sleep + load)"
            series={[{
              name: 'Wellness',
              color: zelda.triforceGold,
              data: wellnessData.map((p) => ({ label: p.label, value: p.value > 0 ? p.value : null })),
              yAxis: 'left',
              format: (v) => `${Math.round(v)}`,
            }]}
            height={200}
            targetLeft={75}
            emptyMessage="No wellness data in this window yet."
          />
          <LineChart
            title="Training readiness"
            subtitle="Avg daily readiness per week (recovery + sleep + load form)"
            series={[{
              name: 'Readiness',
              color: colors.primary,
              data: readinessWeekly,
              yAxis: 'left',
              format: (v) => `${Math.round(v)}`,
            }]}
            height={200}
            targetLeft={70}
            emptyMessage="No readiness data in this window yet."
          />
        </View>
      </Section>

      <Section title="By activity" style={{ marginTop: spacing.lg }}>
        <View style={{ gap: spacing.md }}>
          {(['BJJ', 'Lift', 'Run', 'Rock Climb'] as SessionType[]).map((t) => (
            <BarChart
              key={t}
              title={t}
              data={perType(t)}
              color={typeColors[t]}
              format={(v) => String(Math.round(v))}
              target={settings.goals[t]}
            />
          ))}
        </View>
      </Section>

      <View style={{ height: spacing.xxl }} />
    </ScrollView>
  );
}

function MetricChip({
  label, color, active, onToggle,
}: { label: string; color: string; active: boolean; onToggle: () => void }) {
  return (
    <Pressable
      onPress={onToggle}
      style={[
        chipStyles.chip,
        active && { backgroundColor: color + '33', borderColor: color },
      ]}
    >
      <View style={[chipStyles.dot, { backgroundColor: active ? color : colors.textFaint }]} />
      <Text style={[chipStyles.label, { color: active ? colors.text : colors.textDim }]}>
        {label}
      </Text>
    </Pressable>
  );
}

const chipStyles = StyleSheet.create({
  chip: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    paddingHorizontal: spacing.md, paddingVertical: 8,
    borderRadius: radius.pill, borderWidth: 1.5, borderColor: colors.border,
    backgroundColor: colors.surfaceAlt,
  },
  dot: { width: 8, height: 8, borderRadius: 4 },
  label: { fontWeight: '700', fontSize: fontSize.sm },
});

const styles = StyleSheet.create({
  scroll: { backgroundColor: colors.bg },
  container: { padding: spacing.lg, gap: spacing.md },
  rangeRow: { flexDirection: 'row', gap: spacing.sm },
  rangeBtn: {
    paddingHorizontal: spacing.md, paddingVertical: 8,
    borderRadius: radius.pill, borderWidth: 1, borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  rangeText: { color: colors.text, fontWeight: '700', fontSize: fontSize.sm },

  modeRow: { flexDirection: 'row', gap: spacing.sm, marginBottom: spacing.sm },
  modeBtn: {
    flex: 1, paddingVertical: 10,
    borderRadius: radius.pill, borderWidth: 1, borderColor: colors.border,
    backgroundColor: colors.surface,
    alignItems: 'center',
  },
  modeBtnActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  modeText: { color: colors.text, fontWeight: '700', fontSize: fontSize.sm },
  modeTextActive: { color: '#0B0F14' },

  metricRow: {
    flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm,
    marginBottom: spacing.sm,
  },
  spanRow: { flexDirection: 'row', gap: spacing.sm, marginBottom: spacing.sm },
  spanChip: {
    paddingHorizontal: spacing.md, paddingVertical: 6,
    borderRadius: radius.pill, borderWidth: 1, borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  spanText: { color: colors.text, fontWeight: '700', fontSize: fontSize.xs },
});
