/**
 * intervals.icu API client built on fetch (no SDK — same rule as the
 * Anthropic/Strava/USDA clients: SDKs drag Node built-ins into the Metro
 * bundle and crash the new architecture).
 *
 * intervals.icu is the Garmin sync bridge that replaced Strava after Strava
 * paywalled API access (June 2026, $11.99/mo). Setup is one-time and manual
 * for the USER but the sync is fully automatic afterward:
 *   1. Create a free intervals.icu account
 *   2. intervals.icu → Settings → Connections → connect Garmin (OAuth) —
 *      activities + wellness then sync automatically ~5 min after each
 *      watch sync
 *   3. intervals.icu → Settings → Developer → generate an API key → paste
 *      into this app's Settings
 *
 * Auth is HTTP Basic with the literal username "API_KEY" and the key as the
 * password. Athlete id `0` means "the athlete who owns this key", so the key
 * is the only credential we need. All units are metric; `start_date_local`
 * is local wall-clock time (no timezone suffix). Docs:
 * https://intervals.icu/api-docs.html
 */

export const INTERVALS_ICU_API_BASE = 'https://intervals.icu/api/v1';

export class IntervalsIcuError extends Error {
  status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.name = 'IntervalsIcuError';
    this.status = status;
  }
}

/**
 * Slim subset of an intervals.icu activity. Everything numeric is optional —
 * the API omits fields that don't apply (no HR strap → no average_heartrate),
 * and we parse tolerantly rather than trusting the full schema.
 */
export interface IcuActivity {
  id: string;
  name?: string;
  /** Strava-like type string: "Run", "TrailRun", "Hike", "WeightTraining", "Yoga", ... */
  type?: string;
  /** Local wall-clock start, ISO without timezone, e.g. "2026-07-14T06:12:03" */
  start_date_local?: string;
  moving_time?: number;      // seconds
  elapsed_time?: number;     // seconds
  distance?: number;         // meters
  total_elevation_gain?: number; // meters
  calories?: number;         // kcal
  average_heartrate?: number;
  max_heartrate?: number;
  /**
   * Seconds spent in each HR zone (Z1..Zn), when intervals.icu has computed
   * them for the activity. Present in the activities list response for HR
   * activities — no extra per-activity fetch needed. Used to derive a
   * zone-aware RPE at import (a run with lots of zone-5 time reads as hard
   * even if its average HR looks moderate).
   */
  icu_hr_zone_times?: number[] | null;
  /** UPPER bpm bound per zone (Friel 7-zone model), e.g. [145,153,162,171,176,181,190]. */
  icu_hr_zones?: number[] | null;
}

/**
 * Slim subset of an intervals.icu wellness record (one per local date).
 * `id` IS the date ("YYYY-MM-DD"). `hrv` is rMSSD in ms (the same overnight
 * value Garmin computes); `sleepScore` is Garmin's 0-100 sleep score.
 * NOTE: `sleepQuality` (1-4 subjective) exists on the API but is deliberately
 * NOT in this interface — the app's sleepQuality field is 0-100 and maps
 * from `sleepScore` instead.
 */
export interface IcuWellness {
  id: string;                // "YYYY-MM-DD" local date
  hrv?: number | null;       // rMSSD ms
  restingHR?: number | null; // bpm
  sleepSecs?: number | null;
  sleepScore?: number | null; // 0-100 (Garmin sleep score)
  weight?: number | null;
  vo2max?: number | null;    // ml/kg/min (Garmin estimate)
  spO2?: number | null;      // % (pulse ox daily value)
  steps?: number | null;     // daily step count
  /**
   * Garmin's morning Body Battery (0-100).
   *
   * VERIFIED ABSENT 2026-07-25 against a live payload: the wellness record
   * carries id, ctl, atl, rampRate, ctlLoad, atlLoad, sportInfo, updated,
   * restingHR, hrv, sleepSecs, sleepScore, sleepQuality, steps, tempWeight,
   * tempRestingHR — and no body-battery field under any name. Kept (harmless,
   * tolerant) in case intervals.icu adds it; until then `health.ts` always
   * falls back to its own calibrated model. Do not spend time hunting for it.
   */
  bodyBattery?: number | null;
}

/** Basic-auth header value for the fixed "API_KEY:<key>" convention. */
function authHeader(apiKey: string): string {
  return `Basic ${base64(`API_KEY:${apiKey}`)}`;
}

/**
 * Minimal base64 for ASCII credential strings. Hermes ships btoa on recent
 * RN versions, but a 10-line local implementation beats a runtime "btoa is
 * not defined" on some engine/version combo.
 */
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function base64(input: string): string {
  let out = '';
  for (let i = 0; i < input.length; i += 3) {
    const c1 = input.charCodeAt(i);
    const c2 = i + 1 < input.length ? input.charCodeAt(i + 1) : NaN;
    const c3 = i + 2 < input.length ? input.charCodeAt(i + 2) : NaN;
    out += B64[c1 >> 2];
    out += B64[((c1 & 3) << 4) | (Number.isNaN(c2) ? 0 : c2 >> 4)];
    out += Number.isNaN(c2) ? '=' : B64[((c2 & 15) << 2) | (Number.isNaN(c3) ? 0 : c3 >> 6)];
    out += Number.isNaN(c3) ? '=' : B64[c3 & 63];
  }
  return out;
}

async function get<T>(apiKey: string, path: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${INTERVALS_ICU_API_BASE}${path}`, {
      headers: { Authorization: authHeader(apiKey) },
    });
  } catch (e) {
    throw new IntervalsIcuError(
      e instanceof Error ? e.message : 'Network error reaching intervals.icu',
    );
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    const hint = res.status === 401 || res.status === 403
      ? ' — check the API key (intervals.icu → Settings → Developer)'
      : '';
    throw new IntervalsIcuError(`intervals.icu GET ${path} failed (${res.status})${hint}: ${text}`, res.status);
  }
  return res.json() as Promise<T>;
}

/**
 * Fetch activities with a local start date in [oldest, newest], both
 * "YYYY-MM-DD". Returns [] when the response isn't the expected array.
 */
export async function fetchActivities(
  apiKey: string,
  oldest: string,
  newest: string,
): Promise<IcuActivity[]> {
  const data = await get<unknown>(apiKey, `/athlete/0/activities?oldest=${oldest}&newest=${newest}`);
  return Array.isArray(data) ? (data as IcuActivity[]) : [];
}

/**
 * Fetch wellness records (one per local date) in [oldest, newest], both
 * "YYYY-MM-DD". Returns [] when the response isn't the expected array.
 */
export async function fetchWellness(
  apiKey: string,
  oldest: string,
  newest: string,
): Promise<IcuWellness[]> {
  const data = await get<unknown>(apiKey, `/athlete/0/wellness?oldest=${oldest}&newest=${newest}`);
  return Array.isArray(data) ? (data as IcuWellness[]) : [];
}
