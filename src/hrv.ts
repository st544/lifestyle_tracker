import { DailyLog } from './types';
import { toDateString, parseDateString } from './dates';
import { subDays } from 'date-fns';

/**
 * Rolling HRV baseline — the mean of the last `days` of logged HRV values,
 * excluding `today`. Lives in its own module (not wellness.ts) so that both
 * `wellness.ts` and `load-form.ts` can use it without an import cycle
 * (wellness ↔ load-form).
 */
export function rollingHrvBaseline(logs: DailyLog[], today: string, days = 14): number | undefined {
  return rollingBaseline(logs, today, days, (l) => l.hrv);
}

/** Rolling resting-HR baseline — same window/exclusion as the HRV baseline. */
export function rollingRestingHrBaseline(logs: DailyLog[], today: string, days = 14): number | undefined {
  return rollingBaseline(logs, today, days, (l) => l.restingHr);
}

function rollingBaseline(
  logs: DailyLog[],
  today: string,
  days: number,
  pick: (l: DailyLog) => number | undefined,
): number | undefined {
  const cutoff = toDateString(subDays(parseDateString(today), days));
  const inWindow = logs
    .filter((l) => l.date < today && l.date >= cutoff)
    .map(pick)
    .filter((v): v is number => typeof v === 'number' && v > 0);
  if (inWindow.length === 0) return undefined;
  const sum = inWindow.reduce((a, b) => a + b, 0);
  return sum / inWindow.length;
}

// --- Statistical baselines (mean ± SD → z-scores) ---------------------------
//
// The way Whoop / Garmin / HRV4Training actually judge a reading: against
// YOUR OWN normal range, not fixed percentage thresholds. HRV works in
// ln(rMSSD) space (rMSSD is log-normal-ish); resting HR stays linear. A
// deviation is expressed as a z-score — "how unusual is today FOR ME" — so a
// naturally noisy HRV doesn't whipsaw the score and a naturally steady one
// still registers real fatigue.

export interface BiometricStats {
  /** Mean of the window (ln-space for HRV, bpm for RHR). */
  mean: number;
  /** Standard deviation (floored — see below — so tiny wobbles never cliff). */
  sd: number;
  /** Number of readings in the window. */
  n: number;
  /** Mean expressed back in natural units (ms for HRV; equals `mean` for RHR). */
  displayMean: number;
}

const MIN_READINGS = 5;
const HRV_SD_FLOOR = 0.03;  // ln-space
const RHR_SD_FLOOR = 1.0;   // bpm

/**
 * Baseline window, in days.
 *
 * This was 30 days, which is too short: a genuine multi-week suppression drags
 * the baseline down with it, so the score recovers while HRV is still low.
 * Measured against this user's real Garmin export — a July dip where the 7-day
 * average fell from 76 to 60 ms — the 30-day mean slid 68.2 → 63.8 ms over the
 * same stretch, and a 56 ms reading that scored 51 early in the dip scored 60
 * a few days later purely because the baseline had moved to meet it. Garmin
 * anchors its own HRV status on ~90 days for exactly this reason.
 *
 * 42 days + a MEDIAN centre is the compromise that satisfies both failure modes.
 * The window is long enough that a bad fortnight can't redefine normal, and the
 * median means a suppressed block inside the window barely moves the centre at
 * all — where a mean gets dragged. The 60-day mean this replaces had the
 * opposite problem: measured 2026-08-01, an HRV of 70 ms after a four-day
 * decline (84 -> 80 -> 78 -> 73 -> 70), sitting at the very bottom of Garmin's
 * own 69-91 band, scored z = -0.35, i.e. "completely normal", because July's
 * suppression (49-62 ms) was still inside the window pulling the mean down.
 */
export const BASELINE_WINDOW_DAYS = 42;

/** ln(rMSSD) mean ± SD over the trailing `days` window (excludes `today`). */
export function hrvLnStats(
  logs: DailyLog[], today: string, days = BASELINE_WINDOW_DAYS,
): BiometricStats | undefined {
  return windowStats(logs, today, days, (l) => l.hrv, (v) => Math.log(v), HRV_SD_FLOOR, true);
}

