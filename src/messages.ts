/**
 * Today's Read — the one sentence under the readiness ring on Today.
 *
 * WHAT THIS REPLACED, AND WHY. The old `generateSmartMessage` branched on two
 * inputs: this week's completed load as a % of target, and whether either of
 * the last two days had an RPE ≥ 7 session. Replayed over 60 real days it
 * produced **five sentence templates**, put 33 of those days on one of them
 * ("Light week (X%)"), and the only thing that varied was a percentage the load
 * bar DIRECTLY BENEATH IT already displays. It was the card's most prominent
 * sentence spent restating its own progress bar.
 *
 * Meanwhile the app computes — and could not mention — the multi-day HRV slope,
 * Form, monotony, sleep debt, consecutive training days, body battery, the
 * ACWR, the athlete's actual weekly routine, and the competition phase. On
 * 2026-08-01 the honest read was "HRV has fallen four days running"; what it
 * said was "Productive at 73% of weekly target".
 *
 * THE MODEL. Not a branch tree — a set of independent CANDIDATE generators,
 * each of which either fires with a severity or stays silent. The highest
 * severity wins and is rendered as `claim — action.`. Adding a new observation
 * means adding one generator, not re-threading an if/else chain.
 *
 * RULE-BASED AND INSTANT. No API call: the LLM path already exists as
 * `DailyInsightCard` (one cached call per day, advice for TOMORROW). These two
 * stay distinct — Today's Read says *what is true right now*, the insight card
 * says *what to do tomorrow*.
 *
 * THE ANTI-DECORATION RULE (CONTEXT.md): a candidate that can never fire is
 * dead code, and one that always fires is the plateau again. `scripts/
 * todays-read.test.ts` replays 90 days and asserts both directions.
 *
 * PURE module (RN-free — consumed by web/; guarded by check-pure-core).
 */

import { Session } from './types';
import { WeeklyLoad, getLoadZone, isCompletedSession } from './load';
import { subDays } from 'date-fns';
import { toDateString } from './dates';

/** Everything a candidate may look at. All of it is already computed on Today. */
export interface ReadContext {
  /** Local YYYY-MM-DD for the day being described. */
  date: string;
  weekly: WeeklyLoad;
  sessions: Session[];
  /** From `calculateReadiness`. */
  readiness?: {
    score: number;
    hrvSlope?: number;
    recoveryZ?: number;
    rhrModifier?: number;
    consecutiveTrainingDays?: number;
    sleepDebtHours?: number;
    sleepDebtPenalty?: number;
    recoverySource?: 'hrv' | 'restingHr' | null;
  };
  /** From `currentFitness`. */
  fitness?: { form: number; zone: { label: string } };
  /** From `calculateLoadForm`. */
  loadForm?: { adjustedRatio: number };
  /** From `calculateMonotony`. */
  monotony?: { monotonyIndex: number; trainingDays: number; band: { label: string } };
  /** Last night's sleep, hours. */
  lastNightSleep?: number;
  /** The user's nightly need, hours. */
  sleepNeedHours?: number;
  /** From `competitionPhase`. */
  phase?: { key: string; label: string; daysOut: number };
  /** Each of the last few days' end-of-day battery, oldest first. */
  recentBattery?: number[];
  /** How often this weekday is trained, 0-1, from `deriveRoutine`. */
  weekdayTrainingRate?: number;
  /** Hour of day, 0-23 — a few candidates only make sense in the evening. */
  hour?: number;
}

export interface TodaysRead {
  key: string;
  severity: number;
  /** What is true. */
  claim: string;
  /** What to do about it. */
  action: string;
  /** The number behind the claim, for the info modal — not the sentence. */
  evidence?: string;
}

/** Longest sentence we will render. Anything more stops being a glance. */
const MAX_CHARS = 120;

type Generator = (c: ReadContext) => TodaysRead | undefined;

/**
 * The candidates, in no particular order — ranking is by severity at runtime.
 *
 * Phrasing rule, shared with `src/api/insights.ts`: MODIFY the usual session,
 * never propose skipping a day this athlete always trains. "Keep tonight's
 * rounds light" lands; "take a rest day" gets ignored.
 */
