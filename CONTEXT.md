# CONTEXT.md

> **Read this first.** It's the cheat sheet for any future Claude session picking up this codebase. Pair it with DESIGN.md (style/animation principles).
>
> **Recently shipped** (folded into this doc; the spec/report files were removed once done): intervals.icu as the app's **sole** automatic sync source (activities + wellness, full-history backfill, ground-truth biometric overwrite) — Strava and Health Connect have both been **fully removed**, along with Strain and supplement tracking; two ACWR (load-form) cards replace the removed Strain card; the "planned session" holographic panel is now consistent between Calendar → day view and Today. Load model **v5**: Run + BJJ now fold HR-derived (zone-aware) RPE into load, not just calories (Rock Climb got the same in v4). intervals.icu sync is now **replace-on-sync** (an import replaces a matching manual/planned/Strava session but leaves a *user-edited* prior import alone; see the pipeline section), throttled to ≤ once/15 min. Trends gained Acute/Chronic-load (ACWR) weekly charts; the mobile bar/line charts no longer overflow the screen; the Calendar month-swipe is a smooth slide. The web app + cloud sync work is also fully shipped (see its section below).

## What this app is

A **lightweight training calendar** for one user (the owner of this repo). It tracks BJJ, lifts, runs, climbing, hiking, sauna, cold plunge, mobility, and rest days. It is not a generic habit tracker, not a Garmin replacement, not a life OS. The success metric is "can I log a session in under 30 seconds while walking off the mat?"

Primary user journey:
1. Open app → see today + the smart message.
2. Tap a quick-add button or open a planned session.
3. See weekly load update.
4. Occasionally browse Calendar / Week / Trends for context.

## Stack

