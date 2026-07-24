import { useState } from 'react';
import { todayString } from '@app/dates';
import type { DailyLog } from '@app/types';
import { useStore } from '../data/StoreContext';
import { Modal } from './Modal';

function numOrUndefined(s: string): number | undefined {
  return s.trim() === '' ? undefined : Number(s);
}

/**
 * Create/edit form for a DailyLog (web write-back). One record per
 * date — saving overwrites whatever was logged for `date` (matches the
 * phone's upsertDailyLog semantics). Pushes to the cloud worker on save.
 */
export function DailyLogEditor({ log, date, onClose }: { log?: DailyLog; date: string; onClose: () => void }) {
  const { upsertDailyLog, pushToCloud } = useStore();

  const [hrv, setHrv] = useState(log?.hrv != null ? String(log.hrv) : '');
  const [sleepHours, setSleepHours] = useState(log?.sleepHours != null ? String(log.sleepHours) : '');
  const [sleepQuality, setSleepQuality] = useState(log?.sleepQuality != null ? String(log.sleepQuality) : '');
  const [restingHr, setRestingHr] = useState(log?.restingHr != null ? String(log.restingHr) : '');
  const [notes, setNotes] = useState(log?.notes ?? '');
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const save = async () => {
    setSaving(true);
    setStatusMsg(null);
    const now = new Date().toISOString();
    const built: DailyLog = {
      ...log, // preserve fields this form doesn't expose (wellnessScore cache)
      date,
      hrv: numOrUndefined(hrv),
      sleepHours: numOrUndefined(sleepHours),
      sleepQuality: numOrUndefined(sleepQuality),
      restingHr: numOrUndefined(restingHr),
      notes: notes.trim() || undefined,
      createdAt: log?.createdAt ?? now,
      updatedAt: now,
    };
    upsertDailyLog(built);
    const result = await pushToCloud();
    setSaving(false);
    if (result.ok) {
      setStatusMsg({ kind: 'ok', text: `Saved and synced (rev ${result.rev}).` });
      setTimeout(onClose, 700);
    } else {
      setStatusMsg({ kind: 'err', text: `Saved locally, but sync failed: ${result.error}` });
    }
  };

  return (
    <Modal title={`Daily log — ${date === todayString() ? 'today' : date}`} onClose={onClose} width={440}>
      <div className="field-row">
        <div className="field">
          <label>HRV (ms)</label>
          <input type="number" min={0} value={hrv} onChange={(e) => setHrv(e.target.value)} />
        </div>
        <div className="field">
          <label>Resting HR (bpm)</label>
          <input type="number" min={0} value={restingHr} onChange={(e) => setRestingHr(e.target.value)} />
        </div>
      </div>
      <div className="field-row">
        <div className="field">
          <label>Sleep hours</label>
          <input type="number" step="0.1" min={0} value={sleepHours} onChange={(e) => setSleepHours(e.target.value)} />
        </div>
        <div className="field">
          <label>Sleep quality (0-100)</label>
          <input type="number" min={0} max={100} value={sleepQuality} onChange={(e) => setSleepQuality(e.target.value)} />
        </div>
      </div>

      <div className="field">
        <label>Notes</label>
        <textarea value={notes} onChange={(e) => setNotes(e.target.value)} />
      </div>

      <div className="modal__actions">
        <button className="btn btn--pill btn--active" onClick={save} disabled={saving}>
          {saving ? 'Saving…' : 'Save'}
        </button>
        <button className="btn btn--ghost btn--pill" onClick={onClose} disabled={saving}>Cancel</button>
      </div>
      {statusMsg && (
        <p className={statusMsg.kind === 'ok' ? 'cloud-sync__status' : 'cloud-sync__error'}>{statusMsg.text}</p>
      )}
    </Modal>
  );
}