const GENERATORS: Generator[] = [
  // --- recovery direction ------------------------------------------------
  function hrvFalling(c) {
    const slope = c.readiness?.hrvSlope;
    if (slope == null || slope > -0.15) return undefined;
    return {
      key: 'hrv-falling',
      severity: Math.min(95, 60 + Math.abs(slope) * 100),
      claim: 'HRV has been falling for days',
      action: 'keep today technical rather than hard',
      evidence: `${slope.toFixed(2)} SD/day over 5 days`,
    };
  },

  function rhrElevated(c) {
    const mod = c.readiness?.rhrModifier;
    if (mod == null || mod < 5) return undefined;
    return {
      key: 'rhr-elevated',
      severity: 50 + mod,
      claim: 'Resting HR is up on your normal',
      action: 'treat today as a moderate day',
      evidence: `−${mod} on the recovery score`,
    };
  },

  // --- accumulated fatigue ----------------------------------------------
  function deepFatigue(c) {
    const form = c.fitness?.form;
    if (form == null || form >= -30) return undefined;
    return {
      key: 'deep-fatigue',
      severity: 85,
      claim: `Form is down at ${Math.round(form)}`,
      action: 'this is a week to back off, not push',
      evidence: `fitness − fatigue = ${form.toFixed(1)}`,
    };
  },

  function loadSpike(c) {
    const ratio = c.loadForm?.adjustedRatio;
    if (ratio == null || ratio <= 1.5) return undefined;
    return {
      key: 'load-spike',
      severity: 80,
      claim: `This week is ${ratio.toFixed(2)}× your usual load`,
      action: 'hold the volume here for a few days',
      evidence: `acute:chronic ${ratio.toFixed(2)}`,
    };
  },

  // --- sleep -------------------------------------------------------------
  function shortNight(c) {
    const slept = c.lastNightSleep;
    const need = c.sleepNeedHours ?? 8;
    // A stored 0 means "no sleep logged", not "slept zero hours" — without this
    // the replay produced "Only 0.0 h last night" on an unlogged day.
    if (slept == null || slept <= 0 || slept >= need - 1.5) return undefined;
    return {
      key: 'short-night',
      severity: 55 + Math.min(20, (need - slept - 1.5) * 10),
      claim: `Only ${slept.toFixed(1)} h last night`,
      action: 'drop the hard rounds, keep the skill work',
      evidence: `${(need - slept).toFixed(1)} h under your ${need} h need`,
    };
  },

  function sleepDebt(c) {
    const debt = c.readiness?.sleepDebtHours;
    if (debt == null || debt < 3) return undefined;
    return {
      key: 'sleep-debt',
      severity: 45 + (debt - 3) * 6,
      claim: `${debt.toFixed(1)} h of sleep debt has built up`,
      action: 'an early night buys more than an extra session',
      evidence: `over the last 7 nights`,
    };
  },

  // --- rhythm ------------------------------------------------------------
  function grinding(c) {
    const days = c.readiness?.consecutiveTrainingDays;
    if (days == null || days < 6) return undefined;
    return {
      key: 'grinding',
      severity: 40 + (days - 6) * 8,
      claim: `${days} days on the trot`,
      action: 'make one of the next two genuinely easy',
      evidence: `${days} consecutive days carrying load`,
    };
  },

  function noContrast(c) {
    const m = c.monotony;
    if (!m || m.monotonyIndex < 1.0 || m.trainingDays < 6) return undefined;
    return {
      key: 'no-contrast',
      severity: 50,
      claim: 'Every session is costing about the same',
      action: 'push one day harder and let another be properly easy',
      evidence: `monotony index ${m.monotonyIndex.toFixed(2)} across ${m.trainingDays} days`,
    };
  },

  // --- body battery ------------------------------------------------------
  function batteryFloor(c) {
    const b = c.recentBattery;
    if (!b || b.length < 4) return undefined;
    const low = b.slice(-4).filter((v) => v < 15).length;
    if (low < 3) return undefined;
    return {
      key: 'battery-floor',
      severity: 55,
      claim: 'You have ended empty most of this week',
      action: 'eat properly and get to bed early',
      evidence: `${low} of the last 4 days ended under 15`,
    };
  },

  // --- competition -------------------------------------------------------
  function competition(c) {
    const p = c.phase;
    if (!p || (p.key !== 'taper' && p.key !== 'race-week')) return undefined;
    return {
      key: 'competition',
      severity: 70,
      claim: `${p.daysOut} days out, ${p.label.toLowerCase()}`,
      action: 'sharpness over volume from here',
      evidence: `${p.daysOut} days to competition`,
    };
  },

  // --- green light -------------------------------------------------------
  function readyToPush(c) {
    const r = c.readiness;
    if (!r || r.score < 85) return undefined;
    if ((c.fitness?.form ?? 0) <= -10) return undefined;
    if ((r.consecutiveTrainingDays ?? 0) > 3) return undefined;
    return {
      key: 'ready-to-push',
      severity: 35,
      claim: `Readiness ${r.score} and you are fresh`,
      action: 'this is the day to go after it',
      evidence: `readiness ${r.score}, form ${(c.fitness?.form ?? 0).toFixed(0)}`,
    };
  },

  // --- routine nudge -----------------------------------------------------
  function routineCue(c) {
    if ((c.weekdayTrainingRate ?? 0) < 0.7) return undefined;
    if ((c.hour ?? 0) < 18) return undefined;
    const trainedToday = c.sessions.some((s) => s.date === c.date && isCompletedSession(s));
    if (trainedToday) return undefined;
    return {
      key: 'routine-cue',
      severity: 25,
      claim: 'You usually train today',
      action: 'even a short technical session keeps the week intact',
      evidence: `${Math.round((c.weekdayTrainingRate ?? 0) * 100)}% of weeks`,
    };
  },

  // --- fallback: the old logic, demoted to what it is --------------------
  function volume(c) {
    const pct = c.weekly.percentCompleted;
    const zone = getLoadZone(pct);
    if (pct >= 110) {
      return {
        key: 'volume-over', severity: 12,
        claim: `${Math.round(pct)}% of your weekly target already`,
        action: 'recovery is the work now',
      };
    }
    if (pct >= 90) {
      return {
        key: 'volume-high', severity: 11,
        claim: `${Math.round(pct)}% of target with days to go`,
        action: 'keep today technical',
      };
    }
    if (pct >= 40) {
      return {
        key: 'volume-mid', severity: 10,
        claim: `${zone.label} week at ${Math.round(pct)}%`,
        action: 'a normal session fits well today',
      };
    }
    return {
      key: 'volume-light', severity: 10,
      claim: `Light week so far at ${Math.round(pct)}%`,
      action: 'good day to add one if energy is there',
    };
  },
];

