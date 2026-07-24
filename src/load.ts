import { Session, SessionType, HikingDifficulty } from './types';

export interface LoadZone {
  key: 'light' | 'moderate' | 'productive' | 'high' | 'overreaching';
  label: string;
  color: string;
}

/**
 * Unified calorie/MET-equivalent training-load model.
 *
 *   activityLoad = baseEnergyEquivalent × stressMultiplier
 *
 * `baseEnergyEquivalent` is actual active calories when known; otherwise an
 * activity-specific calorie-equivalent estimate (RPE-energy for BJJ, MET ×
 * body-weight × hours for Lift / Rock Climb / Hiking fallback). We deliberately
 * do NOT use raw `RPE × duration` as the final score, and we do NOT add run /
 * hike distance or elevation directly to load — active calories already reflect
 * most of that cost, and distance/elevation are stored for display only.
 *
 * This replaces the old `durationMinutes × intensity × typeMultiplier` model.
 */

/** Fallback body weight (kg) when the user hasn't set one in Settings. */
export const DEFAULT_BODY_WEIGHT_KG = 80;

/** Shape the load calculator needs — a subset of Session. */
export interface LoadInput {
  type: SessionType;
  subtype?: string;
  durationMinutes: number;
  intensity?: number;          // RPE 0-10
  activeCalories?: number;
  // Hiking inputs (also used for the elevation bonus).
  hikingDifficulty?: HikingDifficulty;
  packWeightLbs?: number;
  elevationGainFeet?: number;
  // Distance in miles (Run + Hiking). Used by the hiking elevation bonus; NOT
  // added to load directly for either activity.
  miles?: number;
}

// --- Per-activity tables ---------------------------------------------------

/** BJJ stress multiplier by subtype (new names + legacy-name fallthrough). */
function bjjMultiplier(subtype?: string): number {
  switch (subtype) {
    case 'Technique only':
    case 'Technique':           return 1.00;
    case 'Hard sparring':
    case 'Hard Sparring':       return 1.20;
    case 'Open mat':
    case 'Open Mat':            return 1.20;
    case 'Competition class':
    case 'Competition Class':   return 1.30;
    case 'Normal class':
    case 'Normal Class':
    default:                    return 1.10;
  }
}

/** Run impact/intensity multiplier by subtype (new names + legacy fallthrough). Capped at 1.40. */
function runMultiplier(subtype?: string): number {
  switch (subtype) {
    case 'Easy / Zone 2':
    case 'Zone 2':              return 0.90;
    case 'Long easy run':
    case 'Long Run':            return 1.00;
    case 'Tempo':               return 1.10;
    case 'Intervals':           return 1.20;
    case 'Race / time trial':   return 1.30;
    case 'Trail run':           return 1.10;
    case 'Hilly run':           return 1.15;
    case 'Downhill-heavy run':  return 1.20;
    default:                    return 1.00;
  }
}

/** MET estimate for a run when active calories are unknown (by subtype). */
function runFallbackMet(subtype?: string): number {
  switch (subtype) {
    case 'Easy / Zone 2':
    case 'Zone 2':              return 8.0;
    case 'Long easy run':
    case 'Long Run':            return 8.5;
    case 'Tempo':               return 10.0;
    case 'Intervals':           return 11.0;
    case 'Race / time trial':   return 11.0;
    case 'Trail run':           return 9.0;
    case 'Hilly run':           return 9.5;
    case 'Downhill-heavy run':  return 9.0;
    default:                    return 9.0;
  }
}

/** Lift: [MET, stressMultiplier] by subtype (new names + legacy fallthrough). */
function liftMetAndMultiplier(subtype?: string): [number, number] {
  switch (subtype) {
    case 'Maintenance / easy':
    case 'Maintenance':                 return [3.5, 1.05];
    case 'Heavy upper':
    case 'Upper':                       return [5.0, 1.20];
    case 'Heavy lower':
    case 'Lower':                       return [5.5, 1.30];
    case 'Heavy full body':
    case 'Full Body':                   return [5.5, 1.25];
    case 'Circuit / conditioning lift': return [5.8, 1.10];
    case 'Kettlebell':                  return [5.5, 1.15];
    case 'Normal lift':
    case 'Lift A':
    case 'Lift B':
    default:                            return [4.5, 1.15];
  }
}

