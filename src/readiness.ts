/**
 * Training Readiness — a forward-looking score (0-100) for "should I train hard
 * today?". Distinct from the wellness score:
 *
 *   - Wellness  : today snapshot of recovery state (HRV/sleep/load balance).
 *   - Readiness : trend-aware, weighted heavily toward HRV + sleep, with
 *                 training load acting as a smaller modifier.
 *
 * Weighting (v2 — see CONTEXT.md, "Training readiness v2"). Every component
 * must be CONTINUOUS: the
 * v1 load term returned a flat 100 for any ACWR in 0.80-1.30, which is where
 * this athlete lives, so 15% of the score was a constant.
 *     0.40 * recovery — biggest signal. HRV as a z-score against a robust
 *                       42-day median ln(rMSSD) baseline, plus a multi-day
 *                       ln(HRV) slope term. Resting HR is the fallback when HRV
 *                       is missing AND an active modifier (−up to 10) when
 *                       unusually elevated alongside good HRV.
 *     0.25 * sleep    — last night 60% / 3-night mean 40% (hours + quality),
 *                       minus a sleep-debt penalty (−up to 10) beyond 2 h.
 *     0.20 * fatigue  — Form (fitness − fatigue) from `fitness.ts`. Continuous
 *                       by construction; cannot plateau the way ACWR did.
 *     0.15 * rhythm   — consecutive training days since a true rest day.
 * Plus a subtractive "yesterday-strain kicker" (−up to 8) when yesterday's
 * load was > 1.5× the chronic daily rate.
 *
 * Missing components renormalize across whatever data IS present.
 */

import { DailyLog, Session } from './types';
import {
  hrvLnStats, hrvSlopeZ, hrvZ, rhrStats, rhrZ, rollingHrvBaseline,
  rollingRestingHrBaseline, zToScore,
} from './hrv';
import { calculateWeeklyLoad, isCompletedSession } from './load';
import { clamp } from './num';
import { calculateLoadForm } from './load-form';
import { calculateFitnessSeries } from './fitness';
import { DEFAULT_SLEEP_NEED_H, sleepDebt } from './health';
import {
  weekRange, isInRange, parseDateString, toDateString,
} from './dates';
import { subDays } from 'date-fns';

export interface ReadinessBreakdown {
  /** Composite 0-100. */
  score: number;
  /** Recovery component score (from HRV or, fallback, resting HR). null if neither logged. */
  hrv: number | null;
  sleep: number | null;
  load: number | null;
  /** Trend direction indicators for UI display ("↑", "↓", "→"). For the
   *  recovery component these read as RECOVERY direction (up = improving). */
  hrvTrend: TrendDirection;
  sleepTrend: TrendDirection;
  loadTrend: TrendDirection;
  /** Which signal filled the recovery slot, so the UI can label it. */
  recoverySource: 'hrv' | 'restingHr' | null;
  /** Supporting context. `hrvBaseline` holds the baseline of whichever source was used (ms for HRV, bpm for RHR). */
  hrvBaseline?: number;
  sleepAvg3d?: number;
  weeklyLoadPercent?: number;
  /** Raw readings behind each rating, for display alongside the 0-100 scores. */
  recoveryRaw?: number;        // today's HRV (ms) or resting HR (bpm)
  sleepQualityAvg3d?: number;  // mean sleep-quality (0-100) over last 3 nights
  weeklyLoadAbsolute?: number; // projected weekly loadScore total
  /** z-score of the recovery reading vs the 30-day personal baseline (when stats exist). */
  recoveryZ?: number;
  /** Points subtracted for an unusually elevated resting HR alongside good HRV (0-10). */
  rhrModifier?: number;
  /** Points subtracted because yesterday was an unusually hard day (0-8). */
  yesterdayKicker?: number;
  /** Points taken off the SLEEP component for accumulated sleep debt (0-10). */
  sleepDebtPenalty?: number;
  /** Accumulated 7-night sleep debt in hours, for display. */
  sleepDebtHours?: number;
  /** The EWMA ACWR, kept for display/context only — it no longer scores anything. */
  loadAcwr?: number;
  /** Form (fitness − fatigue) that the fatigue component was scored from. */
  formValue?: number;
  /** Consecutive days of real training load ending today. */
  consecutiveTrainingDays?: number;
  /** Rhythm component score (0-100). */
  rhythm?: number | null;
  /** ln(HRV) slope in SD/day over the last 5 days. Negative = declining. */
  hrvSlope?: number;
}

