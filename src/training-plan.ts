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

/** Load at or below this fraction of the window mean counts as active recovery. */
const ACTIVE_RECOVERY_FRACTION = 0.25;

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
  /** Days with NO load at all. */
  restDays: number;
  /** Days with load above zero but at or below the active-recovery threshold. */
  activeRecoveryDays: number;
  /** Days with real training load (above the active-recovery threshold). */
  trainingDays: number;
  /** What a perfectly FLAT week of `trainingDays` would score. */
  expectedMonotony: number;
  /** monotony / expectedMonotony. 1.0 = as flat as that many days can be. */
  monotonyIndex: number;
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
 * A perfectly FLAT week of `n` training days scores exactly sqrt(n / (7 - n)).
 *
 * Derivation: with n days at load L and (7-n) at zero, p = n/7 gives
 * mean = pL and sd = L*sqrt(p(1-p)), so monotony = p/sqrt(p(1-p)) = sqrt(n/(7-n)).
 * It falls out with no reference to L at all — which is exactly the problem:
 * **raw monotony barely measures variety, it measures how many days you train.**
 *   4 days -> 1.15 · 5 -> 1.58 · 6 -> 2.45 · 7 -> infinite
 *
 * Foster's fixed 2.0 threshold therefore condemns any 6-day athlete on sight.
 * Measured 2026-08-01 this athlete scored 2.33 on a week whose loads ran 106 to
 * 926 — a 9x spread, genuinely well-structured — and was flagged "Monotonous"
 * purely for training six days.
 *
 * The denominator is floored at 0.5 so a 7-day week stays finite (3.74) instead
 * of dividing by zero.
 */
export function expectedFlatMonotony(trainingDays: number): number {
  const n = clamp(trainingDays, 0, 7);
  return Math.sqrt(n / Math.max(0.5, 7 - n));
}

/**
 * Bands on the RATIO of actual monotony to what a flat week of the same number
 * of training days would score. This asks the question the raw number cannot:
 * given that you trained six days, did you vary the load or grind it?
 *
 *   index >= 1.00  as flat as six days can be -> Monotonous
 *   0.90 - 1.00    little contrast            -> Repetitive
 *   0.70 - 0.90    real hard/easy separation  -> Balanced
 *   < 0.70         highly varied
 *
 * Training seven days with no recovery day at all is never better than
 * Repetitive regardless of load spread — that is a rest problem, not a
 * variety problem, and the index alone would let it pass.
 */
