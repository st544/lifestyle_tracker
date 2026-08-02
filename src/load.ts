import { Session, SessionType, HikingDifficulty } from './types';
import { clamp } from './num';
import { normalizeZoneTimes } from './rpe';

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
  // Seconds per HR zone (imported activities). When present for Run/BJJ the
  // v6 zone-continuous intensity factor replaces the discrete RPE adjustment.
  hrZoneTimes?: number[];
}

/**
 * Raw time-weighted zone intensity from time-in-HR-zone data: the average of
 * per-zone weights weighted by seconds spent there. Zone weights spread
 * linearly 0.55 (Z1) → 1.75 (Zn) for any zone count ≥ 2.
 *
 * This is the RAW signal — it is NOT the multiplier applied to load. Different
 * activities sit at different natural points on this scale (a BJJ class is
 * mostly drilling in Z1-Z2; a run lives in Z2-Z3), so `hrIntensityMultiplier`
 * re-centers it per activity before it touches the load score.
 *
 * Returns undefined (callers fall back to the RPE path) when there's no usable
 * zone data.
 */
export function zoneIntensityFactor(zoneTimesSec?: number[]): number | undefined {
  const zones = normalizeZoneTimes(zoneTimesSec);
  if (!zones) return undefined;
  const { seconds, total } = zones;
  const n = seconds.length;
  let weighted = 0;
  for (let i = 0; i < n; i++) {
    const w = 0.55 + (1.75 - 0.55) * (i / (n - 1));
    weighted += seconds[i] * w;
  }
  return clamp(weighted / total, 0.55, 1.75);
}

/**
 * The zone-intensity value a TYPICAL session of this activity produces — the
 * point where the HR multiplier reads exactly ×1.00 and load equals the plain
 * calorie × subtype-multiplier baseline.
 *
 * These are activity-specific on purpose. A normal BJJ class is mostly
 * drilling, instruction, and standing around (Z1-Z2) with hard bursts during
 * rolls, so its neutral point is much lower than a run's, where steady Z2-Z3 is
 * the whole session. Judging BJJ against a running-shaped reference is what
 * made an ordinary class look "easy" and pulled its load down.
 */
/*
 * CALIBRATED 2026-07-25 against live intervals.icu zone data (see icu-dump/).
 *
 * The first cut of these numbers assumed a FIVE-zone array. Garmin/intervals.icu
 * actually returns SEVEN (`icu_hr_zone_times` = [Z1..Z7]), which shifts the
 * whole scale, and the measured distributions were nothing like the guess:
 *
 *   BJJ  n=7 sessions   raw IF mean 0.682  (range 0.617–0.726)   61–84% of time in Z1
 *   Run  n=2 sessions   raw IF mean 1.142  (range 1.038–1.245)   5–10% of time in Z1
 *
 * A BJJ class living two-thirds in Z1 is not an easy session — it is what the
 * sport looks like, with drilling and instruction between hard rounds. Judged
 * against the old 0.85 reference every class scored ×0.83, i.e. ~17% under its
 * own calorie baseline, permanently.
 *
 * The two references are chosen on DIFFERENT principles, deliberately:
 *
 *   BJJ  = the measured mean (0.68). A class is a repeated unit with a stable
 *          structure, so the average class IS the typical one and should read
 *          exactly 1.00.
 *   Run  = a steady aerobic run (0.95), NOT the measured mean of 1.14. Running
 *          sessions are varied by design - easy, tempo, intervals, long - so
 *          the anchor has to be the steady end of that spectrum rather than
 *          whatever happened to be sampled. This athlete only runs short and
 *          hard, and their runs SHOULD therefore read above neutral.
 *
 * 0.95 was itself a correction. An interim value of 1.05 made the 6/28 run -
 * 56% of its time at Z4 or above, 85% of max HR - score x0.99, i.e. "an
 * ordinary run", which is plainly wrong. At 0.95 it reads x1.09 and the harder
 * 7/22 run reads x1.30. Revisit if genuinely easy runs enter the sample.
 */
const ZONE_REFERENCE: Partial<Record<SessionType, number>> = {
  BJJ: 0.68,
  Run: 0.95,
};

/** Bounds on how far HR alone can move a session's load. */
const HR_MULT_MIN = 0.80;
const HR_MULT_MAX = 1.30;