export type TrendDirection = 'up' | 'down' | 'flat' | 'unknown';


/**
 * HRV-trend component: compares last-night HRV to the 14-day baseline AND
 * the 3-night trend slope. A single great night above baseline ≈ 90;
 * a great night riding an upward trend can score 95+.
 */
function hrvTrendScore(
  todaysHrv: number | undefined,
  baseline: number | undefined,
  recent3: number[],
): { score: number | null; trend: TrendDirection } {
  if (!todaysHrv) return { score: null, trend: 'unknown' };
  if (!baseline || baseline <= 0) {
    // No baseline yet — coarse mapping
    const raw = Math.max(0, Math.min(100, (todaysHrv - 10) * 1.3));
    return { score: raw, trend: 'unknown' };
  }

  const ratio = todaysHrv / baseline;
  // Map 0.5 → 0, 1.0 → 85, 1.15 → 100 (cap)
  const base = Math.max(0, Math.min(100, ((ratio - 0.5) / 0.65) * 100));

  // Trend kicker from last-3 average vs baseline
  let trend: TrendDirection = 'flat';
  let trendAdj = 0;
  if (recent3.length >= 2) {
    const mean3 = recent3.reduce((a, b) => a + b, 0) / recent3.length;
    const trendRatio = mean3 / baseline;
    if (trendRatio > 1.04) { trend = 'up'; trendAdj = 5; }
    else if (trendRatio < 0.96) { trend = 'down'; trendAdj = -8; }
  }

  return { score: clamp(base + trendAdj, 0, 100), trend };
}

/**
 * Resting-HR recovery component (HRV fallback). Lower RHR vs baseline = better
 * recovery; elevated = worse (a few bpm above baseline meaningfully drops it).
 * Trend is reported as RECOVERY direction (RHR falling → 'up'/improving).
 */
function restingHrScore(
  todayRhr: number | undefined,
  baseline: number | undefined,
  recent3: number[],
): { score: number | null; trend: TrendDirection } {
  if (!todayRhr || todayRhr <= 0) return { score: null, trend: 'unknown' };
  if (!baseline || baseline <= 0) {
    // No baseline yet — coarse fitness map (lower is better): 40→100 … 80→44.
    const raw = clamp(100 - (todayRhr - 40) * 1.4, 0, 100);
    return { score: raw, trend: 'unknown' };
  }

  const delta = (todayRhr - baseline) / baseline; // + = elevated = worse
  const base = clamp(85 - delta * 100 * 4.5, 0, 100); // ~ -4.5 pts per +1% RHR

  let trend: TrendDirection = 'flat';
  let trendAdj = 0;
  if (recent3.length >= 2) {
    const mean3 = recent3.reduce((a, b) => a + b, 0) / recent3.length;
    const trendRatio = mean3 / baseline;
    if (trendRatio > 1.04) { trend = 'down'; trendAdj = -8; }  // RHR rising → recovery worsening
    else if (trendRatio < 0.96) { trend = 'up'; trendAdj = 5; } // RHR falling → improving
  }

  return { score: clamp(base + trendAdj, 0, 100), trend };
}

/** Hours slept → 0-100. Flat-topped 7-9.5 h; falls off faster below than above. */
function hoursToScore(hours: number): number {
  if (hours >= 7 && hours <= 9.5) return 100;
  if (hours < 7) return Math.max(0, 100 - (7 - hours) * 30);
  return Math.max(0, 100 - (hours - 9.5) * 15);
}

/** One night's sleep score: hours 60% / quality 40%, either alone if that's all there is. */
function nightScore(hours: number | undefined, quality: number | undefined): number | null {
  const h = typeof hours === 'number' && hours > 0 ? hoursToScore(hours) : null;
  const q = typeof quality === 'number' && quality > 0 ? clamp(quality, 0, 100) : null;
  if (h == null) return q;
  if (q == null) return h;
  return 0.6 * h + 0.4 * q;
}

export interface SleepNight {
  hours?: number;
  quality?: number;
}

