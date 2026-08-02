import { useMemo, useState } from 'react';
import { calculateReadiness, readinessBand } from '@app/readiness';
import { calculateWellness, wellnessBand } from '@app/wellness';
import { calculateWeeklyLoad, getLoadZone } from '@app/load';
import { calculateLoadForm } from '@app/load-form';
import {
  addDays, format, isInRange, parseDateString, subDays, toDateString, todayString, weekRange,
} from '@app/dates';
import { colors, typeColors } from '@app/theme';
import type { Session } from '@app/types';
import type { AppStore } from '../data/store';
import type { DerivedIndexes } from '../data/StoreContext';
import { LoadBarWeb } from './LoadBarWeb';
import { SessionEditor } from './SessionEditor';
import { DailyLogEditor } from './DailyLogEditor';

/**
 * Fixed right-side panel opened by clicking a day on the Year calendar.
 * Shows the full metrics for that day (scores, daily log, every session)
 * plus a summary of the week the day belongs to. ‹ › steps days without
 * closing; Escape / ✕ closes.
 */
export function DayPanel({
  date, store, derived, onClose, onChangeDate,
}: {
  date: string;
  store: AppStore;
  derived: DerivedIndexes;
  onClose: () => void;
  onChangeDate: (d: string) => void;
}) {
  const settings = store.settings;
  const log = derived.dailyLogsByDate.get(date);
  const sessions = derived.sessionsByDate.get(date) ?? [];
  const [editingSession, setEditingSession] = useState<Session | 'new' | null>(null);
  const [editingLog, setEditingLog] = useState(false);

  const wellness = useMemo(
    () => calculateWellness(date, log, store.dailyLogs, store.sessions, settings.defaultWeeklyTargetLoad, settings.weekStartsOn),
    [date, log, store, settings.defaultWeeklyTargetLoad, settings.weekStartsOn],
  );
  const readiness = useMemo(
    () => calculateReadiness(date, store.dailyLogs, store.sessions, settings.defaultWeeklyTargetLoad, settings.weekStartsOn,
      settings.sleepNeedHours),
    [date, store, settings.defaultWeeklyTargetLoad, settings.weekStartsOn],
  );

  const week = useMemo(() => {
    const range = weekRange(parseDateString(date), settings.weekStartsOn);
    const weekSessions = store.sessions.filter((s) => isInRange(s.date, range.startStr, range.endStr));
    const weekly = calculateWeeklyLoad(weekSessions, settings.defaultWeeklyTargetLoad, settings.bodyWeightKg);
    const loadForm = calculateLoadForm(store.sessions, store.dailyLogs, range.end);
    return { range, weekly, loadForm, zone: getLoadZone(weekly.percentProjected) };
  }, [date, store, settings]);

  const wBand = wellness.score != null ? wellnessBand(wellness.score) : { label: 'No data', color: colors.textFaint };
  const rBand = readinessBand(readiness.score);

  const typeCounts = Object.entries(week.weekly.byType).filter(([, n]) => (n ?? 0) > 0);

  return (
    <aside className="day-panel">
      <div className="day-panel__header">
        <button className="icon-btn" aria-label="Previous day" onClick={() => onChangeDate(toDateString(subDays(parseDateString(date), 1)))}>
          ‹
        </button>
        <div className="day-panel__date">{format(parseDateString(date), 'EEEE, MMM d, yyyy')}</div>
        <button
          className="icon-btn"
          aria-label="Next day"
          disabled={date >= todayString()}
          onClick={() => onChangeDate(toDateString(addDays(parseDateString(date), 1)))}
        >
          ›
        </button>
        <button className="icon-btn day-panel__close" aria-label="Close panel" onClick={onClose}>
          ✕
        </button>
      </div>

      <div className="day-panel__scores">
        <ScoreChip label="Wellness" value={wellness.score != null ? `${Math.round(wellness.score)}` : '—'} sub={wBand.label} color={wBand.color} />
        <ScoreChip label="Readiness" value={String(readiness.score)} sub={rBand.label} color={rBand.color} />
      </div>

      <div className="day-panel__section">
        <div className="eyebrow eyebrow--dim" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          Daily log
          <button className="btn btn--tiny" onClick={() => setEditingLog(true)}>Edit</button>
        </div>
        {log ? (
          <div className="log-grid">
            <LogStat label="HRV" value={log.hrv != null ? `${log.hrv} ms` : '—'} />
            <LogStat label="Rest HR" value={log.restingHr != null ? `${log.restingHr} bpm` : '—'} />
            <LogStat label="Sleep" value={log.sleepHours != null ? `${log.sleepHours.toFixed(1)} h` : '—'} />
            <LogStat label="Quality" value={log.sleepQuality != null ? `${log.sleepQuality}/100` : '—'} />
            <LogStat label="Steps" value={log.steps != null ? log.steps.toLocaleString() : '—'} />
            <LogStat label="SpO2" value={log.spo2 != null ? `${log.spo2}%` : '—'} />
            <LogStat label="VO2max" value={log.vo2max != null ? log.vo2max.toFixed(1) : '—'} />
          </div>
        ) : (
          <p className="dim">Nothing logged.</p>
        )}
        {log?.notes && <p className="day-panel__notes">“{log.notes}”</p>}
      </div>

      <div className="day-panel__section">
        <div className="eyebrow eyebrow--dim" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          Sessions ({sessions.length})
          <button className="btn btn--tiny" onClick={() => setEditingSession('new')}>+ Add</button>
        </div>
        {sessions.length === 0 ? (
          <p className="dim">No sessions this day.</p>
        ) : (
          sessions.map((s) => (
            <div
              key={s.id}
              className="panel-session panel-session--clickable"
              style={{ borderLeftColor: typeColors[s.type] }}
              onClick={() => setEditingSession(s)}
            >
              <div className="panel-session__title">
                <span style={{ color: typeColors[s.type] }}>{s.type}</span>
                {s.subtype ? <span className="dim"> · {s.subtype}</span> : null}
                {s.status !== 'Completed' && <span className="panel-session__status">{s.status}</span>}
              </div>
              <div className="panel-session__meta">
                {s.startTime ? `${s.startTime} · ` : ''}
                {s.durationMinutes}m
                {s.loadScore != null ? ` · ${s.loadScore} pts` : ''}
                {s.intensity != null ? ` · RPE ${s.intensity}` : ''}
              </div>
              {(s.miles != null || s.elevationGainFeet != null || s.activeCalories != null) && (
                <div className="panel-session__meta">
                  {s.miles != null ? `${s.miles} mi` : ''}
                  {s.elevationGainFeet != null ? `${s.miles != null ? ' · ' : ''}${s.elevationGainFeet} ft gain` : ''}
                  {s.activeCalories != null ? `${s.miles != null || s.elevationGainFeet != null ? ' · ' : ''}${s.activeCalories} cal` : ''}
                </div>
              )}
              {s.notes && <div className="panel-session__notes">{s.notes}</div>}
            </div>
          ))
        )}
      </div>

      <div className="day-panel__section">
        <div className="eyebrow eyebrow--dim">
          Week of {format(week.range.start, 'MMM d')} – {format(week.range.end, 'MMM d')}
        </div>
        <div className="day-panel__zone" style={{ color: week.zone.color }}>
          {week.zone.label} · {Math.round(week.weekly.percentProjected)}% of target
        </div>
        <LoadBarWeb
          completedPercent={week.weekly.percentCompleted}
          projectedPercent={week.weekly.percentProjected}
          color={week.zone.color}
          compact
        />
        <div className="log-grid" style={{ marginTop: 10 }}>
          <LogStat label="Completed" value={String(week.weekly.completedLoad)} />
          <LogStat label="Planned" value={String(week.weekly.plannedLoad)} />
          <LogStat label="Workout" value={`${week.weekly.workoutMinutes} min`} />
          <LogStat label="Recovery" value={`${week.weekly.recoveryMinutes} min`} />
          <LogStat label="Miles" value={(week.weekly.milesRun + week.weekly.milesHiked).toFixed(1)} />
          <LogStat label="ACWR" value={week.loadForm.ratio > 0 ? week.loadForm.ratio.toFixed(2) : '—'} />
        </div>
        {typeCounts.length > 0 && (
          <div className="type-counts type-counts--wrap">
            {typeCounts.map(([t, n]) => (
              <div key={t} className="type-count">
                <span className="type-count__dot" style={{ background: typeColors[t as keyof typeof typeColors] }} />
                <span className="type-count__name">{t}</span>
                <span className="type-count__n">{n}</span>
              </div>
            ))}
          </div>
        )}
      </div>
      {editingSession != null && (
        <SessionEditor
          session={editingSession === 'new' ? undefined : editingSession}
          initialDate={date}
          onClose={() => setEditingSession(null)}
        />
      )}
      {editingLog && <DailyLogEditor log={log} date={date} onClose={() => setEditingLog(false)} />}
    </aside>
  );
}

function ScoreChip({ label, value, sub, color }: { label: string; value: string; sub: string; color: string }) {
  return (
    <div className="score-chip" style={{ borderColor: color + '55' }}>
      <div className="score-chip__label">{label}</div>
      <div className="score-chip__value" style={{ color }}>{value}</div>
      <div className="score-chip__sub" style={{ color }}>{sub}</div>
    </div>
  );
}

function LogStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="log-stat">
      <div className="log-stat__value">{value}</div>
      <div className="log-stat__label">{label}</div>
    </div>
  );
}
