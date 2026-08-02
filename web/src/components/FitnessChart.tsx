import { useMemo } from 'react';
import {
  ResponsiveContainer, ComposedChart, LineChart, Area, Line, XAxis, YAxis,
  CartesianGrid, Tooltip, ReferenceArea, ReferenceLine,
} from 'recharts';
import {
  calculateFitnessSeries, currentFitness, formZone, fitnessRampRate, FITNESS_TARGETS,
} from '@app/fitness';
import { colors, zelda } from '@app/theme';
import type { Session } from '@app/types';

interface Props {
  sessions: Session[];
  /** How many weeks of the series to display. The walk itself always starts at
   *  the first logged session — the EWMAs need a run-up to mean anything. */
  weeks: number;
}

const TOOLTIP_STYLE = {
  background: colors.surface,
  border: `1px solid ${colors.border}`,
  color: colors.text,
};
const AXIS_TICK = { fill: colors.textDim, fontSize: 11 };

/** Friel zone bands, drawn behind the Form line. Ordered low to high. */
const FORM_BANDS: { from: number; to: number; key: string }[] = [
  { from: -200, to: -30, key: 'high-risk' },
  { from: -30, to: -10, key: 'optimal' },
  { from: -10, to: 5, key: 'grey' },
  { from: 5, to: 25, key: 'fresh' },
  { from: 25, to: 200, key: 'transition' },
];

/**
 * Fitness / Fatigue / Form — the app's answer to intervals.icu's Fitness chart,
 * computed from EVERY logged session rather than only the HR-tracked ones.
 *
 * Two stacked panels sharing an x-axis, mirroring the reference layout: fitness
 * and fatigue on top, Form below over its zone bands, with the current values
 * called out to the right (the part actually read day to day).
 */