/**
 * How time-in-HR-zone data adjusts an imported session's load, as a plain
 * multiplier centred on 1.00.
 *
 *   multiplier = 1 + (rawZoneIntensity − activityReference)
 *
 * A typical session reads ×1.00 (load unchanged from the calorie baseline); a
 * genuinely hard one with real Z4/Z5 time reads up to ×1.30; an easy technique
 * night down to ×0.80. This is deliberately the DOMINANT effort signal for
 * imported sessions — RPE only nudges it (see `importedRpeNudge`), because RPE
 * is itself derived from this same HR data at import time.
 *
 * Returns undefined when there's no usable zone data, so callers fall back to
 * the RPE-weighted manual path.
 */
export function hrIntensityMultiplier(
  type: SessionType,
  zoneTimesSec?: number[],
): number | undefined {
  const raw = zoneIntensityFactor(zoneTimesSec);
  return raw == null ? undefined : hrMultiplierFromRaw(type, raw);
}

/** The re-centring step alone, for callers that already have the raw factor. */
function hrMultiplierFromRaw(type: SessionType, raw: number): number {
  return clamp(1 + (raw - (ZONE_REFERENCE[type] ?? 1.0)), HR_MULT_MIN, HR_MULT_MAX);
}

/**
 * RPE's contribution to an IMPORTED session's load — deliberately almost
 * nothing. For imports the HR zone distribution is the real effort measurement
 * and RPE is just a derived label, so letting RPE swing the score double-counts
 * the same signal (and made a routine BJJ class jump ~14% between RPE 7 and 8).
 *
 * Only the extremes carry weight: 10 = "this genuinely wrecked me", 1/0 = "this
 * was nothing", both of which are judgements HR can miss. Everything in between
 * moves load by at most ±2%.
 *
 * `undefined` (no RPE recorded at all) is neutral — distinct from an explicit 0.
 */
function importedRpeNudge(rpe: number | undefined): number {
  if (rpe == null) return 1;
  const r = Math.round(rpe);
  if (r >= 10) return 1.08;
  if (r <= 1) return 0.92;
  return 1 + (r - 5) * 0.005;
}

/**
 * Run subtypes describing TERRAIN rather than pace. Hills and descents cost
 * structurally more than heart rate alone shows, so they keep their premium on
 * imported runs; the pace-derived subtypes (easy/tempo/intervals/race) do not,
 * because HR already measures that intensity directly.
 */
const RUN_TERRAIN_SUBTYPES = new Set(['Trail run', 'Hilly run', 'Downhill-heavy run']);

/**
 * Run subtype multiplier for IMPORTED runs — the terrain premium only.
 * Deliberately reads its values from `runMultiplier` rather than repeating
 * them, so a new terrain subtype is defined in exactly one place.
 */
function runTerrainMultiplier(subtype?: string): number {
  return subtype && RUN_TERRAIN_SUBTYPES.has(subtype) ? runMultiplier(subtype) : 1.00;
}

// --- Per-activity tables ---------------------------------------------------

/**
 * Subtype multiplier applied to IMPORTED BJJ — fixed at the "normal class"
 * value. See the note in `calculateLoadScore`: the subtype of an import is
 * inferred from the same HR zones that already drive the intensity multiplier,
 * so it must not scale load as well. ZONE_REFERENCE.BJJ was calibrated with
 * this constant in place.
 */
const BJJ_IMPORT_BASE = 1.10;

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

/**
 * [MET, stressMultiplier] for the low-load recovery types.
 *
 * Sauna was previously modelled as near-rest (MET 1.5 × 0.50), which badly
 * undersold it: a real sauna session drives heart rate to 100-130 bpm and holds
 * it there — cardiovascular strain in the same band as easy Zone-1/2 work, plus
 * genuine heat-stress cost. MET 3.0 reflects that measured HR response. The
 * cold plunge stays small because it's genuinely brief, but it isn't free
 * either.
 */