/**
 * Lifting multiplier adjustment from RPE — a distinct value per RPE point
 * (monotonic), so RPE 7≠8 and 9≠10. 6 is neutral; harder sessions add more.
 * (0 = unset → no adjustment.)
 */
function liftRpeAdjustment(rpe: number): number {
  switch (Math.round(rpe)) {
    case 10: return 0.16;
    case 9:  return 0.12;
    case 8:  return 0.08;
    case 7:  return 0.05;
    case 6:  return 0.00;
    case 5:  return -0.02;
    case 4:  return -0.05;
    case 3:  return -0.08;
    case 2:  return -0.10;
    case 1:  return -0.12;
    default: return 0; // unset / 0
  }
}

/**
 * Intensity (RPE) adjustment to the stress multiplier for Run and BJJ, where
 * effort is otherwise invisible to the calorie base — a run with lots of time
 * in zone 5 burns similar calories to a steady run but is far more stressful.
 * RPE here is HR-derived at import (see rpe.ts). A wider swing than lifting's
 * because it's the primary way HR/effort enters these two activities' load.
 * 5 is neutral; 0/unset = no adjustment.
 */
function intensityLoadAdjustment(rpe: number): number {
  switch (Math.round(rpe)) {
    case 10: return 0.40;
    case 9:  return 0.32;
    case 8:  return 0.24;
    case 7:  return 0.15;
    case 6:  return 0.07;
    case 5:  return 0.00;
    case 4:  return -0.04;
    case 3:  return -0.08;
    case 2:  return -0.10;
    case 1:  return -0.12;
    default: return 0; // unset / 0
  }
}

/** Rock Climb: [session-adjusted MET, BASE stressMultiplier] by subtype. RPE nudges this base — see calculateLoadScore. */
function climbMetAndMultiplier(subtype?: string): [number, number] {
  switch (subtype) {
    case 'Casual climbing':
    case 'Casual':                  return [3.5, 1.00];
    case 'Bouldering':              return [5.0, 1.20];
    case 'Hard bouldering':         return [5.5, 1.30];
    case 'Limit session':           return [6.0, 1.35];
    case 'Top rope / moderate':
    case 'Top Rope':
    case 'Lead':
    default:                        return [4.0, 1.05];
  }
}

// --- Hiking load model (v3: energy × progressive structural premium) --------
// Replaces the old additive-bonus model. Full derivation + worked examples
// live in CONTEXT.md's "Load math" section.

const E_DIST = 0.6;         // kcal/kg/km horizontal
const E_ELEV = 0.0095;      // kcal/kg/m ascent (~25% climbing efficiency)
const CAL_GUARD_LO = 0.6;
const CAL_GUARD_HI = 1.6;
const STRUCT_MAX = 1.5;
const STRUCT_ELEV_WT = 3;   // 1,000 ft gain ≈ 3 mi structural equivalent
const VOL_HALF = 18;        // vol at the half-premium point
const STRUCT_P = 1.3;       // S-curve exponent

/** Difficulty-implied elevation proxy for Method 3 (no real elevation). */
const HIKE_DIFF_ELEV_PROXY: Record<HikingDifficulty, number> = {
  'Easy / flat': 330, 'Moderate': 1000, 'Hilly': 1500, 'Hard / steep': 2000, 'Very hard / mountain': 3300,
};

function hikingEnergyKcal(massKg: number, distMi: number, gainFt: number): number {
  return massKg * (E_DIST * distMi * 1.609 + E_ELEV * gainFt * 0.3048);
}

function hikingStructuralMult(distMi: number, gainFt: number): number {
  const vol = distMi + STRUCT_ELEV_WT * (gainFt / 1000);
  const x = Math.pow(vol / VOL_HALF, STRUCT_P);
  return 1 + STRUCT_MAX * (x / (1 + x));
}

/**
 * Classify hiking difficulty from distance + elevation gain (two-axis model).
 * Returns undefined when either metric is missing → caller falls back to manual.
 * Exported so intervals.icu sync and AddSessionScreen can use the same logic.
 */