/** Resting-HR (bpm) mean ± SD over the trailing `days` window (excludes `today`). */
export function rhrStats(
  logs: DailyLog[], today: string, days = BASELINE_WINDOW_DAYS,
): BiometricStats | undefined {
  return windowStats(logs, today, days, (l) => l.restingHr, (v) => v, RHR_SD_FLOOR, false);
}

/** z-score of today's HRV reading (ms) against ln-space stats. */
export function hrvZ(value: number, stats: BiometricStats): number {
  return (Math.log(value) - stats.mean) / stats.sd;
}

/** z-score of today's resting HR (bpm). POSITIVE = elevated = worse. */
export function rhrZ(value: number, stats: BiometricStats): number {
  return (value - stats.mean) / stats.sd;
}

/**
 * Shared z → 0-100 recovery curve (piecewise-linear through anchor points,
 * clamped). z ≥ +1 is fully recovered; −1 SD is a clear dip; −2 SD is a red
 * flag. For RHR, pass the NEGATED z (elevated RHR = negative recovery).
 *   z:  ≥+1 → 100 · 0 → 88 · −1 → 62 · −2 → 30 · ≤−3 → 8
 */
export function zToScore(z: number): number {
  const pts: Array<[number, number]> = [[-3, 8], [-2, 30], [-1, 62], [0, 88], [1, 100]];
  if (z <= pts[0][0]) return pts[0][1];
  if (z >= pts[pts.length - 1][0]) return pts[pts.length - 1][1];
  for (let i = 1; i < pts.length; i++) {
    if (z <= pts[i][0]) {
      const [z0, s0] = pts[i - 1];
      const [z1, s1] = pts[i];
      return Math.round(s0 + ((z - z0) / (z1 - z0)) * (s1 - s0));
    }
  }
  return 88;
}

function windowStats(
  logs: DailyLog[],
  today: string,
  days: number,
  pick: (l: DailyLog) => number | undefined,
  transform: (v: number) => number,
  sdFloor: number,
  expDisplay: boolean,
): BiometricStats | undefined {
  const cutoff = toDateString(subDays(parseDateString(today), days));
  const vals = logs
    .filter((l) => l.date < today && l.date >= cutoff)
    .map(pick)
    .filter((v): v is number => typeof v === 'number' && v > 0)
    .map(transform);
  if (vals.length < MIN_READINGS) return undefined;
  // MEDIAN centre, not mean: a multi-week suppression inside the window should
  // not redefine what "normal" is. Spread stays SD-based (around the median),
  // since the z-curve downstream is calibrated in SD units.
  const sorted = [...vals].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  const mean = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  const variance = vals.reduce((a, b) => a + (b - mean) ** 2, 0) / vals.length;
  const sd = Math.max(sdFloor, Math.sqrt(variance));
  return { mean, sd, n: vals.length, displayMean: expDisplay ? Math.exp(mean) : mean };
}

/**
 * Slope of ln(HRV) over the last `days` logged readings, in SD units per day.
 *
 * THE POINT: a z-score is a snapshot and misses direction entirely. On
 * 2026-08-01 this athlete's HRV had fallen four days straight (84 -> 70) yet
 * scored z = -0.35 — "normal". Level and trend are different questions and the
 * model only ever asked the first one.
 *
 * Negative = declining = accumulating fatigue. Returns undefined below 3
 * readings, or without baseline stats to normalise against.
 */
export function hrvSlopeZ(
  logs: DailyLog[],
  today: string,
  stats: BiometricStats | undefined,
  days = 5,
): number | undefined {
  if (!stats) return undefined;
  const cutoff = toDateString(subDays(parseDateString(today), days - 1));
  const pts = logs
    .filter((l) => l.date <= today && l.date >= cutoff)
    .filter((l) => typeof l.hrv === 'number' && l.hrv > 0)
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((l, i) => [i, Math.log(l.hrv as number)] as const);
  if (pts.length < 3) return undefined;

  // Ordinary least-squares slope, then expressed in SD units so the magnitude
  // is comparable to the z-score it sits beside.
  const n = pts.length;
  const mx = pts.reduce((a, p) => a + p[0], 0) / n;
  const my = pts.reduce((a, p) => a + p[1], 0) / n;
  let num = 0, den = 0;
  for (const [x, y] of pts) { num += (x - mx) * (y - my); den += (x - mx) ** 2; }
  if (den === 0) return undefined;
  return (num / den) / stats.sd;
}
