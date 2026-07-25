/**
 * Competition-focused training feedback: Foster monotony/strain, and where you
 * are relative to a target competition date.
 *
 * WHY THIS EXISTS. ACWR is the app's main load-balance signal, but on this
 * athlete's real four weeks it read 0.88 / 1.19 / 1.23 — "Optimal" every single
 * week. A metric that never moves can't warn you about anything. That's not an
 * ACWR bug; it's what ACWR does when your weekly volume is consistent, which is
 * exactly what a disciplined athlete's volume looks like.
 *
 * Monotony catches what ACWR structurally cannot: the *distribution* of load
 * inside the week. Training 500 points a day, seven days a week, and training
 * 1,750 twice with five days off, are the same weekly total and the same ACWR —
 * but the first has no recovery in it at all. Foster's work on this is the
 * classic finding that illness and stagnation track monotony and strain rather
 * than volume.
 *
 * PURE module (RN-free — consumed by web/ too; guarded by check-pure-core).
 */

import { Session } from './types';
import { parseDateString, toDateString } from './dates';
import { isCompletedSession } from './load';
import { clamp } from './num';

// --- Foster monotony & strain ----------------------------------------------

export interface TrainingMonotony {
  /** Mean daily load across the window. */
  meanDailyLoad: number;
  /** Standard deviation of daily load (population). */
  sdDailyLoad: number;
  /** meanDaily / sdDaily — how SAME every day is. Higher is worse. */
  monotony: number;
  /** Total load × monotony — Foster's strain. */
  strain: number;
  /** Total load over the window. */
  totalLoad: number;
  /** Days in the window with zero load. */
  restDays: number;
  band: MonotonyBand;
}

export type MonotonyBandKey = 'varied' | 'balanced' | 'repetitive' | 'monotonous';

export interface MonotonyBand {
  key: MonotonyBandKey;
  label: string;
  color: string;
  /** One line the athlete can act on. */
  advice: string;
}

/**
 * Foster's thresholds. Below 1.5 the week has real hard/easy contrast; above
 * 2.0 it's grinding the same stimulus daily, which is where the injury and
 * illness signal shows up.
 */
export function monotonyBand(monotony: number, restDays: number): MonotonyBand {
  if (monotony >= 2.0) {
    return {
      key: 'monotonous', label: 'Monotonous', color: '#FF2D6B',
      advice: restDays === 0
        ? 'Same load every day with no rest day. Take one, or make one day genuinely easy.'
        : 'Your hard and easy days look the same. Push the hard ones harder and the easy ones easier.',
    };
  }
  if (monotony >= 1.5) {
    return {
      key: 'repetitive', label: 'Repetitive', color: '#FFE93D',
      advice: 'Not much contrast between days. One deliberately light day would sharpen the hard ones.',
    };
  }
  if (monotony >= 0.8) {
    return {
      key: 'balanced', label: 'Balanced', color: '#39FF6A',
      advice: 'Good hard/easy separation — this is the pattern that adapts best.',
    };
  }
  return {
    key: 'varied', label: 'Highly varied', color: '#2FE6FF',
    advice: 'Very uneven week. Fine around a competition or a big single session.',
  };
}

/**
 * Foster monotony/strain over the `days` ending at `reference` (inclusive).
 *
 * Zero-load days are counted, not skipped — they're the whole point of the
 * metric. Returns undefined when the window has no load at all, so callers can
 * hide the card rather than render a divide-by-zero.
 */
