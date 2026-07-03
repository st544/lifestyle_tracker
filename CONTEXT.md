# CONTEXT.md

> **Read this first.** It's the cheat sheet for any future Claude session picking up this codebase. Pair it with DESIGN.md (style/animation principles) and ROADMAP.md (what's planned).
>
> **Recently shipped** (folded into this doc): hiking-load v3 (energy × structural premium), two-axis auto-difficulty, Strava content-based dedup + detail-endpoint calories + pace-based run subtypes, Health-Connect-biometrics-only + strain recompute/foreground-sync, and load-transparency UI. See [`report.md`](./report.md) for the per-file implementation record.

## What this app is

A **lightweight training calendar** for one user (the owner of this repo). It tracks BJJ, lifts, runs, climbing, hiking, sauna, cold plunge, mobility, and rest days. It is not a generic habit tracker, not a Garmin replacement, not a life OS. The success metric is "can I log a session in under 30 seconds while walking off the mat?"

Primary user journey:
1. Open app → see today + the smart message.
2. Tap a quick-add button or open a planned session.
3. See weekly load update.
4. Occasionally browse Calendar / Week / Trends for context.

## Stack

- **Expo SDK 54** — **development build required** (the `react-native-health-connect` native module is not in the Expo Go sandbox). Was Expo-Go-only until the Health Connect integration landed; see the **Building & running** section below. Day-to-day JS still hot-reloads over `npx expo start --dev-client`.
- **React Native 0.81.x**, React 19.1
- **TypeScript** strict mode
- **React Navigation v7** (bottom tabs + native stack)
- **AsyncStorage** as the only persistence layer (no backend, no auth, no Supabase)
- **react-native-reanimated v4** for all animation work, paired with **`react-native-worklets`** as a required peer dep (see "Critical setup facts" — both must be installed together or the app crashes at startup)
- **react-native-svg** for charts, triforce shapes, particles
- **expo-haptics**, **expo-linear-gradient** for feel
- **react-native-calendars** for the month view
- **date-fns** for date math


## Folder layout

