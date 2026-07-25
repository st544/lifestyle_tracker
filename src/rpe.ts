/**
 * RPE estimator from training duration + heart-rate signal.
 *
 * Inputs are the fields Strava (and most watches) actually expose on the
 * activity summary: total moving time, average HR, max HR observed in the
 * activity, and the user's personal max HR setting.
 *
 * The model:
 *   1. Compute intensity as % of personal max HR (clamped 0.4-1.0).
 *   2. Map %HRmax to a base RPE band per standard exercise physiology zones:
 *        <50% → RPE 2  (recovery)
 *        <60% → RPE 3  (very light)
 *        <70% → RPE 5  (light/moderate, "Zone 2")
 *        <80% → RPE 7  (aerobic threshold / tempo)
 *        <85% → RPE 8  (lactate threshold)
 *        <90% → RPE 9  (VO2max)
 *        ≥90% → RPE 10 (anaerobic / max effort)
 *   3. Apply a duration modifier — a 90-minute Zone 2 run feels harder than
 *      a 20-minute Zone 2 walk, even at the same %HRmax:
 *        ≥ 90 min  → +1
 *        ≥ 60 min  → +0.5
 *        < 20 min  → -0.5
 *   4. If max HR seen in the activity is very near user-max (≥ 95%), bias up
 *      by +0.5 — there was at least one hard effort even if average was low.
 *   5. Clamp to [1, 10] and round.
 *
 * Missing HR data → fall back to a reasonable default per known type (called
 * by the sync layer, not this function — `estimateRpe` returns `undefined` if
 * HR isn't usable so the caller can decide).
 */

import { clamp } from './num';

/**
 * Sanitize an `icu_hr_zone_times` array into usable seconds-per-zone.
 *
 * Every consumer of zone data needs the same three things — reject arrays too
 * short to describe a distribution, coerce junk entries to 0, and reject an
 * all-zero total — so they share one implementation rather than three copies
 * that could drift on what counts as "usable".
 *
 * Returns undefined when there's nothing to read; callers fall back to their
 * non-HR path.
 */
export function normalizeZoneTimes(
  zoneTimesSec: number[] | undefined | null,
): { seconds: number[]; total: number } | undefined {
  if (!Array.isArray(zoneTimesSec) || zoneTimesSec.length < 2) return undefined;
  const seconds = zoneTimesSec.map((t) => (typeof t === 'number' && t > 0 ? t : 0));
  const total = seconds.reduce((a, b) => a + b, 0);
  return total > 0 ? { seconds, total } : undefined;
}

export interface RpeInputs {
  durationMinutes: number;
  averageHeartRate?: number;
  maxHeartRateInActivity?: number;
  userMaxHeartRate: number;     // settings.maxHeartRate, default 190
}

export function estimateRpe(input: RpeInputs): number | undefined {
  const { durationMinutes, averageHeartRate, maxHeartRateInActivity, userMaxHeartRate } = input;
  if (!averageHeartRate || averageHeartRate < 50) return undefined;
  if (!userMaxHeartRate || userMaxHeartRate < 120) return undefined;

  const pctMax = clamp(averageHeartRate / userMaxHeartRate, 0.4, 1.0);

  const intensityRpe =
    pctMax < 0.50 ? 2 :
    pctMax < 0.60 ? 3 :
    pctMax < 0.70 ? 5 :
    pctMax < 0.80 ? 7 :
    pctMax < 0.85 ? 8 :
    pctMax < 0.90 ? 9 :
    10;

  const durationMod =
    durationMinutes >= 90 ? 1.0 :
    durationMinutes >= 60 ? 0.5 :
    durationMinutes < 20 ? -0.5 :
    0;

  // Peak-effort bias
  let peakBias = 0;
  if (maxHeartRateInActivity && userMaxHeartRate) {
    const peakPct = maxHeartRateInActivity / userMaxHeartRate;
    if (peakPct >= 0.95) peakBias = 0.5;
  }

  const raw = intensityRpe + durationMod + peakBias;
  return Math.max(1, Math.min(10, Math.round(raw)));
}

/**
 * Heuristic Run subtype from intensity + duration. Used when a Strava
 * `Run` activity comes in and we need to fill `subtype`.
 */
export function inferRunSubtype(
  input: RpeInputs,
): 'Zone 2' | 'Tempo' | 'Intervals' | 'Long Run' {
  const { durationMinutes, averageHeartRate, maxHeartRateInActivity, userMaxHeartRate } = input;
  if (durationMinutes >= 75) return 'Long Run';
  if (!averageHeartRate || !userMaxHeartRate) return 'Zone 2';
  const pctAvg = averageHeartRate / userMaxHeartRate;
  const pctPeak = maxHeartRateInActivity ? maxHeartRateInActivity / userMaxHeartRate : pctAvg;
  if (pctAvg < 0.72) return 'Zone 2';
  if (pctPeak >= 0.90 && pctAvg < 0.85) return 'Intervals';
  return 'Tempo';
}

