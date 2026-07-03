/**
 * Health Connect → app sync runner (Android). Imports ONLY biometric data:
 * HRV, sleep, resting HR, and heart-rate samples for strain. Exercise sessions
 * come from Strava only (avoids duplicates and the inferior HC activity mapping).
 *
 * Safe to call on every app foreground or TodayScreen focus: no-ops on iOS,
 * when Health Connect is unavailable, or when permissions aren't granted.
 * Never throws to the UI.
 */

import { Platform } from 'react-native';
import { Settings, DEFAULT_SETTINGS } from '../types';
import {
  getSettings, upsertDailyLog,
  getHealthConnectSyncState, saveHealthConnectSyncState, upsertStrainDay,
} from '../storage';
import { toDateString } from '../dates';
import { computeDailyStrain, summarizeHr, HrSample } from '../strain';
import {
  isAvailable, ensureInitialized, getGrantedRecordTypes,
  readHrv, readSleep, readRestingHr, readHeartRate, TimeRange,
} from './health-connect';

export interface HealthConnectSyncResult {
  importedDailyLogs: number;
  strainDays: number;
  skipped: number;
  ranAt: string;
}

const INITIAL_BACKFILL_DAYS = 30;

/** Debounce: skip sync if it ran within this many milliseconds. */
const SYNC_DEBOUNCE_MS = 60_000;
let lastSyncRanAt = 0;

const empty = (): HealthConnectSyncResult => ({
  importedDailyLogs: 0, strainDays: 0, skipped: 0, ranAt: new Date().toISOString(),
});

/**
 * Run a Health Connect sync. Returns a summary; never throws for the
 * unavailable / denied case (returns zeros). Caller additionally gates on
 * Platform + Settings.healthConnectEnabled.
 */