```
.
├── App.tsx                    # GestureHandlerRootView → SafeAreaProvider → NavigationContainer → tabs + stack
├── index.ts                   # registerRootComponent(App) — SDK 53+ entry
├── babel.config.js            # MUST include 'react-native-reanimated/plugin' LAST
├── package.json               # main: "index.ts"; SDK 54 versions
├── app.json                   # newArchEnabled: true
├── tsconfig.json
├── CONTEXT.md  DESIGN.md  ROADMAP.md  README.md   # (the old CLAUDE_HIKING_LOAD_PROMPT / HEALTH_CONNECT / DEV_BUILD_GUIDE / *_KICKOFF docs were folded into this file once built)
└── src/
    ├── types.ts               # Session, Template, Settings, DailyLog, WeeklyChecklist, DailyInsight, SUPPLEMENTS
    ├── theme.ts               # colors, typeColors, typeIcons, zelda palette, rupeePalette
    ├── defaults.ts            # TYPE_DEFAULTS, QUICK_ADD_TYPES, ALL_TYPES
    ├── dates.ts               # weekRange, toDateString, formatTime, etc.
    ├── load.ts                # calculateLoadScore, calculateWeeklyLoad, getLoadZone, isRecoveryType
    ├── streaks.ts             # calculateStreak (consecutive weeks hitting a per-type goal)
    ├── wellness.ts            # calculateWellness, wellnessBand — composite 0-100 from HRV/sleep/load (load comes from ACWR)
    ├── hrv.ts                 # rollingHrvBaseline + rollingRestingHrBaseline (extracted here so wellness.ts ↔ load-form.ts don't form an import cycle)
    ├── readiness.ts           # calculateReadiness, readinessBand — forward-looking 0-100 weighted 50/35/15 toward recovery/sleep/load; recovery = HRV-trend, falling back to resting-HR when no HRV
    ├── strain.ts              # computeDailyStrain, strainBand — Whoop-style 0-21 all-day cardio load from HC HR samples (zone-weighted, log-shaped). INDEPENDENT of load/readiness
    ├── rpe.ts                 # estimateRpe, inferRunSubtype — RPE from duration + avg/max HR vs user's max HR setting
    ├── csv.ts                 # parseCsv — column auto-detection + row coercion for HRV/sleep/supplement import
    ├── wellness-insight.ts    # generateWellnessInsight — rule-based 7-day analysis (headline + body + tone, no API call)
    ├── load-form.ts           # calculateLoadForm — ACWR (acute:chronic workload ratio) with HRV/sleep-aware recovery penalty
    ├── toast.ts               # Module-level toast singleton API — `toast.show / success / error / warn / info` from anywhere
    ├── messages.ts            # generateSmartMessage, projectedMessage
    ├── storage.ts             # all AsyncStorage CRUD: sessions, templates, settings, dailyLogs, weeklyChecklists, dailyInsights, last-seen
    ├── haptics.ts             # tap/tick/thunk/success/warn/error (wraps expo-haptics)
    ├── sounds.ts              # STUB — no-op until user drops audio files into assets/sounds/
    ├── navigation.ts          # RootStackParamList, TabsParamList
    ├── api/
    │   ├── anthropic.ts       # callAnthropic (fetch-based; no SDK), INSIGHT_MODEL constant
    │   ├── insights.ts        # generateDailyInsight — builds 14-day prompt, calls Claude w/ structured outputs, caches by target date
    │   ├── strava.ts          # Strava OAuth + activity list (fetch-based; manual-paste auth flow)
    │   ├── strava-sync.ts     # syncStravaActivities — pulls new activities, dedupes, maps to Session via RPE estimator
    │   ├── usda.ts            # USDA FoodData Central search (fetch-based) — searchFoods + scaleMacros (per-100g)
    │   ├── health-connect.ts  # Guarded wrapper over react-native-health-connect (Android-only, no-op elsewhere): isAvailable/init/permissions/typed reads
    │   └── health-connect-sync.ts # syncHealthConnect — read since HWM, dedup on record id, map exercise→Session, upsert HRV/sleep/restingHr (mirrors strava-sync)
    ├── components/
    │   ├── Section.tsx        # Section header + Card container
    │   ├── Pill.tsx           # Animated chip with press scale + haptic
    │   ├── LoadBar.tsx        # Animated dual-fill bar (completed + projected) with zone-flash
    │   ├── QuickAddBar.tsx    # Horizontal scroll of animated quick-add buttons
    │   ├── SessionCard.tsx    # Animated session row with press scale
    │   ├── BarChart.tsx       # SVG bar chart (Trends screen) with target line
    │   ├── AnimatedNumber.tsx # TextInput-as-animated-text trick (reanimated v4)
    │   ├── TriforceBurst.tsx  # Particle burst — triforces, rupees, sparks
    │   ├── TriforceIcon.tsx   # Static 3-triangle Triforce SVG
    │   ├── CelebrationOverlay.tsx # Modal "ACHIEVEMENT UNLOCKED" with triforce + burst
    │   ├── SaveCheckmark.tsx  # SVG-stroke-drawn check inside a pulsing ring
    │   ├── TypewriterText.tsx # Char-by-char text reveal (JS setInterval, fine for short strings)
    │   ├── FadeInView.tsx     # Reanimated fade + slide-up with optional spring
    │   ├── AnimatedTabIcon.tsx# Outline→FILLED glyph swap on focus + tinted pill w/ hairline border + spring bounce
    │   ├── WellnessRing.tsx   # Circular SVG gauge for wellness score with animated draw + count-up
    │   ├── SupplementsRow.tsx # 4 toggle buttons: creatine / greens / electrolytes / protein
    │   ├── DailyLogRow.tsx    # Inline daily-log row on Today (HRV / sleep / supplements / wellness ring)
    │   ├── DailyInsightCard.tsx  # Gold-trimmed card showing Claude's recommendation for tomorrow (sparkles icon, not Triforce)
    │   ├── TrainingReadinessCard.tsx # Front-page card: ring + Recovery(HRV or Rest HR)/Sleep/Load lines with trend arrows + verdict
    │   ├── StrainCard.tsx     # Front-page card: today's strain 0-21 (band color) + 7-day avg + bar; taps through to Trends
    │   ├── DurationInput.tsx  # Side-by-side hours + minutes inputs; stores decimal hours
    │   ├── PulseNumber.tsx    # Static text that pulses (scale 1→1.18→1) on value change. NO count-up — replaces AnimatedNumber for stat counts
    │   ├── LineChart.tsx      # Multi-series SVG line chart with tap-to-show tooltip, dual y-axis overlay, null-tolerant gaps
    │   ├── ToastHost.tsx      # Mounted ONCE at app root; subscribes to the toast singleton + animates entries in/out
    │   ├── ElevatedAddTab.tsx # Custom tabBarButton for the center "Add" tab — FAB-style raised primary-color circle
    │   ├── DurationDropdown.tsx # Hours+minutes dropdown (Modal + ScrollView) for hiking duration entry
    │   ├── FoodSearchModal.tsx  # USDA food search → pick → set grams → confirm; used by Nutrition + RecipeBuilder
    │   ├── WeekDaysRing.tsx     # Tiny SVG progress ring (days trained this week) used in the Today hero
    │   ├── HolyMoonlightSword.tsx # Animated SVG emblem under the Today date — HMS *transformed greatsword* form: two-handed iron hilt + heavy cruciform guard + moon-gem (left), short steel ricasso, then a BROAD translucent cyan moonlight blade (dark steel spine, bright animated core, hot layered leading edge, tip flare), breathing aura + counter-phase shimmer + frost motes. 320×70 viewBox, scales to row width.
    │   └── PlannedSessionModal.tsx # Styled bottom-sheet for a Planned session (replaces the native Alert): session load + weekly-load jump + LoadBar + animated Mark completed (SaveCheckmark + TriforceBurst)
    └── screens/
        ├── TodayScreen.tsx        # hero: date + glowing HolyMoonlightSword (left), streak flame chip + days-ring + Goals/Backfill/⚙ (right); TrainingReadinessCard, DailyLogRow, DailyInsightCard, Quick add, sessions, This week, Nutrition panel (last); pull-to-refresh burst
        ├── CalendarScreen.tsx     # month view w/ custom day cells (original-size activity dots); each day's WELLNESS score renders as a small square (un-rounded) NEON-outlined tint around the date number (not a dot); today marker gated to the active month (no square dupe on adjacent months); streak chips with a continuous gradient sheen; milestone overlay (4/12/26/52 weeks)
        ├── DayDetailScreen.tsx    # tap a day → quick-add; tapping a PLANNED session opens PlannedSessionModal (styled sheet: load + weekly-load jump + animated Mark completed)
        ├── AddTabScreen.tsx       # tiles per type, "Plan a session", templates list
        ├── AddSessionScreen.tsx   # one-screen form with live load preview, save morphs into checkmark + triforce burst
        ├── WeekScreen.tsx         # totals, animated LoadBar, meal-prep checkbox, workout/recovery/miles, counts by type — week navigator; tapping the **Target** stat opens a modal to edit the global weekly load target (applies to every week)
        ├── TrendsScreen.tsx       # 4/8/12/26-week bar charts: load, sessions, minutes, miles, per-activity
        ├── BackfillScreen.tsx     # last 7 days with one-tap quick-add per type
        ├── GoalsScreen.tsx        # GOALS ONLY now: per-activity weekly minimums, weekly load target, daily calorie goal (+ link to Settings)
        ├── SettingsScreen.tsx     # device/integration settings: week-starts-on, max/resting HR, body weight, Strava, Health Connect (Android-only row), CSV import, export, restore-from-JSON, USDA key, Anthropic key
        ├── HealthConnectSetupScreen.tsx # Android: HC availability/grant-permissions/sync-now/last-synced/open-settings/auto-sync toggle (mirrors StravaSetup)
        ├── JsonImportScreen.tsx   # restore a full JSON export into this install (for the Expo Go → dev-build migration)
        ├── DailyLogScreen.tsx     # Full modal for HRV / sleep / supplements / notes — supports past dates via the date picker
        ├── StravaSetupScreen.tsx  # One-time Strava OAuth setup (manual-paste flow), shows connection status, sync-now / disconnect
        ├── CsvImportScreen.tsx    # Pick a CSV file OR paste text → auto-detect columns → preview → bulk upsert daily logs
        ├── WellnessScreen.tsx     # 7-day HRV / sleep duration / sleep quality charts + rule-based wellness insight (headline+body)
        ├── ReadinessScreen.tsx    # Tap-to-open from TrainingReadinessCard. Line graph of readiness over time (14/30/60/90d) + day list to drill in
        ├── NutritionScreen.tsx    # Daily food log — total vs goal, burned, macros, entries, recipe quick-add (Food button on Today)
        └── RecipeBuilderScreen.tsx # Build a reusable recipe from USDA-searched ingredients with live summed totals
```

## Critical setup facts