- **Expo SDK 54** — a **dev client build** is what's documented/tested (see **Building & running** below; day-to-day JS hot-reloads over `npx expo start --dev-client`). `react-native-health-connect` — the one native module that forced the move off Expo Go — was **removed** (2026-07); the remaining dependency set (reanimated 4 + worklets, `@react-native-community/datetimepicker`, `react-native-svg`, `react-native-calendars`, async-storage) is Expo-Go-compatible in principle, so a straight `npx expo start` may work again. **Not verified this pass** — no device was available to confirm; treat "Expo Go works" as unconfirmed until someone tries it.
- **React Native 0.81.x**, React 19.1
- **TypeScript** strict mode
- **React Navigation v7** (bottom tabs + native stack)
- **AsyncStorage** as the phone's persistence layer and the **primary store**. The old "no backend ever" rule was **deliberately retired** (owner decision, 2026-07): a tiny sync service (Cloudflare Worker + KV, one JSON blob, bearer token) plus a companion web dashboard were added — see the "Web app + cloud sync" section. The phone stays local-first and fully functional offline; the backend is a sync mailbox, not a source of truth.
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
├── CONTEXT.md
└── src/
    ├── types.ts               # Session (incl. source/externalId/importSig import-provenance), Template, Settings, DailyLog, WeeklyChecklist, DailyInsight
    ├── theme.ts               # colors, typeColors, typeIcons, zelda palette, rupeePalette
    ├── defaults.ts            # TYPE_DEFAULTS, QUICK_ADD_TYPES, ALL_TYPES
    ├── dates.ts               # weekRange, toDateString, formatTime, etc.
    ├── load.ts                # calculateLoadScore, calculateWeeklyLoad, getLoadZone, isRecoveryType
    ├── merge.ts               # mergeCollection/mergeStores — LWW + delete-preserving reconciliation shared by phone pull and web push
    ├── streaks.ts             # calculateStreak (consecutive weeks hitting a per-type goal)
    ├── wellness.ts            # calculateWellness, wellnessBand — composite 0-100 from HRV/sleep/load (load comes from ACWR)
    ├── hrv.ts                 # rollingHrvBaseline + rollingRestingHrBaseline (extracted here so wellness.ts ↔ load-form.ts don't form an import cycle)
    ├── readiness.ts           # calculateReadiness, readinessBand — forward-looking 0-100 weighted 50/35/15 toward recovery/sleep/load; recovery = HRV-trend, falling back to resting-HR when no HRV
    ├── rpe.ts                 # estimateRpe, inferRunSubtype, inferRunSubtypeFromStats — RPE + run-subtype inference shared by intervals-icu-sync
    ├── csv.ts                 # parseCsv — column auto-detection + row coercion for HRV/sleep import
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
    │   ├── activity-map.ts    # mapActivityTypeString/defaultIntensityForType/parseLocalDate/parseLocalTime — shared by intervals-icu-sync (name-first, Garmin-label-aware mapping)
    │   ├── intervals-icu.ts   # intervals.icu API client (basic auth, athlete 0, activities + wellness) — the app's ONLY automatic sync source
    │   ├── intervals-icu-sync.ts # syncIntervalsIcu — activities→Sessions (fingerprint + fuzzy dedup, full-history backfill) + wellness→DailyLogs (all 4 fields ground-truth overwrite)
    │   └── usda.ts            # USDA FoodData Central search (fetch-based) — searchFoods + scaleMacros (per-100g)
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
    │   ├── CelebrationOverlay.tsx # Modal "ACHIEVEMENT UNLOCKED": gold-gradient-framed card, rotating ray-burst behind the triforce, one-shot shine sweep + burst (all transform/opacity)
    │   ├── SaveCheckmark.tsx  # SVG-stroke-drawn check inside a pulsing ring
    │   ├── TypewriterText.tsx # Char-by-char text reveal (JS setInterval, fine for short strings)
    │   ├── FadeInView.tsx     # Reanimated fade + slide-up with optional spring
    │   ├── AnimatedTabIcon.tsx# Outline→FILLED glyph swap on focus + tinted pill w/ hairline border + spring bounce
    │   ├── WellnessRing.tsx   # Circular SVG gauge for wellness score with animated draw + count-up
    │   ├── DailyLogRow.tsx    # Inline daily-log row on Today (HRV / sleep / wellness ring). Re-seeds its inputs on `[log?.date, log?.hrv, log?.sleepQuality]` (NOT just date) so a sync landing mid-session shows up without leaving the screen — skips re-seeding a field that's currently focused so it never clobbers an in-progress keystroke.
    │   ├── DailyInsightCard.tsx  # Gold-trimmed card showing Claude's recommendation for tomorrow (sparkles icon, not Triforce)
    │   ├── TrainingReadinessCard.tsx # Front-page card: ring + Recovery(HRV or Rest HR)/Sleep/Load lines with trend arrows + verdict
    │   ├── AcwrCard.tsx       # Load form (ACWR) card — band/Acute/Chronic/Ratio/verdict + info modal. Shared by TodayScreen (today's rolling reading, replaces the removed StrainCard) and WeekScreen (both the as-of-week-end AND rolling-today variants)
    │   ├── DurationInput.tsx  # Side-by-side hours + minutes inputs; stores decimal hours
    │   ├── PulseNumber.tsx    # Static text that pulses (scale 1→1.18→1) on value change. NO count-up — replaces AnimatedNumber for stat counts
    │   ├── LineChart.tsx      # Multi-series SVG line chart with tap-to-show tooltip, dual y-axis overlay, null-tolerant gaps
    │   ├── ToastHost.tsx      # Mounted ONCE at app root; subscribes to the toast singleton + animates entries in/out
    │   ├── ElevatedAddTab.tsx # Custom tabBarButton for the center "Add" tab — FAB-style raised primary-color circle
    │   ├── DurationDropdown.tsx # Hours+minutes dropdown (Modal + ScrollView) for hiking duration entry
    │   ├── FoodSearchModal.tsx  # USDA food search → pick → set grams → confirm; used by Nutrition + RecipeBuilder
    │   ├── WeekDaysRing.tsx     # Tiny SVG progress ring (days trained this week) used in the Today hero
    │   ├── HolyMoonlightSword.tsx # PURE-VECTOR animated SVG emblem under the Today date (no bitmap — the old assets/moonlight-sword.png is unused). Design iterated against rasterized renders: LUMINOUS translucent greatsword blade (hot graded leading edge, soft trailing edge, fuller groove — deliberately NO dark inner core, it reads as a hole on the dark UI), compact crescent-horn guard whose moon gem spills light into the blade base, wrapped grip + ring pommel, star-flared tip, layered breathing aura + frost motes. 320×70 viewBox, scales to row width. Perf: geometry is static; exactly TWO group opacities animate (aura breathe + counter-phase core shimmer) on the UI thread — do not add per-frame transforms here.
    │   └── PlannedSessionModal.tsx # Styled bottom-sheet ("holographic panel") for a Planned session (replaces the native Alert): session load + weekly-load jump + LoadBar + animated Mark completed (SaveCheckmark + TriforceBurst). Used identically from Calendar → DayDetailScreen AND from Today's "Planned today" list (`actionSession` state pattern) — tapping a planned session always opens this, never the plain edit screen.
    └── screens/
        ├── TodayScreen.tsx        # hero: date + glowing HolyMoonlightSword (left), streak flame chip + days-ring + Goals/Backfill/⚙ (right); TrainingReadinessCard, DailyLogRow, AcwrCard (today's rolling ACWR — replaces the removed StrainCard), DailyInsightCard, Quick add, sessions (planned taps open PlannedSessionModal), This week, Nutrition panel (last); pull-to-refresh burst
        ├── CalendarScreen.tsx     # month view — `CalendarList` (horizontal, pagingEnabled) so month swipes are a smooth native slide, not a jump-cut; custom day cells (original-size activity dots); each day's WELLNESS score renders as a small square (un-rounded) NEON-outlined tint around the date number (not a dot); today marker gated to the active month; streak chips with a continuous gradient sheen; milestone overlay (4/12/26/52 weeks)
        ├── DayDetailScreen.tsx    # tap a day → quick-add; ‹ › day-stepper row (+ "Today" jump chip) at the top — date is LOCAL STATE seeded from the route param, everything keys off it; tapping a PLANNED session opens PlannedSessionModal (styled sheet: load + weekly-load jump + animated Mark completed)
        ├── AddTabScreen.tsx       # tiles per type, "Plan a session", templates list
        ├── AddSessionScreen.tsx   # one-screen form with live load preview, save morphs into checkmark + triforce burst
        ├── WeekScreen.tsx         # totals, animated LoadBar, meal-prep checkbox, workout/recovery/miles, counts by type — week navigator; two `AcwrCard`s (as-of-displayed-week's-end, and an always-rolling last-7-days reading); tapping the **Target** stat opens a modal to edit the global weekly load target (applies to every week)
        ├── TrendsScreen.tsx       # 4/8/12/26-week charts: weekly load + Acute-load(ACWR) + Chronic-load(ACWR), sessions, minutes, miles, per-activity, wellness. Bar/line charts measure an INNER view for the SVG width (measuring the padded card overflowed the plot off the right edge)
        ├── BackfillScreen.tsx     # last 7 days with one-tap quick-add per type
        ├── GoalsScreen.tsx        # GOALS ONLY now: per-activity weekly minimums, weekly load target, daily calorie goal (+ link to Settings)
        ├── SettingsScreen.tsx     # device/integration settings: week-starts-on, max/resting HR, body weight, intervals.icu sync (the sole automatic data source), CSV import, export, restore-from-JSON, USDA key, Anthropic key
        ├── JsonImportScreen.tsx   # restore a full JSON export into this install (for the Expo Go → dev-build migration)
        ├── DailyLogScreen.tsx     # Full modal for HRV / sleep / notes — supports past dates via the date picker
        ├── CsvImportScreen.tsx    # Pick a CSV file OR paste text → auto-detect columns → preview → bulk upsert daily logs
        ├── WellnessScreen.tsx     # 7-day HRV / sleep duration / sleep quality charts + rule-based wellness insight (headline+body)
        ├── ReadinessScreen.tsx    # Tap-to-open from TrainingReadinessCard. Line graph of readiness over time (14/30/60/90d) + day list to drill in
        ├── NutritionScreen.tsx    # Daily food log — total vs goal, burned, macros, entries, recipe quick-add (Food button on Today)
        └── RecipeBuilderScreen.tsx # Build a reusable recipe from USDA-searched ingredients with live summed totals