function recoveryMetAndMultiplier(type: SessionType): [number, number] {
  switch (type) {
    case 'Mobility / Recovery':     return [2.5, 1.00];
    case 'Sauna':                   return [3.0, 0.85];
    case 'Cold Plunge':             return [2.0, 0.80];
    case 'Sauna + Cold Plunge':     return [3.0, 0.90];
    default:                        return [1.0, 0.00];
  }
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
      const hrMult = hrIntensityMultiplier('BJJ', s.hrZoneTimes);
      if (cals != null && hrMult != null) {
        // v7 imported path: HR zone distribution is the effort signal; RPE is
        // a near-neutral nudge on top of it.
        //
        // The subtype multiplier is deliberately held at BJJ_IMPORT_BASE rather
        // than read from `s.subtype`. Since v8 the subtype of an import is
        // itself INFERRED from these same zone times (`inferBjjSubtype`), so
        // letting it also scale the load would count one signal twice — a hard
        // class would get both a higher HR multiplier and a hard-sparring
        // multiplier. The subtype stays a label; HR sets the intensity. This is
        // the same rule imported runs follow with `runTerrainMultiplier`.
        return Math.round(cals * BJJ_IMPORT_BASE * hrMult * importedRpeNudge(s.intensity));
      }
      if (cals != null) {
        // Manual path: no HR to read, so RPE carries effort at full weight.
        const finalMult = clamp(baseMult + intensityLoadAdjustment(rpe), 0.85, 1.60);
        return Math.round(cals * finalMult);
      }
      // No calories: the energy proxy already scales with RPE, so don't
      // double-count it in the multiplier.
      return Math.round(s.durationMinutes * rpe * 0.85 * baseMult);
    }
    case 'Run': {
      const hrMult = hrIntensityMultiplier('Run', s.hrZoneTimes);
      if (hrMult != null) {
        // v7 imported path — HR carries intensity, so only TERRAIN subtypes
        // keep a multiplier (pace-derived ones would double-count it).
        const base = cals ?? Math.round(bw * runFallbackMet(s.subtype) * durationHours);
        const terrainMult = runTerrainMultiplier(s.subtype);
        return Math.round(base * terrainMult * hrMult * importedRpeNudge(s.intensity));
      }
      // Manual path: calories can't see effort — normal-weight RPE folds in,
      // and the full pace-intensity subtype table applies.
      const baseMult = Math.min(1.40, runMultiplier(s.subtype));
      const base = cals ?? Math.round(bw * runFallbackMet(s.subtype) * durationHours);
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

/**
 * How much of a session's load came from its HR zone distribution — the
 * quantified answer to "what did my heart rate actually do to this number?".
 * Only meaningful for imported Run/BJJ (the activities whose load reads zone
 * data); returns undefined for everything else.
 */
export interface HrLoadImpact {
  /** Load this session would score at a TYPICAL HR profile for the activity. */
  baselineLoad: number;
  /** Load it actually scores with this session's zone distribution. */
  actualLoad: number;
  /** actualLoad − baselineLoad (signed). */
  deltaLoad: number;
  /** The HR multiplier itself, e.g. 1.12. */
  multiplier: number;
  /** Raw time-weighted zone intensity before re-centring. */
  rawZoneIntensity: number;
  /** The activity's neutral reference point. */
  reference: number;
  /** How much the RPE nudge moved it, in load points (signed). */
  rpeDeltaLoad: number;
  /** The RPE nudge itself as a plain multiplier, e.g. 1.01. */
  rpeMultiplier: number;
}

/**
 * Decompose an imported session's load into "what the calories and subtype
 * say" vs "what the heart rate did to it" vs "what RPE did to it". Powers the
 * HR card's impact line and the load info modal — the user should never have to
 * take the HR contribution on faith.
 */
export function hrLoadImpact(
  s: LoadInput,
  bodyWeightKg: number = DEFAULT_BODY_WEIGHT_KG,
): HrLoadImpact | undefined {
  if (s.type !== 'Run' && s.type !== 'BJJ') return undefined;
  const raw = zoneIntensityFactor(s.hrZoneTimes);
  if (raw == null) return undefined;
  const multiplier = hrMultiplierFromRaw(s.type, raw);

  const actualLoad = calculateLoadScore(s, bodyWeightKg);
  // Neutral-HR counterfactual: same session, zone profile exactly at the
  // activity's reference point (multiplier ×1.00) and no RPE nudge.
  const baselineLoad = Math.round(actualLoad / (multiplier * importedRpeNudge(s.intensity)));
  const withoutRpe = Math.round(actualLoad / importedRpeNudge(s.intensity));

  return {
    baselineLoad,
    actualLoad,
    deltaLoad: actualLoad - baselineLoad,
    multiplier,
    rpeMultiplier: importedRpeNudge(s.intensity),
    rawZoneIntensity: raw,
    reference: ZONE_REFERENCE[s.type] ?? 1.0,
    rpeDeltaLoad: actualLoad - withoutRpe,
  };
}

/**
 * True when the HR profile is close enough to normal for the activity that
 * reporting the difference would be noise — the UI says "typical" instead of
 * "+0 pts", which otherwise reads as though the feature were broken.
 *
 * Lives with the model rather than in the screens: what counts as a typical
 * session is a property of the load calculation, and it was being decided
 * independently in two different components.
 */
export function isTypicalHrProfile(impact: HrLoadImpact): boolean {
  return Math.abs(impact.deltaLoad) < Math.max(5, impact.baselineLoad * 0.02);
}

/**
 * Heart-rate zone boundaries in bpm for a given max HR, using the standard
 * %HRmax model intervals.icu/Garmin report against (Z1 50-60% … Z5 90-100%).
 * Used to tell the user which actual heart rates each zone covers.
 */
/**
 * Collapse intervals.icu's SEVEN HR zones into the FIVE everyone recognises.
 *
 * intervals.icu reports Friel's 7-zone HR model. Confirmed from this athlete's
 * own activity payload: `icu_hr_zones = [145,153,162,171,176,181,190]` against
 * `lthr = 172` — i.e. upper bounds at 84%, 89%, 94%, 99%, 102%, 105%, 110% of
 * threshold, which is Friel exactly. The top three are **Z5a / Z5b / Z5c**:
 * three sub-bands of Zone 5, not three extra zones. Displaying them as "Z6" and
 * "Z7" invented two zones the athlete's watch has never shown them.
 *
 * So the display sums indices 4-6 into a single Z5 and reports the real bpm
 * boundaries when the import carried them. `hrZoneTimes` itself is left ALONE —
 * the load model's zone-intensity factor is calibrated against the raw 7-bucket
 * distribution (see the calibration note above), and collapsing it there would
 * silently rescale every imported Run and BJJ session.
 *
 * Falls back to the %HRmax model (Z1 50-60% … Z5 90-100%, what Garmin displays)
 * when no bounds were stored — manual entries and pre-2026-08 imports.
 */
export function displayHrZones(
  zoneTimesSec: number[] | undefined,
  bounds: number[] | undefined,
  maxHeartRate: number,
): { times: number[]; ranges: { lo: number; hi: number }[]; collapsed: boolean } | undefined {
  const raw = Array.isArray(zoneTimesSec)
    ? zoneTimesSec.map((t) => (typeof t === 'number' && t > 0 ? t : 0))
    : undefined;

  const collapsed = raw != null && raw.length > 5;
  const times = collapsed
    ? [...raw.slice(0, 4), raw.slice(4).reduce((a, b) => a + b, 0)]
    : raw;

  // Real boundaries when we have them: bounds[i] is the UPPER bpm of zone i, so
  // zone i runs from the previous bound + 1 up to bounds[i]. The bottom of Z1 is
  // not reported (it is "anything below"), so it is shown from 50% of max.
  let ranges: { lo: number; hi: number }[];
  if (Array.isArray(bounds) && bounds.length >= 5 && bounds.every((b) => typeof b === 'number' && b > 0)) {
    const upper = bounds.length > 5
      ? [...bounds.slice(0, 4), bounds[bounds.length - 1]]   // Z5a..Z5c share one ceiling
      : bounds.slice(0, 5);
    const floor = Math.round((maxHeartRate > 0 ? maxHeartRate : 190) * 0.5);
    ranges = upper.map((hi, i) => ({ lo: i === 0 ? floor : upper[i - 1] + 1, hi }));
  } else {
    ranges = hrZoneRanges(maxHeartRate, 5);
  }

  if (!times || times.every((t) => t <= 0)) return undefined;
  return { times, ranges, collapsed };
}

export function hrZoneRanges(maxHeartRate: number, zoneCount = 5): { lo: number; hi: number }[] {
  const max = maxHeartRate > 0 ? maxHeartRate : 190;
  // Z1 starts at 50% of max; the remaining span splits evenly across zones.
  const start = 0.5;
  const step = (1 - start) / zoneCount;
  return Array.from({ length: zoneCount }, (_, i) => ({
    lo: Math.round(max * (start + step * i)),
    hi: Math.round(max * (start + step * (i + 1))),
  }));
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

/**
 * Did this session actually happen? 'Partial' counts — a session you cut short
 * still cost you something. Everything downstream (weekly totals, ACWR, body
 * battery, readiness, calories burned) keys off this one question, and it was
 * spelled out inline at a dozen call sites where a new status would have had to
 * be remembered in each.
 */
export function isCompletedSession(s: Pick<Session, 'status'>): boolean {
  return s.status === 'Completed' || s.status === 'Partial';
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
    if (isCompletedSession(s)) {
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
