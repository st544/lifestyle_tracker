/**
 * Daily health metrics for the Health Snapshot card: sleep-debt accounting
 * and a body-battery-style intraday drain score. PURE module (RN-free —
 * consumed by web/ too; guarded by scripts/check-pure-core.mjs).
 *
 * Honesty note baked into the UI copy: the battery is MODELED from sleep,
 * recovery, and training load — this app has no continuous intraday HR
 * stream, so it's a deterministic estimate, not a Garmin-style measurement.
 */

import { DailyLog, Session } from './types';
import { parseDateString, toDateString } from './dates';
import { subDays } from 'date-fns';
import { hrvLnStats, hrvZ, rhrStats, rhrZ, zToScore } from './hrv';
import { sleepComponentScore } from './wellness';
import { isCompletedSession } from './load';
import { clamp } from './num';

/**
 * Default nightly sleep need (hours). Now overridable per user via
 * `Settings.sleepNeedHours`, because a fixed 8 h made the metric useless for
 * anyone who doesn't sleep 8 h: against this user's real Garmin export
 * (28 nights averaging 6.7 h) the debt sat at 9.3–10 h — pinned to its own cap
 * — every single day, so it could never move and never told them anything.
 * At a 7 h need the same fortnight reads ~2–3 h, which actually tracks.
 */
export const DEFAULT_SLEEP_NEED_H = 8;

/** Back-compat alias — prefer passing the user's setting explicitly. */
export const SLEEP_NEED_H = DEFAULT_SLEEP_NEED_H;

export interface SleepDebt {
  /** Accumulated debt over the last 7 logged nights, hours (0–10, 1 decimal). */
  hours: number;
  /** Nights that actually had sleep logged in the window. */
  nightsLogged: number;
}

/**
 * Whoop-style rolling sleep debt: each of the last 7 nights adds
 * max(0, need − slept); a LONG night repays up to 1 h of debt. Clamped 0–10 h.
 */
export function sleepDebt(
  logs: DailyLog[],
  date: string,
  needHours: number = DEFAULT_SLEEP_NEED_H,
): SleepDebt {
  const need = needHours > 0 ? needHours : DEFAULT_SLEEP_NEED_H;
  const ref = parseDateString(date);
  let debt = 0;
  let nightsLogged = 0;
  for (let i = 6; i >= 0; i--) {
    const d = toDateString(subDays(ref, i));
    const h = logs.find((l) => l.date === d)?.sleepHours;
    if (typeof h !== 'number' || h <= 0) continue;
    nightsLogged += 1;
    if (h < need) debt += need - h;
    else debt -= Math.min(1, h - need);   // surplus repays ≤ 1 h/night
    debt = Math.max(0, debt);
  }
  // Cap scales with need (7 nights × 2 h/night short of target) rather than a
  // flat 10, so the ceiling isn't reachable during ordinary under-sleeping.
  const cap = Math.round(need * 1.75);
  return { hours: Math.min(cap, Math.round(debt * 10) / 10), nightsLogged };
}

export interface BodyBattery {
  /** Current charge 0–100. */
  value: number;
  /** This morning's starting charge (post-sleep recharge). */
  morning: number;
  /** Points drained by completed training today. */
  trainingDrain: number;
  /** Points drained by hours awake. */
  awakeDrain: number;
  /** True when the morning charge came from Garmin rather than the model. */
  measured: boolean;
}

/**
 * Awake baseline drain, points per hour. Raised 2.0 → 3.0 on 2026-08-02.
 *
 * Fitted jointly with LOAD_DRAIN_DIVISOR against Garmin's own daily
 * High → Low trajectories (20 days, 2026-07-13..08-01), which is the ground
 * truth the earlier calibration pass never used. At 2.0 the modelled day
 * drained 56 points against Garmin's 72 — a **−16.6 bias**, and −29.7 on days
 * with no recorded training at all.
 *
 * WHY NOT 3.9, which is what the evidence taken alone says. On the three days
 * with zero recorded training Garmin still drained 68/69/48 ≈ 3.85 pts/h, so a
 * pure baseline fit lands there. But Garmin's rest-day drain includes ambient
 * activity and stress that this model has no separate term for, while its
 * TRAINING-day drain barely rises above it (~75-86 total). Setting 3.9 here
 * plus the existing training term over-drains training days by +16 and floors
 * the day's end value on 15 of 20 days — six distinct values across three
 * weeks, i.e. the same "metric that cannot vary" failure this whole
 * recalibration exists to remove.
 *
 * 3.0 halves the overall error (MAE 18.1 → 10.1, bias −16.6 → −0.6), leaves
 * training days essentially unbiased (+1.7), and still floors less often than
 * Garmin does (6 of 20 versus its own low ≤ 9 on 17 of 20). The residual
 * −13.7 on rest days is accepted knowingly: closing it would cost the training
 * sensitivity that makes this number better than Garmin's on the days Garmin
 * misses a session (see the note on LOAD_DRAIN_DIVISOR).
 */