export function FitnessChart({ sessions, weeks }: Props) {
  const { windowed, now } = useMemo(() => {
    const series = calculateFitnessSeries(sessions);
    const days = weeks * 7;
    return {
      windowed: series.slice(Math.max(0, series.length - days)),
      now: currentFitness(series),
    };
  }, [sessions, weeks]);

  const ramp = useMemo(() => fitnessRampRate(calculateFitnessSeries(sessions)), [sessions]);

  if (!now || windowed.length === 0) {
    return <p className="chart-empty">Log a few weeks of sessions to build a fitness baseline.</p>;
  }

  // Axis domains from the 95th percentile, NOT the maximum.
  //
  // One 25-mile hike is worth 6,262 load points — five times any other session
  // — which spikes fatigue past 150 and form past −115 for a few days. Scaling
  // to that outlier squashes ten months of ordinary training into a sliver and
  // shrinks Friel's ±30 zone bands to invisibility. Letting the rare extreme
  // clip off the top keeps the chart legible for the 95% of days you actually
  // want to read.
  const { formMax, loadMax } = useMemo(() => {
    const p95 = (xs: number[]) => {
      if (!xs.length) return 0;
      const sorted = [...xs].sort((a, b) => a - b);
      return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
    };
    const roundUp = (v: number, step: number) => Math.ceil(v / step) * step;
    return {
      formMax: Math.max(40, roundUp(p95(windowed.map((p) => Math.abs(p.form))), 10)),
      loadMax: Math.max(60, roundUp(p95(windowed.map((p) => Math.max(p.fitness, p.fatigue))), 10)),
    };
  }, [windowed]);
  /**
   * CLAMP the series into the axis domain rather than relying on
   * `allowDataOverflow`, which makes recharts draw out-of-range points OUTSIDE
   * the plot area — the line visibly escaping the card. `clipped` marks where a
   * value was pinned so the tooltip can say so instead of quietly lying.
   */
  const plotted = windowed.map((p) => {
    const cf = Math.min(p.fitness, loadMax);
    const ca = Math.min(p.fatigue, loadMax);
    const cm = Math.max(-formMax, Math.min(formMax, p.form));
    return {
      ...p,
      fitness: cf, fatigue: ca, form: cm,
      clipped: cf !== p.fitness || ca !== p.fatigue || cm !== p.form,
    };
  });

  const zone = formZone(now.form);

  return (
    <div className="fitness">
      <div className="fitness__charts">
        <ResponsiveContainer width="100%" height={200}>
          <ComposedChart data={plotted} margin={{ top: 4, right: 4, bottom: 0, left: -18 }}>
            {FITNESS_TARGETS.fitness.map((b) => (
              <ReferenceArea
                key={b.label}
                y1={Math.min(b.from, loadMax)} y2={Math.min(b.to, loadMax)}
                fill={colors.text} fillOpacity={b.label === 'Serious amateur' ? 0.07 : 0.02}
                stroke="none"
              />
            ))}
            <CartesianGrid stroke={colors.border} vertical={false} />
            <XAxis dataKey="date" stroke={colors.textFaint} tick={AXIS_TICK} minTickGap={48} />
            <YAxis stroke={colors.textFaint} tick={AXIS_TICK} domain={[0, loadMax]} />
            <Tooltip contentStyle={TOOLTIP_STYLE} />
            <Area
              type="monotone" dataKey="fitness" name="Fitness"
              stroke={zelda.rupeeBlue} fill={zelda.rupeeBlue} fillOpacity={0.15}
              strokeWidth={2} dot={false}
            />
            <Line
              type="monotone" dataKey="fatigue" name="Fatigue"
              stroke={zelda.rupeePurple} strokeWidth={2} dot={false}
            />
          </ComposedChart>
        </ResponsiveContainer>

        <ResponsiveContainer width="100%" height={130}>
          <LineChart data={plotted} margin={{ top: 4, right: 4, bottom: 0, left: -18 }}>
            {FORM_BANDS.map((b) => (
              <ReferenceArea
                key={b.key}
                y1={Math.max(b.from, -formMax)}
                y2={Math.min(b.to, formMax)}
                fill={formZone((b.from + b.to) / 2).color}
                fillOpacity={0.14}
                stroke="none"
              />
            ))}
            <CartesianGrid stroke={colors.border} vertical={false} />
            <XAxis dataKey="date" stroke={colors.textFaint} tick={AXIS_TICK} minTickGap={48} />
            <YAxis
              stroke={colors.textFaint} tick={AXIS_TICK}
              domain={[-formMax, formMax]}
            />
            <Tooltip contentStyle={TOOLTIP_STYLE} />
            <ReferenceLine y={0} stroke={colors.textFaint} strokeDasharray="4 4" />
            <Line type="monotone" dataKey="form" name="Form" stroke={colors.text} strokeWidth={2} dot={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>

      <div className="fitness__readout">
        <Stat label="Fitness" value={now.fitness} color={zelda.rupeeBlue} />
        <Stat label="Fatigue" value={now.fatigue} color={zelda.rupeePurple} />
        <Stat label="Form" value={now.form} color={zone.color} />
        {ramp != null && (
          <Stat
            label="Ramp / wk"
            value={ramp}
            color={ramp > FITNESS_TARGETS.rampRate.riskThreshold ? '#FF2D6B'
              : ramp > FITNESS_TARGETS.rampRate.sustainableMax ? '#FFE93D' : colors.textDim}
          />
        )}
        <div className="fitness__zone" style={{ color: zone.color }}>{zone.label}</div>
        <p className="fitness__meaning">{zone.meaning}</p>
        <p className="fitness__meaning">
          Fitness 50–80 is the serious-amateur band (shaded). Ramp above{' '}
          {FITNESS_TARGETS.rampRate.riskThreshold}/week is the classic injury flag.{' '}
          Note the sign convention: −10 to −30 is called “Optimal” here because it is
          where adaptation happens, yet the same value LOWERS training readiness — both
          are right, one is about building and the other about capacity today.
          {plotted.some((p) => p.clipped) ? ' Some outliers are clipped to keep the scale readable.' : ''}
        </p>
      </div>
    </div>
  );
}

function Stat({ label, value, color }: { label: string; value: number; color: string }) {
  return (
    <div className="fitness__stat">
      <span className="fitness__stat-label">{label}</span>
      <b style={{ color }}>{value}</b>
    </div>
  );
}
