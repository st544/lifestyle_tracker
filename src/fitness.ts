/**
 * Fitness / Fatigue / Form — the Banister impulse-response model, a.k.a. the
 * Performance Management Chart.
 *
 *   Fitness (CTL)  42-day EWMA of daily training load — what you have built up
 *   Fatigue (ATL)   7-day EWMA of daily training load — what you are carrying
 *   Form    (TSB)  fitness − fatigue — whether you are sharp right now
 *
 * WHY THIS EXISTS SEPARATELY FROM `load-form.ts`. Both are EWMAs of daily load,
 * but they answer different questions and must not be conflated. ACWR is a
 * RATIO over 7/28 days and asks "is my volume jumping?". This is a DIFFERENCE
 * over 7/42 days and asks "am I fresh?". An athlete can sit at a perfect ACWR
 * while deeply negative on Form, which is exactly the state you do not want to
 * turn up to a competition in.
 *
 * WHY IT LIVES IN THIS APP AT ALL, when intervals.icu already draws this chart:
 * intervals.icu only sees what Garmin records. This athlete's lifting is never
 * HR-tracked and the strap is not always worn — 122 of their 133 logged
 * sessions are manual. Over Jul 16-19 2026 they lifted, did sauna + cold
 * plunge, and did a BJJ + rock-climbing day worth 1,053 load points;
 * intervals.icu recorded ZERO load for all four days and drew a rest block.
 * The app has every session and its load model already scores no-HR sessions
 * through the MET/RPE path, so the numbers here reflect all of the training
 * rather than a third of it.
 *
 * CONSEQUENCE, AND IT IS INTENDED: this module's Fitness reads HIGHER than
 * intervals.icu's for the same athlete. That is the feature. Do not "correct"
 * the discrepancy.
 *
 * PURE module (RN-free — consumed by web/; guarded by check-pure-core).
 */

import { Session } from './types';
import { parseDateString, toDateString } from './dates';
import { isCompletedSession } from './load';

/**
 * App load points per intervals.icu training-load unit.
 *
 * The app's load points run about an order of magnitude larger than the
 * TSS-style numbers the Banister zones below are calibrated against, so the
 * series is divided by this to land in the familiar range (Fitness ~25 rather
 * than ~450) and let Friel's Form zones apply literally.
 *
 * Measured against `icu_training_load` on the nine HR-tracked sessions in the
 * 2026-07-25 API dump: 9.6, 9.8, 9.8, 10.3, 10.6, 11.3, 11.3, 12.0 — mean
 * ~10.5. The 25-mile hike is excluded (ratio 35.2): its structural premium is
 * deliberately a cost that HR-only scoring ignores, so it is not evidence about
 * the scale factor.
 *
 * This is the ONE estimated number in the module. Tune it here and everything
 * downstream follows.
 */
export const LOAD_POINTS_PER_TSS = 10;

/** EWMA spans, matching the reference chart. λ = 2/(N+1). */
const FITNESS_DAYS = 42;
const FATIGUE_DAYS = 7;
const LAMBDA_FITNESS = 2 / (FITNESS_DAYS + 1);
const LAMBDA_FATIGUE = 2 / (FATIGUE_DAYS + 1);

export type FormZoneKey = 'transition' | 'fresh' | 'grey' | 'optimal' | 'high-risk';

export interface FormZone {
  key: FormZoneKey;
  label: string;
  color: string;
  /** What being in this zone actually means for today's training. */
  meaning: string;
}

/**
 * Joe Friel's Training Stress Balance zones.
 *
 * Note the counter-intuitive part, which trips everyone up the first time:
 * "Optimal" is NEGATIVE form. Sitting at −10 to −30 means you are absorbing
 * more work than you have recovered from, which is where fitness is actually
 * built. Positive form is for competing, not for training.
 */
export function formZone(form: number): FormZone {
  if (form > 25) {
    return {
      key: 'transition', label: 'Transition', color: '#B08968',
      meaning: 'Very fresh — detraining if you stay here. Fine after a competition, not during a block.',
    };
  }
  if (form > 5) {
    return {
      key: 'fresh', label: 'Fresh', color: '#2FE6FF',
      meaning: 'Rested and sharp. This is where you want to be on competition day.',
    };
  }
  if (form > -10) {
    return {
      key: 'grey', label: 'Grey Zone', color: '#7C8894',
      meaning: 'Neither building much nor recovering much. Fine in passing, not somewhere to live.',
    };
  }
  if (form > -30) {
    return {
      key: 'optimal', label: 'Optimal', color: '#39FF6A',
      meaning: 'Productive overload — the zone that actually builds fitness. Expect to feel tired.',
    };
  }
  return {
    key: 'high-risk', label: 'High Risk', color: '#FF2D6B',
    meaning: 'Deep fatigue. Sustainable for a short block at most; take a recovery week.',
  };
}

