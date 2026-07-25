/**
 * Load Form — Acute:Chronic Workload Ratio (ACWR), the sport-science
 * standard for "are you doing too much vs your recent baseline?"
 *
 * We DO NOT change the per-session `loadScore` formula (that's defined in
 * load.ts as the calorie/MET-equivalent model: baseEnergyEquivalent ×
 * stressMultiplier).
 *
 * This is a *derived* aggregate that uses the same loadScore values to
 * answer a different question:
 *
 *   acute   = sum of the last 7 days of loadScores
 *   chronic = sum of the last 28 days of loadScores, scaled to a 7-day equivalent
 *   ratio   = acute / chronic
 *
 * Why ACWR matters: research (Gabbett et al.) consistently associates
 * sudden spikes in acute load relative to chronic capacity with
 * non-contact injury risk. The "sweet spot" is ratio 0.8-1.3 — you're
 * pushing slightly above your baseline without spiking.
 *
 * Bands:
 *   < 0.8        Fresh / detrained
 *   0.8 - 1.3    Optimal — productive overload
 *   1.3 - 1.5    High — proceed with care, monitor recovery
 *   1.5 - 2.0    Overreaching — injury risk elevated
 *   > 2.0        Spike — pull back this week
 *
 * Recovery-aware modulation (forward-looking): we also expose a
 * recovery-adjusted ratio that adds 10% to the acute load when recent
 * HRV is below baseline AND sleep is short — same physical load feels
 * heavier when undercooked. This is an editorial nudge, not part of the
 * canonical ACWR; it's surfaced as `adjustedRatio`.
 */

import { Session, DailyLog } from './types';
import { parseDateString, toDateString } from './dates';
import { subDays } from 'date-fns';
import { rollingHrvBaseline } from './hrv';

export type LoadFormBand =
  | 'unknown' | 'fresh' | 'optimal' | 'high' | 'overreach' | 'spike';

export interface LoadForm {
  acuteLoad: number;        // rolling sum, last 7 days (display/back-compat)
  chronicLoad: number;      // rolling 28-day sum / 4 (display/back-compat)
  /** EWMA acute load as a 7-day-equivalent (daily EWMA rate × 7). */
  acuteEwma: number;
  /** EWMA chronic load as a 7-day-equivalent (daily EWMA rate × 7). */
  chronicEwma: number;
  ratio: number;            // acuteEWMA / chronicEWMA (uncoupled)
  adjustedRatio: number;    // ratio with the recovery bump on acute
  /** Adaptive weekly band your body is currently adapted to: chronic × [0.8, 1.3]. */
  optimalWeekLow: number;
  optimalWeekHigh: number;
  band: LoadFormBand;
  bandLabel: string;
  bandColor: string;
  verdict: string;
  recoveryPenaltyPct: number;  // how much we bumped the acute load (0-15%)
}

/** EWMA smoothing factors — λ = 2/(N+1), the standard span mapping. */
const LAMBDA_ACUTE = 2 / (7 + 1);
const LAMBDA_CHRONIC = 2 / (28 + 1);