/**
 * Pace/elevation/distance-based Run subtype inference — shared by every
 * activity-import source (Strava historically, intervals.icu now). Pure and
 * source-agnostic: pass the summary stats, get a subtype back. Returns
 * `undefined` when there's no pace signal (no distance or no duration) so the
 * caller can fall back to the HR-based `inferRunSubtype` above.
 *
 * Order matters and mirrors the original Strava logic: trail type first, then
 * distance (≥11 mi → long easy), then climb density (≥150 ft/mi → hilly),
 * then pace bands (≤6:30/mi race · ≤7:30 intervals · ≤8:30 tempo · else easy).
 */
export function inferRunSubtypeFromStats(input: {
  miles?: number;
  durationMinutes: number;
  elevationGainFeet?: number;
  /** Source's raw activity-type string, e.g. "TrailRun" — checked case-insensitively. */
  sportType?: string;
  /** Average HR for the run, when the watch recorded it. */
  averageHeartRate?: number;
  /** The athlete's max HR (Settings). */
  userMaxHeartRate?: number;
}): string | undefined {
  const {
    miles, durationMinutes, elevationGainFeet, sportType,
    averageHeartRate, userMaxHeartRate,
  } = input;
  if ((sportType ?? '').toLowerCase() === 'trailrun') return 'Trail run';

  // HEART RATE OUTRANKS PACE for the intensity call. Pace alone is a statement
  // about the ground, not about the athlete: this user's real 3.23 mi run at
  // 9:12/mi looks "easy" on the pace table but ran at 168 bpm — 88% of max,
  // solidly threshold work. Terrain and distance rules below still win, since
  // HR can't see a hill or an 11-mile long run.
  const pctMax = averageHeartRate && userMaxHeartRate && userMaxHeartRate >= 120
    ? averageHeartRate / userMaxHeartRate
    : undefined;
  const totalMi = miles && miles > 0 ? miles : 0;
  const ftPerMi = totalMi > 0 && elevationGainFeet ? elevationGainFeet / totalMi : 0;
  if (pctMax != null && totalMi < 11 && ftPerMi < 150) {
    if (pctMax >= 0.90) return 'Race / time trial';
    if (pctMax >= 0.85) return 'Intervals';
    if (pctMax >= 0.78) return 'Tempo';
    return 'Easy / Zone 2';
  }

  const totalMiles = miles && miles > 0 ? miles : 0;
  const paceMinPerMile = totalMiles > 0 && durationMinutes > 0
    ? durationMinutes / totalMiles
    : undefined;
  const ftPerMile = totalMiles > 0 && elevationGainFeet
    ? elevationGainFeet / totalMiles
    : 0;

  if (totalMiles >= 11) return 'Long easy run';
  if (ftPerMile >= 150) return 'Hilly run';

  if (paceMinPerMile != null) {
    if (paceMinPerMile <= 6.5) return 'Race / time trial';
    if (paceMinPerMile <= 7.5) return 'Intervals';
    if (paceMinPerMile <= 8.5) return 'Tempo';
    return 'Easy / Zone 2';
  }
  return undefined;
}

/**
 * RPE from time-in-HR-zone data (intervals.icu `icu_hr_zone_times`: seconds
 * per zone Z1..Zn). Weights each zone toward its RPE ceiling and averages by
 * time spent, then biases up when a meaningful share was in the TOP zone.
 * This is what lets a run with lots of zone-5 time read as hard even when the
 * average HR (and pace) look moderate — the case avg/max-HR estimation misses.
 * Returns undefined when there's no usable zone data (caller falls back to
 * `estimateRpe`).
 */
export function estimateRpeFromZones(zoneTimesSec: number[] | undefined | null): number | undefined {
  const zones = normalizeZoneTimes(zoneTimesSec);
  if (!zones) return undefined;
  const { seconds: clean, total } = zones;

  const n = clean.length;
  let weighted = 0;
  for (let i = 0; i < n; i++) {
    // Zone i (0-based) → an RPE anchor spread across ~[2..10].
    const anchor = 2 + 8 * (i / (n - 1));
    weighted += clean[i] * anchor;
  }
  let rpe = weighted / total;

  // Top-zone bias: brief hard efforts don't move the time-weighted average
  // much, but they matter — bump when the top zone is a non-trivial share.
  const topFrac = clean[n - 1] / total;
  if (topFrac >= 0.1) rpe += 0.5;
  if (topFrac >= 0.25) rpe += 0.5;

  return Math.max(1, Math.min(10, Math.round(rpe)));
}