const BASE_DRAIN_PER_H = 3.0;

/**
 * loadScore → battery points (a 900-pt BJJ session ≈ 36). DELIBERATELY
 * UNCHANGED by the 2026-08-02 refit.
 *
 * An unconstrained joint fit against Garmin wants 59 here, because Garmin's
 * body battery hardly distinguishes a hard session from a rest day. Adopting
 * that would make a hard BJJ session cost 15 points instead of 36 — throwing
 * away the app's actual advantage. On 2026-08-01 Garmin read 31 at 15:20
 * having entirely missed 90 minutes of sparring recorded on a separate strap;
 * the app read single digits having counted it, and the athlete's own report
 * ("I feel pretty drained right now") sided with the app. Calibrate the SHAPE
 * against Garmin; never treat Garmin as truth on a day it did not see.
 */
const LOAD_DRAIN_DIVISOR = 25;
const ASSUMED_WAKE_HOUR = 6.5;  // 06:30 — no wake-time data source
const MAX_AWAKE_H = 18;

/**
 * Calibration offset on the morning charge, in points.
 *
 * ⚠️ THIS WAS 15, AND THAT WAS A MISTAKE — recorded here so it isn't repeated.
 *
 * The 15 was fitted against the `Body Battery` column of Garmin's sleep export,
 * on the assumption that it was the value at wake. It is not: it is the
 * OVERNIGHT CHARGE, i.e. how much was gained during sleep. Verified against
 * Garmin's Body Battery screens, where `High − Low` reproduces that column
 * within 1 point on 12 of 20 days (Aug 1: High 59, Low 7, column 52).
 *
 * The correct target for this model's `morning` is Garmin's daily HIGH. Fitted
 * against 20 days of those by grid search: offset 0 gives MAE 6.0, while the
 * old 15 gives MAE 13.4 with a −13.3 bias. The offset was correcting an
 * over-read that never existed, and cost ~13 points every single day.
 *
 * Kept as a named constant rather than deleted so there is somewhere to tune
 * if better ground truth arrives.
 */
const MORNING_CHARGE_OFFSET = 0;

/**
 * Body-battery-style intraday drain. Deterministic from stored data:
 *
 *   morning = clamp(0.60 × sleepComponent + 0.40 × recoveryComponent, 5, 100)
 *   value   = clamp(morning − 2.0/h awake − Σ(todayLoad / 25), 0, 100)
 *
 * When the daily log carries Garmin's OWN body-battery reading
 * (`log.bodyBattery`, synced from intervals.icu) that measured value is used as
 * the morning charge instead — a real measurement beats a model, and the model
 * exists only to cover days without one.
 *
 * `now` is injectable for tests; for past dates the day is treated as fully
 * elapsed (16 h awake) so historical values are stable.
 */
