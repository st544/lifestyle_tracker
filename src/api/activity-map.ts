/**
 * Shared activity-mapping helpers for turning a third-party activity summary
 * into our Session shape. Originally lived in strava-sync.ts; relocated here
 * so intervals-icu-sync.ts doesn't depend on the (now removed) Strava
 * integration. Pure — no network, no RN imports.
 */

import { SessionType } from '../types';

/**
 * Source activity-type string (+ activity name for regex overrides) → our
 * SessionType. Returns null if we don't map it.
 *
 * Name is checked FIRST — intervals.icu (fed by Garmin) surfaces real
 * activity labels, and several of our types come through as a generic type
 * string with the real signal only in the name:
 *   - BJJ:        labeled "Mixed Martial Arts" (type frequently "Workout")
 *   - Run:        "<location> Running" (e.g. "Princeton Running")
 *   - Hiking:     "Hike" appears somewhere in the label
 *   - Rock Climb: "Rock Climbing" in the label, or "Bouldering"
 * The BJJ check MUST run before the "workout"→Lift type fallback below, or
 * an MMA session recorded as type "Workout" mis-maps to Lift.
 */
export function mapActivityTypeString(typeString: string, activityName?: string): SessionType | null {
  const name = (activityName ?? '').toLowerCase();

  if (/\b(mixed martial arts|mma|bjj|jiu[\s-]?jitsu|grappling|nogi|no[\s-]?gi)\b/i.test(name)) return 'BJJ';
  if (/\b(rock climbing|climbing|bouldering|climb|crag)\b/i.test(name)) return 'Rock Climb';
  if (/\bsauna\b/i.test(name) && /(plunge|cold)/i.test(name)) return 'Sauna + Cold Plunge';
  if (/\bsauna\b/i.test(name)) return 'Sauna';
  if (/\b(cold plunge|ice bath|cold tub)\b/i.test(name)) return 'Cold Plunge';
  if (/\b(mobility|stretch|foam roll)\b/i.test(name)) return 'Mobility / Recovery';
  if (/\bhik(e|ing)\b/i.test(name)) return 'Hiking';
  if (/\brunning\b/i.test(name) || /\brun\b/i.test(name)) return 'Run';

  // Type-string fallback, normalized (lowercase, spaces stripped) so
  // "Rock Climbing" and "rockclimbing" both match.
  const t = typeString.toLowerCase();
  const tCompact = t.replace(/\s+/g, '');
  // Accept both the short Strava sport codes ("Run", "TrailRun") AND the
  // spelled-out forms intervals.icu / Garmin sometimes send ("Running",
  // "Trail Running", "Treadmill Running") — otherwise a run whose name
  // doesn't literally contain "run" falls through to null and never imports.
  if (['run', 'running', 'trailrun', 'trailrunning', 'virtualrun', 'virtualrunning', 'treadmillrunning', 'treadmill'].includes(tCompact)) return 'Run';
  if (['hike', 'hiking'].includes(tCompact)) return 'Hiking';
  if (['weighttraining', 'workout', 'crossfit', 'kettlebell', 'strength', 'strengthtraining'].includes(tCompact)) return 'Lift';
  if (['yoga', 'pilates'].includes(tCompact)) return 'Mobility / Recovery';
  if (['rockclimbing', 'bouldering', 'climbing'].includes(tCompact)) return 'Rock Climb';
  // Unmapped: Ride, MountainBikeRide, Swim, Walk, Elliptical, Soccer, etc.
  return null;
}

/**
 * Content signature of an imported session's user-meaningful fields, captured
 * at import time and re-checked on the next sync. If a later recompute differs
 * from the stored value, the user edited the import → the sync must leave it
 * alone. Deliberately excludes id / timestamps / loadScore (loadScore is
 * derived and can change under a load-model bump without being a user edit).
 */
export function importSignature(s: {
  type: string;
  subtype?: string;
  durationMinutes: number;
  intensity?: number;
  status: string;
  startTime?: string;
  miles?: number;
  activeCalories?: number;
  elevationGainFeet?: number;
  hikingDifficulty?: string;
  notes?: string;
  avgHr?: number;
  maxHr?: number;
  hrZoneTimes?: number[];
  hrZoneBounds?: number[];
}): string {
  // NOTE: extending this list intentionally invalidates every stored
  // signature once — the next sync refreshes all UNMODIFIED prior imports,
  // back-filling the new fields (user-edited imports stay protected because
  // their stored sig already mismatches their content).
  return [
    s.type, s.subtype ?? '', s.durationMinutes, s.intensity ?? '',
    s.status, s.startTime ?? '', s.miles ?? '', s.activeCalories ?? '',
    s.elevationGainFeet ?? '', s.hikingDifficulty ?? '', s.notes ?? '',
    s.avgHr ?? '', s.maxHr ?? '', s.hrZoneTimes?.join(',') ?? '',
    s.hrZoneBounds?.join(',') ?? '',
  ].join('|');
}

/** Reasonable default intensity if HR was missing — picks from TYPE_DEFAULTS-ish values. */
export function defaultIntensityForType(type: SessionType): number {
  switch (type) {
    case 'BJJ': return 7;
    case 'Lift': return 6;
    case 'Run': return 5;
    case 'Rock Climb': return 6;
    case 'Hiking': return 5;
    case 'Sauna':
    case 'Cold Plunge':
    case 'Sauna + Cold Plunge': return 2;
    case 'Mobility / Recovery': return 2;
    case 'Rest': return 0;
  }
}

/**
 * Parse a start_date_local (e.g. "2026-05-23T18:30:00Z" or, from
 * intervals.icu, "2026-05-23T18:30:00" without the Z) as LOCAL wall-clock
 * time.
 */
export function parseLocalDate(iso: string): Date {
  const clean = iso.endsWith('Z') ? iso.slice(0, -1) : iso;
  const [datePart, timePart = '00:00:00'] = clean.split('T');
  const [y, m, d] = datePart.split('-').map((x) => parseInt(x, 10));
  const [hh = 0, mm = 0, ss = 0] = timePart.split(':').map((x) => parseInt(x, 10));
  return new Date(y, m - 1, d, hh, mm, ss);
}

/** HH:mm local time from a start_date_local string. */
export function parseLocalTime(iso: string): string {
  const d = parseLocalDate(iso);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}
