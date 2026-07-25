/**
 * Tiny numeric helpers shared across the pure math modules.
 *
 * `clamp` had drifted into four identical private copies (load, rpe, health,
 * readiness) — one home means one definition to reason about. PURE module
 * (RN-free; guarded by scripts/check-pure-core.mjs).
 */

/** Constrain `v` to [lo, hi]. */
export function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

/** Round to one decimal place, passing `undefined`/NaN straight through. */
export function round1(v: number | undefined): number | undefined {
  if (v == null || Number.isNaN(v)) return undefined;
  return Math.round(v * 10) / 10;
}
