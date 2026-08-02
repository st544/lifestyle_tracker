export type SessionType =
  | 'BJJ'
  | 'Lift'
  | 'Run'
  | 'Rock Climb'
  | 'Hiking'
  | 'Sauna'
  | 'Cold Plunge'
  | 'Sauna + Cold Plunge'
  | 'Rest'
  | 'Mobility / Recovery';

/** Difficulty bands for Hiking — drive the hiking load multiplier. */
export type HikingDifficulty =
  | 'Easy / flat'
  | 'Moderate'
  | 'Hilly'
  | 'Hard / steep'
  | 'Very hard / mountain';

export type SessionStatus =
  | 'Planned'
  | 'Completed'
  | 'Skipped'
  | 'Moved'
  | 'Partial';

export interface Session {
  id: string;
  // YYYY-MM-DD (local)
  date: string;
  // HH:mm (local, optional)
  startTime?: string;
  endTime?: string;
  durationMinutes: number;
  type: SessionType;
  subtype?: string;
  status: SessionStatus;
  intensity?: number; // 0-10 (RPE)
  location?: string;
  notes?: string;
  loadScore?: number;
  // Sauna + Cold Plunge optional components
  saunaMinutes?: number;
  coldPlungeMinutes?: number;
  // Distance in miles. Run AND Hiking both use this (was Run-only `miles`,
  // kept under that name for backward compatibility with stored sessions).
  miles?: number;
  // --- Calorie/MET load-model fields (all optional) ---
  // Actual active calories burned (from a watch / intervals.icu). When present this is
  // the preferred `baseEnergyEquivalent`; otherwise we estimate per activity.
  activeCalories?: number;
  // Hiking context (stored/displayed, NOT added directly to load).
  elevationGainFeet?: number;
  hikingDifficulty?: HikingDifficulty;
  packWeightLbs?: number;
  trailName?: string;
  // Step count (hiking). Stored for display; used as distance fallback only when miles is missing.
  steps?: number;
  // --- Heart-rate data (imported activities; intervals.icu/Garmin) ---
  // Average / max HR (bpm) and seconds-per-zone (Z1..Zn). Drive the v6
  // zone-continuous load intensity for Run + BJJ and the session HR card.
  avgHr?: number;
  maxHr?: number;
  hrZoneTimes?: number[];
  // UPPER bpm bound of each HR zone, as intervals.icu defines them for this
  // athlete (`icu_hr_zones`). Friel's SEVEN-zone model, so the top three are
  // Z5a/Z5b/Z5c — see `displayHrZones` in load.ts, which collapses them to the
  // five zones Garmin shows. Absent on manual entries and pre-2026-08 imports.
  hrZoneBounds?: number[];
  // --- Automatic-import provenance (intervals.icu sync) ---
  // Where this session came from. Absent = created in-app (manual) or a
  // legacy import. Drives the sync's replace-vs-protect logic.
  source?: 'intervals.icu' | 'strava' | 'manual';
  // Stable id of the source activity (e.g. "intervals.icu:1234567"). Lets a
  // re-sync find the exact prior import of the same activity — no fuzzy match.
  externalId?: string;
  // Content signature captured AT import time. On a later sync we recompute it
  // from the stored session; if it differs, the user edited the import and we
  // must leave it alone (never overwrite user edits). See importSignature().
  importSig?: string;
  createdAt: string;
  updatedAt: string;
}

export type SessionInput = Omit<Session, 'id' | 'createdAt' | 'updatedAt' | 'loadScore'> & {
  loadScore?: number;
};

export interface Template {
  id: string;
  name: string;
  type: SessionType;
  subtype?: string;
  durationMinutes: number;
  intensity?: number;
  location?: string;
  startTime?: string;
  notes?: string;
  createdAt: string;
}

/** One planned activity in a weekly template's day slot. */
export interface WeeklyTemplateSlot {
  type: SessionType;
  subtype?: string;
  /** Falls back to TYPE_DEFAULTS when absent. */
  durationMinutes?: number;
  intensity?: number;
}

/**
 * A saved seven-day routine, stamped onto a week as Planned sessions.
 * `days` is ALWAYS Monday-first (index 0 = Monday) regardless of the
 * `weekStartsOn` setting — see the note in `src/weekly-template.ts`.
 */