export async function syncHealthConnect(force = false): Promise<HealthConnectSyncResult> {
  if (Platform.OS !== 'android') return empty();

  // Debounce: skip if we ran very recently (rapid foreground/background cycles).
  const now = Date.now();
  if (!force && now - lastSyncRanAt < SYNC_DEBOUNCE_MS) return empty();
  lastSyncRanAt = now;

  if (!(await isAvailable())) return empty();
  if (!(await ensureInitialized())) return empty();

  const granted = await getGrantedRecordTypes();
  if (granted.length === 0) return empty();

  const settings = await getSettings();
  const state = await getHealthConnectSyncState();

  const nowMs = now;
  const startMs = state.lastSyncedAt > 0
    ? state.lastSyncedAt
    : nowMs - INITIAL_BACKFILL_DAYS * 86_400_000;
  const range: TimeRange = {
    startISO: new Date(startMs).toISOString(),
    endISO: new Date(nowMs).toISOString(),
  };

  // Full-day read for today so strain is always computed from midnight to now.
  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);
  const todayRange: TimeRange = {
    startISO: todayStart.toISOString(),
    endISO: new Date(nowMs).toISOString(),
  };

  const seen = new Set(state.syncedRecordIds);
  let importedDailyLogs = 0;
  let skipped = 0;
  let newLastSyncedAt = state.lastSyncedAt;
  const newIds: string[] = [];

  const bumpHWM = (iso?: string) => {
    if (!iso) return;
    const t = Date.parse(iso);
    if (!isNaN(t) && t > newLastSyncedAt) newLastSyncedAt = t;
  };

  // Read biometrics + heart rate (delta window). Today's HR is re-read separately below.
  const [heartRates, hrvRecords, sleepRecords, restingRecords, todayHr] = await Promise.all([
    readHeartRate(range), readHrv(range), readSleep(range), readRestingHr(range),
    readHeartRate(todayRange),
  ]);

  // --- HRV → DailyLog.hrv ---
  for (const rec of hrvRecords) {
    const id: string | undefined = rec?.metadata?.id;
    if (id && seen.has(id)) { skipped += 1; continue; }
    const ms = numberish(rec?.heartRateVariabilityMillis);
    const when = rec?.time ?? rec?.startTime;
    if (ms != null && when) {
      await upsertDailyLog({ date: toDateString(new Date(when)), hrv: Math.round(ms) });
      importedDailyLogs += 1;
    }
    if (id) { seen.add(id); newIds.push(id); }
    bumpHWM(when);
  }

  // --- Resting HR → DailyLog.restingHr ---
  for (const rec of restingRecords) {
    const id: string | undefined = rec?.metadata?.id;
    if (id && seen.has(id)) { skipped += 1; continue; }
    const bpm = numberish(rec?.beatsPerMinute);
    const when = rec?.time ?? rec?.startTime;
    if (bpm != null && when) {
      await upsertDailyLog({ date: toDateString(new Date(when)), restingHr: Math.round(bpm) });
      importedDailyLogs += 1;
    }
    if (id) { seen.add(id); newIds.push(id); }
    bumpHWM(when);
  }

  // --- Sleep → DailyLog.sleepHours (+ derived sleepQuality from stages) ---
  for (const rec of sleepRecords) {
    const id: string | undefined = rec?.metadata?.id;
    if (id && seen.has(id)) { skipped += 1; continue; }
    const start = rec?.startTime ? Date.parse(rec.startTime) : NaN;
    const end = rec?.endTime ? Date.parse(rec.endTime) : NaN;
    if (!isNaN(start) && !isNaN(end) && end > start) {
      const sessionMs = end - start;
      const asleepMs = computeAsleepMs(rec.stages);
      const hours = +((asleepMs > 0 ? asleepMs : sessionMs) / 3_600_000).toFixed(2);
      const quality = deriveSleepQuality(rec.stages, sessionMs);
      await upsertDailyLog({
        date: toDateString(new Date(end)),
        sleepHours: hours,
        ...(quality != null ? { sleepQuality: quality } : {}),
      });
      importedDailyLogs += 1;
    }
    if (id) { seen.add(id); newIds.push(id); }
    bumpHWM(rec?.startTime);
  }

  await saveHealthConnectSyncState({
    syncedRecordIds: [...state.syncedRecordIds, ...newIds],
    lastSyncedAt: newLastSyncedAt,
  });

  // --- Daily STRAIN — reuse fetched HR samples; today always uses full-day read ---
  const strainDays = await computeAndStoreStrain(heartRates, todayHr, settings);

  return { importedDailyLogs, strainDays, skipped, ranAt: new Date().toISOString() };
}

/**
 * Recompute strain for the last `daysBack` days from a fresh Health Connect
 * heart-rate read. Rewrites every stored StrainDay in the window with the
 * current formula. Use this to fix values stored before a calibration change.
 */
export async function recomputeStrain(daysBack = 30): Promise<number> {
  if (Platform.OS !== 'android') return 0;
  if (!(await isAvailable())) return 0;
  if (!(await ensureInitialized())) return 0;

  const nowMs = Date.now();
  const startMs = nowMs - daysBack * 86_400_000;
  const range: TimeRange = {
    startISO: new Date(startMs).toISOString(),
    endISO: new Date(nowMs).toISOString(),
  };
  const settings = await getSettings();
  const heartRates = await readHeartRate(range);
  return computeAndStoreStrain(heartRates, heartRates, settings);
}

/**
 * Flatten HC HeartRate records → samples grouped by local date → strain/day.
 * `deltHr` is the normal sync window; `todayHr` is a fresh full-day read for
 * today (avoids the "second sync overwrites today with a partial value" bug).
 * When both arrays are the same (recompute path), all dates are treated as full.
 */