├── metro.config.js             # blockList excludes web/ and worker/ from the Metro bundle (anchored regex — see "Web app + cloud sync")
├── scripts/
│   ├── check-pure-core.mjs     # guards that the 13 shared pure modules stay RN/expo-free (web/ imports them directly) — `strain` removed from the list, module deleted
│   └── merge.test.ts           # unit tests for src/merge.ts's LWW + resurrection-guard reconciliation
└── web/                        # Vite + React + TS dashboard — separate npm project, NOT part of the Expo bundle
    ├── package.json  vite.config.ts  tsconfig.json  index.html
    ├── scripts/                 # parity.test.ts (+ fixtures/) — score-parity proof against the phone's pure modules
    └── src/
        ├── data/                # store.ts (AppStore + parseExport), StoreContext.tsx (useStore + upsertSession/upsertDailyLog/pushToCloud), cloudSync.ts (pull config/client), cloudPush.ts (write-back push-merge client), uid.ts (id generator, RN-storage-free copy)
        ├── components/          # FileLoader, CloudSyncPanel, Ring, LoadBarWeb, DayNav, ScoreBreakdown, ReadinessCard, WellnessCard, WeekSection, DayPanel, Modal, SessionEditor, DailyLogEditor
        ├── views/                # Dashboard (Readiness+Wellness cards + WeekSection), YearCalendar (hover tooltip + DayPanel), Trends, SessionsTable
        ├── theme-vars.ts         # publishes @app/theme colors as CSS custom properties
        └── App.tsx  main.tsx  styles.css