- **Babel plugin: `react-native-worklets/plugin`** must be the **last** entry in `plugins`. NOT `react-native-reanimated/plugin` — that's the v3 path; in v4 the worklets babel plugin lives in the `react-native-worklets` package. If animations stop working on a fresh install, this is the first thing to check.
- **`main` in package.json must be `"index.ts"`**, not `node_modules/expo/AppEntry.js` (removed in SDK 53+). `index.ts` calls `registerRootComponent(App)`.
- **`GestureHandlerRootView`** wraps everything in App.tsx. Required for reanimated + gesture-handler to function correctly in Expo Go.
- **`SafeAreaProvider` + `useSafeAreaInsets`** in `TabsNavigator` pushes the tab bar above Android's edge-to-edge nav. Floor at `max(insets.bottom, 10)`.
- **`newArchEnabled: true`** in app.json. Reanimated 4 requires the new architecture.
- **`react-native-worklets` is a required peer dep of reanimated 4.** It must be in `package.json` AND `npm install`-ed AND referenced by the babel plugin. Missing it produces `installTurboModule called with N arguments` at startup. `npx expo install --fix` does NOT add missing peer deps — you must add it to `package.json` manually. Note that you also cannot use reanimated v3 on Expo Go SDK 54 (we tried) — Expo Go's bundled native module is v4, so a v3 JS package crashes with `NullPointerException at NativeProxy.initHybrid`. The only viable Expo Go config is the full v4 stack: reanimated 4 + worklets + new arch + the v4 babel plugin.

## Building & running (dev build required)

Health Connect is a native module → **no Expo Go.** You build a custom dev client once, then iterate over Metro.

