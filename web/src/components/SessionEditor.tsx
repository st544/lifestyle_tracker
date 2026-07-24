import { useMemo, useState } from 'react';
import { calculateLoadScore } from '@app/load';
import { ALL_TYPES, DEFAULT_HIKING_DIFFICULTY, HIKING_DIFFICULTIES, TYPE_DEFAULTS } from '@app/defaults';
import { todayString } from '@app/dates';
import type { HikingDifficulty, Session, SessionStatus, SessionType } from '@app/types';
import { useStore } from '../data/StoreContext';
import { uid } from '../data/uid';
import { Modal } from './Modal';

const STATUSES: SessionStatus[] = ['Planned', 'Completed', 'Skipped', 'Moved', 'Partial'];

function numOrUndefined(s: string): number | undefined {
  return s.trim() === '' ? undefined : Number(s);
}

/**
 * Create/edit form for a Session (web write-back). Saves locally
 * (StoreContext.upsertSession) then pushes to the cloud worker immediately —
 * the phone will pick it up via its pull-merge on next app open.
 */
export function SessionEditor({
  session, initialDate, onClose,
}: { session?: Session; initialDate?: string; onClose: () => void }) {
  const { store, upsertSession, pushToCloud } = useStore();
  const isEdit = !!session;

  const [date, setDate] = useState(session?.date ?? initialDate ?? todayString());
  const [type, setType] = useState<SessionType>(session?.type ?? 'BJJ');
  const [subtype, setSubtype] = useState(session?.subtype ?? '');
  const [status, setStatus] = useState<SessionStatus>(session?.status ?? 'Completed');
  const [durationMinutes, setDurationMinutes] = useState(
    String(session?.durationMinutes ?? TYPE_DEFAULTS[session?.type ?? 'BJJ'].durationMinutes),
  );
  const [intensity, setIntensity] = useState(session?.intensity != null ? String(session.intensity) : '');
  const [notes, setNotes] = useState(session?.notes ?? '');
  const [miles, setMiles] = useState(session?.miles != null ? String(session.miles) : '');
  const [elevationGainFeet, setElevationGainFeet] = useState(
    session?.elevationGainFeet != null ? String(session.elevationGainFeet) : '',
  );
  const [activeCalories, setActiveCalories] = useState(
    session?.activeCalories != null ? String(session.activeCalories) : '',
  );
  const [packWeightLbs, setPackWeightLbs] = useState(
    session?.packWeightLbs != null ? String(session.packWeightLbs) : '',
  );
  const [trailName, setTrailName] = useState(session?.trailName ?? '');
  const [hikingDifficulty, setHikingDifficulty] = useState<HikingDifficulty>(
    session?.hikingDifficulty ?? DEFAULT_HIKING_DIFFICULTY,
  );
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const durationNum = parseInt(durationMinutes, 10) || 0;
  const intensityNum = numOrUndefined(intensity);
  const milesNum = numOrUndefined(miles);
  const elevNum = numOrUndefined(elevationGainFeet);
  const calNum = numOrUndefined(activeCalories);
  const packNum = numOrUndefined(packWeightLbs);
  const isHiking = type === 'Hiking';

  const previewLoad = useMemo(() => {
    if (!store) return 0;
    return calculateLoadScore(
      {
        type,
        subtype: subtype || undefined,
        durationMinutes: durationNum,
        intensity: intensityNum,
        activeCalories: calNum,
        hikingDifficulty: isHiking ? hikingDifficulty : undefined,
        packWeightLbs: packNum,
        elevationGainFeet: elevNum,
        miles: milesNum,
      },
      store.settings.bodyWeightKg,
    );
  }, [store, type, subtype, durationNum, intensityNum, calNum, isHiking, hikingDifficulty, packNum, elevNum, milesNum]);

  const save = async () => {
    if (!store) return;
    setSaving(true);
    setStatusMsg(null);
    const now = new Date().toISOString();
    const built: Session = {
      // Spread the existing session FIRST: fields this form doesn't expose
      // (startTime/endTime, location, sauna/plunge minutes, steps) must
      // survive an edit — rebuilding from form state alone would wipe them,
      // and LWW would then propagate that wipe to the phone.
      ...session,
      id: session?.id ?? uid(),
      date,
      type,
      subtype: subtype.trim() || undefined,
      status,
      durationMinutes: durationNum,
      intensity: intensityNum,
      notes: notes.trim() || undefined,
      miles: milesNum,
      elevationGainFeet: elevNum,
      activeCalories: calNum,
      packWeightLbs: packNum,
      trailName: trailName.trim() || undefined,
      hikingDifficulty: isHiking ? hikingDifficulty : undefined,
      loadScore: previewLoad,
      createdAt: session?.createdAt ?? now,
      updatedAt: now,
    };
    upsertSession(built);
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
    <Modal title={isEdit ? 'Edit session' : 'Add session'} onClose={onClose} width={560}>
      <div className="field-row">
        <div className="field">
          <label>Date</label>
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
        <div className="field">
          <label>Type</label>
          <select value={type} onChange={(e) => setType(e.target.value as SessionType)}>
            {ALL_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        </div>
        <div className="field">
          <label>Status</label>
          <select value={status} onChange={(e) => setStatus(e.target.value as SessionStatus)}>
            {STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </div>
      </div>

      <div className="field-row">
        <div className="field">
          <label>Subtype</label>
          <input
            list="subtype-options" value={subtype} onChange={(e) => setSubtype(e.target.value)}
            placeholder={isHiking ? '(hiking uses difficulty, below)' : 'optional'}
          />
          <datalist id="subtype-options">
            {TYPE_DEFAULTS[type].subtypes.map((s) => <option key={s} value={s} />)}
          </datalist>
        </div>
        <div className="field">
          <label>Duration (min)</label>
          <input type="number" min={0} value={durationMinutes} onChange={(e) => setDurationMinutes(e.target.value)} />
        </div>
        <div className="field">
          <label>RPE (0-10)</label>
          <input type="number" min={0} max={10} value={intensity} onChange={(e) => setIntensity(e.target.value)} />
        </div>
      </div>

      {isHiking && (
        <div className="field">
          <label>Difficulty</label>
          <select value={hikingDifficulty} onChange={(e) => setHikingDifficulty(e.target.value as HikingDifficulty)}>
            {HIKING_DIFFICULTIES.map((d) => <option key={d} value={d}>{d}</option>)}
          </select>
        </div>
      )}

      <div className="field-row">
        <div className="field">
          <label>Miles</label>
          <input type="number" step="0.1" min={0} value={miles} onChange={(e) => setMiles(e.target.value)} />
        </div>
        <div className="field">
          <label>Elevation gain (ft)</label>
          <input type="number" min={0} value={elevationGainFeet} onChange={(e) => setElevationGainFeet(e.target.value)} />
        </div>
        <div className="field">
          <label>Active calories</label>
          <input type="number" min={0} value={activeCalories} onChange={(e) => setActiveCalories(e.target.value)} />
        </div>
      </div>

      {isHiking && (
        <div className="field-row">
          <div className="field">
            <label>Pack weight (lb)</label>
            <input type="number" min={0} value={packWeightLbs} onChange={(e) => setPackWeightLbs(e.target.value)} />
          </div>
          <div className="field">
            <label>Trail name</label>
            <input value={trailName} onChange={(e) => setTrailName(e.target.value)} />
          </div>
        </div>
      )}

      <div className="field">
        <label>Notes</label>
        <textarea value={notes} onChange={(e) => setNotes(e.target.value)} />
      </div>

      <div className="load-preview">
        Load score preview: <strong>{previewLoad}</strong> pts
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