```

## Critical setup facts

- **Babel plugin: `react-native-worklets/plugin`** must be the **last** entry in `plugins`. NOT `react-native-reanimated/plugin` — that's the v3 path; in v4 the worklets babel plugin lives in the `react-native-worklets` package. If animations stop working on a fresh install, this is the first thing to check.
- **`main` in package.json must be `"index.ts"`**, not `node_modules/expo/AppEntry.js` (removed in SDK 53+). `index.ts` calls `registerRootComponent(App)`.
- **`GestureHandlerRootView`** wraps everything in App.tsx. Required for reanimated + gesture-handler to function correctly in Expo Go.
- **`SafeAreaProvider` + `useSafeAreaInsets`** in `TabsNavigator` pushes the tab bar above Android's edge-to-edge nav. Floor at `max(insets.bottom, 10)`.
- **`newArchEnabled: true`** in app.json. Reanimated 4 requires the new architecture.
- **`react-native-worklets` is a required peer dep of reanimated 4.** It must be in `package.json` AND `npm install`-ed AND referenced by the babel plugin. Missing it produces `installTurboModule called with N arguments` at startup. `npx expo install --fix` does NOT add missing peer deps — you must add it to `package.json` manually. Note that you also cannot use reanimated v3 on Expo Go SDK 54 (we tried) — Expo Go's bundled native module is v4, so a v3 JS package crashes with `NullPointerException at NativeProxy.initHybrid`. The only viable Expo Go config is the full v4 stack: reanimated 4 + worklets + new arch + the v4 babel plugin.

## Building & running

**The dev-client requirement is gone** — `react-native-health-connect` was the only thing forcing it, and it's been removed (both JS and native: `app.json`'s plugins/permissions and `package.json`'s dependency). `npx expo start` in plain Expo Go should work again; this has **not been verified on-device this pass** (no device available) — try it, and if it works, this section can be simplified further. Until confirmed, the dev-build path below still works and remains documented:

- **Dev build** (`eas build --profile development --platform android`, `developmentClient: true`) → connects to Metro. Run `npx expo start --dev-client`, open the dev-build app, **`r` / fast-refresh work.** Use this for coding.
- **Preview/standalone build** (`eas build --profile preview --platform android`, `eas.json` forces `buildType: apk`) → JS **bundled in**, runs on its own, **no Metro / no reload.** Use this for day-to-day use. Rebuild + reinstall to update.
- Same package id ⇒ installing one **replaces** the other (they're the same app to Android).
- **Install via the EAS build URL/QR on the phone**, not `adb` (no local Android SDK needed). The `adb ENOENT` error is only the optional local-install step or a stray `expo run:android`; the cloud build itself is fine — grab the APK from `eas build:list` / expo.dev.
- **Rebuild only for NATIVE changes** (new module, `app.json` plugins/permissions, app name/icon, `minSdkVersion`). Everything JS hot-reloads. Removing Health Connect WAS a native change — the phone needs a fresh EAS build + reinstall before the old HC permission prompts/rows actually disappear from the OS's perspective; `npx expo prebuild --platform android` was used locally (then discarded — this repo stays managed-workflow, no committed `android/`) to confirm the trimmed `app.json` plugin list still generates cleanly.
- **Fresh AsyncStorage sandbox per install** → re-enter API keys (Anthropic / intervals.icu / USDA) + body weight / max-HR / resting-HR, and use **Settings → Restore from JSON** to bring history over (`importAllFromJson`).
- **`expo-font`** remains a required plugin (icons crash outside Expo Go without it). The former HC-only native gotchas (`minSdkVersion 26`, the permission-delegate/rationale plugins) are gone along with Health Connect — `expo-build-properties`/`minSdkVersion 26` was left in place (harmless, and reverting it is its own native change) but no longer serves any HC-specific purpose.

## Storage keys

| Key | Value |
|---|---|
| `training_sessions` | `Session[]` |
| `training_templates` | `Template[]` |
| `training_settings` | `Settings` (defaults: target 4000, weekStartsOn 'sunday', goals {BJJ:3, Lift:2, Run:2}, maxHeartRate 190, restingHeartRate 60, bodyWeightKg 80, optional `anthropicApiKey`) |
| `training_daily_logs` | `DailyLog[]` — one record per date with HRV / sleep / notes |
| `training_weekly_checklists` | `WeeklyChecklist[]` — meal-prep done per week (keyed by week-start date) |
| `training_daily_insights` | `DailyInsight[]` — Claude's recommendations, capped at last 60 entries, keyed by target date (tomorrow) |
| `training_intervals_icu_sync_state` | `{lastSyncedAt: number, lastAutoSyncAt?: number}` — activity high-water-mark (unix **seconds**) + last automatic-sync time (unix **ms**, throttles app-focus syncs to ≤ once / 15 min). Dedup is externalId + replace-based (see the intervals.icu pipeline), not this ledger |
| `training_last_seen_streaks` | `Record<SessionType, number>` — used for milestone detection on Calendar focus |
| `training_last_seen_weekly_pct` | `number` — used for pull-to-refresh celebration on Today |
| `training_food_entries` | `FoodEntry[]` — logged foods (one per item eaten), keyed by date |
| `training_recipes` | `Recipe[]` — reusable named recipes (ingredient list + summed macros) |
| `training_ignored_activities` | `IgnoredActivity[]` `{fingerprint, date, type, createdAt}` — activities the user **permanently deleted**; intervals.icu sync skips any incoming activity whose `sessionFingerprint` matches, so it's never re-imported. Written by `deleteSessionPermanently`. |

`seedDefaultsIfEmpty()` runs on TodayScreen mount and drops in 5 default templates if `training_templates` is empty.

## Load math (calorie/MET-equivalent model — IMPLEMENTED)

`src/load.ts` now uses the unified calorie/MET-equivalent model (the old `durationMinutes × intensity × typeMultiplier` model has been removed, along with `getTypeMultiplier`). The full spec lives in this section (it was originally drafted in a separate prompt doc, now folded in here).

```
loadScore = baseEnergyEquivalent × stressMultiplier
```

`baseEnergyEquivalent` is **actual active calories when known** (`session.activeCalories`), otherwise an activity-specific calorie-equivalent estimate. `calculateLoadScore(input, bodyWeightKg?)` takes the user's body weight (from `Settings.bodyWeightKg`, default `DEFAULT_BODY_WEIGHT_KG = 80`) for the MET-based fallbacks. Storage (`addSession`/`updateSession`) reads `bodyWeightKg` from settings and recomputes `loadScore` whenever any load-relevant field changes (type/subtype/duration/intensity/activeCalories/hikingDifficulty/packWeightLbs).

Per-activity rules. **Hiking uses the v3 model (energy × progressive structural premium); others are v2/unchanged.**
- **BJJ** *(v5 — RPE now applies when calories are known)*: calories if known → `calories × clamp(subtypeMult + intensityLoadAdjustment(rpe), 0.85, 1.60)`; no calories → `duration × RPE × 0.85 × subtypeMult` (RPE already in the base, so no double-count). Subtype mult: Technique only 1.00 · Normal class 1.10 · Hard sparring 1.20 · Open mat 1.20 · Competition class 1.30.
- **Run** *(v5 — RPE now applies)*: base = `activeCalories`, else `round(bodyWeightKg × MET × hours)` (METs 8.0–11.0 by subtype); `load = base × clamp(subtypeMult + intensityLoadAdjustment(rpe), 0.80, 1.60)`. Subtype mult (base, capped **1.40**): Easy/Zone 2 0.90 · Long easy run 1.00 · Tempo 1.10 · Intervals 1.20 · Race/time trial 1.30 · Trail run 1.10 · Hilly run 1.15 · Downhill-heavy run 1.20. **Why v5:** calories alone rated a zone-5 interval run like an easy jog — the subtype pace band can't see effort. `intensityLoadAdjustment(rpe)` (in `load.ts`, wider swing than lifting's: RPE10 +0.40 … 5 neutral … 1 −0.12) folds HR-derived RPE in; RPE itself is zone-aware at import. Subtype is still inferred from pace (≤6:30/mi → Race; 6:30–7:30 → Intervals; 7:30–8:30 → Tempo; >8:30 → Easy/Zone 2), distance (≥11 mi → Long easy), elevation (≥150 ft/mi → Hilly), or type (TrailRun → Trail run) — `inferRunSubtypeFromStats` in `src/rpe.ts`.
- **Lift**: `round(bodyWeightKg × MET × hours) × finalMultiplier` (uses calories instead of the MET estimate if provided). `finalMultiplier = baseMult + rpeAdjustment`, capped **1.45**. [MET, baseMult]: Maintenance/easy [3.5, 1.05] · Normal lift [4.5, 1.15] · Heavy upper [5.0, 1.20] · Heavy lower [5.5, 1.30] · Heavy full body [5.5, 1.25] · Kettlebell [5.5, 1.15] · Circuit [5.8, 1.10]. RPE adj (per-RPE, monotonic): 1 −0.12 · 2 −0.10 · 3 −0.08 · 4 −0.05 · 5 −0.02 · 6 0 · 7 +0.05 · 8 +0.08 · 9 +0.12 · 10 +0.16 (RPE 0/unset → 0). Final lifting multiplier still capped at 1.45.
- **Hiking** *(v3 — energy × progressive structural premium)*: `load = energyBase × structuralMult × intensityMult`.
  - `energyBase` (Method 1 = calories present): `clamp(activeCalories, 0.6×workKcal, 1.6×workKcal)`. Method 2 (no calories): `workKcal`. Method 3 (no distance/elevation): `workKcal` with a difficulty-implied elevation proxy.
  - `workKcal = totalMassKg × (0.6 × distKm + 0.0095 × elevM)` where `totalMassKg = bodyWeightKg + packWeightLbs/2.205`. Pack weight raises the energy base (not a flat bonus).
  - `structuralMult = 1 + 1.5 × hill(vol)` where `vol = miles + 3 × (gainFt/1000)` and `hill` is a saturating S-curve (half-premium at vol=18). Load-per-calorie rises **1.16 → 1.36 → 1.46 → 1.63 → 2.09** from short-flat to epic hike. Duration is NOT in `vol` — no cumulative-session inflation.
  - `intensityMult = clamp(1 + (RPE−5) × 0.02, 0.90, 1.10)` (wider ±20% in Method 3 since it's the main signal).
  - **Difficulty** is auto-classified from distance + elevation via `classifyHikingDifficulty()` (exported from `load.ts`): two-axis model (vertical severity V + distance severity Dd; `steepExtreme ≥ 375 ft/mi` → Very hard, which is what makes a short relentless scramble like Breakneck Ridge "strenuous"). Thresholds (in code) were **fitted to AllTrails ratings** (Devil's Half Acre, Mount Beacon, Indian Head, Breakneck); the Hilly/Moderate/Easy boundaries are lightly calibrated and tunable. Used for display + as a manual fallback when distance/elevation are missing (Method 3); does NOT add a load multiplier in Methods 1/2 (elevation is already in the base).
  - Scale check: Epic 25.6 mi/4,249 ft/15 lb → ~6,720; Tammany 3.7 mi/1,217 ft → ~790; Moderate 6 mi/1,200 ft → ~1,170; Short flat 3 mi/200 ft → ~310.
  - `Session.steps` (optional) is captured/displayed for hikes (manual entry in AddSessionScreen) but is **not** used in the load calc — distance already covers it; steps is a display field only.
- **Rock Climb** *(v4 — RPE now applies)*: calories if known, else `bodyWeightKg × session-adjusted MET × hours`, × `clamp(subtypeBaseMult + liftRpeAdjustment(rpe), 0.85, 1.45)`. [MET, base mult]: Casual [3.5, 1.00] · Top rope/moderate [4.0, 1.05] · Bouldering [5.0, 1.20] · Hard bouldering [5.5, 1.30] · Limit [6.0, 1.35]. **Bug fixed in v4:** RPE previously had zero effect on climbing load (fixed base multiplier only) — every other RPE-aware activity already adjusted for it. Reuses the same per-RPE curve as Lift (`liftRpeAdjustment` in `load.ts`) rather than a separate table.
- **Recovery types** *(unchanged)* (Sauna/Cold Plunge/Sauna+Cold/Mobility): low MET × small multiplier. **Rest = 0**.

Legacy subtype names (`Normal Class`, `Zone 2`, `Long Run`, `Maintenance`, `Upper`, `Lower`, `Full Body`, `Top Rope`, `Lead`, `Casual`, etc.) are still recognized by the multiplier switches, so old stored sessions keep calculating.

Rules that still hold: do **not** use raw `RPE × duration` as the final score. Only `date`, `type`, `durationMinutes`, `status` are required.

**Migration:** `migrateLoadScoresIfNeeded()` (in `storage.ts`, run on TodayScreen mount, gated by `Settings.loadModelVersion` vs `CURRENT_LOAD_MODEL_VERSION`) recomputes every existing session's `loadScore` whenever the model version is bumped. **v1** = initial calorie/MET model; **v2** = hiking additive-bonus + expanded run types + lifting RPE; **v3** = hiking energy×structural-premium model; **v4** = Rock Climb RPE adjustment; **v5** = Run + BJJ fold HR-derived RPE/intensity into their multiplier (current).

> ⚠️ **MUST DO when changing any per-activity load formula in `load.ts`: bump `CURRENT_LOAD_MODEL_VERSION` in `storage.ts`.** Otherwise historical sessions keep their old stored `loadScore` and you get a mixed scale across Trends/ACWR. (This was missed when v3 first shipped — sessions only recompute on edit/re-import until the version is bumped. Current value: **4**.) The recompute only changes activities whose formula changed (v4 = Rock Climb sessions only); everything else is idempotent.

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

`exportAllAsJson()` in `storage.ts` returns a single JSON dump with all training data. **Strips** `anthropicApiKey`, `usdaApiKey`, `cloudSyncToken`, `cloudSyncUrl`, and `intervalsIcuApiKey` — the export is for backup/portability, not credential leakage. Exposed via a button in Goals & Settings using `expo-sharing` + the new `expo-file-system` `File` API.

## TrainingReadinessCard is the Today hero (merged)

`TrainingReadinessCard` on the Today screen now optionally includes a "Today's read" sub-section (smart message + big **completed** % + LoadBar). The big number, its zone color, and the smart message (`generateSmartMessage`) are all driven by **`percentCompleted`** (what's actually been done this week), NOT the projected total. The LoadBar still shows both completed and projected fills for context. When TodayScreen passes `smartMessage`, `completedPercent`, and `projectedPercent`, the card renders the merged view; otherwise it's just the readiness portion.

A **sticky banner** (`READINESS XX · BAND`) appears at the top of Today when the user scrolls past the readiness card, using Reanimated's `useAnimatedScrollHandler`. The card's bottom Y is captured via `onLayout` into a shared value; the banner's `opacity` + `translateY` interpolate when `scrollY > cardBottomY`.

## Toast system

`src/toast.ts` is a module-level singleton — anything can call `toast.show('Saved')`, `toast.success('...')`, etc. `ToastHost` is mounted ONCE inside the NavigationContainer at the app root, subscribes to the singleton, and animates entries in/out (slide-up + fade via Reanimated). Wired across all action sites: save/delete sessions, mark complete, intervals.icu sync, daily insight refresh, CSV import, settings save, JSON export, cloud sync push/pull.

## Tab bar

- Every tab uses `AnimatedTabIcon` which now renders a translucent **pill background** behind the icon when focused (color tinted by `tabBarActiveTintColor`).
- The center "Add" tab uses a **custom `tabBarButton`** (`ElevatedAddTab`) instead — a raised primary-color filled circle that visually breaks out of the tab bar via negative `marginTop` + `tabBarStyle.overflow: 'visible'`. The label is hidden for this tab (icon-only FAB).

## Two distinct scores on Today (intentional)

`TrainingReadinessCard` and the WellnessRing in `DailyLogRow` show **different numbers** because they're different formulas — see the "Training Readiness" section below for the breakdown. To reduce confusion the DailyLogRow ring now has an explicit "WELLNESS SCORE" label, and a "Trends" chip in the row header opens `WellnessScreen` for the deeper view. **Do not** silently swap one to use the other's formula — the user has explicitly asked to keep both visible and labeled separately.

## Sleep quality scale (1-100, was 1-10)

The sleep quality field on `DailyLog` is on a **1-100 scale**. It used to be 1-10. There's a one-shot migration in `storage.ts` (`migrateSleepQualityIfNeeded`) gated by `Settings.sleepQualityMigratedToHundred` — values ≤10 get ×10'd on first app run after the upgrade. **Don't re-introduce a 1-10 input** anywhere; both `wellness.ts` and `readiness.ts` now treat the quality value as identity-clamped 0-100.

## CSV import (HRV / sleep)

`src/csv.ts` is a dependency-free parser. `CsvImportScreen` either picks a file via `expo-document-picker` + `expo-file-system` or accepts pasted text, then auto-detects columns via regex on the header row (handles common synonyms: `HRV` / `RMSSD`, `Sleep` / `Sleep Hours`, `Quality` / `Sleep Score`). Quality values ≤ 10 are auto-upgraded to the 0-100 scale on import. Sleep duration accepts decimal hours OR split hours+minutes columns. Date column is required; HRV/sleep fields are all optional but at least one non-date field must produce a value or the row is skipped. This is now a manual fallback — intervals.icu wellness sync (below) is the automatic, ground-truth path for the same data.

## Wellness score (composite 0-100)

Lives in `src/wellness.ts`. Formula:

```
wellness = 0.40 * hrvScore + 0.40 * sleepScore + 0.20 * loadBalance
```

with missing components renormalized so partial logs don't tank the score.

- **HRV score** — relative to the user's rolling 14-day mean. 100 = at or above baseline; 0 = 50% below. Falls back to a coarse raw mapping until enough days are logged.
- **Sleep score** — 60% hours + 40% quality (0-100). Hours score is **100 only in the 8–9h ideal window**; 7→8h ramps 85→100; **under 7h is penalized** (7→85, 6→63, 5→41…); over 9h mildly penalized.
- **Load balance** — derived from the **ACWR** (acute:chronic ratio from `load-form.ts`), not % of target. Optimal 0.8–1.3 → 100; fresh (<0.8) → 75–100; high/overreach/spike penalized progressively. **Returns null when there's no chronic baseline yet** (component drops out → wellness uses HRV + sleep only). Uses the recovery-adjusted ratio when present. (`rollingHrvBaseline` lives in its own `src/hrv.ts` module so `wellness.ts` and `load-form.ts` can both use it without an import cycle.)

**No recovery data → no score.** `calculateWellness` returns `score: null` when there's **no HRV AND no sleep** logged (even if load exists). It deliberately does NOT fall back to a load-only score — on planned future days that read as a misleadingly high ~98. `WellnessRing` renders a muted "—" for null; the Calendar skips the tint; Trends/insights exclude the day. `WellnessBreakdown.score` is therefore `number | null` — guard it in any new consumer.

Color bands come from `wellnessBand()` — **neon palette** — used by the Wellness Ring, Calendar date tint, and the DailyLogScreen breakdown:
- **85+** Primed `#39FF6A` · **70-84** Ready `#2FE6FF` · **55-69** Steady `#FFE93D` · **40-54** Drained `#FF9A2E` · **<40** Recover `#FF2D6B`