export function bodyBattery(
  logs: DailyLog[],
  sessions: Session[],
  date: string,
  now: Date = new Date(),
): BodyBattery {
  const log = logs.find((l) => l.date === date);

  // Morning charge — sleep 60%, recovery 40% (neutral fallbacks when unlogged).
  const sleepComp = sleepComponentScore(log?.sleepHours, log?.sleepQuality) ?? 60;
  let recoveryComp = 65;
  if (log?.hrv != null && log.hrv > 0) {
    const st = hrvLnStats(logs, date);
    if (st) recoveryComp = zToScore(hrvZ(log.hrv, st));
  } else if (log?.restingHr != null && log.restingHr > 0) {
    const st = rhrStats(logs, date);
    if (st) recoveryComp = zToScore(-rhrZ(log.restingHr, st));
  }
  const measured = typeof log?.bodyBattery === 'number' && log.bodyBattery > 0
    ? clamp(log.bodyBattery, 0, 100)
    : undefined;
  const morning = measured ?? Math.round(
    clamp(0.6 * sleepComp + 0.4 * recoveryComp - MORNING_CHARGE_OFFSET, 5, 100),
  );

  // Hours awake: today uses the clock (assumed 06:30 wake); past days are done.
  const isToday = date === toDateString(now);
  const hoursAwake = isToday
    ? clamp(now.getHours() + now.getMinutes() / 60 - ASSUMED_WAKE_HOUR, 0, MAX_AWAKE_H)
    : 16;
  const awakeDrain = Math.round(BASE_DRAIN_PER_H * hoursAwake);

  const trainingDrain = Math.round(
    sessions
      .filter((s) => s.date === date && isCompletedSession(s))
      .reduce((a, s) => a + (s.loadScore ?? 0), 0) / LOAD_DRAIN_DIVISOR,
  );

  const value = Math.round(clamp(morning - awakeDrain - trainingDrain, 0, 100));
  return { value, morning, trainingDrain, awakeDrain, measured: measured != null };
}

/**
 * The day's battery high and low, for the 7-day trend on the Health Snapshot.
 *
 * High is the morning charge (the peak — you wake at your fullest). Low is the
 * end-of-day value after all drain. Mirrors what Garmin's own Body Battery
 * screen reports per day, so the two are directly comparable.
 *
 * NOTE Garmin's own low sits at 5 on 13 of 20 sampled days — bottoming out is
 * normal for this metric, not a sign the model is broken.
 */
export function bodyBatteryRange(
  logs: DailyLog[],
  sessions: Session[],
  date: string,
  now: Date = new Date(),
): { high: number; low: number } {
  const bb = bodyBattery(logs, sessions, date, now);
  return { high: bb.morning, low: bb.value };
}

/**
 * Points gained overnight: this morning's charge minus where yesterday ended.
 *
 * This — NOT the wake value — is what the `Body Battery` column of Garmin's
 * sleep export reports, so it is the one number here directly comparable to
 * what the athlete reads in Garmin each morning (see the MORNING_CHARGE_OFFSET
 * note above, which is the mistake that came from confusing the two).
 *
 * Returns undefined when neither day has a daily log, since the model's neutral
 * fallbacks would otherwise manufacture a confident-looking number from nothing.
 */
export function overnightCharge(
  logs: DailyLog[],
  sessions: Session[],
  date: string,
  now: Date = new Date(),
): number | undefined {
  const prev = toDateString(subDays(parseDateString(date), 1));
  const hasData = logs.some((l) => l.date === date || l.date === prev);
  if (!hasData) return undefined;
  const today = bodyBattery(logs, sessions, date, now);
  const yesterday = bodyBattery(logs, sessions, prev, now);
  return Math.max(0, today.morning - yesterday.value);
}

/**
 * The last `days` days of battery highs and lows, oldest first, ending on
 * `date`. Feeds the 7-day trend in the expanded Health Snapshot: a single day
 * ending at 5 means little, four in a row means a great deal.
 */
export function bodyBatteryHistory(
  logs: DailyLog[],
  sessions: Session[],
  date: string,
  days = 7,
  now: Date = new Date(),
): Array<{ date: string; high: number; low: number; logged: boolean }> {
  const ref = parseDateString(date);
  const out: Array<{ date: string; high: number; low: number; logged: boolean }> = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = toDateString(subDays(ref, i));
    const { high, low } = bodyBatteryRange(logs, sessions, d, now);
    out.push({ date: d, high, low, logged: logs.some((l) => l.date === d) });
  }
  return out;
}

/**
 * Resting energy expenditure over a full 24 h, in kcal.
 *
 * NOT importable. intervals.icu's wellness record carries `kcalConsumed`
 * (intake, and null on every day of this athlete's history) and nothing for
 * resting or active burn — Garmin computes those but does not publish them
 * through this API. Checked against the full wellness dump: the only
 * calorie-ish keys are `kcalConsumed`, `restingHR`, `tempRestingHR`.
 *
 * So it is a settable constant, defaulting to the athlete's own figure from
 * Garmin Connect. Override per user via `Settings.restingCaloriesPerDay`.
 */
export const DEFAULT_RESTING_KCAL_PER_DAY = 1684;

