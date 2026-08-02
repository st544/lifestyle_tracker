/**
 * intervals.icu → app sync runner. The app's ONLY automatic data source
 * (Strava and Health Connect have both been removed). Two jobs per run:
 *
 *  1. **Activities → Sessions** — RPE from HR (zone-aware when intervals.icu
 *     carries time-in-zone; see rpe.ts), pace-based run subtypes, hiking
 *     difficulty auto-classification, loadScore at import. Type/name mapping
 *     lives in `./activity-map`.
 *
 *     REPLACE-ON-SYNC dedup (not skip-on-dup): each imported activity carries
 *     a stable `externalId` (`intervals.icu:<id>`) and an `importSig` snapshot.
 *       - Prior import of the SAME activity (externalId match): if the user
 *         edited it (importSig no longer matches) → leave it untouched. If
 *         unmodified → refresh only when intervals.icu's own data changed.
 *       - A similar existing session (same date + type) that is a manual
 *         entry, a PLANNED session, or a Strava/legacy import → REPLACE it, so
 *         a planned run you logged for projected load becomes the real Garmin
 *         run once it syncs.
 *       - Otherwise → add as a new session.
 *     Permanently-deleted activities (ignore list) are never re-imported.
 *
 *  2. **Wellness → DailyLogs** — intervals.icu's Garmin-sourced HRV, resting
 *     HR, sleep hours, and sleep quality are GROUND TRUTH: every field
 *     intervals.icu has a value for OVERWRITES whatever is already logged
 *     for that day. A field intervals.icu doesn't have is left alone.
 *
 * BACKFILL: on the very first sync (`lastSyncedAt === 0`) — or once, for
 * users who synced before the full-backfill behavior shipped
 * (`Settings.intervalsIcuBackfilledFull` false/unset) — both activities and
 * wellness are fetched from the beginning of intervals.icu history.
 *
 * THROTTLE: automatic (app-focus) runs are throttled to at most once per
 * AUTO_SYNC_INTERVAL_MS (persisted in the sync state, so an app restart
 * doesn't immediately re-sync). A manual "Sync now" passes force=true and
 * ignores the throttle. No-ops silently when unconfigured; throws on
 * network/auth errors for the caller to console.warn.
 */

import { Session, Settings, DEFAULT_SETTINGS, HikingDifficulty, SessionStatus } from '../types';
import {
  addSession, getDailyLogs, getIgnoredFingerprints, getIntervalsIcuSyncState, getSessions,
  getSettings, replaceSession, saveIntervalsIcuSyncState, saveSettings, sessionFingerprint,
  updateSession, upsertDailyLog,
} from '../storage';
import { toDateString } from '../dates';
import { calculateLoadScore, classifyHikingDifficulty } from '../load';
import {
  estimateRpe, estimateRpeForBjj, estimateRpeFromZones, inferBjjSubtype,
  inferRunSubtype, inferRunSubtypeFromStats,
} from '../rpe';
import {
  IcuActivity, IcuWellness, fetchActivities, fetchWellness,
} from './intervals-icu';
import {
  defaultIntensityForType, importSignature, mapActivityTypeString, parseLocalDate, parseLocalTime,
} from './activity-map';

export interface IntervalsIcuSyncResult {
  importedSessions: number;
  /** Days whose DailyLog gained at least one field from wellness data. */
  importedWellness: number;
  skipped: number;
  errored: number;
  ranAt: string;
}

const EMPTY: Omit<IntervalsIcuSyncResult, 'ranAt'> = {
  importedSessions: 0, importedWellness: 0, skipped: 0, errored: 0,
};

/** Every sync re-scans this many days back so a locally-deleted activity re-imports. */
const REFRESH_WINDOW_DAYS = 45;
/** Wellness re-scan window (steady-state, post-backfill) — HRV/sleep can land on intervals.icu hours late. */
const WELLNESS_WINDOW_DAYS = 14;
/** Far-past date used for the one-time full-history backfill (older than intervals.icu itself). */
const EPOCH_DATE = '2010-01-01';
/**
 * Minimum gap between AUTOMATIC (app-focus) syncs. intervals.icu lands Garmin
 * data ~5 min after a watch sync, so checking every 15 min is plenty and keeps
 * API use low; a manual "Sync now" (force) ignores this.
 */
