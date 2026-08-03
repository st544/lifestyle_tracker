# CONTEXT.md

> **Read this first.** It's the cheat sheet for any future Claude session picking up this codebase. Pair it with DESIGN.md (style/animation principles).
>
> **CONTEXT.md and DESIGN.md are the only two docs.** Everything else has been folded in and deleted: `report.md` and the first `UPDATE.md` (2026-07-24), then the second `UPDATE.md` and `PLAN-todays-read.md` (2026-08-02). Algorithms, calibrations and gotchas live here; visual and copy rules live in DESIGN.md. Write new records into one of those two — do not start a third.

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
    ├── types.ts               # Session (incl. source/externalId/importSig import-provenance), Template, WeeklyTemplate, Settings, DailyLog, WeeklyChecklist, DailyInsight
    ├── theme.ts               # colors, typeColors, typeIcons, zelda palette, rupeePalette
    ├── defaults.ts            # TYPE_DEFAULTS, QUICK_ADD_TYPES, ALL_TYPES
    ├── dates.ts               # weekRange, toDateString, formatTime, `splitDuration`/`formatDuration` — **`Session.durationMinutes` is FRACTIONAL and carries seconds** (43:38 is stored as 43.6333…, not 44). The intervals.icu import rounded to whole minutes until 2026-08-02; never re-introduce `Math.round(sec / 60)`.
    ├── fitness.ts             # Fitness/Fatigue/Form (Banister PMC): 42-day vs 7-day EWMA of daily load + Friel TSB zones. See the section below — this is NOT the same thing as load-form.ts's ACWR
    ├── weekly-template.ts     # Weekly planning templates: `targetWeek` (which week a template defaults to), `weekOffsetLabel`, `templateDaysFromWeek`, `applyTemplateToWeek` (additive-only), `describeTemplate`. Slots are ALWAYS Monday-first regardless of `weekStartsOn` — see the section below
    ├── training-plan.ts       # Foster monotony/strain (`calculateMonotony`, `monotonyBand`) + competition phasing (`competitionPhase`, `phaseWeeklyTarget`) + `competitionRetrospective` — the athlete-facing feedback layer
    ├── notifications.ts       # Morning readiness reminder (expo-notifications; NATIVE — needs an EAS rebuild). Not pure; fails soft everywhere
    ├── num.ts                 # `clamp` + `round1` — shared numeric helpers. Both had drifted into several private copies; one home means one definition
    ├── load.ts                # calculateLoadScore, calculateWeeklyLoad, getLoadZone, isRecoveryType, **isCompletedSession** (the one place "Completed or Partial" is spelled out — it was inlined at a dozen call sites), hrLoadImpact, isTypicalHrProfile, hrZoneRanges
    ├── merge.ts               # mergeCollection/mergeStores — LWW + delete-preserving reconciliation shared by phone pull and web push
    ├── streaks.ts             # calculateStreak (consecutive weeks hitting a per-type goal)
    ├── wellness.ts            # calculateWellness, wellnessBand, loadBalanceFromAcwr, sleepComponentScore — composite 0-100 from HRV/sleep/load; HRV rated as a z-score vs the user's 42-day ln(rMSSD) MEDIAN±SD (fallback: 14-day ratio)
    ├── hrv.ts                 # rollingHrvBaseline/rollingRestingHrBaseline (legacy fallbacks) + hrvLnStats/rhrStats/hrvZ/rhrZ/zToScore — the statistical (mean±SD → z-score) recovery machinery shared by wellness + readiness + health
    ├── readiness.ts           # calculateReadiness, readinessBand — 0-100 weighted **40/25/20/15 recovery/sleep/fatigue/rhythm** (v2, 2026-08-02). Recovery = HRV z-score + multi-day SLOPE + RHR modifier; fatigue = **Form** from fitness.ts (NOT ACWR — see below); rhythm = consecutive training days; minus a yesterday-strain kicker (−≤8)
    ├── health.ts              # sleepDebt (7-night accounting vs the Settings sleep need) + bodyBattery (modeled intraday drain: sleep+recovery morning charge − awake/training drain) + bodyBatteryRange/bodyBatteryHistory/overnightCharge + **dailyEnergyBurn** (resting + sessions + steps; resting is NOT importable — intervals.icu publishes no calorie field but `kcalConsumed`, which is null throughout, so it is `Settings.restingCaloriesPerDay`, default 1684. Today is pro-rated by elapsed time; steps inside a recorded run/hike are discounted so they are not counted twice) + batteryBand — feeds the Health Snapshot card
    │                          # ⚠️ **intervals.icu reports SEVEN HR zones, not five** — Friel's model. Confirmed from `activity-bjj-detail.json`: `icu_hr_zones = [145,153,162,171,176,181,190]` against `lthr = 172`, i.e. upper bounds at 84/89/94/99/102/105/110% of threshold. **Zones 5-7 are Z5a/Z5b/Z5c, three sub-bands of Zone 5**, so the UI collapses them (`displayHrZones` in load.ts) into the five zones Garmin shows. `hrZoneTimes` itself keeps all seven — the load model's zone-intensity factor is calibrated against that raw distribution and collapsing it there would rescale every imported Run and BJJ.
    ├── rpe.ts                 # estimateRpe, estimateRpeFromZones, **estimateRpeForBjj**, inferRunSubtype, inferRunSubtypeFromStats — RPE + run-subtype inference shared by intervals-icu-sync. BJJ has its own estimator: most of a class is Z1 drilling/standing around, so it reads the WORKING portion (Z2+) and how much of the class that was, then biases on peak HR. Typical outputs: technique night 4 · normal class 6 · hard sparring 7 · competition 8
    ├── csv.ts                 # parseCsv — column auto-detection + row coercion for HRV/sleep import
    ├── wellness-insight.ts    # generateWellnessInsight — rule-based 7-day analysis (headline + body + tone, no API call)
    ├── load-form.ts           # calculateLoadForm — EWMA ACWR (λ=2/8 acute, 2/29 chronic; uncoupled, walks daily totals through yesterday + today-once-loaded) + adaptive optimal weekly band (chronic×7×[0.8,1.3]) + HRV/sleep recovery penalty on acute; rolling 7d/28d sums kept for charts
    ├── toast.ts               # Module-level toast singleton API — `toast.show / success / error / warn / info` from anywhere
    ├── messages.ts             # **Today's Read** — `pickTodaysRead`/`generateTodaysRead` over a `ReadContext`: 13 independent CANDIDATE generators, each firing with a severity or staying silent, highest wins, rendered `claim — action.` (≤120 chars). Replaced a 2-input branch tree that produced FIVE templates over 60 days with 33 of them on one, restating the load bar beneath it. Candidates must never carry their own em-dash (the renderer supplies one) and a stored `sleepHours: 0` means unlogged, not zero — both asserted in `scripts/todays-read.test.ts`, which replays 90 days and enforces ≥8 distinct candidates and no candidate above 40% of days
    ├── storage.ts             # all AsyncStorage CRUD: sessions, templates, settings, dailyLogs, weeklyChecklists, dailyInsights, last-seen
    ├── haptics.ts             # tap/tick/thunk/success/warn/error (wraps expo-haptics)
    ├── sounds.ts              # STUB — no-op until user drops audio files into assets/sounds/
    ├── navigation.ts          # RootStackParamList, TabsParamList
    ├── api/
    │   ├── anthropic.ts       # callAnthropic (fetch-based; no SDK), INSIGHT_MODEL constant
    │   ├── insights.ts        # generateDailyInsight — builds 14-day prompt, calls Claude w/ structured outputs, caches by target date
    │   ├── activity-map.ts    # mapActivityTypeString/defaultIntensityForType/parseLocalDate/parseLocalTime — shared by intervals-icu-sync (name-first, Garmin-label-aware mapping)
    │   ├── intervals-icu.ts   # intervals.icu API client (basic auth, athlete 0, activities + wellness) — the app's ONLY automatic sync source
    │   ├── intervals-icu-sync.ts # syncIntervalsIcu — activities→Sessions (fingerprint + fuzzy dedup, full-history backfill) + wellness→DailyLogs (all 8 fields ground-truth overwrite)
    │   └── usda.ts            # USDA FoodData Central search (fetch-based) — searchFoods + scaleMacros (per-100g)
    ├── components/
    │   ├── Section.tsx        # Section header + Card container
    │   ├── InfoModal.tsx     # Centered info popup. ⚠️ Its ScrollView uses `flexShrink: 1`, NOT `maxHeight: '100%'` — a percentage max-height gives no bounded height inside the card's own maxHeight, so content grew past it and was silently clipped by `overflow: hidden` with no scrollbar. Affected every info modal in the app
    │                          # ⚠️ **Never wrap a scrollable in a Pressable.** The dismiss-on-tap-outside target must be an absolutely-positioned SIBLING behind the card, never an ancestor of it: a Pressable ancestor claims the touch responder on Android and the ScrollView inside silently stops scrolling. That froze the InfoModal body AND all three DurationWheel columns. The backdrop also carries NO padding — an absolute child is laid out inside the parent's padding box, so padding leaves a dead ring that ignores taps; the inset comes from the card's own width.
    │   ├── Pill.tsx           # Animated chip with press scale + haptic
    │   ├── LoadBar.tsx        # Animated dual-fill bar (completed + projected) with zone-flash
    │   ├── QuickAddBar.tsx    # Horizontal scroll of animated quick-add buttons
    │   ├── SessionCard.tsx    # Animated session row with press scale; meta row appends a solid Ionicons `heart` glyph + avg bpm when the session carries imported HR (NOT the `♥` text character — that renders as a color emoji on Android). Durations with a seconds component render `39:30 min`
    │   ├── BarChart.tsx       # SVG bar chart (Trends screen) with target line; `showTotal={false}` suppresses the Total stat where summing is meaningless (sleep hours)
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
    │   ├── AcwrCard.tsx       # Load form (EWMA ACWR) card — color-banded ratio GAUGE with marker, EWMA acute/chronic weekly rates, adaptive optimal-band progress bar (pass `weekLoad`), verdict + info modal. Shared by TodayScreen and WeekScreen (both variants)
    │   ├── CompetitionCard.tsx # Countdown + training phase (base/build/peak/taper/race week) + a weekly load target scaled off the athlete's own chronic rate. Hidden unless `Settings.competitionDate` is set
    │   ├── MonotonyCard.tsx   # Foster monotony/strain gauge + one actionable line. Complements AcwrCard — see the Training-balance section
    │   ├── HealthSnapshotCard.tsx # Today's biometrics: body-battery ring + fixed 2×3 grid (RHR w/ 30-day-delta arrow, kcal burned, steps, VO2max, SpO2, sleep debt) + morning→now drain bar + per-metric info modal. Grid renders "—" for missing data, never reflows
    │   ├── HrSummaryCard.tsx  # Read-only HR summary for imported sessions: avg/max bpm + stacked time-in-zone bar (Z1→Z5 cool→hot ramp) + legend + an **"Effect on load"** row (points and ×multiplier from `hrLoadImpact`) + info modal listing each zone's **bpm range** (from the user's max HR) and what the HR did to this session's score. Rendered by AddSessionScreen when the session carries HR data. Deliberately no TRIMP jargon — the owner asked for the effect, not the method
    │   ├── DurationWheel.tsx  # Strava-style h : m : s scroll picker (three snapping ScrollViews + centre band, plain Modal so it stays Expo-Go safe). Used for **Run** duration, which needs seconds — whole minutes shift pace enough to flip the inferred run subtype. Writes back FRACTIONAL `durationMinutes`
    │   ├── FoodAmountPicker.tsx # Portion + quantity picker shared by FoodSearchModal (add) and NutritionScreen (edit an existing entry). Real-world portions first ("2 eggs"), grams as the escape hatch
    │   ├── DurationInput.tsx  # Side-by-side hours + minutes inputs; stores decimal hours
    │   ├── PulseNumber.tsx    # Static text that pulses (scale 1→1.18→1) on value change. NO count-up — replaces AnimatedNumber for stat counts
    │   ├── LineChart.tsx      # Multi-series SVG line chart with tap-to-show tooltip, dual y-axis overlay, null-tolerant gaps
    │                          # ⚠️ The left axis scales **leftMin → leftMax** where `leftMin = min(0, …data)`. It ran 0 → max until 2026-08-02, which drew every NEGATIVE point below the plot rect (12 of 26 Form points escaped downward). Optional `bandsLeft` draws reference zones, CLIPPED into the data-driven axis — bands must never widen it. Per-series `area` (gradient fill to the baseline), `dashed` (derived/reference series — thinner, no dots, so it cannot compete with a measurement), `hollowDots` (rings, the DEFAULT), `width`, and `describe(v)` (second tooltip line). Chart-level `showLatest` turns the legend into a name-over-latest-value readout in the top right. **Dots are sized by density** — 3.8px ≤16 points, 2.6px ≤30, 1.8px ≤60, none beyond — because a 56-point daily series with weekly-sized dots beads into an unreadable line. `niceMax`'s ladder gained the in-between steps (1.2/1.5/3/4/6/7.5/8/9) because [1,2,2.5,5,10] put a 6,000 load series on a 10,000 axis — up to 40% of the chart empty; now ≤15%. Per-series `area` fills to the baseline, `hollowDots` draws rings, and `describe(v)` adds a second tooltip line (the Form chart names its Friel zone there).
    │   ├── MacroStat.tsx      # protein/carbs/fat stat used by the nutrition panel + NutritionScreen
    │   ├── ToastHost.tsx      # Mounted ONCE at app root; subscribes to the toast singleton + animates entries in/out
    │   ├── ElevatedAddTab.tsx # Custom tabBarButton for the center "Add" tab — FAB-style raised primary-color circle
    │   ├── DurationDropdown.tsx # Hours+minutes dropdown (Modal + ScrollView) for hiking duration entry
    │   ├── FoodSearchModal.tsx  # USDA food search → pick → set grams → confirm; used by Nutrition + RecipeBuilder
    │   ├── WeekDaysRing.tsx     # Tiny SVG progress ring (days trained this week) used in the Today hero
    │   ├── HolyMoonlightSword.tsx # PURE-VECTOR animated SVG emblem under the Today date (no bitmap — the old assets/moonlight-sword.png is unused). Design iterated against rasterized renders: LUMINOUS translucent greatsword blade (hot graded leading edge, soft trailing edge, fuller groove — deliberately NO dark inner core, it reads as a hole on the dark UI), compact crescent-horn guard whose moon gem spills light into the blade base, wrapped grip + ring pommel, star-flared tip, layered breathing aura + frost motes. 320×70 viewBox, scales to row width. Perf: geometry is static; exactly TWO group opacities animate (aura breathe + counter-phase core shimmer) on the UI thread — do not add per-frame transforms here.
    │   └── PlannedSessionModal.tsx # Styled bottom-sheet ("holographic panel") for a Planned session (replaces the native Alert): session load + weekly-load jump + LoadBar + animated Mark completed (SaveCheckmark + TriforceBurst). Used identically from Calendar → DayDetailScreen AND from Today's "Planned today" list (`actionSession` state pattern) — tapping a planned session always opens this, never the plain edit screen.
    └── screens/
        ├── TodayScreen.tsx        # hero is TWO ROWS, not two columns: (1) weekday in small dim text over a bold `MMMM d` with the **year at cap height beside it** (a flex-start row + `marginTop`, NOT a nested Text — RN has no vertical-align and a nested Text bottom-aligns). The year originally wrapped onto its own line because the date sat in a narrow column beside three buttons; measured in-browser it costs a flat 36px, and "September 30" leaves only ~7px before the streak chip on a narrow phone — which is why the date keeps `adjustsFontSizeToFit` with a 0.7 floor. Against the streak chip + days-ring; (2) the sword sharing a baseline with Goals + Settings. **Backfill is gone entirely** (screen deleted, route removed) — the calendar covers it; order: TrainingReadinessCard → DailyLogRow → HealthSnapshotCard → CompetitionCard (only when a competition date is set) → AcwrCard (rolling, with optimal-band progress) → MonotonyCard → DailyInsightCard → Quick add → sessions (planned taps open PlannedSessionModal) → This week → Nutrition; pull-to-refresh burst
        ├── CalendarScreen.tsx     # month view — `CalendarList` (horizontal, pagingEnabled) so month swipes are a smooth native slide, not a jump-cut; custom day cells (original-size activity dots); each day's WELLNESS score renders as a small square (un-rounded) NEON-outlined tint around the date number (not a dot); today marker gated to the active month; streak chips with a continuous gradient sheen (flame icon uses the activity `tint` — an earlier pass changed it to fire-orange `#FFA51E` and the owner asked for the original back); milestone overlay (4/12/26/52 weeks)
        ├── DayDetailScreen.tsx    # tap a day → quick-add; ‹ › day-stepper row (+ "Today" jump chip) at the top — date is LOCAL STATE seeded from the route param, everything keys off it; tapping a PLANNED session opens PlannedSessionModal (styled sheet: load + weekly-load jump + animated Mark completed)
        ├── AddTabScreen.tsx       # tiles per type, Planning-mode + single-session plan buttons, session-templates list
        ├── PlanningScreen.tsx     # Planning Mode — target-week grid with a ‹ › stepper and a live PROJECTED-LOAD preview (same `calculateWeeklyLoad` as This Week, so the two cannot disagree) so a template's consequence is visible before the week starts; its template editor is a full-screen `<Modal>` and therefore needs `useSafeAreaInsets` — a bare Modal draws from y=0 UNDER the status bar and the Save button lands behind the notification banner; saved weekly templates (max 5) with one-tap Apply, "save this week as a template", and a full-screen day-by-day template editor
        ├── AddSessionScreen.tsx   # one-screen form with live load preview, save morphs into checkmark + triforce burst. ⚠️ The preview's `loadInput` MUST include `hrZoneTimes` — omitting it (the bug through v6) made an imported Run/BJJ score on the manual RPE path here while storage scored it on the HR path, so the editor and the session card showed different numbers and RPE looked far more influential than it is. Duration control is per type: h:m:s `DurationWheel` for Run · `DurationDropdown` for Hiking · ±5/±15 stepper otherwise
        ├── WeekScreen.tsx         # totals, animated LoadBar, meal-prep checkbox, workout/recovery/miles, **Load by day** bar chart (completed load per day, dashed line = the week's daily mean — the series monotony is computed from), counts by type — week navigator; **Load by day** (bars — a within-week comparison, and tapping one names the full weekday via `BarPoint.tooltipLabel`), then per-day **Miles run** and **BJJ load** lines in the app's per-activity colours; Completed AND Planned are **grouped by day** — an uppercase tracked weekday + date + the day's load total heads each group, and `SessionCard`'s `showDate` chip is no longer used there (the date is stated once per day, not once per session). The heading total is the same series `Load by day` plots, asserted equal; ONE `AcwrCard`, as of the displayed week's end, receiving `weekLoad` so its optimal-band progress bar reflects the *displayed* week. The second, always-rolling last-7-days card was removed — it duplicated the same card on one screen and now lives on Today only; don't re-add it here. tapping the **Target** stat opens a modal to edit the global weekly load target (applies to every week)
        ├── TrendsScreen.tsx       # 4/8/12/26-week charts: weekly load, COMBINED acute-vs-chronic EWMA line, sessions, minutes, miles; wellness-over-time overlay (Daily mode gets 1w/4w/8w span chips that snap back to the global range on Weekly avg); weekly HRV/sleep/quality/wellness + Training Readiness line; By activity covers BJJ/Lift/Run/Rock Climb. Charts measure an INNER view for the SVG width (padded-card measuring overflowed the plot)
        ├── GoalsScreen.tsx        # GOALS ONLY: per-activity weekly minimums, weekly load target, daily calorie goal. The "Device settings, integrations & API keys" link button was deliberately REMOVED (2026-07-24) — Settings is reached from the Today gear icon; don't re-add it
        ├── SettingsScreen.tsx     # device/integration settings: week-starts-on, max/resting HR, body weight, **sleep need**, **competition date + name**, intervals.icu sync (the sole automatic data source), CSV import, export, restore-from-JSON, USDA key, Anthropic key
        ├── JsonImportScreen.tsx   # restore a full JSON export into this install (for the Expo Go → dev-build migration)
        ├── DailyLogScreen.tsx     # Full modal for HRV / sleep / notes — supports past dates via the date picker
        ├── CsvImportScreen.tsx    # Pick a CSV file OR paste text → auto-detect columns → preview → bulk upsert daily logs
        ├── WellnessScreen.tsx     # wellness/HRV/sleep-duration/sleep-quality charts over a ‹ › steppable 7-day window (ONE shared weekOffset drives all four; each chart's WeekNav row shows Latest + Avg for the displayed window) + rule-based insight
        ├── ReadinessScreen.tsx    # Tap-to-open from TrainingReadinessCard. Line graph of readiness over time (14/30/60/90d) + day list to drill in
        ├── NutritionScreen.tsx    # Daily food log — total vs goal, burned, macros, entries, recipe quick-add (Food button on Today)
        └── RecipeBuilderScreen.tsx # Build a reusable recipe from USDA-searched ingredients with live summed totals
