import { useMemo, useState } from 'react';
import { calculateWeeklyLoad, getLoadZone } from '@app/load';
import { calculateLoadForm } from '@app/load-form';
import { format, isInRange, parseDateString, subDays, weekRange } from '@app/dates';
import { typeColors } from '@app/theme';
import type { Session, SessionType } from '@app/types';
import type { AppStore } from '../data/store';
import { LoadBarWeb } from './LoadBarWeb';

const COUNT_TYPES: SessionType[] = [
  'BJJ', 'Lift', 'Run', 'Rock Climb', 'Hiking', 'Sauna', 'Cold Plunge', 'Mobility / Recovery', 'Rest',
];

/**
 * Web mirror of the phone's "This Week" tab (WeekScreen): week navigator,
 * load bar + totals, 7-day averages, ACWR (as of that week's end), activity
 * minutes/miles, meal-prep status, counts by type, and the week's
 * completed/planned session lists. `weekOffset` = 0 is the current week.
 */
export function WeekSection({ store }: { store: AppStore }) {
  const [weekOffset, setWeekOffset] = useState(0);
  const settings = store.settings;

  const week = useMemo(
    () => weekRange(subDays(new Date(), weekOffset * 7), settings.weekStartsOn),
    [weekOffset, settings.weekStartsOn],
  );
  const isCurrentWeek = weekOffset === 0;

  const weekSessions = useMemo(
    () =>
      store.sessions
        .filter((s) => isInRange(s.date, week.startStr, week.endStr))
        .sort((a, b) => (a.date + (a.startTime ?? '')).localeCompare(b.date + (b.startTime ?? ''))),
    [store.sessions, week.startStr, week.endStr],
  );
  const weekly = useMemo(
    () => calculateWeeklyLoad(weekSessions, settings.defaultWeeklyTargetLoad, settings.bodyWeightKg),
    [weekSessions, settings.defaultWeeklyTargetLoad, settings.bodyWeightKg],
  );
  const zone = getLoadZone(weekly.percentProjected);

  // 7-day averages for the displayed week (same semantics as WeekScreen).
  const averages = useMemo(() => {
    const logs = store.dailyLogs.filter((l) => isInRange(l.date, week.startStr, week.endStr));
    const mean = (arr: number[]) => (arr.length === 0 ? null : arr.reduce((a, b) => a + b, 0) / arr.length);
    return {
      avgHrv: mean(logs.map((l) => l.hrv).filter((v): v is number => typeof v === 'number' && v > 0)),
      avgSleep: mean(logs.map((l) => l.sleepHours).filter((v): v is number => typeof v === 'number' && v > 0)),
      avgQuality: mean(logs.map((l) => l.sleepQuality).filter((v): v is number => typeof v === 'number' && v > 0)),
      daysLogged: logs.length,
    };
  }, [store.dailyLogs, week.startStr, week.endStr]);

  // ACWR as of the displayed week's END, so past weeks show the ratio as it
  // was at that point (same as WeekScreen).
  const loadForm = useMemo(
    () => calculateLoadForm(store.sessions, store.dailyLogs, week.end),
    [store.sessions, store.dailyLogs, week.end],
  );

  const checklist = store.weeklyChecklists.find((c) => c.weekStart === week.startStr);
  const completed = weekSessions.filter((s) => s.status === 'Completed' || s.status === 'Partial');
  const planned = weekSessions.filter((s) => s.status === 'Planned');

  const label = isCurrentWeek ? 'This week' : weekOffset === 1 ? 'Last week' : `${weekOffset} weeks ago`;
  const rangeLabel = `${format(week.start, 'MMM d')} – ${format(week.end, 'MMM d')}`;

  return (
    <section className="week-section">
      <div className="week-nav">
        <button className="icon-btn" aria-label="Previous week" onClick={() => setWeekOffset((o) => o + 1)}>
          ‹
        </button>
        <div className="week-nav__label">
          <span className="week-nav__title">{label}</span>
          <span className="week-nav__range">{rangeLabel}</span>
        </div>
        <button
          className="icon-btn"
          aria-label="Next week"
          disabled={isCurrentWeek}
          onClick={() => setWeekOffset((o) => Math.max(0, o - 1))}
        >
          ›
        </button>
        {!isCurrentWeek && (
          <button className="btn btn--tiny" onClick={() => setWeekOffset(0)}>
            Back to current week
          </button>
        )}
      </div>

      <div className="card">
        <div className="card__head">
          <span className="card__zone" style={{ color: zone.color }}>{zone.label}</span>
        </div>
        <LoadBarWeb
          completedPercent={weekly.percentCompleted}
          projectedPercent={weekly.percentProjected}
          color={zone.color}
        />
        <div className="totals-grid">
          <Total label="Completed" value={weekly.completedLoad} />
          <Total label="Planned" value={weekly.plannedLoad} />
          <Total label="Total" value={weekly.totalProjected} />
          <Total label="Target" value={settings.defaultWeeklyTargetLoad} />
        </div>
        <p className="footnote">Load points — relative training-stress units (calorie/MET-based), not calories.</p>
      </div>

      <div className="week-grid">
        <div className="card">
          <div className="card__title">7-day averages</div>
          <div className="mini-stats">
            <MiniStat label="HRV avg" value={averages.avgHrv != null ? `${Math.round(averages.avgHrv)}` : '—'} unit="ms" />
            <MiniStat label="Sleep avg" value={averages.avgSleep != null ? averages.avgSleep.toFixed(1) : '—'} unit="h" />
            <MiniStat label="Quality avg" value={averages.avgQuality != null ? `${Math.round(averages.avgQuality)}` : '—'} unit="/100" />
          </div>
          <p className="footnote">{averages.daysLogged}/7 days logged</p>
        </div>

        <div className="card">
          <div className="card__title">
            Load form (ACWR)
            <span className="card__badge" style={{ color: loadForm.bandColor }}>{loadForm.bandLabel}</span>
          </div>
          <div className="mini-stats">
            <MiniStat label="Acute (7d)" value={String(loadForm.acuteLoad)} />
            <MiniStat label="Chronic (avg)" value={String(loadForm.chronicLoad)} />
            <MiniStat label="Ratio" value={loadForm.ratio > 0 ? loadForm.ratio.toFixed(2) : '—'} />
            {loadForm.recoveryPenaltyPct > 0 && (
              <MiniStat label="Adjusted" value={loadForm.adjustedRatio.toFixed(2)} />
            )}
          </div>
          <p className="footnote" style={{ color: loadForm.bandColor }}>{loadForm.verdict}</p>
        </div>

        <div className="card">
          <div className="card__title">Activity</div>
          <div className="mini-stats">
            <MiniStat label="Workout" value={String(weekly.workoutMinutes)} unit="min" />
            <MiniStat label="Recovery" value={String(weekly.recoveryMinutes)} unit="min" />
            <MiniStat label="Miles run" value={weekly.milesRun > 0 ? weekly.milesRun.toFixed(1) : '—'} />
            <MiniStat label="Miles hiked" value={weekly.milesHiked > 0 ? weekly.milesHiked.toFixed(1) : '—'} />
            {weekly.elevationGainFeet > 0 && (
              <MiniStat label="Elevation" value={String(Math.round(weekly.elevationGainFeet))} unit="ft" />
            )}
          </div>
          <p className="footnote">
            Meal prep: {checklist?.mealPrepDone ? <strong style={{ color: 'var(--color-success)' }}>✓ done</strong> : 'not marked'}
          </p>
        </div>
      </div>

      <div className="card">
        <div className="card__title">Counts by type</div>
        <div className="type-counts">
          {COUNT_TYPES.map((t) => {
            const n =
              t === 'Sauna'
                ? (weekly.byType.Sauna ?? 0) + (weekly.byType['Sauna + Cold Plunge'] ?? 0)
                : t === 'Cold Plunge'
                  ? (weekly.byType['Cold Plunge'] ?? 0) + (weekly.byType['Sauna + Cold Plunge'] ?? 0)
                  : weekly.byType[t] ?? 0;
            return (
              <div key={t} className={`type-count ${n === 0 ? 'type-count--zero' : ''}`}>
                <span className="type-count__dot" style={{ background: typeColors[t] }} />
                <span className="type-count__name">{t}</span>
                <span className="type-count__n">{n}</span>
              </div>
            );
          })}
        </div>
      </div>

      <div className="week-sessions">
        <SessionList title={`Completed (${completed.length})`} sessions={completed} empty="No completed sessions this week." />
        <SessionList title={`Planned (${planned.length})`} sessions={planned} empty="Nothing planned." />
      </div>
    </section>
  );
}