export interface FitnessPoint {
  /** Local YYYY-MM-DD. */
  date: string;
  /** 42-day EWMA of daily load, scaled. */
  fitness: number;
  /** 7-day EWMA of daily load, scaled. */
  fatigue: number;
  /** fitness − fatigue. */
  form: number;
  zone: FormZone;
}

export interface FitnessSeriesOptions {
  /** Last day of the series. Defaults to today. */
  through?: Date;
  /**
   * Hard cap on how far back to walk, in days. The EWMAs need a run-up before
   * they mean anything, so the walk always starts at the first logged session
   * rather than at the display window.
   */
  maxDays?: number;
}

/**
 * Walk daily load through both EWMAs and return the whole series, oldest first.
 *
 * ONE PASS. Callers render a window by slicing the result — do not call this
 * per displayed day. (`Trends.tsx` calls `calculateLoadForm` once per week,
 * each re-walking history; that pattern is quadratic and should not spread.)
 *
 * Zero-load days are stepped through rather than skipped: decay between
 * sessions is the entire mechanism by which fatigue falls away faster than
 * fitness, which is what makes Form move.
 *
 * Returns [] when there are no completed sessions.
 */
export function calculateFitnessSeries(
  sessions: Session[],
  opts: FitnessSeriesOptions = {},
): FitnessPoint[] {
  const through = opts.through ?? new Date();
  const maxDays = opts.maxDays ?? 400;

  // Daily totals, completed/partial only, ignoring anything dated in the future.
  const endStr = toDateString(through);
  const endMs = parseDateString(endStr).getTime();
  const daily = new Map<string, number>();
  let earliestMs = Infinity;

  for (const s of sessions) {
    if (!isCompletedSession(s)) continue;
    const ms = parseDateString(s.date).getTime();
    if (Number.isNaN(ms) || ms > endMs) continue;
    daily.set(s.date, (daily.get(s.date) ?? 0) + (s.loadScore ?? 0));
    if (ms < earliestMs) earliestMs = ms;
  }
  if (!Number.isFinite(earliestMs)) return [];

  const floorMs = endMs - maxDays * 86_400_000;
  const startMs = Math.max(earliestMs, floorMs);

  const out: FitnessPoint[] = [];
  let fitness = 0;
  let fatigue = 0;

  for (let t = startMs; t <= endMs; t += 86_400_000) {
    const date = toDateString(new Date(t));
    const load = (daily.get(date) ?? 0) / LOAD_POINTS_PER_TSS;
    fitness += LAMBDA_FITNESS * (load - fitness);
    fatigue += LAMBDA_FATIGUE * (load - fatigue);
    const form = fitness - fatigue;
    out.push({
      date,
      fitness: Math.round(fitness * 10) / 10,
      fatigue: Math.round(fatigue * 10) / 10,
      form: Math.round(form * 10) / 10,
      zone: formZone(form),
    });
  }
  return out;
}

/**
 * Weekly rate of change in Fitness, i.e. Joe Friel's ramp rate.
 *
 * The number that flags trouble EARLIEST — before form goes deeply negative and
 * well before HRV reacts. 3-7 points/week is sustainable progression; above 8
 * is the classic injury-risk threshold, because connective tissue adapts slower
 * than the cardiovascular system that drives the score up.
 *
 * Returns undefined without at least 8 days of series to measure across.
 */
export function fitnessRampRate(series: FitnessPoint[]): number | undefined {
  if (series.length < 8) return undefined;
  const now = series[series.length - 1].fitness;
  const weekAgo = series[series.length - 8].fitness;
  return Math.round((now - weekAgo) * 10) / 10;
}

/**
 * Reference bands so the numbers interpret themselves. Without these the chart
 * shows three figures with no sense of whether they are healthy.
 *
 * Fitness levels are the conventional endurance-training ranges; Form zones are
 * Friel's TSB bands (see `formZone`); ramp rate per the note above.
 */
export const FITNESS_TARGETS = {
  fitness: [
    { from: 0, to: 30, label: 'Building base' },
    { from: 30, to: 50, label: 'Recreational' },
    { from: 50, to: 80, label: 'Serious amateur' },
    { from: 80, to: 200, label: 'High volume' },
  ],
  rampRate: { sustainableMax: 7, riskThreshold: 8 },
} as const;

/** The most recent point, or undefined for an empty series. */
export function currentFitness(series: FitnessPoint[]): FitnessPoint | undefined {
  return series.length ? series[series.length - 1] : undefined;
}