export function classifyHikingDifficulty(
  elevationGainFeet?: number,
  miles?: number,
): HikingDifficulty | undefined {
  if (!elevationGainFeet || !miles || miles <= 0) return undefined;
  const steep = elevationGainFeet / miles;
  const V = elevationGainFeet / 1000 + Math.min(steep, 500) / 150;
  const Dd = miles / 4;
  const vertHard = V >= 3.0, distHard = Dd >= 2.5, distHuge = Dd >= 3.5;
  const vertExtreme = V >= 5.5, distExtreme = Dd >= 5.5, steepExtreme = steep >= 375;
  if ((vertHard && distHuge) || vertExtreme || distExtreme || steepExtreme) return 'Very hard / mountain';
  if (vertHard || distHard) return 'Hard / steep';
  if (V + Dd >= 4.5) return 'Hilly';
  if (V + Dd >= 2.0) return 'Moderate';
  return 'Easy / flat';
}

/** [MET, stressMultiplier] for the low-load recovery types. */
function recoveryMetAndMultiplier(type: SessionType): [number, number] {
  switch (type) {
    case 'Mobility / Recovery':     return [2.5, 1.00];
    case 'Sauna':                   return [1.5, 0.50];
    case 'Cold Plunge':             return [1.2, 0.30];
    case 'Sauna + Cold Plunge':     return [1.5, 0.50];
    default:                        return [1.0, 0.00];
  }
}


function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

// --- Core calculator -------------------------------------------------------

export function calculateLoadScore(
  s: LoadInput,
  bodyWeightKg: number = DEFAULT_BODY_WEIGHT_KG,
): number {
  const durationHours = s.durationMinutes / 60;
  const rpe = s.intensity ?? 0;
  const cals = typeof s.activeCalories === 'number' && s.activeCalories > 0
    ? s.activeCalories
    : undefined;
  const bw = bodyWeightKg > 0 ? bodyWeightKg : DEFAULT_BODY_WEIGHT_KG;

  switch (s.type) {
    case 'BJJ': {
      const baseMult = bjjMultiplier(s.subtype);
      if (cals != null) {
        // Calories capture volume but not effort — fold RPE/HR intensity into
        // the multiplier (v5) so a hard round scores above a technical one.
        const finalMult = clamp(baseMult + intensityLoadAdjustment(rpe), 0.85, 1.60);
        return Math.round(cals * finalMult);
      }
      // No calories: the energy proxy already scales with RPE, so don't
      // double-count it in the multiplier.
      return Math.round(s.durationMinutes * rpe * 0.85 * baseMult);
    }
    case 'Run': {
      const baseMult = Math.min(1.40, runMultiplier(s.subtype));
      // Prefer active calories; otherwise estimate energy from MET × body
      // weight × hours (NOT raw RPE × minutes). Round the estimate to whole
      // calories before applying the multiplier.
      const base = cals ?? Math.round(bw * runFallbackMet(s.subtype) * durationHours);
      // Fold RPE/HR intensity in (v5): calories alone rated a zone-5 interval
      // run like an easy jog — the subtype pace band can't see the effort.
      const finalMult = clamp(baseMult + intensityLoadAdjustment(rpe), 0.80, 1.60);
      return Math.round(base * finalMult);
    }
    case 'Lift': {
      const [met, baseMult] = liftMetAndMultiplier(s.subtype);
      // Lifting rarely has a calorie reading — estimate from MET when absent.
      const base = cals ?? Math.round(bw * met * durationHours);
      const finalMult = Math.min(1.45, baseMult + liftRpeAdjustment(rpe));
      return Math.round(base * finalMult);
    }
    case 'Rock Climb': {
      // BUG FIX (load model v4): RPE previously had zero effect on climbing
      // load — the multiplier was a fixed per-subtype constant, unlike every
      // other RPE-aware activity (e.g. Lift). Nudge the base multiplier by
      // RPE the same way lifting does; still applies even when calories are
      // known, since RPE reflects effort the watch's calorie estimate alone
      // doesn't capture.
      const [met, baseMult] = climbMetAndMultiplier(s.subtype);
      const base = cals ?? bw * met * durationHours;
      const finalMult = Math.max(0.85, Math.min(1.45, baseMult + liftRpeAdjustment(rpe)));
      return Math.round(base * finalMult);
    }
    case 'Hiking': {
      const massKg = bw + (s.packWeightLbs ?? 0) / 2.205;
      const hasObjective = (s.miles ?? 0) > 0 && (s.elevationGainFeet ?? 0) > 0;
      const distMi = s.miles ?? 0;
      const gainFt = hasObjective
        ? (s.elevationGainFeet as number)
        : HIKE_DIFF_ELEV_PROXY[s.hikingDifficulty ?? 'Moderate'];
      const dataPoor = !hasObjective;

      const workKcal = hikingEnergyKcal(massKg, distMi, gainFt);
      const energyBase = cals != null
        ? clamp(cals, CAL_GUARD_LO * workKcal, CAL_GUARD_HI * workKcal)
        : workKcal;
      const wRpe = dataPoor ? 0.04 : 0.02;
      const intensityMult = clamp(1 + (rpe - 5) * wRpe, dataPoor ? 0.80 : 0.90, dataPoor ? 1.20 : 1.10);

      return Math.round(energyBase * hikingStructuralMult(distMi, gainFt) * intensityMult);
    }
    case 'Rest':
      return 0;
    case 'Sauna':
    case 'Cold Plunge':
    case 'Sauna + Cold Plunge':
    case 'Mobility / Recovery':
    default: {
      const [met, mult] = recoveryMetAndMultiplier(s.type);
      const base = cals ?? bw * met * durationHours;
      return Math.round(base * mult);
    }
  }
}