├── metro.config.js             # blockList excludes web/ and worker/ from the Metro bundle (anchored regex — see "Web app + cloud sync")
├── scripts/
│   ├── build-icon.mjs          # SOURCE OF TRUTH for the app icon — regenerates assets/icon.png (full-bleed), icon-foreground.png (transparent, Android adaptive layer) and icon.svg from ~12 lines of geometry. Run `node scripts/build-icon.mjs` after any change; never hand-edit the PNGs
│   ├── dump-icu.mjs            # dumps raw intervals.icu payloads to icu-dump/ (gitignored) — how the load model gets calibrated against live data
│   ├── check-pure-core.mjs     # guards that the 18 shared pure modules stay RN/expo-free (web/ imports them directly) — `health` + `num` + `training-plan` + `fitness` + `weekly-template` added alongside types/dates/load/load-form/hrv/wellness/readiness/rpe/csv/theme/messages/merge/defaults
│   ├── merge.test.ts           # unit tests for src/merge.ts's LWW + resurrection-guard reconciliation
│   └── todays-read.test.ts     # 90-day replay: Today's Read candidate variety + the copy rules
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
- **Rebuild only for NATIVE changes** (new module, `app.json` plugins/permissions, app name/icon, `minSdkVersion`). Everything JS hot-reloads. **An EAS rebuild is currently OWED for three reasons:** the app icon (**redesigned 2026-07-26** — the readiness gauge: a 270° track with the gap at the bottom, filled 90% with a blue→cyan→green gradient on `colors.bg` navy. The moonlight-greatsword icon it replaced is gone, along with `assets/moonlight-sword.png`) won't appear on-device until then, the `expo-notifications` module the morning reminder needs, and the Health Connect removal below. Removing Health Connect WAS a native change — the phone needs a fresh EAS build + reinstall before the old HC permission prompts/rows actually disappear from the OS's perspective; `npx expo prebuild --platform android` was used locally (then discarded — this repo stays managed-workflow, no committed `android/`) to confirm the trimmed `app.json` plugin list still generates cleanly.
- **Fresh AsyncStorage sandbox per install** → re-enter API keys (Anthropic / intervals.icu / USDA) + body weight / max-HR / resting-HR, and use **Settings → Restore from JSON** to bring history over (`importAllFromJson`).
- **`expo-font`** remains a required plugin (icons crash outside Expo Go without it). The former HC-only native gotchas (`minSdkVersion 26`, the permission-delegate/rationale plugins) are gone along with Health Connect — `expo-build-properties`/`minSdkVersion 26` was left in place (harmless, and reverting it is its own native change) but no longer serves any HC-specific purpose.