export function monotonyBand(
  monotonyIndex: number,
  restDays: number,
  trainingDays = 0,
): MonotonyBand {
  const noRecovery = trainingDays >= 7;
  if (monotonyIndex >= 1.0 || (noRecovery && monotonyIndex >= 0.9)) {
    return {
      key: 'monotonous', label: 'Monotonous', color: '#FF2D6B',
      advice: noRecovery
        ? 'Seven days on with no recovery day. Make one day genuinely easy — it does not have to be a day off.'
        : 'Every session is landing at about the same cost. Push the hard days harder and let the easy ones be properly easy.',
    };
  }
  if (monotonyIndex >= 0.9 || noRecovery) {
    return {
      key: 'repetitive', label: 'Repetitive', color: '#FFE93D',
      advice: noRecovery
        ? 'Good load variety, but seven days on. One genuinely light day would sharpen the rest.'
        : 'Some contrast, but the middle of your week is bunched. One deliberately light session would sharpen the hard ones.',
    };
  }
  if (monotonyIndex >= 0.7) {
    return {
      key: 'balanced', label: 'Balanced', color: '#39FF6A',
      advice: restDays > 0
        ? 'Good hard/easy separation with recovery in the week — this is the pattern that adapts best.'
        : 'Good hard/easy separation. This is the pattern that adapts best.',
    };
  }
  return {
    key: 'varied', label: 'Highly varied', color: '#2FE6FF',
    advice: 'Very uneven week — one session dominating. Normal around a competition or a big single effort.',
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

  // A day is "training" only if it carries real load. Anything at or below a
  // quarter of the week's mean is recovery, not a session — this athlete's
  // 106-point sauna + cold plunge was cancelling a rest day they genuinely
  // took, because the old test was simply `load <= 0`.
  const recoveryThreshold = mean * ACTIVE_RECOVERY_FRACTION;
  const restDays = daily.filter((v) => v <= 0).length;
  const activeRecoveryDays = daily.filter((v) => v > 0 && v <= recoveryThreshold).length;
  const trainingDays = daily.filter((v) => v > recoveryThreshold).length;

  const expectedMonotony = expectedFlatMonotony(trainingDays);
  const monotonyIndex = expectedMonotony > 0 ? monotony / expectedMonotony : 0;

  return {
    meanDailyLoad: Math.round(mean),
    sdDailyLoad: Math.round(sd),
    monotony: Math.round(monotony * 100) / 100,
    strain: Math.round(totalLoad * monotony),
    totalLoad: Math.round(totalLoad),
    restDays,
    activeRecoveryDays,
    trainingDays,
    expectedMonotony: Math.round(expectedMonotony * 100) / 100,
    monotonyIndex: Math.round(monotonyIndex * 100) / 100,
    band: monotonyBand(monotonyIndex, restDays, trainingDays),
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

// --- Competition retrospective ---------------------------------------------

export interface BlockWeek {
  /** Week-start date (YYYY-MM-DD). */
  startStr: string;
  /** Weeks before the competition (0 = race week). */
  weeksOut: number;
  load: number;
  sessions: number;
  monotony?: number;
}

export interface CompetitionRetrospective {
  competitionDate: string;
  /** Weeks covered, oldest first. */
  weeks: BlockWeek[];
  totalLoad: number;
  peakWeekLoad: number;
  peakWeeksOut: number;
  /** Mean weekly load over the block, excluding the final two weeks. */
  buildAverage: number;
  /** Mean weekly load over the final two weeks. */
  taperAverage: number;
  /**
   * taperAverage / buildAverage. A real taper lands around 0.5–0.75; near 1.0
   * means volume was never actually cut.
   */
  taperRatio: number;
  /** Mean readiness across the last 7 days before the competition. */
  raceWeekReadiness?: number;
  /** Mean readiness across the whole block, for comparison. */
  blockReadiness?: number;
  /** One-line verdict on how the block was executed. */
  verdict: string;
}

/**
 * Summarise a completed training block: what the load actually looked like
 * week by week, whether the taper was real, and whether the athlete arrived
 * fresher than they had been.
 *
 * Worth having because the taper is the part athletes most often get wrong and
 * least often check afterwards — "did I actually cut volume, and did it work?"
 * is answerable only in hindsight, and only if someone keeps the numbers.
 *
 * `readinessFor` is injected rather than imported so this module stays free of
 * the readiness/wellness dependency chain.
 */
export function competitionRetrospective(
  sessions: Session[],
  competitionDate: string,
  weeksBack = 12,
  readinessFor?: (date: string) => number | undefined,
): CompetitionRetrospective | undefined {
  if (!competitionDate) return undefined;
  const compMs = parseDateString(competitionDate).getTime();

  const weeks: BlockWeek[] = [];
  for (let i = weeksBack - 1; i >= 0; i--) {
    const endMs = compMs - i * 7 * 86_400_000;
    const startMs = endMs - 6 * 86_400_000;
    const startStr = toDateString(new Date(startMs));
    const inWeek = sessions.filter((s) => {
      const t = parseDateString(s.date).getTime();
      return t >= startMs && t <= endMs && isCompletedSession(s);
    });
    const load = inWeek.reduce((a, s) => a + (s.loadScore ?? 0), 0);
    weeks.push({
      startStr,
      weeksOut: i,
      load: Math.round(load),
      sessions: inWeek.length,
      monotony: calculateMonotony(sessions, new Date(endMs))?.monotony,
    });
  }

  const withLoad = weeks.filter((w) => w.load > 0);
  if (withLoad.length === 0) return undefined;

  const totalLoad = weeks.reduce((a, w) => a + w.load, 0);
  const peak = weeks.reduce((best, w) => (w.load > best.load ? w : best), weeks[0]);
  const build = weeks.filter((w) => w.weeksOut >= 2);
  const taper = weeks.filter((w) => w.weeksOut < 2);
  const avg = (xs: BlockWeek[]) =>
    xs.length ? Math.round(xs.reduce((a, w) => a + w.load, 0) / xs.length) : 0;
  const buildAverage = avg(build);
  const taperAverage = avg(taper);
  const taperRatio = buildAverage > 0 ? taperAverage / buildAverage : 1;

  let raceWeekReadiness: number | undefined;
  let blockReadiness: number | undefined;
  if (readinessFor) {
    const scores: number[] = [];
    const raceWeek: number[] = [];
    for (let d = weeksBack * 7; d >= 0; d--) {
      const date = toDateString(new Date(compMs - d * 86_400_000));
      const r = readinessFor(date);
      if (r == null) continue;
      scores.push(r);
      if (d <= 7) raceWeek.push(r);
    }
    if (scores.length) blockReadiness = Math.round(scores.reduce((a, b) => a + b, 0) / scores.length);
    if (raceWeek.length) raceWeekReadiness = Math.round(raceWeek.reduce((a, b) => a + b, 0) / raceWeek.length);
  }

  let verdict: string;
  if (taperRatio > 0.9) {
    verdict = 'Volume barely dropped into the competition — that is a missed taper, not a hard block.';
  } else if (taperRatio < 0.35) {
    verdict = 'Very deep taper. Sharp, but that much rest can leave you flat if intensity went too.';
  } else if (raceWeekReadiness != null && blockReadiness != null && raceWeekReadiness >= blockReadiness + 5) {
    verdict = 'Textbook: volume came down and you arrived measurably fresher than your block average.';
  } else if (raceWeekReadiness != null && blockReadiness != null && raceWeekReadiness < blockReadiness) {
    verdict = 'Volume came down but readiness did not recover — look at sleep during race week.';
  } else {
    verdict = 'Taper was in a sensible range.';
  }

  return {
    competitionDate,
    weeks,
    totalLoad,
    peakWeekLoad: peak.load,
    peakWeeksOut: peak.weeksOut,
    buildAverage,
    taperAverage,
    taperRatio: Math.round(taperRatio * 100) / 100,
    raceWeekReadiness,
    blockReadiness,
    verdict,
  };
}

// --- Routine profile -------------------------------------------------------

export interface WeekdayPattern {
  /** 0 = Sunday … 6 = Saturday. */
  weekday: number;
  label: string;
  /** Fraction of analysed weeks this weekday carried real training load. */
  trainingRate: number;
  /** Activity types usually done on this weekday, most frequent first. */
  typical: { type: string; weeks: number; medianLoad: number }[];
}

export interface RoutineProfile {
  weeksAnalysed: number;
  /** Mean days per week carrying real training load. */
  trainingDaysPerWeek: number;
  medianWeeklyLoad: number;
  byWeekday: WeekdayPattern[];
}

const WEEKDAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/**
 * Derive the athlete's ACTUAL weekly pattern from recent history.
 *
 * WHY: the daily-insight prompt previously received raw sessions and nothing
 * about the shape of the week, so it proposed rest days on days the athlete was
 * never going to rest, and its advice was routinely ignored. Knowing that
 * Monday is always BJJ and Thursday is always a lift lets it say "make
 * Thursday's lift lighter" instead of "take a rest day" — advice that fits
 * inside the life the athlete actually leads.
 *
 * Returns undefined without at least two weeks of load to generalise from.
 */
export function deriveRoutine(
  sessions: Session[],
  reference: Date = new Date(),
  weeks = 6,
): RoutineProfile | undefined {
  const endMs = parseDateString(toDateString(reference)).getTime();
  const dayLoads = new Map<string, number>();
  const dayTypes = new Map<string, Map<string, number>>();

  for (let i = 0; i < weeks * 7; i++) {
    const d = toDateString(new Date(endMs - i * 86_400_000));
    const on = sessions.filter((s) => s.date === d && isCompletedSession(s));
    dayLoads.set(d, on.reduce((a, s) => a + (s.loadScore ?? 0), 0));
    const types = new Map<string, number>();
    for (const s of on) types.set(s.type, (types.get(s.type) ?? 0) + (s.loadScore ?? 0));
    dayTypes.set(d, types);
  }

  const allLoads = [...dayLoads.values()];
  const activeMean = (() => {
    const a = allLoads.filter((v) => v > 0);
    return a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0;
  })();
  if (activeMean <= 0) return undefined;
  const threshold = activeMean * ACTIVE_RECOVERY_FRACTION;

  const trainingDays = allLoads.filter((v) => v > threshold).length;
  const weeksAnalysed = weeks;

  const median = (xs: number[]) => {
    if (!xs.length) return 0;
    const s = [...xs].sort((a, b) => a - b);
    const m = s.length >> 1;
    return Math.round(s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2);
  };

  // Weekly totals, for the median week.
  const weekTotals: number[] = [];
  for (let w = 0; w < weeks; w++) {
    let t = 0;
    for (let i = w * 7; i < (w + 1) * 7; i++) {
      t += dayLoads.get(toDateString(new Date(endMs - i * 86_400_000))) ?? 0;
    }
    weekTotals.push(t);
  }

  const byWeekday: WeekdayPattern[] = [];
  for (let wd = 0; wd < 7; wd++) {
    let trained = 0;
    let seen = 0;
    const typeWeeks = new Map<string, number>();
    const typeLoads = new Map<string, number[]>();
    for (const [d, load] of dayLoads) {
      if (parseDateString(d).getDay() !== wd) continue;
      seen += 1;
      if (load > threshold) trained += 1;
      for (const [t, l] of dayTypes.get(d) ?? []) {
        typeWeeks.set(t, (typeWeeks.get(t) ?? 0) + 1);
        typeLoads.set(t, [...(typeLoads.get(t) ?? []), l]);
      }
    }
    byWeekday.push({
      weekday: wd,
      label: WEEKDAY_LABELS[wd],
      trainingRate: seen ? Math.round((trained / seen) * 100) / 100 : 0,
      typical: [...typeWeeks.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
        .map(([type, w]) => ({ type, weeks: w, medianLoad: median(typeLoads.get(type) ?? []) })),
    });
  }

  return {
    weeksAnalysed,
    trainingDaysPerWeek: Math.round((trainingDays / weeksAnalysed) * 10) / 10,
    medianWeeklyLoad: median(weekTotals),
    byWeekday,
  };
}

/** One-line-per-weekday summary of the routine, for the insight prompt. */
export function describeRoutine(profile: RoutineProfile): string {
  const lines = profile.byWeekday.map((d) => {
    if (!d.typical.length) return `${d.label}: usually nothing`;
    const parts = d.typical
      .filter((t) => t.weeks >= Math.max(2, profile.weeksAnalysed * 0.4))
      .map((t) => `${t.type} (~${t.medianLoad} pts)`);
    const body = parts.length ? parts.join(' + ') : 'varies';
    return `${d.label}: ${body} — trains ${Math.round(d.trainingRate * 100)}% of weeks`;
  });
  return [
    `Trains ${profile.trainingDaysPerWeek} days/week on average over the last ${profile.weeksAnalysed} weeks.`,
    `Median weekly load ${profile.medianWeeklyLoad} points.`,
    'Typical week:',
    ...lines.map((l) => `  ${l}`),
  ].join('\n');
}