/**
 * Net kcal per step for everyday walking, ABOVE the resting rate that is
 * already counted in `restingKcal` for the same minutes.
 *
 * Gross walking cost is ~0.04-0.05 kcal/step at 70 kg; roughly a quarter of
 * that is the resting burn you would have had anyway, so the net premium is
 * ~0.03. Scaled by body weight. Deliberately conservative: this is the term
 * most likely to double-count, and an over-read here inflates the whole day.
 */
const NET_KCAL_PER_STEP_AT_70KG = 0.03;
const NEAT_REFERENCE_WEIGHT_KG = 70;
/** Steps per mile, for discounting the steps already inside a recorded run/hike. */
const STEPS_PER_MILE = 2000;

export interface DailyEnergy {
  /** Resting burn for the portion of the day that has elapsed. */
  restingKcal: number;
  /** Active calories from completed sessions. */
  activityKcal: number;
  /** Everyday movement (steps) NOT already inside a recorded session. */
  neatKcal: number;
  totalKcal: number;
  /** Steps credited to NEAT after discounting recorded activity. */
  neatSteps: number;
  /** Fraction of the day elapsed — 1 for any past date. */
  elapsedFraction: number;
}

/**
 * Total energy burned on a day: resting + recorded activity + everyday steps.
 *
 * The Health Snapshot's "Burned" showed ONLY session calories, so a rest day
 * read as burning nothing at all. Resting burn dwarfs training for most people
 * — at 1684/day it is ~4× a typical BJJ class — and leaving it out made the
 * nutrition net meaningless.
 *
 * Today is PRO-RATED by elapsed time: at 09:00 you have not yet burned a full
 * day's resting calories, and showing as if you had would flatter every
 * mid-morning check. Past days count in full.
 *
 * Steps inside a recorded run or hike are discounted (via miles × 2000) so
 * those calories are not counted twice — once in `activeCalories` and again as
 * NEAT.
 */
export function dailyEnergyBurn(
  logs: DailyLog[],
  sessions: Session[],
  date: string,
  opts: { restingKcalPerDay?: number; bodyWeightKg?: number } = {},
  now: Date = new Date(),
): DailyEnergy {
  const restingPerDay = opts.restingKcalPerDay && opts.restingKcalPerDay > 0
    ? opts.restingKcalPerDay
    : DEFAULT_RESTING_KCAL_PER_DAY;

  const isToday = date === toDateString(now);
  const elapsedFraction = isToday
    ? clamp((now.getHours() * 60 + now.getMinutes()) / (24 * 60), 0, 1)
    : 1;

  const done = sessions.filter((s) => s.date === date && isCompletedSession(s));
  const activityKcal = Math.round(done.reduce((a, s) => a + (s.activeCalories ?? 0), 0));

  const steps = logs.find((l) => l.date === date)?.steps ?? 0;
  const activitySteps = done.reduce((a, s) => {
    if (typeof s.steps === 'number' && s.steps > 0) return a + s.steps;
    if ((s.type === 'Run' || s.type === 'Hiking') && typeof s.miles === 'number') {
      return a + s.miles * STEPS_PER_MILE;
    }
    return a;
  }, 0);
  const neatSteps = Math.max(0, Math.round(steps - activitySteps));
  const weightScale = (opts.bodyWeightKg && opts.bodyWeightKg > 0 ? opts.bodyWeightKg : NEAT_REFERENCE_WEIGHT_KG)
    / NEAT_REFERENCE_WEIGHT_KG;
  const neatKcal = Math.round(neatSteps * NET_KCAL_PER_STEP_AT_70KG * weightScale);

  const restingKcal = Math.round(restingPerDay * elapsedFraction);
  return {
    restingKcal,
    activityKcal,
    neatKcal,
    neatSteps,
    totalKcal: restingKcal + activityKcal + neatKcal,
    elapsedFraction,
  };
}

/** Band color for a battery value — matches the app's neon language. */
export function batteryBand(value: number): { label: string; color: string } {
  if (value >= 70) return { label: 'Charged', color: '#39FF6A' };
  if (value >= 40) return { label: 'Steady',  color: '#2FE6FF' };
  if (value >= 20) return { label: 'Low',     color: '#FF9A2E' };
  return               { label: 'Depleted', color: '#FF2D6B' };
}
