import { useMemo, useState } from 'react';
import { calculateReadiness, readinessBand } from '@app/readiness';
import { calculateWeeklyLoad, getLoadZone } from '@app/load';
import { generateSmartMessage } from '@app/messages';
import { isInRange, todayString, weekRange } from '@app/dates';
import type { AppStore } from '../data/store';
import { Ring } from './Ring';
import { DayNav } from './DayNav';
import { BreakdownRow } from './ScoreBreakdown';
import { LoadBarWeb } from './LoadBarWeb';

/**
 * Training Readiness card — mirrors the phone's TrainingReadinessCard:
 * band-tinted card, score ring, HRV/Rest-HR / Sleep / Load rating rows with
 * trend arrows + actual readings, verdict, and (for today only) the
 * "TODAY'S READ" sub-section (smart message + big completed % + LoadBar).
 * A day stepper browses previous days' readiness.
 */
export function ReadinessCard({ store }: { store: AppStore }) {
  const [date, setDate] = useState(todayString());
  const settings = store.settings;

  const readiness = useMemo(
    () =>
      calculateReadiness(
        date, store.dailyLogs, store.sessions, settings.defaultWeeklyTargetLoad, settings.weekStartsOn,
        settings.sleepNeedHours,
      ),
    [date, store, settings.defaultWeeklyTargetLoad, settings.weekStartsOn, settings.sleepNeedHours],
  );
  const band = readinessBand(readiness.score);

  const isRhr = readiness.recoverySource === 'restingHr';
  const unit = isRhr ? 'bpm' : 'ms';
  const recoveryActual = readiness.recoveryRaw != null
    ? `${Math.round(readiness.recoveryRaw)}${unit}${readiness.hrvBaseline ? ` · base ${Math.round(readiness.hrvBaseline)}${unit}` : ''}`
    : 'no data';
  const sleepActual = readiness.sleepAvg3d != null
    ? `${readiness.sleepAvg3d.toFixed(1)}h${readiness.sleepQualityAvg3d != null ? ` · Q${Math.round(readiness.sleepQualityAvg3d)}` : ''} avg 3d${
      readiness.sleepDebtPenalty ? ` · −${readiness.sleepDebtPenalty} debt` : ''}`
    : 'no data';
  const loadActual = readiness.weeklyLoadAbsolute != null
    ? `${Math.round(readiness.weeklyLoadAbsolute)} pts${readiness.weeklyLoadPercent != null ? ` · ${Math.round(readiness.weeklyLoadPercent)}% of wk` : ''}`
    : 'no sessions';

  // "Today's read" — completed-% driven, only meaningful for the current day.
  const isToday = date === todayString();
  const todaysRead = useMemo(() => {
    if (!isToday) return null;
    const { startStr, endStr } = weekRange(new Date(), settings.weekStartsOn);
    const weekSessions = store.sessions.filter((s) => isInRange(s.date, startStr, endStr));
    const weekly = calculateWeeklyLoad(weekSessions, settings.defaultWeeklyTargetLoad, settings.bodyWeightKg);
    return {
      message: generateSmartMessage(weekly, store.sessions),
      completed: weekly.percentCompleted,
      projected: weekly.percentProjected,
      zone: getLoadZone(weekly.percentCompleted),
    };
  }, [isToday, store, settings]);

  return (
    <div
      className="score-card"
      style={{
        borderColor: band.color + '66',
        background: `linear-gradient(135deg, ${band.color}1e 0%, var(--color-surface, #141A22) 55%)`,
      }}
    >
      <div className="score-card__head">
        <span className="eyebrow" style={{ color: band.color }}>Training readiness</span>
        <DayNav date={date} onChange={setDate} />
      </div>

      <div className="score-card__body">
        <Ring score={readiness.score} color={band.color} band={band.label} />
        <div className="score-card__rows">
          <BreakdownRow
            label={isRhr ? 'Rest HR Rating' : 'HRV Rating'}
            actual={recoveryActual}
            value={readiness.hrv}
            trend={readiness.hrvTrend}
          />
          <BreakdownRow label="Sleep Rating" actual={sleepActual} value={readiness.sleep} trend={readiness.sleepTrend} />
          <BreakdownRow label="Load Rating" actual={loadActual} value={readiness.load} trend={readiness.loadTrend} />
        </div>
      </div>

      <div className="score-card__verdict" style={{ color: band.color }}>
        {band.label.toUpperCase()} · {band.verdict}
      </div>

      {todaysRead && (
        <div className="todays-read">
          <div className="eyebrow eyebrow--dim">Today's read</div>
          <p className="todays-read__msg">{todaysRead.message}</p>
          <div className="todays-read__pct">
            <span style={{ color: todaysRead.zone.color }}>{Math.round(todaysRead.completed)}%</span>
            <span className="todays-read__pct-sub">of weekly target completed</span>
          </div>
          <LoadBarWeb
            completedPercent={todaysRead.completed}
            projectedPercent={todaysRead.projected}
            color={todaysRead.zone.color}
          />
        </div>
      )}
    </div>
  );
}