const AUTO_SYNC_INTERVAL_MS = 15 * 60_000;

/**
 * Run an intervals.icu sync (activities + wellness). No-ops when disabled/
 * unconfigured, or (for automatic runs) when the last auto-sync was under
 * AUTO_SYNC_INTERVAL_MS ago. force=true (Settings "Sync now") bypasses the
 * throttle.
 */
export async function syncIntervalsIcu(force = false): Promise<IntervalsIcuSyncResult> {
  const settings = await getSettings();
  if (!settings.intervalsIcuEnabled || !settings.intervalsIcuApiKey) {
    return { ...EMPTY, ranAt: new Date().toISOString() };
  }
  const now = Date.now();
  const syncState = await getIntervalsIcuSyncState();
  if (!force && now - (syncState.lastAutoSyncAt ?? 0) < AUTO_SYNC_INTERVAL_MS) {
    return { ...EMPTY, ranAt: new Date().toISOString() };
  }

  const apiKey = settings.intervalsIcuApiKey;
  const today = new Date();
  // +1 day: intervals.icu's `newest` bound is unconfirmed inclusive/exclusive
  // behavior — erring wide costs nothing (dedup handles any overlap) and
  // guarantees today's own activity is never excluded by a boundary quirk.
  const newest = toDateString(new Date(today.getTime() + 86_400_000));

  // --- 1. Activities → Sessions -------------------------------------------
  const needsFullBackfill = syncState.lastSyncedAt === 0 || !settings.intervalsIcuBackfilledFull;
  const nowSec = Math.floor(now / 1000);
  const oldest = needsFullBackfill
    ? EPOCH_DATE
    : toDateString(new Date(Math.min(syncState.lastSyncedAt, nowSec - REFRESH_WINDOW_DAYS * 86400) * 1000));

  const activities = await fetchActivities(apiKey, oldest, newest);

  const existing = await getSessions();
  const ignored = await getIgnoredFingerprints();

  // Index prior intervals.icu imports by their stable externalId, and index
  // everything ELSE (manual entries, planned sessions, Strava-era imports,
  // and legacy imports predating externalId) by date+type as "replaceable".
  const keyOf = (date: string, type: string) => `${date}|${type}`;
  const byExternalId = new Map<string, Session>();
  const replaceableByKey = new Map<string, Session[]>();
  for (const s of existing) {
    if (s.externalId) {
      byExternalId.set(s.externalId, s);
    } else {
      const k = keyOf(s.date, s.type);
      const arr = replaceableByKey.get(k);
      if (arr) arr.push(s); else replaceableByKey.set(k, [s]);
    }
  }

  let importedSessions = 0;   // brand-new sessions
  let replaced = 0;           // overwrote a manual/planned/Strava/legacy session
  let refreshed = 0;          // re-applied an unmodified prior import (data changed)
  let protectedEdits = 0;     // left a user-edited import untouched
  let hrBackfilled = 0;       // user-edited import that gained missing HR data
  let unchanged = 0;          // prior import, nothing changed → no write
  let skipped = 0;            // permanently-deleted (ignore list)
  let errored = 0;
  let unmapped = 0;
  let missingDuration = 0;
  let newLastSyncedAt = syncState.lastSyncedAt;
  const unmappedSamples: string[] = [];

  for (const act of activities) {
    try {
      // Advance the high-water-mark for EVERY fetched activity, mapped or
      // not — otherwise a stretch of unmapped-only activities (e.g. Rides)
      // leaves lastSyncedAt behind and every sync re-fetches deep history.
      if (act.start_date_local) {
        const startUnix = Math.floor(parseLocalDate(act.start_date_local).getTime() / 1000);
        if (startUnix > newLastSyncedAt) newLastSyncedAt = startUnix;
      }

      const session = activityToSession(act, settings);
      if (!session) {
        if (act.start_date_local && !(hasDuration(act))) {
          missingDuration += 1;
        } else {
          unmapped += 1;
          // Capture the actual type/name so a genuinely-unmapped activity is
          // debuggable from the Metro log (the label may not match the rules).
          if (unmappedSamples.length < 8) {
            unmappedSamples.push(`${act.type ?? '?'}/${(act.name ?? '?').slice(0, 40)}`);
          }
        }
        continue;
      }

      // Permanently-deleted (Delete Permanently) → never re-import.
      if (ignored.has(sessionFingerprint(session))) { skipped += 1; continue; }

      // 1. A prior import of THIS exact activity (by externalId)?
      const prior = session.externalId ? byExternalId.get(session.externalId) : undefined;
      if (prior) {
        // "Modified?" must tolerate signature-FORMAT growth: an import stored
        // under an older, shorter field list recomputes to `<old sig>|<new
        // empty fields>` — that's format drift, not a user edit. Prefix-match
        // covers it (fields are only ever appended).
        const recomputed = importSignature(prior);
        const sigIntact = recomputed === prior.importSig
          || (prior.importSig != null && recomputed.startsWith(prior.importSig + '|'));
        const wasModified = prior.importSig == null || !sigIntact;
        if (wasModified) {
          // The user edited this import, so its editable fields are off limits.
          // But avgHr/maxHr/hrZoneTimes are READ-ONLY measurements the user
          // cannot have changed, and without them the session scores on the
          // manual RPE path instead of the HR one. Back-fill just those (which
          // re-derives loadScore) and leave everything else exactly as edited.
          // Without this, any import the user ever touched — most runs — stays
          // permanently HR-less.
          const hrPatch = hrBackfillPatch(prior, session);
          if (hrPatch) {
            await updateSession(prior.id, hrPatch);
            hrBackfilled += 1;
          } else {
            protectedEdits += 1;                      // leave the user's edits alone
          }
        } else if (session.importSig === prior.importSig) {
          unchanged += 1;                             // nothing changed on either side
        } else {
          const r = await replaceSession(prior.id, session);  // intervals.icu data changed → refresh
          if (r) { byExternalId.set(r.externalId!, r); refreshed += 1; }
        }
        continue;
      }

      // 2. A similar existing session (same date + type) that is a manual
      //    entry, a PLANNED session, or a Strava/legacy import → REPLACE it,
      //    so a planned run (logged for projected load) becomes the real run.
      const bucket = replaceableByKey.get(keyOf(session.date, session.type));
      if (bucket && bucket.length > 0) {
        // Prefer the closest by duration; consume it so a second same-day
        // import of the same type replaces a different one.
        let bestI = 0;
        let bestDelta = Infinity;
        for (let i = 0; i < bucket.length; i++) {
          const d = Math.abs(bucket[i].durationMinutes - session.durationMinutes);
          if (d < bestDelta) { bestDelta = d; bestI = i; }
        }
        const target = bucket.splice(bestI, 1)[0];
        const r = await replaceSession(target.id, session);
        if (r) { byExternalId.set(r.externalId!, r); replaced += 1; }
        continue;
      }

      // 3. Nothing similar → add as a new session.
      await addSession(session);
      importedSessions += 1;
    } catch {
      errored += 1;
    }
  }

  await saveIntervalsIcuSyncState({ lastSyncedAt: newLastSyncedAt, lastAutoSyncAt: now });
  if (needsFullBackfill) {
    await saveSettings({ ...(await getSettings()), intervalsIcuBackfilledFull: true });
  }

  console.warn(
    `intervals.icu sync: fetched ${activities.length}, new ${importedSessions}, ` +
    `replaced ${replaced}, refreshed ${refreshed}, protected ${protectedEdits}, ` +
    `hr-backfilled ${hrBackfilled}, ` +
    `unchanged ${unchanged}, deleted-skip ${skipped}, unmapped ${unmapped}, ` +
    `no-duration ${missingDuration}, errored ${errored}` +
    (needsFullBackfill ? ' (full history backfill)' : '') +
    (unmappedSamples.length ? ` — unmapped: ${unmappedSamples.join(', ')}` : ''),
  );

  // --- 2. Wellness → DailyLogs --------------------------------------------
  let importedWellness = 0;
  try {
    const wellnessOldest = needsFullBackfill
      ? EPOCH_DATE
      : toDateString(new Date(now - WELLNESS_WINDOW_DAYS * 86400_000));
    const wellness = await fetchWellness(apiKey, wellnessOldest, newest);
    const logs = await getDailyLogs();
    const logByDate = new Map(logs.map((l) => [l.date, l]));

    for (const w of wellness) {
      try {
        const patch = wellnessToLogPatch(w, logByDate.get(w.id));
        if (!patch) continue;
        const updated = await upsertDailyLog(patch);
        logByDate.set(updated.date, updated);
        importedWellness += 1;
      } catch {
        errored += 1;
      }
    }
  } catch {
    // Wellness is best-effort on top of activities — a failure here (e.g.
    // the endpoint shape changing) shouldn't fail the whole sync.
    errored += 1;
  }

  // Report new + replaced + refreshed as the "activities brought in / updated"
  // count the toast shows — a planned run turning into the real import counts.
  return {
    importedSessions: importedSessions + replaced + refreshed,
    importedWellness,
    skipped,
    errored,
    ranAt: new Date().toISOString(),
  };
}

