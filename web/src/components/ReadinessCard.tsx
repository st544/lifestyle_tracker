import { useMemo, useState } from 'react';
import { calculateReadiness, readinessBand } from '@app/readiness';
import { calculateWeeklyLoad, getLoadZone } from '@app/load';
import { generateTodaysRead } from '@app/messages';
import { calculateLoadForm } from '@app/load-form';
import { calculateFitnessSeries, currentFitness } from '@app/fitness';
import { calculateMonotony, competitionPhase, deriveRoutine } from '@app/training-plan';
import { bodyBattery } from '@app/health';
import { isInRange, todayString, weekRange, parseDateString, toDateString } from '@app/dates';
import { subDays } from 'date-fns';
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
  // The old subtitle read "{load} pts · {n}% of wk" beneath a rating that has
  // never been scored from weekly projection — that phrasing is exactly what
  // made the athlete conclude it was. The phone card was fixed; this one was
  // not, so the two clients disagreed about what the row even measured.
  const fatigueActual = readiness.formValue != null
    ? `form ${readiness.formValue > 0 ? '+' : ''}${readiness.formValue}`
    : 'no baseline yet';
  const rhythmActual = readiness.consecutiveTrainingDays != null
    ? `${readiness.consecutiveTrainingDays} day${readiness.consecutiveTrainingDays === 1 ? '' : 's'} on`
    : '';

  // "Today's read" — completed-% driven, only meaningful for the current day.
  const isToday = date === todayString();
  const todaysRead = useMemo(() => {
    if (!isToday) return null;
    const { startStr, endStr } = weekRange(new Date(), settings.weekStartsOn);
    const weekSessions = store.sessions.filter((s) => isInRange(s.date, startStr, endStr));
    const weekly = calculateWeeklyLoad(weekSessions, settings.defaultWeeklyTargetLoad, settings.bodyWeightKg);
    // Same ranked-candidate generator as the phone. The web used to call the
    // deprecated `generateSmartMessage`, so the two clients showed different
    // headlines for the same day — parity here is the whole point of sharing
    // the pure core.
    const fitnessNow = currentFitness(calculateFitnessSeries(store.sessions));
    const routine = deriveRoutine(store.sessions, new Date());
    const weekdayRate = routine?.byWeekday
      .find((d) => d.weekday === parseDateString(date).getDay())?.trainingRate;
    return {
      message: generateTodaysRead({
        date,
        weekly,
        sessions: store.sessions,
        readiness,
        fitness: fitnessNow ? { form: fitnessNow.form, zone: fitnessNow.zone } : undefined,
        loadForm: calculateLoadForm(store.sessions, store.dailyLogs, new Date()),
        monotony: calculateMonotony(store.sessions, new Date()),
        lastNightSleep: store.dailyLogs.find((l) => l.date === date)?.sleepHours,
        sleepNeedHours: settings.sleepNeedHours,
        phase: competitionPhase(settings.competitionDate, date),
        recentBattery: [3, 2, 1, 0].map((n) =>
          bodyBattery(store.dailyLogs, store.sessions,
            toDateString(subDays(parseDateString(date), n))).value),
        weekdayTrainingRate: weekdayRate,
        hour: new Date().getHours(),
      }),
      completed: weekly.percentCompleted,
      projected: weekly.percentProjected,
      zone: getLoadZone(weekly.percentCompleted),
    };
  }, [isToday, store, settings, date, readiness]);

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
          <BreakdownRow label="Fatigue" actual={fatigueActual} value={readiness.load} trend={readiness.loadTrend} />
          {readiness.rhythm != null && (
            <BreakdownRow label="Rhythm" actual={rhythmActual} value={readiness.rhythm} trend="flat" />
          )}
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
