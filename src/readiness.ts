/**
 * Training Readiness — a forward-looking score (0-100) for "should I train hard
 * today?". Distinct from the wellness score:
 *
 *   - Wellness  : today snapshot of recovery state (HRV/sleep/load balance).
 *   - Readiness : trend-aware, weighted heavily toward HRV + sleep, with
 *                 training load acting as a smaller modifier.
 *
 * Weighting (per user request):
 *     0.50 * recovery   — biggest signal. HRV as a z-score against the user's
 *                         own 30-day ln(rMSSD) mean ± SD (+3-day trend in
 *                         z-space); resting HR is the fallback when HRV is
 *                         missing AND an active modifier (−up to 10) when
 *                         unusually elevated alongside good HRV.
 *     0.35 * sleepTrend — second; uses last 3 nights vs ideal 8h
 *     0.15 * loadBalance — EWMA ACWR (shared curve with wellness); completed
 *                         sessions only, so planned weeks don't move today.
 * Plus a subtractive "yesterday-strain kicker" (−up to 8) when yesterday's
 * load was > 1.5× the chronic daily rate.
 *
 * Missing components renormalize across whatever data IS present.
 */

import { DailyLog, Session } from './types';
import {
  hrvLnStats, hrvZ, rhrStats, rhrZ, rollingHrvBaseline, rollingRestingHrBaseline, zToScore,
} from './hrv';
import { calculateWeeklyLoad, isCompletedSession } from './load';
import { clamp } from './num';
import { calculateLoadForm } from './load-form';
import { loadBalanceFromAcwr } from './wellness';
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
  /** The EWMA ACWR the load component was scored from. */
  loadAcwr?: number;
}

export type TrendDirection = 'up' | 'down' | 'flat' | 'unknown';

const SLEEP_IDEAL = 8;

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

/**
 * Sleep-trend component: uses last 3 nights' average hours and quality.
 * One bad night isn't crushing; two in a row is.
 */
function sleepTrendScore(
  hoursSeq: number[],
  qualitySeq: number[],
): { score: number | null; trend: TrendDirection; avg3?: number; qualityAvg3?: number } {
  if (hoursSeq.length === 0 && qualitySeq.length === 0) {
    return { score: null, trend: 'unknown' };
  }

  let hoursScore: number | null = null;
  let avg3: number | undefined;
  if (hoursSeq.length > 0) {
    const avg = hoursSeq.reduce((a, b) => a + b, 0) / hoursSeq.length;
    avg3 = avg;
    if (avg >= 7 && avg <= 9.5) hoursScore = 100;
    else if (avg < 7) hoursScore = Math.max(0, 100 - (7 - avg) * 30);
    else hoursScore = Math.max(0, 100 - (avg - 9.5) * 15);
  }

  let qualityScore: number | null = null;
  let qualityAvg3: number | undefined;
  if (qualitySeq.length > 0) {
    const avgQ = qualitySeq.reduce((a, b) => a + b, 0) / qualitySeq.length;
    qualityAvg3 = avgQ;
    qualityScore = Math.min(100, Math.max(0, avgQ));
  }

  let combined: number | null;
  if (hoursScore == null) combined = qualityScore;
  else if (qualityScore == null) combined = hoursScore;
  else combined = 0.6 * hoursScore + 0.4 * qualityScore;

  // Trend: compare most recent night to the rest
  let trend: TrendDirection = 'flat';
  if (hoursSeq.length >= 2) {
    const last = hoursSeq[hoursSeq.length - 1];
    const earlier = hoursSeq.slice(0, -1).reduce((a, b) => a + b, 0) / (hoursSeq.length - 1);
    if (last - earlier > 0.5) trend = 'up';
    else if (earlier - last > 0.5) trend = 'down';
  }

  return { score: combined, trend, avg3, qualityAvg3 };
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
      // Trend kicker in z-space: is the 3-day mean sitting above/below normal?
      let trend: TrendDirection = 'flat';
      if (recent3Hrv.length >= 2) {
        const mean3 = recent3Hrv.reduce((a, b) => a + b, 0) / recent3Hrv.length;
        const z3 = hrvZ(mean3, lnStats);
        if (z3 > 0.5) { trend = 'up'; score = clamp(score + 5, 0, 100); }
        else if (z3 < -0.5) { trend = 'down'; score = clamp(score - 8, 0, 100); }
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
  const sleepHoursSeq = last3Dates
    .map((d) => dailyLogs.find((l) => l.date === d)?.sleepHours)
    .filter((v): v is number => typeof v === 'number' && v > 0)
    .reverse(); // oldest → newest for trend calc
  const sleepQualSeq = last3Dates
    .map((d) => dailyLogs.find((l) => l.date === d)?.sleepQuality)
    .filter((v): v is number => typeof v === 'number' && v > 0)
    .reverse();
  const sleep = sleepTrendScore(sleepHoursSeq, sleepQualSeq);

  // Load component — EWMA ACWR, same curve wellness uses (COMPLETED sessions
  // only, so a hard week you merely PLANNED doesn't lower today's readiness).
  // Weekly % of target is kept for display only.
  const { startStr, endStr } = weekRange(parseDateString(date), weekStartsOn);
  const weekSessions = sessions.filter((s) => isInRange(s.date, startStr, endStr));
  const weekly = calculateWeeklyLoad(weekSessions, weeklyTarget);

  const form = calculateLoadForm(sessions, dailyLogs, parseDateString(date));
  const hasChronic = form.band !== 'unknown' && form.chronicEwma > 0;
  const acwr = form.adjustedRatio > 0 ? form.adjustedRatio : form.ratio;
  const loadScoreVal = loadBalanceFromAcwr(acwr, hasChronic);
  const loadTrend: TrendDirection = !hasChronic ? 'unknown'
    : acwr > 1.1 ? 'up' : acwr < 0.9 ? 'down' : 'flat';
  const load = { score: loadScoreVal, trend: loadTrend };

  // Weighted composite, renormalize across present components
  const weights = [
    { v: hrv.score, w: 0.50 },
    { v: sleep.score, w: 0.35 },
    { v: load.score, w: 0.15 },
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
    rhrModifier,
    yesterdayKicker,
    loadAcwr: hasChronic ? Math.round(acwr * 100) / 100 : undefined,
  };
}

export function readinessBand(score: number): { label: string; color: string; verdict: string } {
  if (score >= 85) return { label: 'Primed',     color: '#34D399', verdict: 'Go hard.' };
  if (score >= 70) return { label: 'Ready',      color: '#4F8CFF', verdict: 'Solid training day.' };
  if (score >= 55) return { label: 'Caution',    color: '#FFD23F', verdict: 'Train, but keep it controlled.' };
  if (score >= 40) return { label: 'Drained',    color: '#F59E0B', verdict: 'Light or technical only.' };
  return                 { label: 'Recover',    color: '#EF4444', verdict: 'Rest or active recovery.' };
}