/**
 * The single most important true thing about today, or undefined if there is
 * genuinely nothing to say (the fallback means that should not happen).
 *
 * Ties break toward the LOWER severity's opposite — i.e. the first generator
 * listed wins — which keeps ordering deterministic across renders.
 */
export function pickTodaysRead(ctx: ReadContext): TodaysRead | undefined {
  let best: TodaysRead | undefined;
  for (const gen of GENERATORS) {
    const c = gen(ctx);
    if (c && (!best || c.severity > best.severity)) best = c;
  }
  return best;
}

/** Render a candidate as the sentence shown on the card. */
export function formatTodaysRead(read: TodaysRead | undefined): string {
  if (!read) return '';
  const s = `${read.claim} — ${read.action}.`;
  return s.length <= MAX_CHARS ? s : `${read.claim}.`;
}

/** Convenience: context in, sentence out. */
export function generateTodaysRead(ctx: ReadContext): string {
  return formatTodaysRead(pickTodaysRead(ctx));
}

/**
 * @deprecated Superseded by `generateTodaysRead`, which sees the whole picture
 * rather than only this week's volume. Kept because the web dashboard still
 * calls it and has no readiness context assembled yet.
 */
export function generateSmartMessage(
  weekly: WeeklyLoad,
  allSessions: Session[]
): string {
  const pct = weekly.percentCompleted;
  const zone = getLoadZone(pct);

  const yesterday = toDateString(subDays(new Date(), 1));
  const dayBefore = toDateString(subDays(new Date(), 2));
  const hard = (date: string) => allSessions.some(
    (s) => s.date === date && isCompletedSession(s) && (s.intensity ?? 0) >= 7,
  );

  if (hard(yesterday) && hard(dayBefore)) {
    return 'You trained hard two days in a row. Consider making today lower-intensity.';
  }
  if (pct >= 110) {
    return `Overreaching territory (${Math.round(pct)}% of target). Prioritize recovery — sauna, mobility, or rest.`;
  }
  if (pct >= 90) {
    return `High load already (${Math.round(pct)}%). Keep today technical or recovery-focused.`;
  }
  if (pct >= 70) {
    return `${zone.label} at ${Math.round(pct)}% of weekly target. Tonight is fine — avoid extra hard rounds.`;
  }
  if (pct >= 40) {
    return `Moderate week so far (${Math.round(pct)}%). Solid pace — a normal session today fits well.`;
  }
  return `Light week (${Math.round(pct)}% so far). Good day to add a lift, run, or BJJ if energy is good.`;
}

export function projectedMessage(
  currentProjectedPct: number,
  newPct: number
): { label: string; tone: 'light' | 'moderate' | 'heavy' } {
  const delta = newPct - currentProjectedPct;
  if (delta < 5) return { label: 'Light addition', tone: 'light' };
  if (delta < 15) return { label: 'Moderate addition', tone: 'moderate' };
  return { label: 'High addition', tone: 'heavy' };
}