async function computeAndStoreStrain(
  deltaHr: any[],
  todayHr: any[],
  settings: Settings,
): Promise<number> {
  const maxHr = settings.maxHeartRate ?? DEFAULT_SETTINGS.maxHeartRate!;
  const restingHr = settings.restingHeartRate ?? DEFAULT_SETTINGS.restingHeartRate!;
  const todayStr = toDateString(new Date());

  const byDate = new Map<string, HrSample[]>();

  function addSamples(records: any[]) {
    for (const rec of records) {
      const samples = Array.isArray(rec?.samples) ? rec.samples : [];
      for (const s of samples) {
        const t = s?.time ? Date.parse(s.time) : NaN;
        const bpm = numberish(s?.beatsPerMinute);
        if (isNaN(t) || bpm == null || bpm <= 0) continue;
        const date = toDateString(new Date(t));
        const arr = byDate.get(date);
        if (arr) arr.push({ t, bpm });
        else byDate.set(date, [{ t, bpm }]);
      }
    }
  }

  // Build from delta window (all dates), then overwrite today with the full-day read.
  addSamples(deltaHr);
  byDate.delete(todayStr);
  // Temporarily re-add today from the full-day read.
  addSamples(todayHr.map((r: any) => {
    // Filter samples to today only in case todayHr covers a wider window.
    if (!Array.isArray(r?.samples)) return r;
    return {
      ...r,
      samples: r.samples.filter((s: any) => {
        const t = s?.time ? Date.parse(s.time) : NaN;
        return !isNaN(t) && toDateString(new Date(t)) === todayStr;
      }),
    };
  }));

  let written = 0;
  for (const [date, samples] of byDate) {
    if (samples.length < 2) continue;
    const strain = computeDailyStrain(samples, maxHr, restingHr);
    if (strain > 0) {
      const hr = summarizeHr(samples);
      await upsertStrainDay(
        date,
        strain,
        hr ? { avgHr: hr.avgHr, maxHr: hr.maxHr, minHr: hr.minHr, hrSampleCount: hr.count } : undefined,
      );
      written += 1;
    }
  }
  return written;
}

// --- Helpers ---------------------------------------------------------------

function numberish(v: any): number | null {
  if (typeof v === 'number' && isFinite(v)) return v;
  if (v && typeof v === 'object') {
    if (typeof v.inMilliseconds === 'number') return v.inMilliseconds;
    if (typeof v.value === 'number') return v.value;
  }
  return null;
}

/**
 * Sum actual asleep stage durations. Awake (1, 7) and out-of-bed (3) excluded.
 * Returns 0 when no stage data (caller falls back to session duration).
 */
function computeAsleepMs(stages: any): number {
  if (!Array.isArray(stages) || stages.length === 0) return 0;
  let asleepMs = 0;
  for (const s of stages) {
    const a = s?.startTime ? Date.parse(s.startTime) : NaN;
    const b = s?.endTime ? Date.parse(s.endTime) : NaN;
    if (isNaN(a) || isNaN(b) || b <= a) continue;
    const stage = Math.round(numberish(s?.stage) ?? -1);
    if (stage === 2 || stage === 4 || stage === 5 || stage === 6) asleepMs += (b - a);
  }
  return asleepMs;
}

/**
 * Derive 0-100 sleep quality from HC sleep stages (deep+REM share + efficiency).
 * Returns undefined when no stage data exists.
 */
function deriveSleepQuality(stages: any, sessionMs: number): number | undefined {
  if (!Array.isArray(stages) || stages.length === 0 || sessionMs <= 0) return undefined;
  let asleepMs = 0;
  let restorativeMs = 0;
  for (const s of stages) {
    const a = s?.startTime ? Date.parse(s.startTime) : NaN;
    const b = s?.endTime ? Date.parse(s.endTime) : NaN;
    if (isNaN(a) || isNaN(b) || b <= a) continue;
    const dur = b - a;
    const stage = Math.round(numberish(s?.stage) ?? -1);
    if (stage === 2 || stage === 4 || stage === 5 || stage === 6) asleepMs += dur;
    if (stage === 5 || stage === 6) restorativeMs += dur;
  }
  if (asleepMs <= 0) return undefined;
  const efficiency = Math.min(1, asleepMs / sessionMs);
  const restorativePct = restorativeMs / asleepMs;
  const restorativeScore = Math.max(0, Math.min(100, (restorativePct / 0.45) * 100));
  const efficiencyScore = Math.max(0, Math.min(100, efficiency * 100));
  return Math.max(1, Math.min(100, Math.round(0.6 * restorativeScore + 0.4 * efficiencyScore)));
}
