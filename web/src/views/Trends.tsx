import React, { useMemo, useState } from 'react';
import {
  ResponsiveContainer, BarChart, Bar, LineChart, Line, XAxis, YAxis,
  CartesianGrid, Tooltip, ReferenceLine,
} from 'recharts';
import { useStore } from '../data/StoreContext';
import { FitnessChart } from '../components/FitnessChart';
import { calculateWeeklyLoad } from '@app/load';
import { calculateLoadForm } from '@app/load-form';
import { calculateReadiness } from '@app/readiness';
import { rollingHrvBaseline } from '@app/hrv';
import { toDateString, weekRange, subDays } from '@app/dates';
import { colors, zelda, typeColors } from '@app/theme';

const RANGE_OPTIONS = [12, 26, 52] as const;
type RangeWeeks = (typeof RANGE_OPTIONS)[number];

interface WeeklyPoint {
  label: string;
  load: number;
  miles: number;
  acute: number | null;    // EWMA weekly-equivalent, at week end
  chronic: number | null;
  readiness: number | null; // avg daily readiness across the week
}
interface DailyPoint {
  label: string;
  hrv: number | null;
  sleepHours: number | null;
  steps: number | null;
}

const TOOLTIP_STYLE = { background: colors.surface, border: `1px solid ${colors.border}`, color: colors.text };
const AXIS_TICK = { fill: colors.textDim, fontSize: 11 };
const AXIS_TICK_SM = { fill: colors.textDim, fontSize: 10 };