/**
 * RPE for a BJJ session — a different shape of problem from a run.
 *
 * A large part of any class is drilling, watching the instructor, resetting,
 * and talking: that time sits in Z1 (sometimes Z2) and says nothing about how
 * hard the session was. Time-weighting the WHOLE session, as the generic
 * zone estimator does, therefore drags every class toward "easy" no matter how
 * hard the rolls were.
 *
 * So this reads the WORKING portion instead — time in Z2 and above — and asks
 * two questions: how intense was that working time, and how much of the class
 * was working time at all? A class with 20 minutes of genuinely hard rolling
 * rates higher than one with 20 minutes of light positional work, and both rate
 * higher than a pure technique night. Peak HR then biases up, because a single
 * all-out scramble is real even when the average hides it.
 *
 * Returns undefined when there's no usable zone data (caller falls back).
 */
export function estimateRpeForBjj(input: {
  zoneTimesSec?: number[] | null;
  maxHeartRateInActivity?: number;
  userMaxHeartRate?: number;
}): number | undefined {
  const { zoneTimesSec, maxHeartRateInActivity, userMaxHeartRate } = input;
  const zones = normalizeZoneTimes(zoneTimesSec);
  if (!zones) return undefined;
  const { seconds: clean, total } = zones;

  const n = clean.length;
  // Working time = Z2 and above. Z1 is the drilling/standing-around floor.
  const workingSec = clean.slice(1).reduce((a, b) => a + b, 0);
  const workingFrac = workingSec / total;

  // Intensity of the working time only, spread across RPE ~5 (Z2) → 10 (Zn).
  let workingRpe = 5;
  if (workingSec > 0 && n > 2) {
    let weighted = 0;
    for (let i = 1; i < n; i++) {
      weighted += clean[i] * (5 + 5 * ((i - 1) / (n - 2)));
    }
    workingRpe = weighted / workingSec;
  }

  // CALIBRATED 2026-07-25 against 7 real sessions. A normal class runs only
  // ~30% of its time above Z1 (measured range 16–39%), so `0.32` — not some
  // generic 60% — is what "a full session's worth of work" means in BJJ.
  // Scaling against 0.6 rated every real class 4–5 when the athlete reports ~7.
  const scale = clamp(workingFrac / 0.32, 0.35, 1);
  let rpe = 3 + (workingRpe - 3) * scale;

  // Peak-effort bias — one maximal scramble matters even if brief.
  if (maxHeartRateInActivity && userMaxHeartRate && userMaxHeartRate >= 120) {
    const peakPct = maxHeartRateInActivity / userMaxHeartRate;
    if (peakPct >= 0.97) rpe += 1.0;
    else if (peakPct >= 0.92) rpe += 0.5;
  }

  // Duration: BJJ classes run 90–135 min, and time on the mat is itself
  // fatiguing in a way the zone mix doesn't show. Without this a two-hour
  // class rates the same as a one-hour one at identical intensity.
  const minutes = total / 60;
  if (minutes >= 110) rpe += 1.0;
  else if (minutes >= 75) rpe += 0.5;

  return Math.max(1, Math.min(10, Math.round(rpe)));
}


/**
 * Infer what KIND of BJJ session this was from its HR zone distribution.
 *
 * Measured across the athlete's real classes, the share of time at Z4 and above
 * separates them cleanly — a technique night barely leaves Z1-Z2 while a
 * sparring-heavy class stacks up threshold time:
 *
 *   Jul 13    6% at Z4+   84% Z1   intervals.icu load  47   -> technique
 *   Jul 08    9% at Z4+   70% Z1   intervals.icu load  74   -> normal
 *   Jul 24   11% at Z4+   69% Z1   intervals.icu load  82   -> normal
 *   Jul 20   14% at Z4+   69% Z1   intervals.icu load 104   -> hard sparring
 *   Jul 15   16% at Z4+   61% Z1   intervals.icu load  77   -> hard sparring
 *
 * This is a LABEL, not a load input. Imported BJJ deliberately holds its
 * subtype multiplier flat (see `calculateLoadScore`) because the HR data has
 * already priced the intensity in — inferring "hard sparring" FROM heart rate
 * and then applying a hard-sparring multiplier would count the same signal
 * twice. Manual entries, which have no HR, keep the full subtype table.
 *
 * Returns undefined when there's no usable zone data.
 */
export function inferBjjSubtype(zoneTimesSec: number[] | undefined | null): string | undefined {
  const zones = normalizeZoneTimes(zoneTimesSec);
  if (!zones || zones.seconds.length < 4) return undefined;
  const { seconds, total } = zones;
  // Z4 and above = index 3 onward, for both the 5- and 7-zone shapes.
  const hardShare = seconds.slice(3).reduce((a, b) => a + b, 0) / total;
  if (hardShare < 0.07) return 'Technique only';
  if (hardShare < 0.13) return 'Normal class';
  return 'Hard sparring';
}