// --- HR back-fill for user-edited imports ----------------------------------

const sameZones = (a?: number[], b?: number[]): boolean =>
  (a?.join(',') ?? '') === (b?.join(',') ?? '');

/**
 * The read-only HR measurements an already-edited import is missing (or has
 * stale), or null when it's already up to date.
 *
 * These three fields can't be edited in the app, so copying them onto a
 * protected session can't clobber user intent — but they DO change its load
 * score, because Run/BJJ read the zone distribution. Returning null when
 * nothing differs keeps the sync from re-writing (and churning `updatedAt` on)
 * the same sessions forever.
 */
function hrBackfillPatch(
  prior: Session,
  incoming: Omit<Session, 'id' | 'createdAt' | 'updatedAt'>,
): Partial<Session> | null {
  const patch: Partial<Session> = {};
  if (incoming.avgHr != null && incoming.avgHr !== prior.avgHr) patch.avgHr = incoming.avgHr;
  if (incoming.maxHr != null && incoming.maxHr !== prior.maxHr) patch.maxHr = incoming.maxHr;
  if (incoming.hrZoneTimes?.length && !sameZones(incoming.hrZoneTimes, prior.hrZoneTimes)) {
    patch.hrZoneTimes = incoming.hrZoneTimes;
  }
  if (incoming.hrZoneBounds?.length && !sameZones(incoming.hrZoneBounds, prior.hrZoneBounds)) {
    patch.hrZoneBounds = incoming.hrZoneBounds;
  }
  return Object.keys(patch).length > 0 ? patch : null;
}