export interface WeeklyTemplate {
  id: string;
  name: string;
  days: WeeklyTemplateSlot[][];
  createdAt: string;
  updatedAt: string;
}

export interface Settings {
  defaultWeeklyTargetLoad: number;
  weekStartsOn: 'monday' | 'sunday';
  // Per-activity weekly session minimums. Missing = no goal for that type.
  goals: Partial<Record<SessionType, number>>;
  // Anthropic API key (stored locally only — never leaves the device except to api.anthropic.com).
  anthropicApiKey?: string;
  // User heart-rate bounds (used by RPE estimator). Defaults: 190 / 60.
  maxHeartRate?: number;
  restingHeartRate?: number;
  // Body weight in kg — used for MET-based calorie estimates (Lift / Rock Climb
  // / Hiking fallback) when active calories aren't known. Optional; falls back
  // to DEFAULT_BODY_WEIGHT_KG in load.ts.
  bodyWeightKg?: number;
  // USDA FoodData Central API key (free at fdc.nal.usda.gov). Stored locally
  // only; used for the nutrition food search.
  usdaApiKey?: string;
  /**
   * Resting (BMR/RMR) calories over 24 h. Garmin knows this but intervals.icu
   * does not publish it, so it is entered rather than imported. Default 1684.
   */
  restingCaloriesPerDay?: number;
  // Daily calorie intake goal (kcal). Optional — drives the nutrition progress bar.
  dailyCalorieGoal?: number;
  /**
   * Nightly sleep need in hours (default 8). Drives sleep-debt accounting.
   * User-settable because a fixed 8 h pins the debt at its cap for anyone who
   * habitually sleeps less, making the metric constant and therefore useless.
   */
  sleepNeedHours?: number;
  /**
   * Target competition date (local YYYY-MM-DD) and its name. Drives the
   * training-phase readout on Today: base → build → peak → taper → race week.
   */
  competitionDate?: string;
  competitionName?: string;
  /**
   * Daily morning reminder to check readiness before planning the day.
   * Requires a native build (expo-notifications); no-ops in Expo Go.
   */
  morningReadinessReminder?: boolean;
  /** Local hour (0-23) the reminder fires. Default 7. */
  morningReminderHour?: number;
  // One-time migration flag: sleep quality scale changed 1-10 → 1-100.
  sleepQualityMigratedToHundred?: boolean;
  // One-time migration flag: per-session loadScore recomputed under the
  // calorie/MET-equivalent model (replacing the old RPE×duration×mult model).
  // Superseded by `loadModelVersion` but kept so old stored settings still parse.
  loadModelMigratedToCalorie?: boolean;
  // Version of the load model the stored `loadScore`s were last computed under.
  // Bumped whenever the per-activity formulas change so a migration recomputes
  // historical sessions onto the current scale.
  loadModelVersion?: number;
  // intervals.icu sync (Garmin → intervals.icu → app) — the app's ONLY
  // automatic data source (Strava and Health Connect have both been
  // removed). See src/api/intervals-icu-sync.ts. The
  // API key is generated at intervals.icu → Settings → Developer and — like
  // every other key — is STRIPPED from exports (see exportAllAsJson).
  intervalsIcuApiKey?: string;
  intervalsIcuEnabled?: boolean;
  // One-time flag: has the full-history backfill (activities + wellness
  // since the beginning of intervals.icu history, not just the rolling
  // window) run yet? Lets users who synced before this behavior shipped
  // still get their full history on the next sync.
  intervalsIcuBackfilledFull?: boolean;
  // Cloud sync (companion web app) — see src/api/cloud-sync.ts.
  // URL of the deployed sync worker, e.g. https://ltw-sync.<subdomain>.workers.dev
  cloudSyncUrl?: string;
  // Bearer token for the sync worker. Stored locally only — STRIPPED from
  // exports (see exportAllAsJson) so the cloud blob never contains its own
  // credentials.
  cloudSyncToken?: string;
  // Auto-push on app open/foreground + TodayScreen focus, like intervalsIcuEnabled.
  cloudSyncEnabled?: boolean;
  // ISO timestamp set on every successful pushCloudSync (Phase 3, src/merge.ts).
  // The boundary pullCloudSync uses to tell "web created this after our last
  // push" (keep) apart from "we had this and deleted it since" (don't resurrect).
  cloudLastPushedAt?: string;
}