export function Trends() {
  const { store } = useStore();
  const [rangeWeeks, setRangeWeeks] = useState<RangeWeeks>(12);

  const weeklyData = useMemo<WeeklyPoint[]>(() => {
    if (!store) return [];
    const settings = store.settings;
    const now = new Date();
    const out: WeeklyPoint[] = [];
    const logsByDate = new Map(store.dailyLogs.map((l) => [l.date, l]));
    for (let i = rangeWeeks - 1; i >= 0; i--) {
      const ref = subDays(now, i * 7);
      const { startStr, endStr, start, end } = weekRange(ref, settings.weekStartsOn);
      const weekSessions = store.sessions.filter((s) => s.date >= startStr && s.date <= endStr);
      const weekly = calculateWeeklyLoad(weekSessions, settings.defaultWeeklyTargetLoad, settings.bodyWeightKg);
      // EWMA ACWR components as of this week's end (same math as the phone).
      const lf = calculateLoadForm(store.sessions, store.dailyLogs, end);
      // Weekly-average readiness across logged days.
      const rScores: number[] = [];
      for (let dayIdx = 0; dayIdx < 7; dayIdx++) {
        const d = toDateString(subDays(end, 6 - dayIdx));
        const log = logsByDate.get(d);
        if (!log) continue;
        if (!((log.hrv ?? 0) > 0 || (log.restingHr ?? 0) > 0 || (log.sleepHours ?? 0) > 0)) continue;
        rScores.push(calculateReadiness(d, store.dailyLogs, store.sessions, settings.defaultWeeklyTargetLoad, settings.weekStartsOn,
          settings.sleepNeedHours).score);
      }
      out.push({
        label: `${start.getMonth() + 1}/${start.getDate()}`,
        load: weekly.completedLoad,
        miles: +(weekly.milesRun + weekly.milesHiked).toFixed(1),
        acute: lf.acuteEwma > 0 ? lf.acuteEwma : null,
        chronic: lf.chronicEwma > 0 ? lf.chronicEwma : null,
        readiness: rScores.length > 0 ? Math.round(rScores.reduce((a, b) => a + b, 0) / rScores.length) : null,
      });
    }
    return out;
  }, [store, rangeWeeks]);

  const dailyData = useMemo<DailyPoint[]>(() => {
    if (!store) return [];
    const days = rangeWeeks * 7;
    const now = new Date();
    const logsByDate = new Map(store.dailyLogs.map((l) => [l.date, l]));
    const out: DailyPoint[] = [];
    for (let i = days - 1; i >= 0; i--) {
      const d = subDays(now, i);
      const dateStr = toDateString(d);
      const log = logsByDate.get(dateStr);
      out.push({
        label: `${d.getMonth() + 1}/${d.getDate()}`,
        hrv: log?.hrv ?? null,
        sleepHours: log?.sleepHours ?? null,
        steps: log?.steps ?? null,
      });
    }
    return out;
  }, [store, rangeWeeks]);

  if (!store) return null;
  const target = store.settings.defaultWeeklyTargetLoad;
  const hrvBaseline = rollingHrvBaseline(store.dailyLogs, toDateString(new Date()));

  return (
    <div className="trends">
      <div className="trends__range">
        {RANGE_OPTIONS.map((w) => (
          <button
            key={w}
            className={`btn btn--pill ${rangeWeeks === w ? 'btn--active' : ''}`}
            onClick={() => setRangeWeeks(w)}
          >
            {w}w
          </button>
        ))}
      </div>

      <ChartCard
        title="Fitness · Fatigue · Form"
        subtitle="42-day vs 7-day EWMA of training load — counts every session, including the lifting Garmin never sees"
      >
        <FitnessChart sessions={store.sessions} weeks={rangeWeeks} />
      </ChartCard>

      <ChartCard title="Weekly load" subtitle={`Load points per week · target ${target} (dashed)`}>
        <ResponsiveContainer width="100%" height={220}>
          <BarChart data={weeklyData}>
            <CartesianGrid stroke={colors.border} vertical={false} />
            <XAxis dataKey="label" stroke={colors.textFaint} tick={AXIS_TICK} />
            <YAxis stroke={colors.textFaint} tick={AXIS_TICK} />
            <Tooltip contentStyle={TOOLTIP_STYLE} />
            <ReferenceLine y={target} stroke={colors.warn} strokeDasharray="6 4" />
            <Bar dataKey="load" fill={colors.primary} radius={[3, 3, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </ChartCard>

      <ChartCard title="Acute vs chronic load" subtitle="EWMA weekly rates — acute above chronic = building">
        <ResponsiveContainer width="100%" height={220}>
          <LineChart data={weeklyData}>
            <CartesianGrid stroke={colors.border} vertical={false} />
            <XAxis dataKey="label" stroke={colors.textFaint} tick={AXIS_TICK} />
            <YAxis stroke={colors.textFaint} tick={AXIS_TICK} />
            <Tooltip contentStyle={TOOLTIP_STYLE} />
            <Line type="monotone" dataKey="acute" name="Acute" stroke={zelda.rupeeBlue} dot={false} connectNulls={false} />
            <Line type="monotone" dataKey="chronic" name="Chronic" stroke={zelda.rupeePurple} dot={false} connectNulls={false} />
          </LineChart>
        </ResponsiveContainer>
      </ChartCard>

      <ChartCard title="Training readiness" subtitle="Avg daily readiness per week · 70+ = ready (dashed)">
        <ResponsiveContainer width="100%" height={200}>
          <LineChart data={weeklyData}>
            <CartesianGrid stroke={colors.border} vertical={false} />
            <XAxis dataKey="label" stroke={colors.textFaint} tick={AXIS_TICK} />
            <YAxis domain={[0, 100]} stroke={colors.textFaint} tick={AXIS_TICK} />
            <Tooltip contentStyle={TOOLTIP_STYLE} />
            <ReferenceLine y={70} stroke={colors.warn} strokeDasharray="6 4" />
            <Line type="monotone" dataKey="readiness" name="Readiness" stroke={colors.primary} dot={false} connectNulls={false} />
          </LineChart>
        </ResponsiveContainer>
      </ChartCard>

      <ChartCard title="HRV" subtitle={hrvBaseline ? `Baseline ${Math.round(hrvBaseline)} ms` : 'No baseline yet'}>
        <ResponsiveContainer width="100%" height={200}>
          <LineChart data={dailyData}>
            <CartesianGrid stroke={colors.border} vertical={false} />
            <XAxis dataKey="label" stroke={colors.textFaint} tick={AXIS_TICK_SM} interval="preserveStartEnd" />
            <YAxis stroke={colors.textFaint} tick={AXIS_TICK} />
            <Tooltip contentStyle={TOOLTIP_STYLE} />
            {hrvBaseline ? <ReferenceLine y={hrvBaseline} stroke={colors.warn} strokeDasharray="6 4" /> : null}
            <Line type="monotone" dataKey="hrv" stroke={zelda.skyTeal} dot={false} connectNulls={false} />
          </LineChart>
        </ResponsiveContainer>
      </ChartCard>

      <ChartCard title="Sleep duration" subtitle="Hours per night">
        <ResponsiveContainer width="100%" height={200}>
          <BarChart data={dailyData}>
            <CartesianGrid stroke={colors.border} vertical={false} />
            <XAxis dataKey="label" stroke={colors.textFaint} tick={AXIS_TICK_SM} interval="preserveStartEnd" />
            <YAxis stroke={colors.textFaint} tick={AXIS_TICK} />
            <Tooltip contentStyle={TOOLTIP_STYLE} />
            <Bar dataKey="sleepHours" fill={zelda.rupeeBlue} radius={[3, 3, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </ChartCard>

      <ChartCard title="Miles per week" subtitle="Run + Hiking">
        <ResponsiveContainer width="100%" height={200}>
          <BarChart data={weeklyData}>
            <CartesianGrid stroke={colors.border} vertical={false} />
            <XAxis dataKey="label" stroke={colors.textFaint} tick={AXIS_TICK} />
            <YAxis stroke={colors.textFaint} tick={AXIS_TICK} />
            <Tooltip contentStyle={TOOLTIP_STYLE} />
            <Bar dataKey="miles" fill={typeColors.Run} radius={[3, 3, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </ChartCard>

      <ChartCard title="Steps" subtitle="Daily step count (Garmin via intervals.icu)">
        <ResponsiveContainer width="100%" height={200}>
          <BarChart data={dailyData}>
            <CartesianGrid stroke={colors.border} vertical={false} />
            <XAxis dataKey="label" stroke={colors.textFaint} tick={AXIS_TICK_SM} interval="preserveStartEnd" />
            <YAxis stroke={colors.textFaint} tick={AXIS_TICK} />
            <Tooltip contentStyle={TOOLTIP_STYLE} />
            <Bar dataKey="steps" fill={zelda.skyTeal} radius={[3, 3, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </ChartCard>
    </div>
  );
}

function ChartCard({ title, subtitle, children }: { title: string; subtitle?: string; children: React.ReactNode }) {
  return (
    <div className="chart-card">
      <div className="chart-card__header">
        <h3>{title}</h3>
        {subtitle && <p>{subtitle}</p>}
      </div>
      {children}
    </div>
  );
}