export interface WeeklyLoad {
  completedLoad: number;
  plannedLoad: number;
  totalProjected: number;
  percentCompleted: number;
  percentProjected: number;
  sessionsCompleted: number;
  sessionsPlanned: number;
  byType: Partial<Record<SessionType, number>>;
  // minutes (completed only)
  workoutMinutes: number;
  recoveryMinutes: number;
  // miles (completed only)
  milesRun: number;
  milesHiked: number;
  // feet of elevation gained on hikes (completed only)
  elevationGainFeet: number;
}

const RECOVERY_TYPES: SessionType[] = [
  'Sauna',
  'Cold Plunge',
  'Sauna + Cold Plunge',
  'Mobility / Recovery',
  'Rest',
];

export function isRecoveryType(t: SessionType): boolean {
  return RECOVERY_TYPES.includes(t);
}

export function calculateWeeklyLoad(
  sessions: Session[],
  weeklyTarget: number,
  bodyWeightKg: number = DEFAULT_BODY_WEIGHT_KG,
): WeeklyLoad {
  let completedLoad = 0;
  let plannedLoad = 0;
  let sessionsCompleted = 0;
  let sessionsPlanned = 0;
  let workoutMinutes = 0;
  let recoveryMinutes = 0;
  let milesRun = 0;
  let milesHiked = 0;
  let elevationGainFeet = 0;
  const byType: Partial<Record<SessionType, number>> = {};

  for (const s of sessions) {
    const score = s.loadScore ?? calculateLoadScore(s, bodyWeightKg);
    byType[s.type] = (byType[s.type] ?? 0) + 1;
    if (s.status === 'Completed' || s.status === 'Partial') {
      completedLoad += score;
      sessionsCompleted += 1;
      if (isRecoveryType(s.type)) {
        recoveryMinutes += s.durationMinutes;
      } else {
        workoutMinutes += s.durationMinutes;
      }
      if (s.type === 'Run' && typeof s.miles === 'number') {
        milesRun += s.miles;
      }
      if (s.type === 'Hiking') {
        if (typeof s.miles === 'number') milesHiked += s.miles;
        if (typeof s.elevationGainFeet === 'number') elevationGainFeet += s.elevationGainFeet;
      }
    } else if (s.status === 'Planned') {
      plannedLoad += score;
      sessionsPlanned += 1;
    }
  }

  const totalProjected = completedLoad + plannedLoad;
  return {
    completedLoad,
    plannedLoad,
    totalProjected,
    percentCompleted: weeklyTarget > 0 ? (completedLoad / weeklyTarget) * 100 : 0,
    percentProjected: weeklyTarget > 0 ? (totalProjected / weeklyTarget) * 100 : 0,
    sessionsCompleted,
    sessionsPlanned,
    byType,
    workoutMinutes,
    recoveryMinutes,
    milesRun,
    milesHiked,
    elevationGainFeet,
  };
}

export function getLoadZone(percent: number): LoadZone {
  if (percent < 40) {
    return { key: 'light', label: 'Light week', color: '#22D3EE' };
  }
  if (percent < 70) {
    return { key: 'moderate', label: 'Moderate', color: '#34D399' };
  }
  if (percent < 90) {
    return { key: 'productive', label: 'Productive', color: '#4F8CFF' };
  }
  if (percent < 110) {
    return { key: 'high', label: 'High but acceptable', color: '#F59E0B' };
  }
  return { key: 'overreaching', label: 'Overreaching', color: '#EF4444' };
}