## Storage keys

| Key | Value |
|---|---|
| `training_sessions` | `Session[]` |
| `training_templates` | `Template[]` |
| `training_settings` | `Settings` (defaults: target 4000, weekStartsOn 'sunday', goals {BJJ:3, Lift:2, Run:2}, maxHeartRate 190, restingHeartRate 60, bodyWeightKg 80, optional `anthropicApiKey`) |
| `training_daily_logs` | `DailyLog[]` — one record per date with HRV / sleep / resting HR / VO2max / SpO2 / steps / body battery / notes |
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
- **BJJ** *(v6 — zone-continuous for imports; see the v6 note under Migration)*: imported w/ zone data + calories → `calories × clamp(subtypeMult × IF × rpeNudge, 0.70, 2.00)`. Manual w/ calories → `calories × clamp(subtypeMult + intensityLoadAdjustment(rpe), 0.85, 1.60)`; no calories → `duration × RPE × 0.85 × subtypeMult` (RPE already in the base, no double-count). Subtype mult: Technique only 1.00 · Normal class 1.10 · Hard sparring 1.20 · Open mat 1.20 · Competition class 1.30.
- **Run** *(v6 — zone-continuous for imports)*: base = `activeCalories`, else `round(bodyWeightKg × MET × hours)` (METs 8.0–11.0 by subtype). Imported w/ zone data: `base × clamp(subtypeMult × IF × rpeNudge, 0.70, 2.00)` (IF = `zoneIntensityFactor`, rpeNudge ±5% max). Manual: `base × clamp(subtypeMult + intensityLoadAdjustment(rpe), 0.80, 1.60)` (normal-weight RPE: 10 +0.40 … 5 neutral … 1 −0.12). Subtype mult (base, capped **1.40**): Easy/Zone 2 0.90 · Long easy run 1.00 · Tempo 1.10 · Intervals 1.20 · Race/time trial 1.30 · Trail run 1.10 · Hilly run 1.15 · Downhill-heavy run 1.20. **Why:** calories alone rated a zone-5 interval run like an easy jog — zone times carry the effort at full resolution. Subtype still inferred from pace (≤6:30/mi → Race; 6:30–7:30 → Intervals; 7:30–8:30 → Tempo; >8:30 → Easy/Zone 2), distance (≥11 mi → Long easy), elevation (≥150 ft/mi → Hilly), or type (TrailRun → Trail run) — `inferRunSubtypeFromStats` in `src/rpe.ts`.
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
- **Recovery types** *(v7 — Sauna/Cold Plunge raised)*: `[MET, mult]` — Mobility/Recovery [2.5, 1.00] · **Sauna [3.0, 0.85]** · **Cold Plunge [2.0, 0.80]** · **Sauna + Cold Plunge [3.0, 0.90]**. Sauna was previously modelled as near-rest ([1.5, 0.50]), which undersold it badly — a real session holds HR at **100-130 bpm**, cardiovascular strain in the same band as easy Zone-1/2 work. A 20-min sauna went 20 → 68 load; 40 min went 40 → 136. **Rest = 0**.

Legacy subtype names (`Normal Class`, `Zone 2`, `Long Run`, `Maintenance`, `Upper`, `Lower`, `Full Body`, `Top Rope`, `Lead`, `Casual`, etc.) are still recognized by the multiplier switches, so old stored sessions keep calculating.

Rules that still hold: do **not** use raw `RPE × duration` as the final score. Only `date`, `type`, `durationMinutes`, `status` are required.

**Migration:** `migrateLoadScoresIfNeeded()` (in `storage.ts`, run on TodayScreen mount, gated by `Settings.loadModelVersion` vs `CURRENT_LOAD_MODEL_VERSION`) recomputes every existing session's `loadScore` whenever the model version is bumped. **v1** = initial calorie/MET model; **v2** = hiking additive-bonus + expanded run types + lifting RPE; **v3** = hiking energy×structural-premium model; **v4** = Rock Climb RPE adjustment; **v5** = Run + BJJ fold HR-derived RPE into their multiplier; **v6** = imported Run/BJJ use the continuous zone-intensity factor; **v7** = per-activity zone reference + near-neutral RPE for imports + terrain-only run subtypes + higher Sauna/Cold Plunge; **v8** = zone references re-derived against the live intervals.icu payload (BJJ 0.85 → 0.68); **v9** = hiking/structural refinements (**current**).

**HR-driven intensity (imported Run + BJJ) — introduced in v7, still the shape of the current model.** Three pieces in `load.ts`:

1. `zoneIntensityFactor(hrZoneTimes)` — raw time-weighted average of per-zone weights spread 0.55 (Z1) → 1.75 (Zn), clamped [0.55, 1.75]. **This is NOT the multiplier**; it's the raw signal.
2. `hrIntensityMultiplier(type, hrZoneTimes)` = `clamp(1 + (raw − ZONE_REFERENCE[type]), 0.80, 1.30)`. `ZONE_REFERENCE` is **per activity** — **BJJ 0.68**, **Run 0.95** (`src/load.ts`) — because a normal BJJ class is mostly Z1-Z2 drilling/instruction while a run lives in Z2-Z3. Judging BJJ against a running-shaped reference (the v6 bug) made every ordinary class read "easy". A typical session now reads ×1.00 (load = the plain calorie × subtype baseline); hard sessions go to ×1.30, easy ones to ×0.80.
3. `importedRpeNudge(rpe)` — **±2% across RPE 2-9**, 1.08 at RPE 10, 0.92 at RPE 0/1, and exactly 1.00 when RPE is `undefined` (distinct from an explicit 0). RPE at import is *derived from this same HR data*, so giving it real weight double-counts one signal. v6's ±5% still moved a class ~75 pts between RPE 7 and 8; it now moves ~4.