/**
 * Sleep component: **last night 60% / 3-night mean 40%**.
 *
 * The earlier version scored the 3-night MEAN alone, which diluted a single bad
 * night to a third of its weight — so the one input the athlete can feel this
 * morning barely moved the number. Weighting last night the majority keeps a
 * rough night visible today while the mean stops one outlier from dominating.
 *
 * `nights` is oldest → newest and MUST keep a slot per night (missing values
 * left undefined) — filtering them out would silently realign "last night" to
 * whatever was most recently logged.
 */
function sleepTrendScore(
  nights: SleepNight[],
): { score: number | null; trend: TrendDirection; avg3?: number; qualityAvg3?: number } {
  const hoursSeq = nights.map((n) => n.hours).filter((v): v is number => typeof v === 'number' && v > 0);
  const qualitySeq = nights.map((n) => n.quality).filter((v): v is number => typeof v === 'number' && v > 0);
  if (hoursSeq.length === 0 && qualitySeq.length === 0) {
    return { score: null, trend: 'unknown' };
  }

  const avg3 = hoursSeq.length > 0 ? hoursSeq.reduce((a, b) => a + b, 0) / hoursSeq.length : undefined;
  const qualityAvg3 = qualitySeq.length > 0
    ? qualitySeq.reduce((a, b) => a + b, 0) / qualitySeq.length
    : undefined;

  const meanScore = nightScore(avg3, qualityAvg3);
  const last = nights[nights.length - 1];
  const lastScore = nightScore(last?.hours, last?.quality);

  let combined: number | null;
  if (lastScore == null) combined = meanScore;
  else if (meanScore == null) combined = lastScore;
  else combined = 0.6 * lastScore + 0.4 * meanScore;

  // Trend: compare most recent night to the rest
  let trend: TrendDirection = 'flat';
  if (hoursSeq.length >= 2) {
    const lastH = hoursSeq[hoursSeq.length - 1];
    const earlier = hoursSeq.slice(0, -1).reduce((a, b) => a + b, 0) / (hoursSeq.length - 1);
    if (lastH - earlier > 0.5) trend = 'up';
    else if (earlier - lastH > 0.5) trend = 'down';
  }

  return { score: combined, trend, avg3, qualityAvg3 };
}

/**
 * Form (fitness − fatigue) → 0-100 capacity score.
 *
 * REPLACES `loadBalanceFromAcwr`, which returned a flat 100 across the entire
 * 0.80-1.30 band and so contributed a constant. Form is a difference and moves
 * continuously.
 *
 * ⚠️ The sign convention deliberately differs from the fitness CHART, where
 * −10 to −30 is labelled "Optimal" because that is where adaptation happens.
 * Both are correct: deep negative Form is where fitness is BUILT and also where
 * you have least capacity TODAY. Readiness asks the second question.
 */
export function formToScore(form: number): number {
  const pts: Array<[number, number]> = [
    [-50, 30], [-30, 50], [-15, 70], [0, 88], [10, 100],
  ];
  if (form <= pts[0][0]) return pts[0][1];
  if (form >= pts[pts.length - 1][0]) return pts[pts.length - 1][1];
  for (let i = 1; i < pts.length; i++) {
    if (form <= pts[i][0]) {
      const [f0, s0] = pts[i - 1];
      const [f1, s1] = pts[i];
      return Math.round(s0 + ((form - f0) / (f1 - f0)) * (s1 - s0));
    }
  }
  return 88;
}

/**
 * Consecutive days ending at `date` carrying REAL training load.
 *
 * Uses the same active-recovery rule as the training-balance card: a day at or
 * below a quarter of the recent daily mean is recovery, so a sauna day breaks
 * the streak rather than extending it. Capped at 21 days of lookback.
 */
export function consecutiveTrainingDays(sessions: Session[], date: string): number {
  const endMs = parseDateString(date).getTime();
  const loadOn = (d: string) => sessions
    .filter((s) => s.date === d && isCompletedSession(s))
    .reduce((a, s) => a + (s.loadScore ?? 0), 0);

  // Threshold from the trailing fortnight, so it adapts to the athlete's scale.
  const recent: number[] = [];
  for (let i = 0; i < 14; i++) recent.push(loadOn(toDateString(new Date(endMs - i * 86_400_000))));
  const active = recent.filter((v) => v > 0);
  const meanActive = active.length ? active.reduce((a, b) => a + b, 0) / active.length : 0;
  const threshold = meanActive * 0.25;

  let streak = 0;
  for (let i = 0; i < 21; i++) {
    const v = loadOn(toDateString(new Date(endMs - i * 86_400_000)));
    if (v > threshold) streak += 1; else break;
  }
  return streak;
}