## intervals.icu sync pipeline (the app's sole automatic source — activities + wellness)

**Why it exists:** Strava paywalled Standard-tier API access ($11.99/mo, June 2026), killing the old activity import (`403 Application Inactive`). intervals.icu — free, donation-funded, an official Garmin Connect partner — replaced it entirely: Garmin → intervals.icu (automatic OAuth sync, ~5 min after watch sync) → app pulls its open personal API. It also fixes the HRV gap Health Connect had: Garmin rarely wrote HRV there, but intervals.icu carries the same overnight rMSSD. Strava and Health Connect sync have both been removed from the codebase — intervals.icu is now the only automatic source, and it is treated as **ground truth**: HRV, resting HR, sleep hours, and sleep quality are all unconditionally overwritten with the intervals.icu value whenever intervals.icu has one for that day (the CSV importer and manual entry remain fallbacks for days intervals.icu never covers).

Lives in `src/api/intervals-icu.ts` (fetch client, no SDK — same rule as Anthropic/USDA), `src/api/intervals-icu-sync.ts` (the runner), and `src/api/activity-map.ts` (the shared label-mapping helpers, `mapActivityTypeString`/`defaultIntensityForType`/`parseLocalDate`/`parseLocalTime` — relocated out of the deleted `strava-sync.ts`). Triggered from `TodayScreen.load()` on every focus + a "Sync now" button in Settings (which persists the fields first). 60s module-level debounce; `force=true` bypasses.