- **Dev build** (`eas build --profile development --platform android`, `developmentClient: true`) → connects to Metro. Run `npx expo start --dev-client`, open the dev-build app, **`r` / fast-refresh work.** Use this for coding.
- **Preview/standalone build** (`eas build --profile preview --platform android`, `eas.json` forces `buildType: apk`) → JS **bundled in**, runs on its own, **no Metro / no reload.** Use this for day-to-day use. Rebuild + reinstall to update.
- Same package id ⇒ installing one **replaces** the other (they're the same app to Android).
- **Install via the EAS build URL/QR on the phone**, not `adb` (no local Android SDK needed). The `adb ENOENT` error is only the optional local-install step or a stray `expo run:android`; the cloud build itself is fine — grab the APK from `eas build:list` / expo.dev.
- **Rebuild only for NATIVE changes** (new module, `app.json` plugins/permissions, app name/icon, `minSdkVersion`). Everything JS hot-reloads.
- **Fresh AsyncStorage sandbox per install** → re-enter API keys (Anthropic / Strava / USDA) + body weight / max-HR / resting-HR, and use **Settings → Restore from JSON** to bring history over (`importAllFromJson`).
- Native gotchas (all already wired in `app.json`): `minSdkVersion 26` (`expo-build-properties`), the HC **permission delegate** plugin (`plugins/with-health-connect-delegate.js` — else "Grant permissions" hard-crashes) and **Android-14 rationale** plugin (`plugins/with-health-connect-rationale.js` — else the app is invisible to Health Connect), and `expo-font` (icons crash outside Expo Go without it).

## Storage keys

| Key | Value |
|---|---|
| `training_sessions` | `Session[]` |
| `training_templates` | `Template[]` |
| `training_settings` | `Settings` (defaults: target 4000, weekStartsOn 'sunday', goals {BJJ:3, Lift:2, Run:2}, maxHeartRate 190, restingHeartRate 60, bodyWeightKg 80, optional `anthropicApiKey`) |
| `training_daily_logs` | `DailyLog[]` — one record per date with HRV / sleep / supplements / notes |
| `training_weekly_checklists` | `WeeklyChecklist[]` — meal-prep done per week (keyed by week-start date) |
| `training_daily_insights` | `DailyInsight[]` — Claude's recommendations, capped at last 60 entries, keyed by target date (tomorrow) |
| `training_strava_tokens` | `StravaTokens` — `{accessToken, refreshToken, expiresAt, athleteId, athleteName}` |
| `training_strava_sync_state` | `{syncedIds: number[], lastSyncedAt: number}` — dedup set capped at 5000, high-water-mark unix seconds for incremental sync |
| `training_health_connect_sync_state` | `{syncedRecordIds: string[], lastSyncedAt: number}` — HC record-id dedup set (cap 5000), high-water-mark unix **milliseconds** |
| `training_last_seen_streaks` | `Record<SessionType, number>` — used for milestone detection on Calendar focus |
| `training_last_seen_weekly_pct` | `number` — used for pull-to-refresh celebration on Today |
| `training_food_entries` | `FoodEntry[]` — logged foods (one per item eaten), keyed by date |
| `training_recipes` | `Recipe[]` — reusable named recipes (ingredient list + summed macros) |
| `training_strain` | `StrainDay[]` — one record per date `{date, strain, avgHr?, maxHr?, minHr?, hrSampleCount?, createdAt, updatedAt}`. The daily aggregate (0-21) + a daily HR summary; raw HR samples are not stored. Written by the Health Connect sync; independent of `training_daily_logs` and the load pipeline. |
| `training_ignored_activities` | `IgnoredActivity[]` `{fingerprint, date, type, createdAt}` — activities the user **permanently deleted**; Strava sync skips any incoming activity whose `sessionFingerprint` matches, so it's never re-imported. Written by `deleteSessionPermanently`. |

`seedDefaultsIfEmpty()` runs on TodayScreen mount and drops in 5 default templates if `training_templates` is empty.

## Load math (calorie/MET-equivalent model — IMPLEMENTED)

`src/load.ts` now uses the unified calorie/MET-equivalent model (the old `durationMinutes × intensity × typeMultiplier` model has been removed, along with `getTypeMultiplier`). The full spec lives in this section (it was originally drafted in a separate prompt doc, now folded in here).

```
loadScore = baseEnergyEquivalent × stressMultiplier
```

`baseEnergyEquivalent` is **actual active calories when known** (`session.activeCalories`), otherwise an activity-specific calorie-equivalent estimate. `calculateLoadScore(input, bodyWeightKg?)` takes the user's body weight (from `Settings.bodyWeightKg`, default `DEFAULT_BODY_WEIGHT_KG = 80`) for the MET-based fallbacks. Storage (`addSession`/`updateSession`) reads `bodyWeightKg` from settings and recomputes `loadScore` whenever any load-relevant field changes (type/subtype/duration/intensity/activeCalories/hikingDifficulty/packWeightLbs).

Per-activity rules. **Hiking uses the v3 model (energy × progressive structural premium); others are v2/unchanged.**
- **BJJ** *(unchanged)*: calories if known, else `duration × RPE × 0.85`. Mult by subtype: Technique only 1.00 · Normal class 1.10 · Hard sparring 1.20 · Open mat 1.20 · Competition class 1.30.
- **Run**: `activeCalories × runImpactMultiplier`. No calories → estimate `round(bodyWeightKg × MET × hours)` (METs 8.0–11.0 by subtype). Mult (capped **1.40**): Easy/Zone 2 0.90 · Long easy run 1.00 · Tempo 1.10 · Intervals 1.20 · Race/time trial 1.30 · Trail run 1.10 · Hilly run 1.15 · Downhill-heavy run 1.20. Strava subtype inferred from pace (≤6:30/mi → Race; 6:30–7:30 → Intervals; 7:30–8:30 → Tempo; >8:30 → Easy/Zone 2), distance (≥11 mi → Long easy), elevation (≥150 ft/mi → Hilly), or sport_type (TrailRun → Trail run).
- **Lift**: `round(bodyWeightKg × MET × hours) × finalMultiplier` (uses calories instead of the MET estimate if provided). `finalMultiplier = baseMult + rpeAdjustment`, capped **1.45**. [MET, baseMult]: Maintenance/easy [3.5, 1.05] · Normal lift [4.5, 1.15] · Heavy upper [5.0, 1.20] · Heavy lower [5.5, 1.30] · Heavy full body [5.5, 1.25] · Kettlebell [5.5, 1.15] · Circuit [5.8, 1.10]. RPE adj (per-RPE, monotonic): 1 −0.12 · 2 −0.10 · 3 −0.08 · 4 −0.05 · 5 −0.02 · 6 0 · 7 +0.05 · 8 +0.08 · 9 +0.12 · 10 +0.16 (RPE 0/unset → 0). Final lifting multiplier still capped at 1.45.
- **Hiking** *(v3 — energy × progressive structural premium)*: `load = energyBase × structuralMult × intensityMult`.
  - `energyBase` (Method 1 = calories present): `clamp(activeCalories, 0.6×workKcal, 1.6×workKcal)`. Method 2 (no calories): `workKcal`. Method 3 (no distance/elevation): `workKcal` with a difficulty-implied elevation proxy.
  - `workKcal = totalMassKg × (0.6 × distKm + 0.0095 × elevM)` where `totalMassKg = bodyWeightKg + packWeightLbs/2.205`. Pack weight raises the energy base (not a flat bonus).
  - `structuralMult = 1 + 1.5 × hill(vol)` where `vol = miles + 3 × (gainFt/1000)` and `hill` is a saturating S-curve (half-premium at vol=18). Load-per-calorie rises **1.16 → 1.36 → 1.46 → 1.63 → 2.09** from short-flat to epic hike. Duration is NOT in `vol` — no cumulative-session inflation.
  - `intensityMult = clamp(1 + (RPE−5) × 0.02, 0.90, 1.10)` (wider ±20% in Method 3 since it's the main signal).
  - **Difficulty** is auto-classified from distance + elevation via `classifyHikingDifficulty()` (exported from `load.ts`): two-axis model (vertical severity V + distance severity Dd; `steepExtreme ≥ 375 ft/mi` → Very hard, which is what makes a short relentless scramble like Breakneck Ridge "strenuous"). Thresholds (in code) were **fitted to AllTrails ratings** (Devil's Half Acre, Mount Beacon, Indian Head, Breakneck); the Hilly/Moderate/Easy boundaries are lightly calibrated and tunable. Used for display + as a manual fallback when distance/elevation are missing (Method 3); does NOT add a load multiplier in Methods 1/2 (elevation is already in the base).
  - Scale check: Epic 25.6 mi/4,249 ft/15 lb → ~6,720; Tammany 3.7 mi/1,217 ft → ~790; Moderate 6 mi/1,200 ft → ~1,170; Short flat 3 mi/200 ft → ~310.
  - `Session.steps` (optional) is captured/displayed for hikes (manual entry in AddSessionScreen) but is **not** used in the load calc — distance already covers it; steps is a display field only.
- **Rock Climb** *(unchanged)*: calories if known, else `bodyWeightKg × session-adjusted MET × hours`. [MET, mult]: Casual [3.5, 1.00] · Top rope/moderate [4.0, 1.05] · Bouldering [5.0, 1.20] · Hard bouldering [5.5, 1.30] · Limit [6.0, 1.35].
- **Recovery types** *(unchanged)* (Sauna/Cold Plunge/Sauna+Cold/Mobility): low MET × small multiplier. **Rest = 0**.

Legacy subtype names (`Normal Class`, `Zone 2`, `Long Run`, `Maintenance`, `Upper`, `Lower`, `Full Body`, `Top Rope`, `Lead`, `Casual`, etc.) are still recognized by the multiplier switches, so old stored sessions keep calculating.

Rules that still hold: do **not** use raw `RPE × duration` as the final score. Only `date`, `type`, `durationMinutes`, `status` are required.

**Migration:** `migrateLoadScoresIfNeeded()` (in `storage.ts`, run on TodayScreen mount, gated by `Settings.loadModelVersion` vs `CURRENT_LOAD_MODEL_VERSION`) recomputes every existing session's `loadScore` whenever the model version is bumped. **v1** = initial calorie/MET model; **v2** = hiking additive-bonus + expanded run types + lifting RPE; **v3** = hiking energy×structural-premium model (current).

> ⚠️ **MUST DO when changing any per-activity load formula in `load.ts`: bump `CURRENT_LOAD_MODEL_VERSION` in `storage.ts`.** Otherwise historical sessions keep their old stored `loadScore` and you get a mixed scale across Trends/ACWR. (This was missed when v3 first shipped — sessions only recompute on edit/re-import until the version is bumped. Current value: **3**.) The recompute only changes activities whose formula changed (v3 = hikes only); everything else is idempotent.

> **Note on magnitude:** the v3 hiking model targets ~6–7k for an epic hike (25 mi/4,000 ft), down from ~10k in v2; the 4000 weekly target is unchanged. The energy coefficients aren't fudged — `E_DIST 0.6` ≈ 0.5 kcal/kg/km × ~1.25 trail-terrain and `E_ELEV 0.0095` ≈ 23% climbing efficiency reproduce an independent Pandolf-style estimate (the example hike's watch calories, ~3,185, matched ~3,200). Hiking energy tracks **work** (distance + elevation + mass), not elapsed time — which is why a long/slow hike can show a low kcal/hr yet a correct total, and why duration is excluded from the model.

Zones (unchanged, in `getLoadZone`):
- 0–40% Light · 40–70% Moderate · 70–90% Productive · 90–110% High · 110%+ Overreaching

## Training Readiness (composite 0-100, forward-looking)

Lives in `src/readiness.ts`. Distinct from the wellness score:

|   | Wellness | Readiness |
|---|---|---|
| Time orientation | Today snapshot | Forward-looking (today + recent trend) |
| HRV weight | 0.40 | 0.50 |
| Sleep weight | 0.40 | 0.35 |
| Load weight | 0.20 | 0.15 |
| Sleep window | Today only | Last 3 nights, slope-aware |
| HRV input | Today's value vs 14-day baseline | Today's value vs baseline + 3-day trend kicker (±5-8 pts) |
| Used by | DailyLogRow ring, full DailyLogScreen breakdown | **TrainingReadinessCard on the Today front page** |

Readiness intentionally over-indexes on recovery signals — the user specifically asked for HRV + sleep to dominate. Returns trend arrows (`↑`/`↓`/`→`) for each component for the card UI.

**Recovery component — HRV preferred, resting-HR fallback.** The 0.50 "recovery" slot is filled by whichever signal is present, in priority order:
1. **HRV** (`today.hrv > 0`) → `hrvTrendScore` vs the 14-day `rollingHrvBaseline`. `recoverySource: 'hrv'`.
2. else **Resting HR** (`today.restingHr > 0`) → `restingHrScore` vs `rollingRestingHrBaseline`. `recoverySource: 'restingHr'`.
3. else `null` (component drops out and the remaining weights renormalize).

`restingHrScore` inverts RHR semantics so the card's existing arrow logic still reads correctly (RHR **falling** = recovery **improving** = green ↑): with a baseline, `delta = (todayRhr − baseline)/baseline`, `base = clamp(85 − delta·450, 0, 100)`, plus a 3-day trend kicker (mean3/baseline > 1.04 → −8 "down"; < 0.96 → +5 "up"). With no baseline it falls back to `clamp(100 − (todayRhr − 40)·1.4, 0, 100)`. `ReadinessBreakdown.recoverySource` drives the card/Trends label ("HRV" vs "Rest HR", `ms` vs `bpm`). HRV always wins when both are present — RHR is a fallback, never blended in.

Bands:
- **85+** Primed (green) · **70-84** Ready (blue) · **55-69** Caution (gold) · **40-54** Drained (amber) · **<40** Recover (red)

## Load Form / ACWR (separate from per-session loadScore)

`src/load-form.ts` exposes `calculateLoadForm()` — the **Acute:Chronic Workload Ratio** used in sport science (Gabbett et al.). This is a **derived aggregate** built on top of per-session `loadScore` (now the calorie/MET-equivalent score); it does NOT define its own per-session formula. It keeps working unchanged because it only reads `s.loadScore`.

- `acuteLoad` = sum of last 7 days of completed `loadScore`
- `chronicLoad` = (last 28 days sum) / 4 (a 7-day-equivalent rolling baseline)
- `ratio` = `acuteLoad / chronicLoad`
- **Recovery-adjusted bump:** if avg HRV last 7d is < 95% of baseline AND/OR avg sleep < 7h, acute load is multiplied by up to 1.15 before computing `adjustedRatio`. This is editorial — same physical load feels heavier when undercooked. Surfaced separately as `adjustedRatio` so the raw `ratio` is preserved.
- Bands: `< 0.8` Fresh · `0.8-1.3` Optimal · `1.3-1.5` High · `1.5-2.0` Overreaching · `> 2.0` Spike

Shown on WeekScreen below the LoadBar / totals card. Past weeks show the ratio as it was at that week's end date.

## Export

`exportAllAsJson()` in `storage.ts` returns a single JSON dump with all training data. **Strips** `anthropicApiKey`, `stravaClientId`, `stravaClientSecret`, and the Strava tokens — the export is for backup/portability, not credential leakage. Exposed via a button in Goals & Settings using `expo-sharing` + the new `expo-file-system` `File` API.

## TrainingReadinessCard is the Today hero (merged)

`TrainingReadinessCard` on the Today screen now optionally includes a "Today's read" sub-section (smart message + big **completed** % + LoadBar). The big number, its zone color, and the smart message (`generateSmartMessage`) are all driven by **`percentCompleted`** (what's actually been done this week), NOT the projected total. The LoadBar still shows both completed and projected fills for context. When TodayScreen passes `smartMessage`, `completedPercent`, and `projectedPercent`, the card renders the merged view; otherwise it's just the readiness portion.

A **sticky banner** (`READINESS XX · BAND`) appears at the top of Today when the user scrolls past the readiness card, using Reanimated's `useAnimatedScrollHandler`. The card's bottom Y is captured via `onLayout` into a shared value; the banner's `opacity` + `translateY` interpolate when `scrollY > cardBottomY`.

## Toast system

`src/toast.ts` is a module-level singleton — anything can call `toast.show('Saved')`, `toast.success('...')`, etc. `ToastHost` is mounted ONCE inside the NavigationContainer at the app root, subscribes to the singleton, and animates entries in/out (slide-up + fade via Reanimated). Wired across all action sites: save/delete sessions, mark complete, Strava sync, daily insight refresh, CSV import, settings save, JSON export, Strava connect/disconnect.

## Tab bar

- Every tab uses `AnimatedTabIcon` which now renders a translucent **pill background** behind the icon when focused (color tinted by `tabBarActiveTintColor`).
- The center "Add" tab uses a **custom `tabBarButton`** (`ElevatedAddTab`) instead — a raised primary-color filled circle that visually breaks out of the tab bar via negative `marginTop` + `tabBarStyle.overflow: 'visible'`. The label is hidden for this tab (icon-only FAB).

## Two distinct scores on Today (intentional)

`TrainingReadinessCard` and the WellnessRing in `DailyLogRow` show **different numbers** because they're different formulas — see the "Training Readiness" section below for the breakdown. To reduce confusion the DailyLogRow ring now has an explicit "WELLNESS SCORE" label, and a "Trends" chip in the row header opens `WellnessScreen` for the deeper view. **Do not** silently swap one to use the other's formula — the user has explicitly asked to keep both visible and labeled separately.

## Sleep quality scale (1-100, was 1-10)

The sleep quality field on `DailyLog` is on a **1-100 scale**. It used to be 1-10. There's a one-shot migration in `storage.ts` (`migrateSleepQualityIfNeeded`) gated by `Settings.sleepQualityMigratedToHundred` — values ≤10 get ×10'd on first app run after the upgrade. **Don't re-introduce a 1-10 input** anywhere; both `wellness.ts` and `readiness.ts` now treat the quality value as identity-clamped 0-100.

## CSV import (HRV / sleep / supplements)

`src/csv.ts` is a dependency-free parser. `CsvImportScreen` either picks a file via `expo-document-picker` + `expo-file-system` or accepts pasted text, then auto-detects columns via regex on the header row (handles common synonyms: `HRV` / `RMSSD`, `Sleep` / `Sleep Hours`, `Quality` / `Sleep Score`, plus per-supplement names). Quality values ≤ 10 are auto-upgraded to the 0-100 scale on import. Sleep duration accepts decimal hours OR split hours+minutes columns. Booleans accept `1/0`, `y/n`, `true/false`, `taken`, `✓`. Date column is required; HRV/sleep/supps are all optional but at least one non-date field must produce a value or the row is skipped.

## Wellness score (composite 0-100)

Lives in `src/wellness.ts`. Formula:

```
wellness = 0.40 * hrvScore + 0.40 * sleepScore + 0.20 * loadBalance
```

with missing components renormalized so partial logs don't tank the score.

- **HRV score** — relative to the user's rolling 14-day mean. 100 = at or above baseline; 0 = 50% below. Falls back to a coarse raw mapping until enough days are logged.
- **Sleep score** — 60% hours + 40% quality (0-100). Hours score is **100 only in the 8–9h ideal window**; 7→8h ramps 85→100; **under 7h is penalized** (7→85, 6→63, 5→41…); over 9h mildly penalized.
- **Load balance** — derived from the **ACWR** (acute:chronic ratio from `load-form.ts`), not % of target. Optimal 0.8–1.3 → 100; fresh (<0.8) → 75–100; high/overreach/spike penalized progressively. **Returns null when there's no chronic baseline yet** (component drops out → wellness uses HRV + sleep only). Uses the recovery-adjusted ratio when present. (`rollingHrvBaseline` lives in its own `src/hrv.ts` module so `wellness.ts` and `load-form.ts` can both use it without an import cycle.)

**No recovery data → no score.** `calculateWellness` returns `score: null` when there's **no HRV AND no sleep** logged (even if load/supplements exist). It deliberately does NOT fall back to a load-only score — on planned future days that read as a misleadingly high ~98. `WellnessRing` renders a muted "—" for null; the Calendar skips the tint; Trends/insights exclude the day. `WellnessBreakdown.score` is therefore `number | null` — guard it in any new consumer.

Color bands come from `wellnessBand()` — **neon palette** — used by the Wellness Ring, Calendar date tint, and the DailyLogScreen breakdown:
- **85+** Primed `#39FF6A` · **70-84** Ready `#2FE6FF` · **55-69** Steady `#FFE93D` · **40-54** Drained `#FF9A2E` · **<40** Recover `#FF2D6B`

## Strain (independent daily metric, 0-21)

Lives in `src/strain.ts` (pure math) + `src/components/StrainCard.tsx` (Today card) + the Trends "Strain (weekly avg)" bar chart. **Strain is deliberately independent** — it is NOT merged into `loadScore`, `calculateWeeklyLoad`, or ACWR. The user asked for a separate all-day cardiovascular-load number alongside training load/readiness, not a replacement.

- **Input:** the `HeartRate` samples already fetched during the Health Connect sync (no extra HC read). `computeAndStoreStrain` in `health-connect-sync.ts` flattens them into `HrSample[]`, groups by **local** date, and calls `computeDailyStrain` per day.
- **Model:** Whoop-style, log-shaped, time-in-HR-zones. `zoneOf` uses Karvonen %HRR (`maxHeartRate`/`restingHeartRate` from Settings) when reserve > 20, else %max. Each capped inter-sample gap (≤ 5 min) is weighted by its zone (`ZONE_WEIGHTS = [0,0,1,2,4,8]` — **Z1 is weight 0 so resting/sedentary HR doesn't accrue strain**; this was recalibrated from `[0,1,2,4,8,16]`/`FULL_SCALE_LOAD_MIN 320`, which pegged every day at 21), summed to weighted-minutes, then `frac = weightedMin / FULL_SCALE_LOAD_MIN (550)`, `strain = 21·log10(1 + 9·frac)`, clamped 0-21, 1 decimal. `zoneTable()` exposes the per-zone bpm thresholds for the Strain screen.
- **Storage:** `training_strain` (`StrainDay`) stores the daily aggregate **plus a daily HR summary** (`avgHr`/`maxHr`/`minHr`/`hrSampleCount`, all optional) via `upsertStrainDay(date, strain, hr?)`. Raw per-sample HR is discarded. `summarizeHr()` computes the summary in the same pass as `computeDailyStrain`.
- **Bands** (`strainBand`): ≥18 All-out `#EF4444` · ≥14 High `#F59E0B` · ≥8 Moderate `#4F8CFF` · >0 Light `#34D399` · else No data `#64748B`.
- **Cost:** effectively free — reuses fetched samples, O(n) over a day's HR points. Sync returns `strainDays` (count written) alongside `importedSessions`/`importedDailyLogs`.

## Strava sync pipeline

Lives in `src/api/strava.ts` (HTTP client) and `src/api/strava-sync.ts` (the runner). Activities are pulled and converted to `Session` records automatically on every `TodayScreen` focus.

**Auth flow:** manual-paste OAuth (no deep links — works inside Expo Go without scheme registration).
1. User registers a Strava app at strava.com/api (any callback domain, e.g. `localhost`).
2. Enters `clientId` + `clientSecret` in the StravaSetupScreen.
3. Taps "Open Strava login" → system browser opens `https://www.strava.com/oauth/authorize?...`.
4. After approval Strava redirects to `https://localhost/exchange_token?code=...` which fails to load — user copies the URL.
5. User pastes the URL (or just the code) back into the app; we extract the `code`, exchange it for `access_token` + `refresh_token` + `expires_at`.
6. Tokens persisted in `training_strava_tokens`. The shared client_secret stays in `Settings.stravaClientSecret`.

**Sync:** `syncStravaActivities()` is safe to call from anywhere (returns immediately if not configured). On each call:
- Refreshes the access token if expiring within 60s
- Fetches activities over a **rolling re-scan window** — `after = min(lastSyncedAt, now − 45 days)` (`REFRESH_WINDOW_DAYS`; initial backfill = 30 days when never synced) — so an activity deleted locally within ~45 days is re-fetched
- **Content-based dedup** (`sessionFingerprint`, exported from `storage.ts`): skips an incoming activity ONLY when an **exact-stats copy already exists** locally — `date + startTime + type + duration + miles + elevationGainFeet`. A deleted activity has no match → it re-imports; a present one is skipped → no duplicate. **This replaces the old permanent `syncedIds` ledger** (still persisted for export meta, but no longer used for dedup). Calories are deliberately NOT in the fingerprint — comparing them would force a detail fetch per activity; the fingerprint is summary-derivable, so the detail/calorie fetch below runs only for genuinely new / re-imported activities.
- **Permanent delete / ignore list:** the AddSessionScreen "Delete Permanently" button calls `deleteSessionPermanently`, which records the session's `sessionFingerprint` in `training_ignored_activities`. Sync skips any incoming activity whose fingerprint is in that set — so a normal Delete lets Strava re-import (source of truth), while Delete Permanently keeps it gone for good.
- For each new (non-duplicate) activity, fetches the **detail endpoint** (`GET /activities/{id}`, `getActivityById`) to get `calories` (the summary list endpoint omits them)
- Maps `sport_type` → our `SessionType` (Run/Hiking/Lift/Mobility/Climb), plus name-based overrides for BJJ, climbing, sauna, plunge, mobility. `Hike` → Hiking, preserving distance, elevation gain (m→ft), calories, and auto-difficulty via `classifyHikingDifficulty()`
- Estimates RPE via `estimateRpe()` from duration + HR vs the user's `Settings.maxHeartRate`
- Infers Run subtype from pace (min/mi), distance, sport_type, and elevation (see Load math section); falls back to HR-based `inferRunSubtype()`
- Computes load score and writes a `Session` with `status: 'Completed'` and `notes: "Strava: <activity name>"`

**RPE algorithm** (`src/rpe.ts`): five-band map of `%HRmax → base RPE` (2/3/5/7/8/9/10), plus a duration modifier (`±0.5–1`) and a peak-effort bias (`+0.5` when max-HR-in-activity ≥ 95% of user max), clamped to [1, 10]. Returns `undefined` if HR isn't usable so the sync layer can fall back to type-based defaults.

**Unmapped activity types** (Ride, Swim, Walk, etc.) are silently skipped.

## Health Connect sync (Android — Garmin → Health Connect → app)

Mirrors the Strava pipeline. `src/api/health-connect.ts` is the guarded native wrapper; `src/api/health-connect-sync.ts` is the runner; `HealthConnectSetupScreen` is the UI. Uses `react-native-health-connect` (v3, Expo config plugin in `app.json`, Android read-permissions declared in `app.json` → `android.permissions`).

> **Build requirement: `minSdkVersion 26`.** `androidx.health.connect` needs API 26+, but Expo's default is 24 → the manifest merger fails (`minSdkVersion 24 cannot be smaller than 26`). Fixed by the **`expo-build-properties`** config plugin in `app.json` (`android.minSdkVersion: 26`). `expo-build-properties` is a build-time-only plugin, not a runtime dep.

> **Discovery trap: Android 14+ permission-usage declaration.** On Android 14+ (Health Connect is part of the OS — e.g. Samsung phones), HC recognizes a client app ONLY if it declares a `VIEW_PERMISSION_USAGE` / `HEALTH_PERMISSIONS` **activity-alias**. The library's bundled plugin only adds the Android-13 `ACTION_SHOW_PERMISSIONS_RATIONALE` intent-filter, so on Android 14 the app **never appears in Health Connect → App permissions** (can't be searched/added) and `requestPermission()` returns empty. Fixed by our local config plugin **`plugins/with-health-connect-rationale.js`** (in `app.json`) which injects the activity-alias targeting MainActivity. Keep BOTH the library's intent-filter (A13) and this alias (A14+). Verified via `npx expo prebuild`.

> **Crash trap: the permission delegate.** The library's bundled Expo plugin only adds the rationale intent-filter — it does **NOT** call `HealthConnectPermissionDelegate.setPermissionDelegate(this)` in `MainActivity.onCreate`, which the native `requestPermission()` requires (it registers the ActivityResultLauncher). Without it, tapping "Grant permissions" hits an uninitialized `lateinit` launcher inside a coroutine → **uncatchable hard crash**. Fixed by our local config plugin **`plugins/with-health-connect-delegate.js`** (registered in `app.json`), which injects the import + delegate call into the generated `MainActivity.kt` at prebuild. Verified via `npx expo prebuild` inspection. Do not remove it from `app.json` plugins.

- **Guarded everywhere:** every wrapper fn no-ops + returns empty on iOS, when the SDK is unavailable, or when the module can't be required (lazy `require` in a try/catch). The app still runs on iOS / non-HC Android with zero crashes and no error-toast spam.
- **Sync trigger:** `TodayScreen.load()` calls `syncHealthConnect()` on focus, AND App.tsx fires it via an `AppState 'active'` listener whenever the app foregrounds (both gated by `Platform.OS === 'android' && Settings.healthConnectEnabled`). A 60-second debounce inside `syncHealthConnect` prevents hammering HC on rapid foreground/background cycles. Errors are `console.warn`-swallowed.
- **`syncHealthConnect()`** (returns `{importedDailyLogs, strainDays, skipped}`) — **biometrics only** (exercise sessions come from Strava): `isAvailable → ensureInitialized → getGrantedRecordTypes` (bails if none) → read delta since `lastSyncedAt` (30-day backfill first run) + a full-day HR read for today → dedup on `metadata.id` → write biometrics. **Today's strain is always recomputed from the full local day** (midnight to now) so a second sync never under-counts it.
- **`recomputeStrain(daysBack)`**: re-reads HC heart-rate history for the last N days and rewrites every `StrainDay` with the current formula. Exposed as a button on `HealthConnectSetupScreen`. Use after a formula calibration change.
- **Record → app mapping:** `HeartRateVariabilityRmssd` → `DailyLog.hrv`, `SleepSession` duration → `DailyLog.sleepHours` (attributed to wake/end date), `RestingHeartRate` → `DailyLog.restingHr`. HRV/sleep import wins for those fields; `upsertDailyLog` merges so notes/supplements are never clobbered. **Sleep quality** derived from HC sleep stages (`deriveSleepQuality`: 0.6·restorative[deep+REM vs 45%] + 0.4·efficiency); only set when stage data exists. **HRV often isn't written to HC by Garmin** — fall back to manual entry or the CSV importer.
- **JSON restore:** `importAllFromJson()` in storage + `JsonImportScreen` restore a prior `exportAllAsJson()` dump (non-destructive union by id/date). Built because the dev build has a **fresh AsyncStorage sandbox** — the user re-imports history + re-enters API keys after migrating off Expo Go.

## Daily AI insight pipeline (Anthropic)

The Anthropic API is called **at most once per target date** (cached in `training_daily_insights`). User must add their API key in Goals & Settings — it's stored locally in AsyncStorage and only ever sent to `api.anthropic.com`.

- `src/api/anthropic.ts` calls `https://api.anthropic.com/v1/messages` directly with **`fetch`**. We intentionally do **NOT** use `@anthropic-ai/sdk` — it pulls Node built-ins (`stream`, `crypto`, `fs`) into the Metro bundle which on SDK 54 + new arch causes `installTurboModule called with N arguments` runtime crashes. Since the use case is a single daily request with no streaming/tools/caching, `fetch` is sufficient and far safer. **Do not re-introduce the SDK without a fresh compatibility check.**
- `INSIGHT_MODEL` constant defaults to **`claude-opus-4-7`**. For this single-call/day, ~1KB payload use case, ~$0.005 per call. To cut cost change to `claude-haiku-4-5`.
- `generateDailyInsight()` builds a 14-day context (sessions + daily logs + weekly load), sends it with a system prompt describing the athlete's stack, and uses `output_config.format: {type: 'json_schema', ...}` to constrain the response shape.
- The response is `{recommendation, reasoning, focus}` where `focus ∈ recovery|training|rest|maintenance`.
- Cached by **target date** (tomorrow). Calling again without `force: true` returns the cached insight.
- `DailyInsightCard` on Today shows the cached insight; refresh button calls `generateDailyInsight({force: true})`.

If the user hasn't entered an API key, the card shows a "Set API key" CTA that navigates to Goals.

## Nutrition / calorie tracking (MyFitnessPal-lite)

A lightweight food/calorie tracker layered onto the training app. Calories *consumed* complement the per-session `activeCalories` *burned* so the user can see energy balance.

- **Data source:** USDA FoodData Central (`src/api/usda.ts`, fetch-based — same no-SDK pattern as Anthropic/Strava). `searchFoods(query, apiKey)` returns simplified results with macros normalized **per 100 g**; `scaleMacros(per100, grams)` scales to the amount eaten. Requires a free USDA API key stored in `Settings.usdaApiKey` (entered in Goals & Settings). **Do not re-introduce an SDK** — keep it fetch-only for Expo Go safety.
- **Types** (`types.ts`): `FoodMacros` (calories + optional protein/carbs/fat), `FoodEntry` (a logged food on a date), `RecipeIngredient`, `Recipe` (named ingredient list with summed totals).
- **Storage** (`storage.ts`): `getFoodEntriesForDate` / `addFoodEntry` / `deleteFoodEntry` / `getCaloriesForDate`; `getRecipes` / `addRecipe` / `deleteRecipe`. Food entries + recipes are included in `exportAllAsJson` (USDA key stripped).
- **Screens:** `NutritionScreen` (modal, reached via the **Food** button in the Today hero row) — daily total vs `Settings.dailyCalorieGoal`, calories burned (sum of that day's session `activeCalories`), protein/carb/fat totals, today's entries (delete), and saved-recipe quick-add. `RecipeBuilderScreen` (modal) builds a recipe from searched ingredients with live summed totals. Both use the shared `FoodSearchModal` component (search → pick → set grams → confirm).
- **Scope note:** intentionally an MVP — no barcode scanning, micros, or per-meal grouping. The app's North Star is still training; nutrition is a complementary surface, not the main event.

## Animation system (Zelda inspired)

See **DESIGN.md** for the full philosophy. Quick reference:

- **Every press** should haptic-tap and scale-shrink. `Pill`, `QuickAddBar`, `SessionCard` already do this — keep that contract for any new tappable.
- **Every count** uses `AnimatedNumber`. Hard-coded numbers feel cheap once everything else animates.
- **Every screen entry** uses `FadeInView` with staggered delays (60–80ms). Pattern: `FadeInView delay={0,80,160,240,...}`.
- **Every milestone** uses `CelebrationOverlay` + `TriforceBurst`. The overlay is the "item get" pose — only fire it for genuinely rare events.
- **The Triforce gold (`zelda.triforceGold = #FFD23F`)** is the legendary/celebration accent. Don't use it for everyday UI — that dilutes it.
- **Sound is a stub.** `src/sounds.ts` exports no-op functions. To enable, drop `.mp3` files into `assets/sounds/` and uncomment the bodies (use `expo-audio` which ships with SDK 54).

## Conventions

- Files use `colors`/`spacing`/`fontSize`/`radius` from `src/theme.ts`. Don't hard-code hex outside of `theme.ts` and gradient definitions.
- Type/icon mapping for sessions lives in `src/theme.ts` (`typeColors`, `typeIcons`). New session types need entries there.
- Date strings are local `YYYY-MM-DD` (NOT ISO with timezone). Convert via `toDateString(Date)` / `parseDateString(str)`. ISO parsing across timezones is the most likely source of off-by-one-day bugs.
- All `useFocusEffect` callbacks reload state from storage rather than holding it in a parent — there's no global state container and the user prefers the simplicity.
- **Changing any per-activity load formula in `load.ts` → bump `CURRENT_LOAD_MODEL_VERSION` in `storage.ts`** (see Load math "Migration"), so historical `loadScore`s recompute onto the new scale. Easy to forget; it's the only way old sessions pick up a formula change.

## Things I should NOT do without asking

- Change load zone thresholds or the per-activity calorie/MET multipliers without asking. They're enumerated in the "Load math" section above and implemented in `src/load.ts` — treat them as spec.
- Add a native module that requires a custom dev build. Expo Go compatibility is a hard requirement.
- Add notifications without asking. The user hasn't requested them.

## Common commands

```powershell
# fresh install after changing package.json
Remove-Item -Recurse -Force node_modules, package-lock.json -ErrorAction SilentlyContinue
npm install
npx expo install --check    # validates pins against SDK 54
npx expo start -c           # -c clears Metro cache (always do this after babel changes)
```

If the Expo Go app shows `PlatformConstants could not be found`: the SDK doesn't match Expo Go's version. Either update Expo Go on the phone, or downgrade `expo` in package.json.