// --- Wellness → DailyLog patch ---------------------------------------------

const has = (v: number | null | undefined): v is number => typeof v === 'number' && v > 0;

/**
 * Build the DailyLog patch for one wellness day, or null when there's
 * nothing to write. intervals.icu's Garmin-sourced values are ground truth:
 * every field it has OVERWRITES the existing log, unconditionally.
 */
type WellnessPatchFields = {
  hrv: number; restingHr: number; sleepHours: number; sleepQuality: number;
  vo2max: number; spo2: number; steps: number; bodyBattery: number;
};

function wellnessToLogPatch(
  w: IcuWellness,
  existing: Partial<WellnessPatchFields> | undefined,
): ({ date: string } & Partial<WellnessPatchFields>) | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(w.id ?? '')) return null;

  const patch: { date: string } & Partial<WellnessPatchFields> = { date: w.id };

  if (has(w.hrv)) patch.hrv = Math.round(w.hrv * 10) / 10;
  if (has(w.restingHR)) patch.restingHr = Math.round(w.restingHR);
  if (has(w.sleepSecs)) patch.sleepHours = Math.round((w.sleepSecs / 3600) * 10) / 10;
  if (has(w.sleepScore)) patch.sleepQuality = Math.round(Math.min(100, Math.max(1, w.sleepScore)));
  if (has(w.vo2max)) patch.vo2max = Math.round(w.vo2max * 10) / 10;
  if (has(w.spO2)) patch.spo2 = Math.round(Math.min(100, Math.max(50, w.spO2)));
  if (has(w.steps)) patch.steps = Math.round(w.steps);
  if (has(w.bodyBattery)) patch.bodyBattery = Math.round(Math.min(100, Math.max(0, w.bodyBattery)));

  // No-op guard: skip the upsert unless at least one field intervals.icu
  // HAS differs from what's logged. Only patch-present fields count — a
  // field intervals.icu lacks is left alone, and its local value must not
  // register as a "difference" (that would re-upsert the same day on every
  // sync, churning updatedAt and mis-ranking the phone in the LWW cloud
  // merge). Also returns null when the patch carries no fields at all.
  const FIELDS = ['hrv', 'restingHr', 'sleepHours', 'sleepQuality', 'vo2max', 'spo2', 'steps', 'bodyBattery'] as const;
  const changed = FIELDS.some((k) => patch[k] !== undefined && patch[k] !== existing?.[k]);
  return changed ? patch : null;
}