Imported formula: `base × subtypeMult × hrMult × rpeNudge`. **Imported runs use `runTerrainMultiplier` instead of the full `runMultiplier`** — the pace-derived intensity subtypes (Easy/Tempo/Intervals/Race) collapse to 1.00 because HR measures that directly; only Trail 1.10 / Hilly 1.15 / Downhill 1.20 keep a premium (structural cost HR can't see). **Manual entries (no zone data) keep the v5 path** — normal-weight `intensityLoadAdjustment(rpe)` on the full subtype table — so hand-logged sessions stay fully RPE-driven.

Worked example (the calibration case): imported BJJ, 684 kcal, Normal class, 90 min at 40/25/15/8/2 min in Z1-Z5 → **752** (identical to the plain `684 × 1.10` baseline, because that zone profile IS typical). Same session as a technique night → 621; as hard sparring → 912. RPE 7→8 moves it 4 pts; 7→10 moves it 52.

**`hrLoadImpact(input, bw)`** decomposes this into `baselineLoad` / `actualLoad` / `deltaLoad` / `multiplier` / `rpeDeltaLoad` so the UI can *show* the HR contribution rather than assert it — rendered on `HrSummaryCard` ("Effect on load"), the AddSessionScreen load preview, and both info modals. `fitnessRampRate(series)` gives the weekly change in Fitness — 3–7/wk sustainable, **8+ is the classic injury flag** (reads 4 for this athlete). `FITNESS_TARGETS` holds the Fitness level bands (50–80 = serious amateur; this athlete is 52.7) that the web chart shades. `hrZoneRanges(maxHr, n)` gives the bpm band per zone (Z1 starts at 50% of max, even split above) for the HR info modal. When |delta| is under max(5, 2% of baseline) the UI says "typical" rather than "+0 pts".

> ⚠️ **MUST DO when changing any per-activity load formula in `load.ts`: bump `CURRENT_LOAD_MODEL_VERSION` in `storage.ts`.** Otherwise historical sessions keep their old stored `loadScore` and you get a mixed scale across Trends/ACWR. (This was missed when v3 first shipped — sessions only recompute on edit/re-import until the version is bumped. Current value: **9**.) The recompute only changes activities whose formula changed; everything else is idempotent.

> **Note on magnitude:** the v3 hiking model targets ~6–7k for an epic hike (25 mi/4,000 ft), down from ~10k in v2; the 4000 weekly target is unchanged. The energy coefficients aren't fudged — `E_DIST 0.6` ≈ 0.5 kcal/kg/km × ~1.25 trail-terrain and `E_ELEV 0.0095` ≈ 23% climbing efficiency reproduce an independent Pandolf-style estimate (the example hike's watch calories, ~3,185, matched ~3,200). Hiking energy tracks **work** (distance + elevation + mass), not elapsed time — which is why a long/slow hike can show a low kcal/hr yet a correct total, and why duration is excluded from the model.

Zones (unchanged, in `getLoadZone`):
- 0–40% Light · 40–70% Moderate · 70–90% Productive · 90–110% High · 110%+ Overreaching

## Training Readiness (composite 0-100, forward-looking)

Lives in `src/readiness.ts`. Distinct from the wellness score:

|   | Wellness | Readiness |
|---|---|---|
| Time orientation | Today snapshot | Forward-looking (today + recent trend) |
| HRV weight | 0.40 | 0.40 |
| Sleep weight | 0.40 | 0.25 |
| Load weight | 0.20 | 0.20 (Form, not ACWR) |
| Rhythm weight | — | 0.15 |
| Sleep window | Today only | Last 3 nights, slope-aware |
| HRV input | Today's z-score vs 42-day ln(rMSSD) median±SD | Same z-score + 3-day trend kicker in z-space (±5-8 pts) |
| Load input | EWMA ACWR curve (`loadBalanceFromAcwr`) | Same curve, completed sessions only, − yesterday kicker |
| Used by | DailyLogRow ring, full DailyLogScreen breakdown | **TrainingReadinessCard on the Today front page** |

Readiness intentionally over-indexes on recovery signals — the user specifically asked for HRV + sleep to dominate. Returns trend arrows (`↑`/`↓`/`→`) for each component for the card UI.

**Recovery component — statistical (the Whoop/Garmin methodology).** Priority order:
1. **HRV** (`today.hrv > 0`) → z-score against `hrvLnStats` (**42-day** ln(rMSSD) **median** ± SD, SD floored at 0.03 ln-units, ≥5 readings required) via the shared `zToScore` curve (z ≥ +1 → 100 · 0 → 88 · −1 → 62 · −2 → 30 · ≤−3 → 8), plus a 3-day-mean trend kicker in z-space (z₃ > +0.5 → +5 "up"; < −0.5 → −8 "down"). **RHR modifier:** when `rhrStats` exist and today's RHR z > +1, subtract `min(10, (z−1)×8)` — elevated resting HR is independent strain evidence even with good HRV. Fallback below 5 readings: the legacy 14-day-ratio `hrvTrendScore`.
2. else **Resting HR** → z-based via `zToScore(−rhrZ)` (elevated = worse), same trend-kicker pattern; legacy `restingHrScore` fallback below 5 readings.
3. else `null` (component drops out and the remaining weights renormalize).

**Load component + yesterday kicker:** `loadBalanceFromAcwr(adjusted EWMA ratio)` — completed/partial sessions only, so a hard week you merely PLANNED can't lower today's readiness. Then, if yesterday's total load exceeded 1.5× the chronic daily rate, `min(8, (yRatio−1.5)×6)` is subtracted from the composite (`yesterdayKicker` in the breakdown) — a monster day costs readiness the next morning even before HRV/sleep react. `recoveryZ`/`rhrModifier`/`loadAcwr` are exposed for the card's info modal, which explains the z-score methodology with live numbers.

Bands:
- **85+** Primed (green) · **70-84** Ready (blue) · **55-69** Caution (gold) · **40-54** Drained (amber) · **<40** Recover (red)

## Load Form / ACWR (separate from per-session loadScore)

`src/load-form.ts` exposes `calculateLoadForm()` — the **Acute:Chronic Workload Ratio**, now computed with **EWMA** (Williams et al.: exponentially-weighted ACWR catches spikes faster than rolling sums and is uncoupled by construction). A derived aggregate over per-session `loadScore`; it defines no per-session formula.