export function calculateLoadForm(
  sessions: Session[],
  dailyLogs: DailyLog[],
  reference: Date = new Date(),
): LoadForm {
  const refStr = toDateString(reference);

  // Rolling sums (kept for charts/back-compat display) + the daily series
  // that feeds the EWMA. Completed/Partial only; future-dated ignored.
  let acute = 0;
  let chronic28 = 0;
  const dailyTotals = new Map<number, number>(); // ageDays → load
  let oldestAge = 0;
  for (const s of sessions) {
    if (s.status !== 'Completed' && s.status !== 'Partial') continue;
    const ageDays = daysBetween(s.date, refStr);
    if (ageDays < 0) continue;             // future-dated
    const score = s.loadScore ?? 0;
    if (ageDays < 7)  acute += score;
    if (ageDays < 28) chronic28 += score;
    dailyTotals.set(ageDays, (dailyTotals.get(ageDays) ?? 0) + score);
    if (ageDays > oldestAge) oldestAge = ageDays;
  }
  const chronic = chronic28 / 4;

  // EWMA acute/chronic (Williams et al.: exponentially-weighted ACWR is more
  // spike-sensitive than rolling averages, and uncoupled by construction —
  // recent days don't sit inside their own denominator window the same way).
  // Step day-by-day from the oldest session THROUGH YESTERDAY, including
  // zero-load days (decay between sessions is the whole point). Today only
  // steps in once it actually has load — otherwise every quiet morning would
  // decay the acute EWMA 25% before the day's training happened, dipping the
  // ratio intraday. Cap the walk at 120 days (older contributions are
  // numerically negligible).
  const walk = Math.min(oldestAge, 120);
  let acuteEwmaRate = 0;
  let chronicEwmaRate = 0;
  for (let age = walk; age >= 1; age--) {
    const dayLoad = dailyTotals.get(age) ?? 0;
    acuteEwmaRate = acuteEwmaRate + LAMBDA_ACUTE * (dayLoad - acuteEwmaRate);
    chronicEwmaRate = chronicEwmaRate + LAMBDA_CHRONIC * (dayLoad - chronicEwmaRate);
  }
  const todayLoad = dailyTotals.get(0);
  if (todayLoad != null && todayLoad > 0) {
    acuteEwmaRate = acuteEwmaRate + LAMBDA_ACUTE * (todayLoad - acuteEwmaRate);
    chronicEwmaRate = chronicEwmaRate + LAMBDA_CHRONIC * (todayLoad - chronicEwmaRate);
  }

  // Recovery-aware bump: if avg HRV last 7d is < 95% of baseline AND avg sleep
  // < 7h, treat the same acute load as harder by up to +15%. Applied to the
  // EWMA acute rate (the scoring signal).
  const last7 = lastNDailyLogs(dailyLogs, refStr, 7);
  const hrvVals = last7.map((l) => l.hrv).filter(isPosNum);
  const sleepVals = last7.map((l) => l.sleepHours).filter(isPosNum);
  const baseline = rollingHrvBaseline(dailyLogs, refStr) ?? 0;
  const avgHrv = mean(hrvVals);
  const avgSleep = mean(sleepVals);
  let penalty = 0;
  if (avgHrv != null && baseline > 0 && avgHrv / baseline < 0.95) penalty += 7;
  if (avgSleep != null && avgSleep < 7) penalty += 8;
  penalty = Math.min(15, penalty);

  const hasChronic = chronicEwmaRate > 0 && chronic > 0;
  const ratio = hasChronic ? acuteEwmaRate / chronicEwmaRate : 0;
  const adjustedRatio = hasChronic ? (acuteEwmaRate * (1 + penalty / 100)) / chronicEwmaRate : 0;

  // Adaptive optimal-load band (Garmin-style): the weekly load your chronic
  // fitness is adapted to, ×0.8–1.3 (the ACWR sweet spot).
  const optimalWeekLow = hasChronic ? Math.round(chronicEwmaRate * 7 * 0.8) : 0;
  const optimalWeekHigh = hasChronic ? Math.round(chronicEwmaRate * 7 * 1.3) : 0;

  // Band classification uses the adjusted ratio when present, else raw.
  const r = hasChronic ? adjustedRatio : 0;
  let band: LoadFormBand;
  let bandLabel: string;
  let bandColor: string;
  let verdict: string;

  if (!hasChronic) {
    band = 'unknown';     bandLabel = 'No baseline yet'; bandColor = '#9AA4B2';
    verdict = 'Log a few weeks of sessions before this ratio is meaningful.';
  } else if (r < 0.8) {
    band = 'fresh';       bandLabel = 'Fresh';           bandColor = '#22D3EE';
    verdict = 'Below your recent baseline — room to push this week.';
  } else if (r <= 1.3) {
    band = 'optimal';     bandLabel = 'Optimal';         bandColor = '#34D399';
    verdict = 'Productive overload zone — sweet spot for adaptation.';
  } else if (r <= 1.5) {
    band = 'high';        bandLabel = 'High';            bandColor = '#FFD23F';
    verdict = 'Above-target load — watch recovery markers tomorrow.';
  } else if (r <= 2.0) {
    band = 'overreach';   bandLabel = 'Overreaching';    bandColor = '#F59E0B';
    verdict = 'Acute load is well above chronic — easy day strongly recommended.';
  } else {
    band = 'spike';       bandLabel = 'Spike';           bandColor = '#EF4444';
    verdict = 'Big jump above your baseline — pull back to reduce injury risk.';
  }

  return {
    acuteLoad: Math.round(acute),
    chronicLoad: Math.round(chronic),
    acuteEwma: Math.round(acuteEwmaRate * 7),
    chronicEwma: Math.round(chronicEwmaRate * 7),
    ratio,
    adjustedRatio,
    optimalWeekLow,
    optimalWeekHigh,
    band,
    bandLabel,
    bandColor,
    verdict,
    recoveryPenaltyPct: penalty,
  };
}

// --- helpers --------------------------------------------------------------

function daysBetween(dateStrA: string, dateStrB: string): number {
  const a = parseDateString(dateStrA).getTime();
  const b = parseDateString(dateStrB).getTime();
  return Math.round((b - a) / 86_400_000);
}

function isPosNum(v: unknown): v is number {
  return typeof v === 'number' && v > 0;
}

function mean(arr: number[]): number | null {
  if (arr.length === 0) return null;
  return arr.reduce((a, b) => a + b, 0) / arr.length;
}

function lastNDailyLogs(logs: DailyLog[], refStr: string, n: number): DailyLog[] {
  const refDate = parseDateString(refStr);
  const out: DailyLog[] = [];
  for (let i = 0; i < n; i++) {
    const d = toDateString(subDays(refDate, i));
    const log = logs.find((l) => l.date === d);
    if (log) out.push(log);
  }
  return out;
}