export function calculateMonotony(
  sessions: Session[],
  reference: Date = new Date(),
  days = 7,
): TrainingMonotony | undefined {
  const end = toDateString(reference);
  const daily: number[] = [];
  const endMs = parseDateString(end).getTime();

  for (let i = days - 1; i >= 0; i--) {
    const d = toDateString(new Date(endMs - i * 86_400_000));
    const total = sessions
      .filter((s) => s.date === d && isCompletedSession(s))
      .reduce((a, s) => a + (s.loadScore ?? 0), 0);
    daily.push(total);
  }

  const totalLoad = daily.reduce((a, b) => a + b, 0);
  if (totalLoad <= 0) return undefined;

  const mean = totalLoad / days;
  const variance = daily.reduce((a, v) => a + (v - mean) ** 2, 0) / days;
  const sd = Math.sqrt(variance);
  // An SD of exactly 0 (identical every day) is infinitely monotonous; cap it
  // so the number stays displayable.
  const monotony = sd > 0 ? clamp(mean / sd, 0, 5) : 5;
  const restDays = daily.filter((v) => v <= 0).length;

  return {
    meanDailyLoad: Math.round(mean),
    sdDailyLoad: Math.round(sd),
    monotony: Math.round(monotony * 100) / 100,
    strain: Math.round(totalLoad * monotony),
    totalLoad: Math.round(totalLoad),
    restDays,
    band: monotonyBand(monotony, restDays),
  };
}

// --- Competition phase -----------------------------------------------------

export type PhaseKey = 'none' | 'base' | 'build' | 'peak' | 'taper' | 'race-week' | 'race-day' | 'past';

export interface CompetitionPhase {
  key: PhaseKey;
  label: string;
  color: string;
  /** Whole days from today to the competition (negative once it's passed). */
  daysOut: number;
  /** What this phase is for, in one line. */
  focus: string;
  /**
   * Suggested weekly load as a fraction of the athlete's current chronic
   * weekly rate — the volume their body is actually adapted to right now.
   */
  loadMultiplier: number;
}

/**
 * Standard block periodisation counted back from race day. The taper is the
 * part that matters most and the part athletes most often get wrong: volume
 * drops hard while intensity is preserved, which is why the multipliers fall
 * but the focus text keeps saying "sharp".
 */
export function competitionPhase(
  competitionDate: string | undefined,
  today: string,
): CompetitionPhase | undefined {
  if (!competitionDate) return undefined;
  const comp = parseDateString(competitionDate).getTime();
  const now = parseDateString(today).getTime();
  const daysOut = Math.round((comp - now) / 86_400_000);

  if (daysOut < 0) {
    return {
      key: 'past', label: 'Competition done', color: '#7C8894', daysOut,
      focus: 'Recover first. Set your next date when you know it.',
      loadMultiplier: 0.6,
    };
  }
  if (daysOut === 0) {
    return {
      key: 'race-day', label: 'Competition day', color: '#FFD23F', daysOut,
      focus: 'Compete. Nothing you do today makes you fitter.',
      loadMultiplier: 0,
    };
  }
  if (daysOut <= 7) {
    return {
      key: 'race-week', label: 'Race week', color: '#FFD23F', daysOut,
      focus: 'Stay sharp, stay fresh. Short and specific — no new stimulus, no hard sparring.',
      loadMultiplier: 0.45,
    };
  }
  if (daysOut <= 21) {
    return {
      key: 'taper', label: 'Taper', color: '#FF9A2E', daysOut,
      focus: 'Cut volume, keep intensity. Sharpness is preserved by hard-and-short, not by resting completely.',
      loadMultiplier: 0.7,
    };
  }
  if (daysOut <= 49) {
    return {
      key: 'peak', label: 'Peak', color: '#FF2D6B', daysOut,
      focus: 'Highest specific load of the cycle. Competition-pace rounds, full intensity.',
      loadMultiplier: 1.15,
    };
  }
  if (daysOut <= 84) {
    return {
      key: 'build', label: 'Build', color: '#4F8CFF', daysOut,
      focus: 'Progressive overload — add work steadily and let the hard days be hard.',
      loadMultiplier: 1.05,
    };
  }
  return {
    key: 'base', label: 'Base', color: '#2FE6FF', daysOut,
    focus: 'Volume and consistency. Build the engine you will sharpen later.',
    loadMultiplier: 0.95,
  };
}

/** Suggested weekly load for the phase, from the chronic rate you're adapted to. */
export function phaseWeeklyTarget(
  phase: CompetitionPhase | undefined,
  chronicWeeklyLoad: number,
): number | undefined {
  if (!phase || chronicWeeklyLoad <= 0) return undefined;
  return Math.round(chronicWeeklyLoad * phase.loadMultiplier);
}