- **EWMA walk:** daily completed-load totals stepped with `λ_acute = 2/(7+1)` and `λ_chronic = 2/(28+1)` from the oldest session (capped 120 days) **through yesterday**; today steps in only once it actually has load — otherwise a quiet morning would decay the acute rate ~25% intraday and dip the ratio before the day's training. `ratio = acuteRate/chronicRate`.
- `acuteEwma`/`chronicEwma` = the rates × 7 (weekly equivalents, what the cards/charts display). `acuteLoad`/`chronicLoad` (the old rolling 7d sum and 28d/4) remain exposed for continuity.
- **Adaptive optimal weekly band (Garmin-style):** `optimalWeekLow/High = chronicRate × 7 × [0.8, 1.3]` — the weekly load your fitness is adapted to. Rendered on the AcwrCard as a progress bar (pass `weekLoad`); it moves with chronic fitness, unlike the fixed 4,000 target (which stays as the user's own goal).
- **Recovery-adjusted bump (unchanged):** low HRV/short sleep inflate acute by up to +15% → `adjustedRatio` (band/verdict use it).
- Bands: `< 0.8` Fresh · `0.8-1.3` Optimal · `1.3-1.5` High · `1.5-2.0` Overreaching · `> 2.0` Spike — shown on a color-banded gauge with a ratio marker.

Shown on Today (rolling card) and WeekScreen (as-of-week-end + rolling). Past weeks show the ratio as of that week's end date.

## Calibration against real Garmin data (2026-07-24 CSVs, 2026-07-25 live API)

> **2026-07-25 — the live intervals.icu payload landed** (`scripts/dump-icu.mjs`, output gitignored in `icu-dump/`). It overturned two assumptions, so load model went to **v8**:
> - **`icu_hr_zone_times` has SEVEN zones, not five.** Everything fitted against an assumed 5-zone array was on the wrong scale.
> - **Measured BJJ raw intensity factor is 0.682** (n=7, range 0.617–0.726), with **61–84% of every class in Z1** — that's the sport, not an easy session. The old 0.85 reference had every class scoring ~17% below its own calorie baseline. `ZONE_REFERENCE`: BJJ **0.85 → 0.68**, Run **0.95 → 1.05** (Run kept below its measured 1.14 mean because both sampled runs were hard; 1.05 is the steady-Z3 anchor that keeps the easy/hard split meaningful).
> - **`estimateRpeForBjj` rescaled** to BJJ's real ~30% working-time norm (was scaling against 60%) plus a duration term. Real classes now read RPE **7**, matching the athlete's own report, instead of 4–5.
> - **External validation: app load correlates 0.918 with intervals.icu's own `icu_training_load`** across the same sessions. The hike is the deliberate outlier (ratio 35 vs ~9–12) because intervals.icu scores HR only and the hike was 99% Z1 — the structural premium is exactly the cost it ignores.
> - **`bodyBattery` is NOT in the wellness payload** under any name (verified key list: id, ctl, atl, rampRate, ctlLoad, atlLoad, sportInfo, updated, restingHR, hrv, sleepSecs, sleepScore, sleepQuality, steps, tempWeight, tempRestingHR). `vo2max`/`spO2` key names ARE correct but come back null for this athlete. Don't go hunting again.
> - **Garmin reports MMA with `type: "Walk"`** — the name-first mapping in `activity-map.ts` is what saves it. Don't "simplify" that to type-first.
> - Unused but available for future work: per-activity `icu_training_load` / `trimp` / `icu_intensity`, and daily `ctl`/`atl` (intervals.icu's own fitness/fatigue model).

## Calibration against real Garmin data (2026-07-24)

Four weeks of the owner's actual Garmin export (HRV Status, Sleep, Activities) plus screenshots of the live app were run through the real modules. **Keep these findings in mind before "improving" any of the constants they set** — each one is a measurement, not a guess.

- **HRV baseline window 30 → 60 → 42 days, and mean → MEDIAN** (`BASELINE_WINDOW_DAYS` in `hrv.ts`; median added 2026-08-02). The owner had a genuine multi-week HRV suppression in early July (7-day average fell 76 → 60 ms). Over that stretch the 30-day mean slid 68.2 → 63.8 ms — the baseline chased the dip, so a 56 ms reading scoring 51 early on scored 60 a few days later purely because "normal" had moved. Garmin anchors its own HRV status on ~90 days for this reason. 60 then over-corrected: on 2026-08-01 an HRV of 70 ms — bottom of Garmin's own 69-91 band, after four days of decline — scored z = −0.35 ("normal") because July's suppression was still inside the window dragging the mean down. **42 days + a median centre** satisfies both failure modes: long enough that a bad fortnight can't redefine normal, robust enough that it isn't dragged by one. Windows still fall back to whatever history exists.
- **Sleep need is now a Setting** (`Settings.sleepNeedHours`, default 8). At a fixed 8 h this athlete (28 nights averaging **6.7 h**) sat at 9.3–10 h debt — its own cap — every single day. A metric that never moves says nothing. At a 7 h need the same fortnight reads 0.8–3.3 h. The cap now scales with need (`need × 1.75`) instead of a flat 10.
- ⚠️ **Body battery: the −15 `MORNING_CHARGE_OFFSET` was WRONG and is now 0** (corrected 2026-08-02). It was fitted against the sleep export's `Body Battery` column on the assumption that column was the value at wake. **It is the OVERNIGHT CHARGE.** Verified against Garmin's own Body Battery screens: `High − Low` reproduces that column within 1 point on 12 of 20 days (Aug 1 — High 59, Low 7, column 52). The correct target for the model's `morning` is the daily **High**; grid-searched over 20 days, **offset 0 gives MAE 6.0** where the old 15 gave **MAE 13.4 with a −13.3 bias**. The earlier "r = 0.955" was a correlation against the wrong quantity. **Garmin's own daily low is 5 on 13 of 20 days**, so bottoming out is normal — the divisor must never be chosen to keep the number off the floor. **Drain refit, 2026-08-02** (the second half of the calibration, done later than the charge fix): the daily High → Low trajectories ARE the intraday ground truth, and against them the model drained 56/day versus Garmin's 72 — a **−16.6 bias**, −29.7 on days with no recorded training. `BASE_DRAIN_PER_H` **2.0 → 3.0** cuts that to MAE 10.1 / bias −0.6, leaves training days essentially unbiased (+1.7), and still floors less often than Garmin (6 of 20 vs its 17 of 20). `LOAD_DRAIN_DIVISOR` **stays 25 deliberately**: an unconstrained joint fit wants 59, because Garmin's engine barely separates a hard session from a rest day, and adopting it would price a 900-pt BJJ session at 15 points instead of 36 — discarding the app's whole advantage on sessions Garmin never saw. The residual −13.7 on rest days is accepted knowingly (no steps/stress term exists here); closing it by raising the baseline to the 3.85 pts/h the zero-load days imply would over-drain training days by +16 and floor 15 of 20 — six distinct values in three weeks, the plateau failure again. Side effect confirming the diagnosis: `overnightCharge` went from −14.7 bias against the sleep column to **0.1**. `DailyLog.bodyBattery` carries Garmin's real value if intervals.icu ever supplies it (it does not today — see the sync section), and `bodyBattery()` prefers it (`BodyBattery.measured` says which).
- **Run subtype reads HR before pace** (`inferRunSubtypeFromStats`). The owner's real 3.23 mi / 29:20 run classified as "Easy / Zone 2" on the pace table while running at **168 bpm — 88% of max**, i.e. threshold work. Pace describes the ground, not the athlete. HR now decides intensity (≥90% race · ≥85% intervals · ≥78% tempo); distance ≥11 mi and ≥150 ft/mi still win, since HR can't see a hill.
- **Load vs Garmin Aerobic TE correlates ≈ 0 — and that is correct.** TE is a saturating 0–5 *intensity* scale: a 29-minute hard run and a 2-hour BJJ class both score ~3.5–3.8. Load measures total stress, so a 2:15 BJJ session outscoring a 29-minute run is the intended behaviour. **Do not "fix" load to track TE.** (Related: Garmin rated the 25.6 mi / 4,249 ft hike TE **2.1** — low, because average HR was 103. The hiking model's structural premium is what accounts for a cost TE deliberately ignores.)
- **ACWR is near-useless for this athlete.** Real weeks read 0.88 / 1.19 / 1.23 adjusted — "Optimal" every time. That isn't a bug; it's what ACWR does when weekly volume is consistent, which is what a disciplined athlete's volume looks like. It's why the training-balance card below exists.

## Fitness / Fatigue / Form (`src/fitness.ts`)

The Banister impulse-response model, the same one intervals.icu draws: **Fitness (CTL)** = 42-day EWMA of daily load, **Fatigue (ATL)** = 7-day EWMA, **Form (TSB)** = the difference.

**Do not conflate this with `load-form.ts`.** Both are EWMAs of daily load, but ACWR is a *ratio* over 7/28 days asking "is my volume jumping?", while this is a *difference* over 7/42 days asking "am I fresh?". An athlete can sit at a perfect ACWR while deeply negative on Form — precisely the state you don't want on competition day. Two modules on purpose.

**Why the app computes this rather than just reading intervals.icu's:** intervals.icu only sees what Garmin records. This athlete's lifting is never HR-tracked and the strap isn't always worn — **122 of 133 logged sessions are manual**. Over Jul 16-19 2026 they lifted, did sauna + cold plunge, and did a BJJ + rock-climbing day worth **1,053 load points**; intervals.icu recorded **zero** for all four days and drew a rest block. Measured against the real export, the app reads **Fitness 42.5 where intervals.icu says 20.7** — roughly double, because it counts the training intervals.icu cannot see. ⚠️ **That gap is the feature. Do not "fix" it.**

- **`LOAD_POINTS_PER_TSS = 10`** is the one estimated number — app load points run ~10× the TSS-style units Friel's zones assume. Derived from `icu_training_load` on the nine HR-tracked sessions in the 2026-07-25 dump (ratios 9.6–12.0, mean ~10.5); the 25-mile hike is excluded at 35.2 because its structural premium is deliberately a cost HR-only scoring ignores. Tune it in one line.
- **Friel TSB zones**: `> +25` Transition · `+5..+25` Fresh · `−10..+5` Grey Zone · `−30..−10` **Optimal** · `< −30` High Risk. Note the counter-intuitive part: *Optimal is negative* — absorbing more than you've recovered from is where fitness is built. Positive Form is for competing.
- `calculateFitnessSeries()` walks the whole history in **ONE pass** and returns the series; callers slice a window. Do not call it per displayed day — `Trends.tsx` already calls `calculateLoadForm` once per week (each re-walking history) and that quadratic pattern shouldn't spread.
- ⚠️ **NOT web-only** — that banner was true for about a week and is now dangerously wrong. `Form` is the **20% fatigue term of readiness v2** (`src/readiness.ts` → `formToScore`), and the series is rendered on the phone Trends screen (fitness/fatigue + Form with Friel bands), read by `TodayScreen` for Today's Read, and fed to the daily-insight prompt. `web/src/components/FitnessChart.tsx` is one consumer among five. Changing the scale here moves the headline readiness score.
- ⚠️ Plotted values are **CLAMPED into the axis domain**. Do not use recharts' `allowDataOverflow` here: with a fixed domain it draws out-of-range points *outside the plot rectangle*, and the line visibly escapes the card. The clamped series carries a `clipped` flag so the caption can say outliers were pinned.
- ⚠️ Week-end lookups **clamp to the last covered day**. The current week ends in the FUTURE, so a naive lookup returns null and the chart loses its newest point at every range.
- The chart's axes scale to the **95th percentile, not the max** — one 25-mile hike spikes fatigue past 150 and form past −115, which would squash ten months of ordinary training into a sliver and shrink the ±30 zone bands to nothing. The rare extreme clips off the top by design.

## Training readiness v2 (2026-08-02) — READ THIS BEFORE TOUCHING THE SCORE

Rebuilt because three of the app's metrics were **structurally incapable of varying**, which is the recurring failure mode in this codebase:

| Metric | Old behaviour over 21 real days | Why |
|---|---|---|
| ACWR band | inside the 0.80–1.30 plateau on **16/21 days** | plateau is 50 points wide |
| Readiness Load Rating | exactly **100 on 16/21 days**, 3 distinct values all month | `loadBalanceFromAcwr` returns a flat 100 across that whole band |
| Training balance | 6-on/1-off scores 2.45 **whatever the loads** | see the balance section |

> **DESIGN RULE: before adding a metric, check whether it moves across this athlete's normal week. If it can't, it doesn't belong on the screen.**

> **SECOND DESIGN RULE, learned the hard way on 2026-08-02: a spec section marked done is not evidence it was built.** Re-reading the spec line by line against the code found **six** items that had been committed as complete and were not: the sleep-debt penalty (specced, never written), the body-battery drain refit (skipped while the charge fix shipped), the last-night sleep weighting (built as a 3-night mean instead), the Form zone bands and `LineChart`'s negative axis (12 of 26 plotted points were rendering *outside* the chart), the daily insight's routine/state context (helpers imported, never called, while the prompt told the model to reason about those very numbers), and the web readiness card's stale "% of wk" subtitle. Five were visible by reading; the sixth only by rendering the real export in a browser. `noUnusedLocals` is now on in both tsconfigs specifically to make the dead-import variety a build error.

Weights are now **Recovery 40 · Sleep 25 · Fatigue 20 · Rhythm 15**, all continuous:

- **Recovery** — HRV z-score vs the 42-day median baseline, plus `hrvSlopeZ()`: an OLS slope of ln(HRV) over 5 days in SD/day. **This is the term that was missing.** A z-score is a snapshot; on 2026-08-01 HRV had fallen 84 → 70 over four days and still scored z = −0.35. The old 3-day-mean kicker couldn't catch it because the mean of a falling series sits near its middle. RHR modifier unchanged (it fired correctly at z +1.72).
- **Sleep** — unchanged 3-night logic.
- **Fatigue** — **`formToScore(Form)` from `fitness.ts`, NOT `loadBalanceFromAcwr`.** Form is a difference, so it cannot plateau. Measured over the same 21 days it takes **19 distinct values and hits 100 once** (was 3 values, 100 sixteen times). `loadBalanceFromAcwr` still exists and is still used by **wellness** — do not delete it.
- **Rhythm** — `consecutiveTrainingDays()`, using the same active-recovery rule as the balance card so a sauna breaks the streak. Full credit ≤2 days, floor by 8+.

⚠️ **The sign convention on Form differs between two screens, deliberately.** The fitness chart labels −10 to −30 **"Optimal"** because that is where adaptation happens; readiness treats the same value as **less capacity today**. Both are correct — they ask different questions. This is the single most confusable thing in the app and both info modals say so.

Today reads **74** (was 80). Spread across 21 days widened to **61–95**. It does **not** reproduce Garmin's 44 — different model, different inputs — and no claim is made that it should.

## Charts — bars or lines?

Settled 2026-08-02 after an on-device pass. **Lines** for continuous quantities read as a
trend: weekly load, workout minutes, miles run, acute/chronic, fitness/fatigue, form,
monotony, and the per-day miles/BJJ-load charts on This Week. Lines get an area fill when
the series is a *base* something else sits on (fitness) or when an empty period should read
as a dip rather than missing data (miles, per-day BJJ).

**Bars** for discrete counts and within-period comparisons: sessions per week (four sessions
is not 4.0), load by day, per-activity counts.

A **derived** series never looks like a measured one — the ACWR ratio rides the right axis
as a thin dashed line with no dots, because it is the other two divided by each other.

---

## Today's Read (`src/messages.ts`)

The sentence under the readiness ring. **Ranked candidates, not a branch tree**:
13 generators, each returning a candidate with a severity or staying silent; the
highest severity wins. Adding an observation means adding a generator.

Rule-based and instant — deliberately NOT an API call. `DailyInsightCard` is the
LLM path (one cached call per day). They answer different questions: Today's
Read says *what is true right now*, the insight card says *what to do tomorrow*.

| Candidate | Fires when | Severity |
|---|---|---|
| `hrv-falling` | `hrvSlope ≤ −0.15` SD/day | 60 + 100×abs(slope), cap 95 |
| `deep-fatigue` | Form < −30 | 85 |
| `load-spike` | `adjustedRatio` > 1.5 | 80 |
| `competition` | taper / race week | 70 |
| `short-night` | last night < need − 1.5 h **and > 0** | 55–75 |
| `battery-floor` | ended < 15 on 3 of the last 4 days | 55 |
| `rhr-elevated` | `rhrModifier ≥ 5` | 50 + modifier |
| `no-contrast` | monotony index ≥ 1.0 with ≥ 6 training days | 50 |
| `sleep-debt` | debt ≥ 3 h | 45 + 6×(h−3) |
| `grinding` | ≥ 6 consecutive training days | 40 + 8×(days−6) |
| `ready-to-push` | readiness ≥ 85, Form > −10, ≤ 3 days on | 35 |
| `routine-cue` | a weekday trained ≥ 70% of weeks, nothing logged, after 18:00 | 25 |
| `volume-*` | always (fallback) | 10–12 |

`volume-*` is the ENTIRE old generator, demoted to what it was: what to say when
there is nothing more interesting to say. Over a 90-day replay it answers 5 days
out of 90; it used to answer all of them.

**`scripts/todays-read.test.ts` replays 90 days and enforces**: ≥ 8 distinct
candidates fire, none above 40% of days, the fallback under 50%, every sentence
≤ 120 chars, no sentence with two em-dashes, no zero-hour sleep claims, and no
candidate that is the only possible answer. Current: 10 distinct, top candidate
32%, longest sentence 95 chars.

Both clients call the SAME generator — `web/src/components/ReadinessCard.tsx`
assembles the same `ReadContext` from the synced store. The old
`generateSmartMessage` is gone; the web calling it while the phone had moved on
meant the two showed different headlines for the same day, which is exactly what
sharing the pure core is supposed to prevent.

---

## Weekly planning templates (`src/weekly-template.ts`)

A saved seven-day routine stamped onto a week as **Planned** sessions. Storage key
`training_weekly_templates`, capped at **5** — enforced in `saveWeeklyTemplates`, not
just the UI, because sync and import can both introduce templates the screen never saw.
`weeklyTemplates` is part of `exportAllAsJson` / `importAllFromJson` / `SyncCollections`
/ the web `AppStore`, so it round-trips through cloud sync like every other collection.

Two decisions worth not undoing:

- **Slots are Monday-first ALWAYS** (`days[0]` = Monday), independent of `weekStartsOn`.
  A template describes a ROUTINE, not a calendar; if slots followed the setting, flipping
  it would silently rotate every saved template by a day. `applyTemplateToWeek` maps slot
  index → date, so a Sunday-start week still puts the Monday slot on Monday.
- **Applying is additive and never destructive.** It only adds Planned sessions, skips a
  day that already holds that activity in any state except `Skipped`/`Moved`, and skips
  days already past. Re-applying the same template is therefore a no-op, not a duplicate
  factory.

`targetWeek` implements the Wednesday cutoff **as its intent, not its letter**: the first
three days of YOUR week target that week, after that the next one. Read literally,
"Thu–Sun → next week" breaks for a Sunday-start user — on Sunday it would skip the week
that just began. The generalisation reduces to exactly Mon–Wed for Monday-start weeks and
Sun–Tue for Sunday-start ones. The header still names the week (`weekOffsetLabel`) and the
stepper still overrides it, because a wrong default must never be expensive.

---

## Training balance — Foster monotony & strain (`src/training-plan.ts`)

Answers the question ACWR structurally cannot: **does your week have any easy days in it?** Training 500 points daily for seven days and training 1,750 twice with five days off are the same weekly total and the same ACWR — but only one contains recovery. Foster's work ties illness and stagnation to monotony and strain rather than to volume.

- `monotony = meanDailyLoad / sdDailyLoad` over a 7-day window (zero-load days **counted**, not skipped). `strain = totalLoad × monotony`.
- ⚠️ **Raw monotony is banded on a RATIO, not an absolute threshold** (rebased 2026-08-02). A perfectly flat week of `n` training days scores exactly **√(n/(7−n))** — it falls out with no reference to load at all, which proves raw monotony measures training FREQUENCY rather than variety: 4 days → 1.15 · 5 → 1.58 · **6 → 2.45** · 7 → ∞. Foster's fixed 2.0 therefore condemns any 6-day athlete on sight. `monotonyIndex = monotony / expectedFlatMonotony(trainingDays)` is what the bands read: **≥1.00** Monotonous · **0.90–1.00** Repetitive · **0.70–0.90** Balanced · **<0.70** Highly varied. Seven training days is never better than Repetitive regardless of spread — that's a rest problem, not a variety problem.
- **Low days count as active recovery**, not training: anything ≤ 25% of the window mean (`ACTIVE_RECOVERY_FRACTION`). A 106-point sauna was previously cancelling a rest day the athlete genuinely took, because the test was `load <= 0`. `trainingDays` / `activeRecoveryDays` / `restDays` are all reported, and the card shows the training-day count — monotony is uninterpretable without it.
- Bands are on the **index**, not raw monotony: `≥ 1.00` Monotonous · `≥ 0.90` Repetitive · `≥ 0.70` **Balanced** (best adaptation) · else Highly varied. Seven training days is never better than Repetitive regardless of spread. Each band carries one actionable line written for a six-day athlete ("make one day genuinely easy", not "take a rest day").
- SD of exactly 0 (identical every day) would be infinitely monotonous — capped at 5 so it stays displayable.
- Rendered by `MonotonyCard` on Today (under the ACWR card) and `TrainingBalanceCard` on the web dashboard. Deliberately a **separate** card from ACWR: that asks "is your volume jumping?", this asks "is it all the same?".
- Trends carries **Training monotony** as a line with the **1.0** index threshold marked. There is **no strain chart** — strain was specced and never built; do not cite it as existing.

## Competition phasing (`src/training-plan.ts` + `CompetitionCard`)

Set `Settings.competitionDate` (+ optional `competitionName`) and Today gains a countdown and a phase, counted back from race day: **Base** (12+ wks) → **Build** (7–12) → **Peak** (3–7) → **Taper** (1–3) → **Race week** → race day. Each phase carries a `loadMultiplier` applied to the athlete's **chronic weekly rate** (`LoadForm.chronicEwma`), not to the fixed target — so the suggested weekly load moves with the fitness they've actually built. The taper multipliers drop volume while the copy insists intensity is preserved; that asymmetry is the point, and cutting both is the classic way athletes turn up flat. Hidden entirely when no date is set.

## Competition retrospective (`competitionRetrospective` in `training-plan.ts`)

Once `Settings.competitionDate` is in the past, the Today card stops counting down and becomes a block report: total and peak week load, **taper ratio** (final two weeks ÷ the rest — under ~0.75 is a real taper, over 0.9 means volume never actually came down), race-week readiness vs the block average, and a one-line verdict. Readiness is passed IN as a callback rather than imported, so `training-plan.ts` stays clear of the readiness dependency chain.

## Morning readiness reminder (`src/notifications.ts`)

⚠️ **`expo-notifications` is the app's only native module again** — it needs an EAS rebuild before it works on-device, and scheduled local notifications are unsupported in Expo Go on Android entirely.

> 🔥 **NEVER import `expo-notifications` at module scope.** Doing so initialises native bindings (including `ExpoPushTokenManager`, which this app never uses) while the bundle is still loading. On any build without the native code the import throws and takes the **whole app** down at startup — `Cannot find native module ExpoPushTokenManager`, before a single screen renders. Wrapping the *call sites* in try/catch does nothing, because the failure is at import time. This shipped broken once; `src/notifications.ts` now `require()`s it lazily inside a try/catch and caches the result (`undefined` = untried, `null` = unavailable), so every export returns false on a build without it. `notificationsAvailable()` drives the Settings copy so the toggle says why it's inert rather than silently failing. Verified by stubbing the require to throw the real device error.

It is deliberately a **prompt, not a report**. A scheduled local notification carries a fixed payload set at schedule time; readiness depends on overnight HRV that intervals.icu publishes minutes before the alarm, and nothing of ours is running then to fetch it. Putting a real score in the text would need a background-fetch task (plus a foreground service or push on Android). So it says "the overnight data has synced, go look" and opens the app, which computes live. Gated by `Settings.morningReadinessReminder` + `morningReminderHour`; rescheduled on every Settings save (cancel-then-create, so the time can change without stacking duplicates).

## Health Snapshot — sleep debt + modeled body battery (`src/health.ts`)

A **pure** module (in the `check-pure-core` PURE list) feeding `HealthSnapshotCard` on Today, slotted between `DailyLogRow` and `AcwrCard`.

**`sleepDebt(logs, date)`** — Whoop-style rolling debt over the **last 7 logged nights**: each night adds `max(0, SLEEP_NEED_H − slept)`; a long night **repays at most 1 h**; the running total is floored at 0 each step and the result clamped to **0 – (need × 1.75) h** (1 decimal — 12.25 h at an 8 h need, 12.25 → scales with the setting). The need is a parameter (`DEFAULT_SLEEP_NEED_H = 8`, `SLEEP_NEED_H` kept as a back-compat alias) fed from `settings.sleepNeedHours`. **Readiness consumes this too**: `calculateReadiness(..., sleepNeedHours)` takes 1.25 points off the SLEEP component per hour of debt beyond 2 h, capped at −10, and reports it as `sleepDebtPenalty`/`sleepDebtHours`. Pass `settings.sleepNeedHours` at every call site — the parameter is trailing and optional, so an omission silently reverts that screen to an 8 h need and disagrees with the rest of the app. Returns `nightsLogged` so the UI can say how much data backs the number. Display bands: green ≤ 1 h · amber ≤ 4 h · red > 4 h.

**`bodyBattery(logs, sessions, date, now?)`** — deterministic, recomputed on render (no background process, **no intraday HR source — the app has none**):

```
morning = clamp(0.60 × sleepComponent + 0.40 × recoveryComponent, 5, 100)
value   = clamp(morning − 3.0/h awake − Σ(today's completed loadScore / 25), 0, 100)
```

- `sleepComponent` = `sleepComponentScore(hours, quality)` from `wellness.ts`, **fallback 60** when unlogged.
- `recoveryComponent` = `zToScore(hrvZ)` → else `zToScore(−rhrZ)` → **fallback 65** (same z-machinery as readiness/wellness, so all three agree).
- `BASE_DRAIN_PER_H = 3.0` (raised from 2.0 — see the drain refit above), `LOAD_DRAIN_DIVISOR = 25` (a 700-pt run ≈ −28), `ASSUMED_WAKE_HOUR = 6.5` (06:30 — there's no wake-time data), `MAX_AWAKE_H = 18`. **Past dates are treated as fully elapsed (16 h awake)** so historical values are stable; `now` is injectable for tests.
- `batteryBand()`: **≥70** Charged `#39FF6A` · **40–69** Steady `#2FE6FF` · **20–39** Low `#FF9A2E` · **<20** Depleted `#FF2D6B`.

The card's info copy states plainly that the battery is **modeled, not measured** — keep that honesty if you touch the copy. Card layout: battery ring + band chip, a **fixed 2×3 grid** (RHR w/ 30-day-delta arrow · kcal burned · steps · VO2max (latest ≤ 60 d, "est.") · SpO2 (amber < 95, red < 90) · sleep debt) that renders `—` for missing data and **never reflows**, plus a morning→now drain bar captioned `Started 84 · training −22 · awake −18`.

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

- **HRV score** — today's reading as a **z-score against the user's own 42-day ln(rMSSD) median ± SD** (`hrvLnStats` + `zToScore` in `hrv.ts`: at your mean ≈ 88, −1 SD ≈ 62, −2 SD ≈ 30) — a dip is judged against YOUR variability, not a fixed percentage. Fallback chain below 5 readings: 14-day-mean ratio → coarse raw mapping.
- **Sleep score** — 60% hours + 40% quality (0-100). Hours score is **100 only in the 8–9h ideal window**; 7→8h ramps 85→100; **under 7h is penalized** (7→85, 6→63, 5→41…); over 9h mildly penalized.
- **Load balance** — derived from the **ACWR** (acute:chronic ratio from `load-form.ts`), not % of target. Optimal 0.8–1.3 → 100; fresh (<0.8) → 75–100; high/overreach/spike penalized progressively. **Returns null when there's no chronic baseline yet** (component drops out → wellness uses HRV + sleep only). Uses the recovery-adjusted ratio when present. (`rollingHrvBaseline` lives in its own `src/hrv.ts` module so `wellness.ts` and `load-form.ts` can both use it without an import cycle.)

**No recovery data → no score.** `calculateWellness` returns `score: null` when there's **no HRV AND no sleep** logged (even if load exists). It deliberately does NOT fall back to a load-only score — on planned future days that read as a misleadingly high ~98. `WellnessRing` renders a muted "—" for null; the Calendar skips the tint; Trends/insights exclude the day. `WellnessBreakdown.score` is therefore `number | null` — guard it in any new consumer.

Color bands come from `wellnessBand()` — **neon palette** — used by the Wellness Ring, Calendar date tint, and the DailyLogScreen breakdown:
- **85+** Primed `#39FF6A` · **70-84** Ready `#2FE6FF` · **55-69** Steady `#FFE93D` · **40-54** Drained `#FF9A2E` · **<40** Recover `#FF2D6B`

## intervals.icu sync pipeline (the app's sole automatic source — activities + wellness)

**Why it exists:** Strava paywalled Standard-tier API access ($11.99/mo, June 2026), killing the old activity import (`403 Application Inactive`). intervals.icu — free, donation-funded, an official Garmin Connect partner — replaced it entirely: Garmin → intervals.icu (automatic OAuth sync, ~5 min after watch sync) → app pulls its open personal API. It also fixes the HRV gap Health Connect had: Garmin rarely wrote HRV there, but intervals.icu carries the same overnight rMSSD. Strava and Health Connect sync have both been removed from the codebase — intervals.icu is now the only automatic source, and it is treated as **ground truth**: HRV, resting HR, sleep hours, and sleep quality are all unconditionally overwritten with the intervals.icu value whenever intervals.icu has one for that day (the CSV importer and manual entry remain fallbacks for days intervals.icu never covers).

Lives in `src/api/intervals-icu.ts` (fetch client, no SDK — same rule as Anthropic/USDA), `src/api/intervals-icu-sync.ts` (the runner), and `src/api/activity-map.ts` (the shared label-mapping helpers, `mapActivityTypeString`/`defaultIntensityForType`/`parseLocalDate`/`parseLocalTime` — relocated out of the deleted `strava-sync.ts`). Triggered from `TodayScreen.load()` on every focus + a "Sync now" button in Settings (which persists the fields first). 60s module-level debounce; `force=true` bypasses.

**Auth/setup:** HTTP Basic, username literal `API_KEY`, password = key from intervals.icu → Settings → Developer; athlete id `0` = "owner of this key", so the key is the only credential. User one-time setup: intervals.icu account → connect Garmin (Settings → Connections) → generate key → paste into app Settings. `Settings.intervalsIcuApiKey` is **stripped from exports** like every other key; `intervalsIcuEnabled` gates all runs.

- **Activities → Sessions** (`syncIntervalsIcu` part 1): `GET /api/v1/athlete/0/activities?oldest&newest` (dates `YYYY-MM-DD`). **Full-history backfill**: on a user's very first sync, or once for anyone who already had at least one sync before this update (one-shot `Settings.intervalsIcuBackfilledFull` flag), `oldest` is pinned to `EPOCH_DATE = '2010-01-01'` so all historical intervals.icu activities/wellness get pulled in; after that backfill completes the flag is set and normal syncs use the rolling `REFRESH_WINDOW_DAYS = 45` re-scan window (HWM in `training_intervals_icu_sync_state`). Mapping is name-checked first via `mapActivityTypeString(type, name)`: BJJ from "Mixed Martial Arts"/MMA/jiu-jitsu/grappling in the name (checked *before* the generic type-string fallback, since Garmin often reports the type as plain "Workout"), Run from "running" in the name, Hiking from "hike" in the name, Rock Climb from "rock climbing"/"climbing"/"bouldering" in the name, plus sauna/cold-plunge/mobility regexes; the type fallback accepts both short Strava codes ("Run") and spelled-out forms ("Running"/"Trail Running"). **RPE is HR-derived**: `estimateRpeForBjj` for BJJ (working-time model — Z2+ only, see `rpe.ts`), `estimateRpeFromZones(icu_hr_zone_times)` for everything else (time-in-zone captures zone-5 bursts an average-HR estimate misses), then `estimateRpe` from avg/max HR, then a type default. As of load v7 this RPE is effectively a LABEL: it moves an imported session's load by ≤2% except at the 1/10 extremes. Run subtype via `inferRunSubtypeFromStats`→`inferRunSubtype`, hiking `classifyHikingDifficulty(elevFt, miles)`, `calculateLoadScore` at import. Notes prefix `intervals.icu: <name>`.
  - **REPLACE-ON-SYNC dedup** (not skip-on-dup): every imported session carries a stable `externalId` (`intervals.icu:<activityId>`), a `source: 'intervals.icu'`, and an `importSig` snapshot (content signature via `importSignature()` — excludes id/timestamps/loadScore). Per incoming activity: (1) **prior import of the same activity** (externalId match) — if the user edited it (recomputed `importSignature` ≠ stored `importSig`) it's left untouched; if unmodified it's only re-written when intervals.icu's own data changed. (2) Else a **similar existing session** (same date + type) that is a manual entry, a **Planned** session, or a Strava/legacy import → `replaceSession()` overwrites it in place (preserving id + createdAt) — so a planned run logged for projected load *becomes* the real Garmin run once it syncs. (3) Else added new. Permanently-deleted activities (`getIgnoredFingerprints`) are never re-imported. The `console.warn` line reports new/replaced/refreshed/protected/unchanged/deleted-skip/unmapped counts + the type/name of any unmapped activity (debug a mislabeled one from the Metro log). One-time effect of shipping this: legacy imports (no externalId) get upgraded/refreshed once, applying HR data + load v6. **Signature-format growth is tolerated**: `importSignature` fields are only ever APPENDED, and the modified-check accepts an old-format stored sig when it's a prefix of the recomputed one — so extending the signature triggers a one-time refresh of unmodified imports (back-filling new fields like `avgHr`/`maxHr`/`hrZoneTimes`) without ever clobbering user-edited ones.
  - **HR back-fill onto PROTECTED imports** (`hrBackfillPatch`): a user-edited import is otherwise frozen forever, which meant any run the user ever touched stayed permanently HR-less and kept scoring on the manual RPE path. `avgHr`/`maxHr`/`hrZoneTimes` are read-only measurements the user cannot have edited, so they're patched onto protected sessions anyway (via `updateSession`, which re-derives `loadScore`); every user-editable field is still left exactly as edited. Returns null when nothing differs, so it doesn't churn `updatedAt` on every sync. Counted separately as `hr-backfilled` in the sync log.
  - **Throttle:** automatic (app-focus) syncs run at most once per `AUTO_SYNC_INTERVAL_MS = 15 min` (persisted `lastAutoSyncAt` in the sync state, so an app restart doesn't immediately re-sync); a manual "Sync now" passes `force=true` and bypasses it. A plain-deleted (not *permanently* deleted) activity still re-imports on the next sync by design — that's not an extra API call.
- **Wellness → DailyLogs** (part 2): `GET /athlete/0/wellness` over a `WELLNESS_WINDOW_DAYS = 14` window each sync (HRV/sleep can land late), or the same full-history window during a backfill. **All EIGHT fields are ground truth — always overwritten** when intervals.icu has a value: `hrv` (rMSSD ms), `restingHr` (from `restingHR`), `sleepHours` (`sleepSecs`/3600), `sleepQuality` (from `sleepScore`, Garmin 0-100 — NOT the 1-4 subjective `sleepQuality` field), `vo2max`, `spo2` (from `spO2`, clamped 50-100), `steps`, `bodyBattery` (0-100; preferred over the modeled value in `health.ts`). A field is only skipped when intervals.icu itself lacks it for that day — an existing manually-entered value is never preserved over an incoming one. A no-op guard skips the write when nothing changed. Goes through `upsertDailyLog` (merges; notes safe). Wellness failure is caught separately — it can't fail the activity import. ⚠️ The `vo2max`/`spO2`/`steps`/`bodyBattery` field names were written from the API docs, not a live payload — if one never populates, check the raw wellness JSON for the actual key.

## Web app + cloud sync (fully shipped)

**Status: Phase 1 (web viewer) shipped 2026-07-02; owner-directed UI redesign shipped 2026-07-03; Phase 2 (worker + phone push + web pull) shipped 2026-07-12; Phase 3 (web write-back) shipped 2026-07-13.** All spec'd phases are shipped — nothing left to implement without new owner-directed scope. The worker (`worker/`) has been verified locally only — the human deploy steps (`wrangler kv namespace create` → `wrangler secret put` → `wrangler deploy`) live in README §3 and must run before real sync (and web write-back) will work. (Executor: update this line if a new phase is scoped.)

The owner **deliberately retired** the "local-first, AsyncStorage only, no backend" rule for this work. Shape (hard constraints listed at the end of this section):

- **`web/`** — Vite + React + TS dashboard (desktop-first, dark theme from `src/theme.ts`). **Shipped (Phase 1 + redesign):** drag-drop/file-picker loader for a phone JSON export (`web/src/data/store.ts` + `StoreContext.tsx`; compact loader chip lives in the header once loaded), 4 views —
  - **Dashboard**: `ReadinessCard` (phone TrainingReadinessCard mirror — ratings `/100` + actual readings + trend arrows + verdict + "TODAY'S READ" smart message/completed-%/load bar, with a ‹ day › stepper) + `WellnessCard` (DailyLogScreen breakdown mirror + logged-values footer, day stepper) + `WeekSection` (full "This Week" tab mirror: ‹ week › navigator + back-to-current, dual-fill load bar, Completed/Planned/Total/Target, 7-day averages, ACWR-at-week-end, activity minutes/miles, meal-prep status, counts by type, completed/planned session lists).
  - **Year**: 12-month wellness heatmap; hovering a day shows a **fixed floating tooltip** (position: fixed — deliberately never reflows the page; owner explicitly complained about layout shift, do not regress); clicking opens `DayPanel`, a fixed right drawer with the day's scores/log/sessions + that week's summary (‹ › steppers, Escape closes); its log grid includes Steps / SpO2 / VO2max.
  - **Trends** (recharts) — Weekly load, **Acute vs chronic load** (EWMA weekly rates, `zelda.rupeeBlue`/`rupeePurple`), **Training readiness** (weekly avg of `calculateReadiness`, 70 dashed threshold), HRV, Sleep duration, Miles per week, **Steps**. The three new charts mirror the phone's by importing the same pure modules — **parity is by construction, not by re-implementation**; keep it that way. **Sessions** table w/ CSV export (unchanged from Phase 1).

  Imports the pure logic **directly from `src/`** via a `@app` Vite alias — no monorepo restructuring; `src/` stays exactly where it is. Pure-module set (RN-free, verified): `types, dates, load, load-form, hrv, wellness, readiness, rpe, csv, theme, messages, merge, defaults, health, num, training-plan, fitness, weekly-template` (**18** — keep this list and the one in `scripts/check-pure-core.mjs` in step) — guarded by `scripts/check-pure-core.mjs`. `theme-vars.ts` publishes `src/theme.ts` colors as `--color-*` CSS custom properties (don't hardcode palette values in web UI). `vite.config.ts` honors a `PORT` env var. Launch via `.claude/launch.json` (`web-dashboard`, autoPort) or `npm run web:dev` at the repo root.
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
- `INSIGHT_MODEL` (`src/api/anthropic.ts`) is **`claude-sonnet-4-6`**. One call per day over a ~1 KB payload. To cut cost further, change it to `claude-haiku-4-5`.
- `generateDailyInsight()` builds a 14-day context PLUS (2026-08-02) the athlete's **derived routine** (`deriveRoutine`/`describeRoutine` in `training-plan.ts` — training days/week, which weekday holds which activity, typical load per type over 6 weeks) and current state (readiness components, HRV slope, Fitness/Fatigue/Form, ACWR, variety index, consecutive days, sleep debt). **The system prompt's core rule is MODIFY tomorrow's usual session, never replace it** — this athlete trains ~6 days a week by choice and ignored advice to rest. Intensity is the lever, not attendance. Sends it with a system prompt describing the athlete's stack, and uses `output_config.format: {type: 'json_schema', ...}` to constrain the response shape.
- The response is `{recommendation, reasoning, focus}` where `focus ∈ recovery|training|rest|maintenance`.
- Cached by **target date** (tomorrow). Calling again without `force: true` returns the cached insight.
- `DailyInsightCard` on Today shows the cached insight; refresh button calls `generateDailyInsight({force: true})`.

If the user hasn't entered an API key, the card shows a "Set API key" CTA that navigates to Goals.

## Nutrition / calorie tracking (MyFitnessPal-lite)

A lightweight food/calorie tracker layered onto the training app. Calories *consumed* complement the per-session `activeCalories` *burned* so the user can see energy balance.

- **Data source:** USDA FoodData Central (`src/api/usda.ts`, fetch-based — same no-SDK pattern as Anthropic/intervals.icu). `searchFoods(query, apiKey)` returns simplified results with macros normalized **per 100 g**; `scaleMacros(per100, grams)` scales to the amount eaten.
- **Portions, not grams.** `householdPortions(food)` + `describePortion(portion, qty)` turn a search result into how people actually eat it — "2 eggs (100 g)", "1 slice (28 g)". Source order: the manufacturer's `servingSize` (branded items only), then a keyword table of standard USDA reference amounts (`COMMON_PORTIONS` — large egg 50 g, bread slice 28 g, medium banana 118 g…), then plain 100 g. It's a heuristic on the food NAME and approximate by design; the grams field stays editable. Gram-only presets (50/100/150/200) were replaced because nobody knows what 150 g of pasta is. Requires a free USDA API key stored in `Settings.usdaApiKey` (entered in Goals & Settings). **Do not re-introduce an SDK** — keep it fetch-only for Expo Go safety.
- **Types** (`types.ts`): `FoodMacros` (calories + optional protein/carbs/fat), `FoodEntry` (a logged food on a date), `RecipeIngredient`, `Recipe` (named ingredient list with summed totals).
- **Storage** (`storage.ts`): `getFoodEntriesForDate` / `addFoodEntry` / `updateFoodEntry` / `deleteFoodEntry`; `getRecipes` / `addRecipe` / `deleteRecipe`. `FoodEntry` carries `grams` + `per100` so an amount can be re-scaled on edit without a second USDA lookup — entries logged before that shipped (and recipe entries, which are a fixed unit) have no `per100` and explain why they can't be edited rather than silently no-op'ing. Food entries + recipes are included in `exportAllAsJson` (USDA key stripped).
- **Screens:** `NutritionScreen` (modal, reached via the **Food** button in the Today hero row) — daily total vs `Settings.dailyCalorieGoal`, calories burned (sum of that day's session `activeCalories`), protein/carb/fat totals, today's entries (**tap a row to re-measure it**, trash to delete), and saved-recipe quick-add. Both the search sheet and the edit sheet are **vertically centred inside a `KeyboardAvoidingView`** — bottom-docked, the keyboard covered the very inputs you were typing into. `RecipeBuilderScreen` (modal) builds a recipe from searched ingredients with live summed totals. Both use the shared `FoodSearchModal` component (search → pick → set grams → confirm).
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

**Verification suite** — run all of these before calling a change done (PowerShell 5.1 has no `&&`; use the Bash tool for POSIX one-liners):

```bash
npx tsc --noEmit                      # root (mobile only; web/ + worker/ excluded)
cd web && npx tsc --noEmit            # web has its own tsconfig
node scripts/check-pure-core.mjs      # 18 pure modules must stay RN/expo-free
# NOTE `npx tsx` is NOT installed at either root and `npx` hangs trying to fetch it.
# esbuild lives in web/node_modules — bundle, then run:
#   web/node_modules/.bin/esbuild scripts/merge.test.ts --bundle --platform=node #     --format=cjs --outfile=out.cjs && node out.cjs
#                                       # LWW + resurrection-guard reconciliation
# Same bundle-then-run for scripts/todays-read.test.ts — a 90-day replay that
# asserts Today's Read candidate variety and the copy rules.
npx expo export --platform android    # catches bundler/Metro breakage
```

Verify pure math with **throwaway `npx tsx` scripts in the scratchpad that import the REAL `src/` modules** — that's the established pattern here (the 2026-07-24 EWMA "quiet morning decays acute 25%" bug was caught this way and nowhere else). Those scratch suites are deliberately not committed.

### Owed / unverified on-device (as of 2026-07-24)

- Confirm `vo2max` / `spO2` / `steps` actually populate after a sync — the intervals.icu wellness field names came from the API docs, not a live payload (parser is tolerant, so a mismatch shows up as "never populates", not a crash).
- Eyeball the Health Snapshot card, the ACWR gauge, the HR zone bar on an imported run, and the Calendar month swipe.
- The first sync after the overhaul refreshes **every unmodified prior import once** (HR back-fill + v6 recompute) — expect a large "refreshed" count in the Metro sync log. User-edited imports keep their edits and will **not** gain HR fields.

If the Expo Go app shows `PlatformConstants could not be found`: the SDK doesn't match Expo Go's version. Either update Expo Go on the phone, or downgrade `expo` in package.json.