// --- Activity → Session mapping --------------------------------------------

function hasDuration(act: IcuActivity): boolean {
  return has(act.moving_time) || has(act.elapsed_time);
}

/**
 * Map an intervals.icu activity to a Session payload. Returns null for
 * unmapped types (Ride/Swim/Walk…) or records missing start/duration.
 */
function activityToSession(
  act: IcuActivity,
  settings: Settings,
): Omit<Session, 'id' | 'createdAt' | 'updatedAt'> | null {
  if (!act.start_date_local) return null;
  const movingSec = has(act.moving_time) ? act.moving_time : act.elapsed_time;
  if (!has(movingSec)) return null;

  const type = mapActivityTypeString(act.type ?? '', act.name);
  if (!type) return null;

  // SECONDS, not whole minutes. `Math.round(movingSec / 60)` turned a 43:38 run
  // into a flat 44:00 — and `durationMinutes` has carried fractional minutes for
  // the h:m:s wheel all along (see `splitDuration`), so the precision was being
  // thrown away for nothing. Whole seconds keep the value exactly recoverable:
  // 2618 s → 43.6333… → splitDuration → 43m 38s.
  //
  // `durationMinutes` is part of `importSignature`, so on the next sync every
  // untouched prior import recomputes to a different signature and takes the
  // refresh path — the rounded durations already stored correct themselves.
  const durationMinutes = Math.max(1, Math.round(movingSec)) / 60;
  const maxHr = settings.maxHeartRate ?? DEFAULT_SETTINGS.maxHeartRate!;
  // Prefer time-in-HR-zone (captures zone-5 bursts an average-HR estimate
  // misses); fall back to avg/max HR, then to a type default. BJJ gets its own
  // estimator — most of a class is Z1 drilling, so the generic time-weighted
  // read understates every session (see estimateRpeForBjj).
  const rpe =
    (type === 'BJJ'
      ? estimateRpeForBjj({
          zoneTimesSec: act.icu_hr_zone_times,
          maxHeartRateInActivity: act.max_heartrate ?? undefined,
          userMaxHeartRate: maxHr,
        })
      : estimateRpeFromZones(act.icu_hr_zone_times)) ??
    estimateRpe({
      durationMinutes,
      averageHeartRate: act.average_heartrate ?? undefined,
      maxHeartRateInActivity: act.max_heartrate ?? undefined,
      userMaxHeartRate: maxHr,
    });
  const intensity = rpe ?? defaultIntensityForType(type);

  const miles = (type === 'Run' || type === 'Hiking') && has(act.distance)
    ? +(act.distance / 1609.344).toFixed(2)
    : undefined;

  let subtype: string | undefined;
  // BJJ: label the session from its zone mix (technique / normal / hard
  // sparring). Descriptive only — imported BJJ holds its load multiplier
  // flat so this can't double-count the HR intensity it came from.
  if (type === 'BJJ') {
    subtype = inferBjjSubtype(act.icu_hr_zone_times);
  }
  if (type === 'Run') {
    subtype = inferRunSubtypeFromStats({
      miles,
      durationMinutes, // exact to the second now, so pace bands stay exact
      elevationGainFeet: has(act.total_elevation_gain) ? act.total_elevation_gain * 3.28084 : undefined,
      sportType: act.type,
      averageHeartRate: act.average_heartrate ?? undefined,
      userMaxHeartRate: maxHr,
    }) ?? inferRunSubtype({
      durationMinutes,
      averageHeartRate: act.average_heartrate ?? undefined,
      maxHeartRateInActivity: act.max_heartrate ?? undefined,
      userMaxHeartRate: maxHr,
    });
  }

  const date = toDateString(parseLocalDate(act.start_date_local));
  const startTime = parseLocalTime(act.start_date_local);
  const activeCalories = has(act.calories) ? Math.round(act.calories) : undefined;

  let elevationGainFeet: number | undefined;
  let hikingDifficulty: HikingDifficulty | undefined;
  if (type === 'Hiking') {
    if (has(act.total_elevation_gain)) {
      elevationGainFeet = Math.round(act.total_elevation_gain * 3.28084);
    }
    hikingDifficulty = classifyHikingDifficulty(elevationGainFeet, miles) ?? 'Moderate';
  }

  const status: SessionStatus = 'Completed';
  const notes = act.name?.trim() ? `intervals.icu: ${act.name.trim()}` : 'Imported from intervals.icu';

  // HR data (drives the v6 zone-continuous load + the session HR card).
  const avgHr = has(act.average_heartrate) ? Math.round(act.average_heartrate) : undefined;
  const maxHrAct = has(act.max_heartrate) ? Math.round(act.max_heartrate) : undefined;
  const hrZoneTimes = Array.isArray(act.icu_hr_zone_times) && act.icu_hr_zone_times.some((t) => typeof t === 'number' && t > 0)
    ? act.icu_hr_zone_times.map((t) => (typeof t === 'number' && t > 0 ? Math.round(t) : 0))
    : undefined;

  // The zone BOUNDARIES intervals.icu used for this athlete, so the HR card can
  // print real bpm bands instead of guessing them from max HR. Friel's 7-zone
  // model; `displayHrZones` folds the top three (Z5a/b/c) back into one Z5.
  const hrZoneBounds = Array.isArray(act.icu_hr_zones)
    && act.icu_hr_zones.length >= 5
    && act.icu_hr_zones.every((b) => typeof b === 'number' && b > 0)
    ? act.icu_hr_zones.map((b) => Math.round(b))
    : undefined;

  const loadScore = calculateLoadScore(
    {
      type, subtype, durationMinutes, intensity, activeCalories,
      hikingDifficulty, miles, elevationGainFeet, hrZoneTimes,
    },
    settings.bodyWeightKg,
  );

  const base: Omit<Session, 'id' | 'createdAt' | 'updatedAt'> = {
    date,
    startTime,
    durationMinutes,
    type,
    subtype,
    intensity,
    status,
    miles,
    activeCalories,
    elevationGainFeet,
    hikingDifficulty,
    avgHr,
    maxHr: maxHrAct,
    hrZoneTimes,
    hrZoneBounds,
    notes,
    loadScore,
    source: 'intervals.icu',
    externalId: `intervals.icu:${act.id}`,
  };
  // Snapshot the content so a later sync can tell whether the user edited it.
  return { ...base, importSig: importSignature(base) };
}