/**
 * Consecutive training days → 0-100. Full credit up to 2 days; a hard floor by
 * 8+ days on. Training every day is sustainable for a while and then abruptly
 * is not, so the curve is flat then steep rather than linear.
 */
export function consecutiveToScore(days: number): number {
  if (days <= 2) return 100;
  if (days <= 4) return 92;
  if (days <= 5) return 82;
  if (days <= 6) return 70;
  if (days <= 7) return 58;
  if (days <= 9) return 46;
  return 35;
}

/**
 * Main entry: compute readiness for `date` (defaults to today) using the user's
 * full daily-log + session history and weekly load target.
 */
export function calculateReadiness(
  date: string,
  dailyLogs: DailyLog[],
  sessions: Session[],
  weeklyTarget: number,
  weekStartsOn: 'monday' | 'sunday' = 'sunday',
  sleepNeedHours: number = DEFAULT_SLEEP_NEED_H,
): ReadinessBreakdown {
  const today = dailyLogs.find((l) => l.date === date);

  const recent3Dates = [1, 2, 3].map((n) =>
    toDateString(subDays(parseDateString(date), n)),
  );

  // Recovery component — HRV primary, judged as a z-score against the
  // user's own 30-day ln(rMSSD) mean ± SD when enough readings exist (the
  // Whoop/Garmin methodology; see hrv.ts). Resting HR is BOTH the fallback
  // when HRV is missing AND an active modifier when it's unusually elevated
  // alongside a fine-looking HRV.
  let recovery: { score: number | null; trend: TrendDirection };
  let recoverySource: 'hrv' | 'restingHr' | null;
  let baseline: number | undefined;
  let recoveryRaw: number | undefined;
  let recoveryZ: number | undefined;
  let rhrModifier: number | undefined;
  let hrvSlope: number | undefined;

  const lnStats = hrvLnStats(dailyLogs, date);
  const rStats = rhrStats(dailyLogs, date);

  if (today?.hrv != null && today.hrv > 0) {
    recoverySource = 'hrv';
    recoveryRaw = today.hrv;
    const recent3Hrv = recent3Dates
      .map((d) => dailyLogs.find((l) => l.date === d)?.hrv)
      .filter((v): v is number => typeof v === 'number' && v > 0);
    if (lnStats) {
      baseline = lnStats.displayMean;
      const z = hrvZ(today.hrv, lnStats);
      recoveryZ = Math.round(z * 100) / 100;
      let score = zToScore(z);
      // DIRECTION, not just level. A z-score is a snapshot: on 2026-08-01 this
      // athlete's HRV had fallen four days straight (84 -> 70) and still scored
      // z = -0.35, "normal". The 3-day-mean kicker this replaces was far too
      // weak to catch it — the mean of a falling series sits near its middle.
      // A least-squares slope over 5 days measures the fall itself.
      let trend: TrendDirection = 'flat';
      const slope = hrvSlopeZ(dailyLogs, date, lnStats);
      hrvSlope = slope != null ? Math.round(slope * 1000) / 1000 : undefined;
      if (slope != null) {
        // slope is SD/day; -0.15 SD/day sustained is a marked decline.
        if (slope <= -0.05) {
          trend = 'down';
          score = clamp(score - Math.min(12, Math.round(-slope * 80)), 0, 100);
        } else if (slope >= 0.05) {
          trend = 'up';
          score = clamp(score + Math.min(6, Math.round(slope * 40)), 0, 100);
        }
      }
      recovery = { score, trend };
    } else {
      // < 5 readings — legacy ratio path.
      baseline = rollingHrvBaseline(dailyLogs, date);
      recovery = hrvTrendScore(today.hrv, baseline, recent3Hrv);
    }
    // RHR modifier: elevated resting HR is independent strain evidence even
    // when HRV looks fine — subtract up to 10 when RHR z-score exceeds +1.
    if (recovery.score != null && rStats && today?.restingHr != null && today.restingHr > 0) {
      const zr = rhrZ(today.restingHr, rStats);
      if (zr > 1) {
        rhrModifier = Math.min(10, Math.round((zr - 1) * 8));
        recovery = { ...recovery, score: clamp(recovery.score - rhrModifier, 0, 100) };
      }
    }
  } else if (today?.restingHr != null && today.restingHr > 0) {
    recoverySource = 'restingHr';
    recoveryRaw = today.restingHr;
    const recent3Rhr = recent3Dates
      .map((d) => dailyLogs.find((l) => l.date === d)?.restingHr)
      .filter((v): v is number => typeof v === 'number' && v > 0);
    if (rStats) {
      baseline = rStats.displayMean;
      const z = rhrZ(today.restingHr, rStats); // + = elevated = worse
      recoveryZ = Math.round(z * 100) / 100;
      let score = zToScore(-z);
      let trend: TrendDirection = 'flat';
      if (recent3Rhr.length >= 2) {
        const mean3 = recent3Rhr.reduce((a, b) => a + b, 0) / recent3Rhr.length;
        const z3 = rhrZ(mean3, rStats);
        if (z3 > 0.5) { trend = 'down'; score = clamp(score - 8, 0, 100); }   // RHR rising → worsening
        else if (z3 < -0.5) { trend = 'up'; score = clamp(score + 5, 0, 100); }
      }
      recovery = { score, trend };
    } else {
      baseline = rollingRestingHrBaseline(dailyLogs, date);
      recovery = restingHrScore(today.restingHr, baseline, recent3Rhr);
    }
  } else {
    recovery = { score: null, trend: 'unknown' };
    recoverySource = null;
  }
  const hrv = recovery;

  // Sleep: last 3 nights (including today's log if present)
  const last3Dates = [0, 1, 2].map((n) =>
    toDateString(subDays(parseDateString(date), n)),
  );
  // One slot per night, oldest → newest, holes preserved: `sleepTrendScore`
  // weights the LAST entry as last night, so compacting the array would let a
  // two-day-old reading masquerade as this morning's.
  const sleepNights: SleepNight[] = last3Dates
    .map((d) => {
      const l = dailyLogs.find((x) => x.date === d);
      return { hours: l?.sleepHours, quality: l?.sleepQuality };
    })
    .reverse();
  const sleepBase = sleepTrendScore(sleepNights);

  // Sleep-debt penalty. `sleepDebt` already existed in health.ts and readiness
  // ignored it entirely — three good nights after a bad week read the same as
  // three good nights after a good one. Debt under 2 h is noise; past that it
  // costs 1.25 points per hour, reaching the full −10 only at the 10 h cap
  // `sleepDebt` itself imposes. A steeper slope pinned this at −10 on half the
  // days of the real 21-day window, which is the plateau failure this whole
  // redesign exists to remove.
  const debt = sleepDebt(dailyLogs, date, sleepNeedHours);
  const debtPenalty = debt.nightsLogged >= 3
    ? Math.min(10, Math.round(Math.max(0, debt.hours - 2) * 1.25))
    : 0;
  const sleep = sleepBase.score != null
    ? { ...sleepBase, score: clamp(sleepBase.score - debtPenalty, 0, 100) }
    : sleepBase;

  // ------------------------------------------------------------------
  // FATIGUE component — Form (fitness − fatigue), NOT the ACWR curve.
  //
  // `loadBalanceFromAcwr` returns a flat 100 for any ratio in 0.80-1.30. This
  // athlete's adjusted ACWR lives at 1.10-1.32, so the old load term read
  // exactly 100 on 16 of 21 consecutive days and took only three distinct
  // values in a month — 15% of the headline number was a constant that could
  // only prop the score up. Form is a difference rather than a banded ratio and
  // therefore cannot plateau.
  // ------------------------------------------------------------------
  const { startStr, endStr } = weekRange(parseDateString(date), weekStartsOn);
  const weekSessions = sessions.filter((s) => isInRange(s.date, startStr, endStr));
  const weekly = calculateWeeklyLoad(weekSessions, weeklyTarget);

  const form = calculateLoadForm(sessions, dailyLogs, parseDateString(date));
  const hasChronic = form.band !== 'unknown' && form.chronicEwma > 0;
  const acwr = form.adjustedRatio > 0 ? form.adjustedRatio : form.ratio;

  const fitSeries = calculateFitnessSeries(sessions, { through: parseDateString(date) });
  const todayFit = fitSeries.length ? fitSeries[fitSeries.length - 1] : undefined;
  const formValue = todayFit?.form;
  const loadScoreVal = formValue != null && hasChronic ? formToScore(formValue) : null;
  const loadTrend: TrendDirection = formValue == null ? 'unknown'
    : formValue < -12 ? 'down' : formValue > 5 ? 'up' : 'flat';
  const load = { score: loadScoreVal, trend: loadTrend };

  // ------------------------------------------------------------------
  // RHYTHM component — consecutive training days without recovery.
  //
  // Entirely new. This athlete reached NINE consecutive days with load and the
  // model had no term for it at all. Uses the same active-recovery rule as the
  // training-balance card, so a sauna day counts as recovery rather than as a
  // seventh training day.
  // ------------------------------------------------------------------
  const consecutive = consecutiveTrainingDays(sessions, date);
  const rhythmScore = consecutiveToScore(consecutive);

  // Weighted composite, renormalize across present components.
  const weights = [
    { v: hrv.score, w: 0.40 },
    { v: sleep.score, w: 0.25 },
    { v: load.score, w: 0.20 },
    { v: rhythmScore, w: 0.15 },
  ];
  let weightSum = 0;
  let scoreSum = 0;
  for (const c of weights) {
    if (c.v == null) continue;
    weightSum += c.w;
    scoreSum += c.v * c.w;
  }
  let score = weightSum > 0 ? Math.round(scoreSum / weightSum) : 0;

  // Yesterday-strain kicker (Whoop-style strain → next-morning readiness):
  // an unusually hard day costs readiness today even before HRV/sleep react.
  let yesterdayKicker: number | undefined;
  if (hasChronic && score > 0) {
    const yesterday = toDateString(subDays(parseDateString(date), 1));
    const yLoad = sessions
      .filter((s) => s.date === yesterday && isCompletedSession(s))
      .reduce((a, s) => a + (s.loadScore ?? 0), 0);
    const chronicDaily = form.chronicEwma / 7;
    if (chronicDaily > 0) {
      const yRatio = yLoad / chronicDaily;
      if (yRatio > 1.5) {
        yesterdayKicker = Math.min(8, Math.round((yRatio - 1.5) * 6));
        score = Math.max(0, score - yesterdayKicker);
      }
    }
  }

  return {
    score,
    hrv: hrv.score,
    sleep: sleep.score,
    load: load.score,
    hrvTrend: hrv.trend,
    sleepTrend: sleep.trend,
    loadTrend: load.trend,
    recoverySource,
    hrvBaseline: baseline,
    sleepAvg3d: sleep.avg3,
    weeklyLoadPercent: weekly.percentProjected,
    recoveryRaw,
    sleepQualityAvg3d: sleep.qualityAvg3,
    weeklyLoadAbsolute: weekly.totalProjected,
    recoveryZ,
    hrvSlope,
    rhrModifier,
    yesterdayKicker,
    sleepDebtPenalty: debtPenalty > 0 ? debtPenalty : undefined,
    sleepDebtHours: debt.nightsLogged > 0 ? debt.hours : undefined,
    loadAcwr: hasChronic ? Math.round(acwr * 100) / 100 : undefined,
    formValue: formValue != null ? Math.round(formValue * 10) / 10 : undefined,
    consecutiveTrainingDays: consecutive,
    rhythm: rhythmScore,
  };
}

export function readinessBand(score: number): { label: string; color: string; verdict: string } {
  if (score >= 85) return { label: 'Primed',     color: '#34D399', verdict: 'Go hard.' };
  if (score >= 70) return { label: 'Ready',      color: '#4F8CFF', verdict: 'Solid training day.' };
  if (score >= 55) return { label: 'Caution',    color: '#FFD23F', verdict: 'Train, but keep it controlled.' };
  if (score >= 40) return { label: 'Drained',    color: '#F59E0B', verdict: 'Light or technical only.' };
  return                 { label: 'Recover',    color: '#EF4444', verdict: 'Rest or active recovery.' };
}

