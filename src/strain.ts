/**
 * Daily "strain" — an all-day cardiovascular-load metric derived from continuous
 * heart-rate samples (from Health Connect). 0–21 scale, log-shaped like the
 * familiar wearable strain scores: light days sit low, repeated/hard high-HR
 * time pushes toward the top with diminishing returns.
 *
 * INTENTIONALLY INDEPENDENT of `loadScore` / ACWR / wellness / readiness — it's
 * a separate lens (cardiac, all-day) and must never feed the load pipeline.
 *
 * Pure functions: the sync runner groups HC HeartRate samples by local date and
 * calls `computeDailyStrain` per day, storing ONLY the resulting number.
 */

export interface HrSample {
  /** epoch milliseconds */
  t: number;
  bpm: number;
}

// --- tunables (top-of-file so they're easy to retune) ---------------------
const MAX_GAP_MS = 5 * 60 * 1000;   // cap the duration credited to one sample
// Exponential zone weights — higher zones cost far more (TRIMP-like).
// Z1 is weight 0: resting / sedentary HR (below 50% HRR) must NOT accrue strain,
// otherwise just wearing the watch all day pegs the score at 21. Only elevated
// (Z2+) time counts, Whoop-style.
export const ZONE_WEIGHTS = [0, 0, 1, 2, 4, 8]; // index 0 unused; Z1..Z5
// Weighted "load-minutes" that maps to a full 21. Calibrated so a single solid
// hard hour ≈ mid-teens, a long/brutal day approaches 21, a rest day stays low.
export const FULL_SCALE_LOAD_MIN = 550;

// Lower %HR-reserve (Karvonen) boundary for each zone. Z1 starts at 0.
const ZONE_PCT_LOWER = [0, 0, 0.50, 0.60, 0.70, 0.85]; // index = zone (1..5)

export interface ZoneInfo {
  zone: number;       // 1..5
  label: string;
  weight: number;     // TRIMP-like multiplier
  /** Lower HR bound for this zone, in bpm, given the user's max/resting HR. */
  minBpm: number;
}

const ZONE_LABELS = ['', 'Very light', 'Light', 'Moderate', 'Hard', 'Max'];

/**
 * The five HR zones expressed in bpm for a given athlete, so the UI can explain
 * exactly which heart rates map to which strain weight. Uses Karvonen (%HRR)
 * when there's a usable reserve, else %HRmax — mirroring `zoneOf`.
 */
export function zoneTable(maxHr: number, restingHr: number): ZoneInfo[] {
  const reserve = maxHr - restingHr;
  const useKarvonen = reserve > 20;
  return [1, 2, 3, 4, 5].map((z) => {
    const pct = ZONE_PCT_LOWER[z];
    const minBpm = useKarvonen
      ? Math.round(restingHr + pct * reserve)
      : Math.round(pct * maxHr);
    return { zone: z, label: ZONE_LABELS[z], weight: ZONE_WEIGHTS[z], minBpm };
  });
}

/** Zone (1-5) from %HR-reserve (Karvonen). Falls back to %max if no resting HR. */
function zoneOf(bpm: number, maxHr: number, restingHr: number): number {
  const reserve = maxHr - restingHr;
  const pct = reserve > 20
    ? (bpm - restingHr) / reserve            // Karvonen %HRR
    : bpm / maxHr;                           // fallback %HRmax
  if (pct < 0.50) return 1;
  if (pct < 0.60) return 2;
  if (pct < 0.70) return 3;
  if (pct < 0.85) return 4;
  return 5;
}

/**
 * Compute a 0–21 strain from one day's HR samples. Each sample is credited the
 * time until the next sample (capped at MAX_GAP_MS so overnight gaps don't
 * inflate), weighted by its zone, summed, then mapped through a log curve.
 */
export function computeDailyStrain(
  samples: HrSample[],
  maxHr: number,
  restingHr: number,
): number {
  if (!samples || samples.length < 2 || maxHr <= 0) return 0;
  const sorted = [...samples].sort((a, b) => a.t - b.t);

  let weightedMs = 0;
  for (let i = 0; i < sorted.length - 1; i++) {
    const s = sorted[i];
    if (!isFinite(s.bpm) || s.bpm <= 0) continue;
    const dur = Math.min(sorted[i + 1].t - s.t, MAX_GAP_MS);
    if (dur <= 0) continue;
    weightedMs += dur * ZONE_WEIGHTS[zoneOf(s.bpm, maxHr, restingHr)];
  }

  const weightedMin = weightedMs / 60000;
  // Log curve: 0 → 0, FULL_SCALE_LOAD_MIN → ~21, diminishing returns above.
  const frac = weightedMin / FULL_SCALE_LOAD_MIN;
  const strain = 21 * (Math.log10(1 + 9 * frac)); // log10(1)=0, log10(10)=1 at frac=1
  return Math.max(0, Math.round(Math.min(21, strain) * 10) / 10);
}

export interface HrSummary {
  avgHr: number;   // mean bpm across the day's samples
  maxHr: number;   // peak bpm
  minHr: number;   // trough bpm (≈ resting)
  count: number;   // number of valid samples
}

/**
 * Daily mean / peak / trough heart rate — the underlying HR the strain score was
 * derived from. Independent of the strain math; used only for display.
 */
export function summarizeHr(samples: HrSample[]): HrSummary | null {
  let sum = 0, max = 0, min = Infinity, count = 0;
  for (const s of samples) {
    if (!isFinite(s.bpm) || s.bpm <= 0) continue;
    sum += s.bpm;
    if (s.bpm > max) max = s.bpm;
    if (s.bpm < min) min = s.bpm;
    count += 1;
  }
  if (count === 0) return null;
  return { avgHr: Math.round(sum / count), maxHr: Math.round(max), minHr: Math.round(min), count };
}

export interface StrainBand {
  label: string;
  color: string;
}

/** Color/label band for a 0–21 strain value. */
export function strainBand(v: number): StrainBand {
  if (v >= 18) return { label: 'All-out',  color: '#EF4444' };
  if (v >= 14) return { label: 'High',     color: '#F59E0B' };
  if (v >= 8)  return { label: 'Moderate', color: '#4F8CFF' };
  if (v > 0)   return { label: 'Light',    color: '#34D399' };
  return            { label: 'No data',  color: '#64748B' };
}
