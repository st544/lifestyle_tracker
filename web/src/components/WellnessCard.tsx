import { useMemo, useState } from 'react';
import { calculateWellness, wellnessBand } from '@app/wellness';
import { todayString } from '@app/dates';
import { colors } from '@app/theme';
import type { AppStore } from '../data/store';
import type { DerivedIndexes } from '../data/StoreContext';
import { Ring } from './Ring';
import { DayNav } from './DayNav';
import { BreakdownRow } from './ScoreBreakdown';
import { DailyLogEditor } from './DailyLogEditor';

/**
 * Today's-log Wellness card — mirrors the phone's DailyLogScreen breakdown:
 * wellness score ring + HRV/Sleep/Load rating rows (/100) with the actual
 * logged readings beneath each. A day stepper browses previous days.
 */
export function WellnessCard({ store, derived }: { store: AppStore; derived: DerivedIndexes }) {
  const [date, setDate] = useState(todayString());
  const [editingLog, setEditingLog] = useState(false);
  const settings = store.settings;

  const wellness = useMemo(() => {
    const log = derived.dailyLogsByDate.get(date);
    return calculateWellness(
      date, log, store.dailyLogs, store.sessions, settings.defaultWeeklyTargetLoad, settings.weekStartsOn,
    );
  }, [date, store, derived, settings.defaultWeeklyTargetLoad, settings.weekStartsOn]);

  const band = wellness.score != null
    ? wellnessBand(wellness.score)
    : { label: 'No data', color: colors.textFaint };

  const hrvActual = wellness.hrvRaw != null
    ? `${Math.round(wellness.hrvRaw)}ms${wellness.hrvBaseline ? ` · base ${Math.round(wellness.hrvBaseline)}ms` : ''}`
    : 'no HRV logged';
  const sleepActual = wellness.sleepHoursRaw != null || wellness.sleepQualityRaw != null
    ? [
        wellness.sleepHoursRaw != null ? `${wellness.sleepHoursRaw.toFixed(1)}h` : null,
        wellness.sleepQualityRaw != null ? `Q${Math.round(wellness.sleepQualityRaw)}` : null,
      ].filter(Boolean).join(' · ')
    : 'no sleep logged';
  const loadActual = wellness.loadAcwr != null ? `ACWR ${wellness.loadAcwr.toFixed(2)}` : 'no baseline yet';

  const log = derived.dailyLogsByDate.get(date);

  return (
    <div
      className="score-card"
      style={{
        borderColor: band.color + '55',
        background: `linear-gradient(135deg, ${band.color}14 0%, var(--color-surface, #141A22) 55%)`,
      }}
    >
      <div className="score-card__head">
        <span className="eyebrow" style={{ color: wellness.score != null ? band.color : undefined }}>
          Wellness score
        </span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button className="btn btn--tiny" onClick={() => setEditingLog(true)}>Edit log</button>
          <DayNav date={date} onChange={setDate} />
        </div>
      </div>

      <div className="score-card__body">
        <Ring score={wellness.score} color={band.color} band={band.label} />
        <div className="score-card__rows">
          <BreakdownRow label="HRV Rating" actual={hrvActual} value={wellness.hrv} />
          <BreakdownRow label="Sleep Rating" actual={sleepActual} value={wellness.sleep} />
          <BreakdownRow label="Load Rating" actual={loadActual} value={wellness.load} />
        </div>
      </div>

      <div className="score-card__footer">
        {log ? (
          <>
            {log.hrv != null && <span>HRV <strong>{log.hrv}ms</strong></span>}
            {log.restingHr != null && <span>Rest HR <strong>{log.restingHr}bpm</strong></span>}
            {log.sleepHours != null && <span>Sleep <strong>{log.sleepHours.toFixed(1)}h</strong></span>}
            {log.sleepQuality != null && <span>Quality <strong>{log.sleepQuality}/100</strong></span>}
          </>
        ) : (
          <span className="dim">Nothing logged this day.</span>
        )}
      </div>
      {editingLog && <DailyLogEditor log={log} date={date} onClose={() => setEditingLog(false)} />}
    </div>
  );
}