**Auth/setup:** HTTP Basic, username literal `API_KEY`, password = key from intervals.icu → Settings → Developer; athlete id `0` = "owner of this key", so the key is the only credential. User one-time setup: intervals.icu account → connect Garmin (Settings → Connections) → generate key → paste into app Settings. `Settings.intervalsIcuApiKey` is **stripped from exports** like every other key; `intervalsIcuEnabled` gates all runs.

- **Activities → Sessions** (`syncIntervalsIcu` part 1): `GET /api/v1/athlete/0/activities?oldest&newest` (dates `YYYY-MM-DD`). **Full-history backfill**: on a user's very first sync, or once for anyone who already had at least one sync before this update (one-shot `Settings.intervalsIcuBackfilledFull` flag), `oldest` is pinned to `EPOCH_DATE = '2010-01-01'` so all historical intervals.icu activities/wellness get pulled in; after that backfill completes the flag is set and normal syncs use the rolling `REFRESH_WINDOW_DAYS = 45` re-scan window (HWM in `training_intervals_icu_sync_state`). Mapping is name-checked first via `mapActivityTypeString(type, name)`: BJJ from "Mixed Martial Arts"/MMA/jiu-jitsu/grappling in the name (checked *before* the generic type-string fallback, since Garmin often reports the type as plain "Workout"), Run from "running" in the name, Hiking from "hike" in the name, Rock Climb from "rock climbing"/"climbing"/"bouldering" in the name, plus sauna/cold-plunge/mobility regexes; the type fallback accepts both short Strava codes ("Run") and spelled-out forms ("Running"/"Trail Running"). **RPE is HR-derived**: `estimateRpeFromZones(icu_hr_zone_times)` first (time-in-zone captures zone-5 bursts an average-HR estimate misses), then `estimateRpe` from avg/max HR, then a type default. Run subtype via `inferRunSubtypeFromStats`→`inferRunSubtype`, hiking `classifyHikingDifficulty(elevFt, miles)`, `calculateLoadScore` at import. Notes prefix `intervals.icu: <name>`.
  - **REPLACE-ON-SYNC dedup** (not skip-on-dup): every imported session carries a stable `externalId` (`intervals.icu:<activityId>`), a `source: 'intervals.icu'`, and an `importSig` snapshot (content signature via `importSignature()` — excludes id/timestamps/loadScore). Per incoming activity: (1) **prior import of the same activity** (externalId match) — if the user edited it (recomputed `importSignature` ≠ stored `importSig`) it's left untouched; if unmodified it's only re-written when intervals.icu's own data changed. (2) Else a **similar existing session** (same date + type) that is a manual entry, a **Planned** session, or a Strava/legacy import → `replaceSession()` overwrites it in place (preserving id + createdAt) — so a planned run logged for projected load *becomes* the real Garmin run once it syncs. (3) Else added new. Permanently-deleted activities (`getIgnoredFingerprints`) are never re-imported. The `console.warn` line reports new/replaced/refreshed/protected/unchanged/deleted-skip/unmapped counts + the type/name of any unmapped activity (debug a mislabeled one from the Metro log). One-time effect of shipping this: legacy imports (no externalId) get upgraded/refreshed once, applying zone-aware RPE + load v5.
  - **Throttle:** automatic (app-focus) syncs run at most once per `AUTO_SYNC_INTERVAL_MS = 15 min` (persisted `lastAutoSyncAt` in the sync state, so an app restart doesn't immediately re-sync); a manual "Sync now" passes `force=true` and bypasses it. A plain-deleted (not *permanently* deleted) activity still re-imports on the next sync by design — that's not an extra API call.
- **Wellness → DailyLogs** (part 2): `GET /athlete/0/wellness` over a `WELLNESS_WINDOW_DAYS = 14` window each sync (HRV/sleep can land late), or the same full-history window during a backfill. **All four fields are ground truth — always overwritten** when intervals.icu has a value: `hrv` (rMSSD ms), `restingHr` (from `restingHR`), `sleepHours` (`sleepSecs`/3600), `sleepQuality` (from `sleepScore`, Garmin 0-100 — NOT the 1-4 subjective `sleepQuality` field). A field is only skipped when intervals.icu itself lacks it for that day — an existing manually-entered value is never preserved over an incoming one. A no-op guard skips the write when nothing changed. Goes through `upsertDailyLog` (merges; notes safe). Wellness failure is caught separately — it can't fail the activity import.

## Web app + cloud sync (fully shipped)

**Status: Phase 1 (web viewer) shipped 2026-07-02; owner-directed UI redesign shipped 2026-07-03; Phase 2 (worker + phone push + web pull) shipped 2026-07-12; Phase 3 (web write-back) shipped 2026-07-13.** All spec'd phases are shipped — nothing left to implement without new owner-directed scope. The worker (`worker/`) has been verified locally only — the human deploy steps (`wrangler kv namespace create` → `wrangler secret put` → `wrangler deploy`) live in README §3 and must run before real sync (and web write-back) will work. (Executor: update this line if a new phase is scoped.)

The owner **deliberately retired** the "local-first, AsyncStorage only, no backend" rule for this work. Shape (hard constraints listed at the end of this section):

- **`web/`** — Vite + React + TS dashboard (desktop-first, dark theme from `src/theme.ts`). **Shipped (Phase 1 + redesign):** drag-drop/file-picker loader for a phone JSON export (`web/src/data/store.ts` + `StoreContext.tsx`; compact loader chip lives in the header once loaded), 4 views —
  - **Dashboard**: `ReadinessCard` (phone TrainingReadinessCard mirror — ratings `/100` + actual readings + trend arrows + verdict + "TODAY'S READ" smart message/completed-%/load bar, with a ‹ day › stepper) + `WellnessCard` (DailyLogScreen breakdown mirror + logged-values footer, day stepper) + `WeekSection` (full "This Week" tab mirror: ‹ week › navigator + back-to-current, dual-fill load bar, Completed/Planned/Total/Target, 7-day averages, ACWR-at-week-end, activity minutes/miles, meal-prep status, counts by type, completed/planned session lists).
  - **Year**: 12-month wellness heatmap; hovering a day shows a **fixed floating tooltip** (position: fixed — deliberately never reflows the page; owner explicitly complained about layout shift, do not regress); clicking opens `DayPanel`, a fixed right drawer with the day's scores/log/sessions + that week's summary (‹ › steppers, Escape closes).
  - **Trends** (recharts) and **Sessions** table w/ CSV export (unchanged from Phase 1).

  Imports the pure logic **directly from `src/`** via a `@app` Vite alias — no monorepo restructuring; `src/` stays exactly where it is. Pure-module set (RN-free, verified): `types, dates, load, load-form, hrv, wellness, readiness, rpe, csv, theme, messages, merge` — guarded by `scripts/check-pure-core.mjs`. `theme-vars.ts` publishes `src/theme.ts` colors as `--color-*` CSS custom properties (don't hardcode palette values in web UI). `vite.config.ts` honors a `PORT` env var. Launch via `.claude/launch.json` (`web-dashboard`, autoPort) or `npm run web:dev` at the repo root.
  > **Metro-config gotcha (fixed in Phase 1):** the naive blockList pattern `/web[\/\\].*/` matches "web" as a path segment ANYWHERE (e.g. `node_modules/react-native-reanimated/src/layoutReanimation/web/`), breaking the Android bundle. `metro.config.js` anchors the pattern to the escaped absolute repo root instead. If Metro ever fails to resolve a module with "web" or "worker" in its path, check this first.
  - **Write-back (Phase 3, shipped):** `SessionEditor`/`DailyLogEditor` (modals, `web/src/components/`) create/edit Sessions and DailyLogs — reachable via "+ Add session" / clickable rows in `SessionsTable`, "Edit log" on `WellnessCard`, and an add/edit pair inside `DayPanel`. Saving calls `StoreContext.upsertSession`/`upsertDailyLog` (local mutation) then `pushToCloud()` (`web/src/data/cloudPush.ts`: GET remote → `mergeStores` via `@app/merge` → CAS PUT, bounded retry on 409). **Web still never deletes anything, anywhere** (constraint 6) — only Sessions/DailyLogs are editable, not Templates/FoodEntries/Recipes/Settings.
- **`worker/`** — Cloudflare Worker + KV: `GET/PUT /store`, one JSON blob (the `exportAllAsJson()` payload), bearer token, `rev` + `If-Match` compare-and-swap, CORS, 4MB body cap. **Shipped (Phase 2)** — `worker/src/index.ts`. GET also returns `updatedAt` (needed by the web pull UI). Verified locally via `wrangler dev` only; not yet deployed — deploy steps in README §3.
- **Phone** — stays the primary store. `src/api/cloud-sync.ts` has both directions now: `pushCloudSync` (60s debounce, on `TodayScreen.load()` + `AppState` foreground + manual "Push now" in Settings — **shipped Phase 2**) and `pullCloudSync` (**shipped Phase 3**), called immediately BEFORE every push in the app-open flow so freshly-merged web records render. Both directions reconcile the remote blob against local storage via `mergeStores` (`src/merge.ts`) — **the push merges too** (GET full envelope → merge → export → CAS PUT, re-merging on 409 retry; added in the Phase-3 review after finding that a merge-blind push wiped-and-poisoned web records whenever it ran without a preceding pull, e.g. "Push now"). Merge rule: last-write-wins by `updatedAt ?? createdAt`, and a remote-only record is only kept if newer than `Settings.cloudLastPushedAt` (set on every successful push) — otherwise it's something the phone deleted since then, and is deliberately NOT resurrected.
- **Web pull** — `web/src/data/cloudSync.ts` + `CloudSyncPanel.tsx` (gear icon in the header): pulls the worker's latest snapshot into the same `loadFromJson`/`parseExport` path as file-drop (no second parser), auto-pulls once on mount if a config is saved. **Shipped, Phase 2.**
- New optional Settings: `cloudSyncUrl`, `cloudSyncToken`, `cloudSyncEnabled` (Phase 2), `cloudLastPushedAt` (Phase 3, the pull-merge resurrection-guard boundary — see `src/merge.ts`'s module doc for the exact rule) — token+url are **stripped from exports** like the other keys.
- Invariants: the Android app keeps working unchanged; root `tsc --noEmit` covers mobile only (`web`/`worker` excluded); no new deps in the root `package.json`; the math modules are consumed read-only by the web app.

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

- **Data source:** USDA FoodData Central (`src/api/usda.ts`, fetch-based — same no-SDK pattern as Anthropic/intervals.icu). `searchFoods(query, apiKey)` returns simplified results with macros normalized **per 100 g**; `scaleMacros(per100, grams)` scales to the amount eaten. Requires a free USDA API key stored in `Settings.usdaApiKey` (entered in Goals & Settings). **Do not re-introduce an SDK** — keep it fetch-only for Expo Go safety.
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
- Add another native module without asking. (Health Connect — the app's one native dependency — has been removed; plain Expo Go may work again but this is unverified this pass, see "Building & running". Every new native module forces an EAS rebuild + reinstall, so adding one is still an ask-first change.)
- Add a server/backend beyond the approved sync worker (`worker/`). The sync-mailbox departure is approved; anything stateful beyond it (accounts, server-side computation, third-party data processors) is not.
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
