import { useMemo } from 'react';
import { calculateMonotony, competitionPhase, phaseWeeklyTarget } from '@app/training-plan';
import { calculateLoadForm } from '@app/load-form';
import { calculateWeeklyLoad } from '@app/load';
import { isInRange, todayString, weekRange, parseDateString } from '@app/dates';
import type { AppStore } from '../data/store';

/**
 * Web mirrors of the phone's MonotonyCard and CompetitionCard.
 *
 * Both read the same pure modules the phone does (`@app/training-plan`), so
 * the numbers are identical by construction rather than by reimplementation —
 * the standing rule for this dashboard.
 */
export function TrainingBalanceCard({ store }: { store: AppStore }) {
  const monotony = useMemo(() => calculateMonotony(store.sessions, new Date()), [store.sessions]);
  if (!monotony) return null;

  const { band } = monotony;
  // Marker position on a 0.5 → 3.0 scale, matching the phone's gauge.
  const markerPct = Math.max(0, Math.min(100, ((monotony.monotonyIndex - 0.4) / 0.9) * 100));

  return (
    <section className="score-card" style={{ borderColor: `${band.color}55` }}>
      <div className="score-card__head">
        <span className="eyebrow" style={{ color: band.color }}>Training balance</span>
        <span className="eyebrow" style={{ color: band.color }}>{band.label.toUpperCase()}</span>
      </div>

      <div className="balance__scale">
        <span style={{ flex: 30, background: '#2FE6FF' }} />
        <span style={{ flex: 20, background: '#39FF6A' }} />
        <span style={{ flex: 10, background: '#FFE93D' }} />
        <span style={{ flex: 30, background: '#FF2D6B' }} />
        <i className="balance__marker" style={{ left: `${markerPct}%` }} />
      </div>

      <div className="balance__stats">
        <Stat label="Variety" value={monotony.monotonyIndex.toFixed(2)} color={band.color} />
        <Stat label="Training" value={`${monotony.trainingDays}d`} />
        <Stat label="Recovery" value={`${monotony.restDays + monotony.activeRecoveryDays}d`} />
        <Stat label="Avg / day" value={monotony.meanDailyLoad.toLocaleString()} />
      </div>

      <p className="balance__advice" style={{ color: band.color }}>{band.advice}</p>
      <p className="balance__note">
        Shown as a ratio: your monotony over what a completely flat week of the same number of
        training days would score. Raw monotony mostly measures training frequency, so the ratio is
        what actually says whether you varied the load.
      </p>
    </section>
  );
}

/** Competition countdown + phase. Renders nothing without a competition date. */
export function CompetitionCardWeb({ store }: { store: AppStore }) {
  const settings = store.settings;
  const today = todayString();
  const phase = competitionPhase(settings.competitionDate, today);

  const { chronic, weekLoad } = useMemo(() => {
    const lf = calculateLoadForm(store.sessions, store.dailyLogs, new Date());
    const r = weekRange(parseDateString(today), settings.weekStartsOn);
    const wk = calculateWeeklyLoad(
      store.sessions.filter((s) => isInRange(s.date, r.startStr, r.endStr)),
      settings.defaultWeeklyTargetLoad,
      settings.bodyWeightKg,
    );
    return { chronic: lf.chronicEwma, weekLoad: wk.completedLoad };
  }, [store, settings, today]);

  if (!phase) return null;
  const suggested = phaseWeeklyTarget(phase, chronic);
  const pct = suggested && suggested > 0 ? Math.min(140, Math.round((weekLoad / suggested) * 100)) : 0;
  const countLabel = phase.daysOut > 0
    ? `${phase.daysOut} ${phase.daysOut === 1 ? 'day' : 'days'} out`
    : phase.daysOut === 0 ? 'Today' : `${Math.abs(phase.daysOut)} days ago`;

  return (
    <section className="score-card" style={{ borderColor: `${phase.color}55` }}>
      <div className="score-card__head">
        <span className="eyebrow" style={{ color: phase.color }}>
          {settings.competitionName?.trim() || 'Competition'}
        </span>
        <span className="eyebrow" style={{ color: phase.color }}>{phase.label.toUpperCase()}</span>
      </div>

      <div className="comp__count">
        <strong style={{ color: phase.color }}>{countLabel}</strong>
        {suggested != null && <span>target {suggested.toLocaleString()} pts/wk</span>}
      </div>

      {suggested != null && (
        <>
          <div className="comp__track">
            <span style={{ width: `${Math.min(100, pct)}%`, background: phase.color }} />
          </div>
          <p className="balance__note">
            {weekLoad.toLocaleString()} done · {pct}% of this phase's target
          </p>
        </>
      )}
      <p className="balance__advice" style={{ color: phase.color }}>{phase.focus}</p>
    </section>
  );
}

function Stat({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <div className="balance__stat">
      <b style={color ? { color } : undefined}>{value}</b>
      <span>{label}</span>
    </div>
  );
}