function Total({ label, value }: { label: string; value: number }) {
  return (
    <div className="total">
      <div className="total__value">{Math.round(value)}</div>
      <div className="total__label">{label}</div>
    </div>
  );
}

function MiniStat({ label, value, unit }: { label: string; value: string; unit?: string }) {
  return (
    <div className="mini-stat">
      <div className="mini-stat__value">
        {value}
        {unit && value !== '—' ? <span className="mini-stat__unit">{unit}</span> : null}
      </div>
      <div className="mini-stat__label">{label}</div>
    </div>
  );
}

function SessionList({ title, sessions, empty }: { title: string; sessions: Session[]; empty: string }) {
  return (
    <div className="card">
      <div className="card__title">{title}</div>
      {sessions.length === 0 ? (
        <p className="dim">{empty}</p>
      ) : (
        <div className="session-list">
          {sessions.map((s) => (
            <div key={s.id} className="session-row" style={{ borderLeftColor: typeColors[s.type] }}>
              <span className="session-row__date">{format(parseDateString(s.date), 'EEE M/d')}</span>
              <span className="session-row__type" style={{ color: typeColors[s.type] }}>{s.type}</span>
              <span className="session-row__meta">
                {s.subtype ? `${s.subtype} · ` : ''}
                {s.durationMinutes}m
                {s.loadScore != null ? ` · ${s.loadScore} pts` : ''}
                {s.miles != null ? ` · ${s.miles} mi` : ''}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