export const DEFAULT_SETTINGS: Settings = {
  defaultWeeklyTargetLoad: 4000,
  weekStartsOn: 'sunday',
  goals: {
    BJJ: 3,
    Lift: 2,
    Run: 2,
  },
  maxHeartRate: 190,
  restingHeartRate: 60,
  bodyWeightKg: 80,
};

/**
 * An activity the user permanently deleted. Its content fingerprint is
 * remembered so intervals.icu sync never re-imports a matching activity.
 */
export interface IgnoredActivity {
  fingerprint: string;   // sessionFingerprint() of the deleted activity
  date: string;          // YYYY-MM-DD (kept for optional display)
  type: SessionType;
  createdAt: string;
}

// --- Daily wellness log -------------------------------------------------

export interface DailyLog {
  date: string;            // YYYY-MM-DD (one record per date)
  hrv?: number;            // ms — overnight HRV score
  sleepHours?: number;     // hours slept
  sleepQuality?: number;   // 1-100 (was 1-10 in v1 — migrated automatically on first run)
  restingHr?: number;      // bpm — per-day resting heart rate
  // intervals.icu/Garmin daily biometrics (ground truth on sync, like the
  // four above; still manually editable). Shown on the Health Snapshot card.
  vo2max?: number;         // ml/kg/min (Garmin estimate)
  spo2?: number;           // % pulse ox
  steps?: number;          // daily step count
  /**
   * Garmin's own morning Body Battery (0-100), when intervals.icu carries it.
   * Preferred over `health.ts`'s model whenever present — the model exists to
   * cover days without a measurement, not to replace one.
   */
  bodyBattery?: number;
  notes?: string;
  wellnessScore?: number;  // cached composite 0-100
  createdAt: string;
  updatedAt: string;
}

// --- Weekly meal prep checklist ----------------------------------------

export interface WeeklyChecklist {
  weekStart: string;       // YYYY-MM-DD of the week-start (per settings.weekStartsOn)
  mealPrepDone: boolean;
  createdAt: string;
  updatedAt: string;
}

// --- AI daily insight (cached so we only call the API once/day) --------

export type InsightFocus = 'recovery' | 'training' | 'rest' | 'maintenance';

export interface DailyInsight {
  // The date the insight is FOR (typically tomorrow's date).
  date: string;
  generatedAt: string;
  recommendation: string;   // one specific actionable line
  reasoning: string;        // 1-2 sentence why
  focus: InsightFocus;
  model: string;            // claude model used
}

// --- Nutrition / calorie tracking --------------------------------------

/** Energy + macros for a food, serving, or recipe (all optional except calories). */
export interface FoodMacros {
  calories: number;     // kcal
  proteinG?: number;
  carbsG?: number;
  fatG?: number;
}

/** A single logged food on a given day. */
export interface FoodEntry extends FoodMacros {
  id: string;
  date: string;                 // YYYY-MM-DD
  name: string;
  fdcId?: number;               // USDA FoodData Central id, if from search
  /** Human label for the amount eaten, e.g. "2 eggs (100 g)" or "150 g". */
  servingDescription?: string;
  /** Amount eaten in grams. Kept so the entry can be re-scaled when edited. */
  grams?: number;
  /**
   * Per-100g macros for the underlying food. Stored so editing the amount can
   * recompute calories/macros without another USDA lookup. Absent on entries
   * logged before this shipped and on recipe entries (which scale as a unit).
   */
  per100?: FoodMacros;
  /** Recipe this entry was added from, if any. */
  recipeId?: string;
  createdAt: string;
}

/** One ingredient inside a saved recipe (already scaled to its amount). */
export interface RecipeIngredient extends FoodMacros {
  name: string;
  fdcId?: number;
  servingDescription?: string;
}

/** A reusable named recipe. Top-level macros are the summed totals. */
export interface Recipe extends FoodMacros {
  id: string;
  name: string;
  ingredients: RecipeIngredient[];
  createdAt: string;
}
