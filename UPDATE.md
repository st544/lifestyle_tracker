# UPDATE — Algorithm overhaul: full Garmin/intervals.icu data, TRIMP-style load, EWMA ACWR + adaptive band, statistical HRV/RHR, Health Snapshot, Trends/Today/Week UI

**Status:** spec only — not yet implemented. Implement all sections in order, verify (§10), then update the docs (§11).

## 0. How to work this document

- Read [`CONTEXT.md`](./CONTEXT.md) first (stack, file map, storage keys, load math, sync pipeline), then this file.
- `npx tsc --noEmit` (repo root) must be clean afterward; `web/` has its own `tsc` (the shared `src/types.ts` changes here ripple into it). `node scripts/check-pure-core.mjs` and `npx tsx scripts/merge.test.ts` must still pass.
- Windows / PowerShell 5.1 (no `&&` chaining) — prefer the Bash tool for POSIX one-liners. Verify pure logic with throwaway `npx tsx` scripts in the scratchpad importing the REAL `src/` modules (established pattern).
- **Load-math rule that bites:** any per-activity formula change in `src/load.ts` REQUIRES bumping `CURRENT_LOAD_MODEL_VERSION` in `src/storage.ts` (§3 bumps it to **6**) so historical sessions recompute.
- Everything here is JS-only (no native changes, no EAS rebuild needed).
- The math modules (`load.ts`, `load-form.ts`, `wellness.ts`, `readiness.ts`, `hrv.ts`, `rpe.ts`) are consumed read-only by `web/` via the `@app` alias — they must stay RN/expo-free.

---

## 1. Data layer — ingest ALL available intervals.icu Garmin wellness fields

intervals.icu's wellness endpoint carries more Garmin data than the four fields we import today. Expand the pipeline to also ingest **VO2max, SpO2, and steps** (and keep the existing four).

### 1a. Client (`src/api/intervals-icu.ts`)
Extend `IcuWellness` (all optional/nullable, tolerant parsing):

```ts
export interface IcuWellness {
  id: string;                 // "YYYY-MM-DD"
  hrv?: number | null;        // rMSSD ms
  restingHR?: number | null;  // bpm
  sleepSecs?: number | null;
  sleepScore?: number | null; // Garmin 0-100
  weight?: number | null;
  vo2max?: number | null;     // ml/kg/min (Garmin estimate)
  spO2?: number | null;       // % (pulse ox)
  steps?: number | null;      // daily step count
}
```

> **Verify live field names on first sync** — `vo2max` / `spO2` / `steps` were written from the API docs, not a live payload. If a field arrives under a different key (e.g. `SpO2` casing), adjust the interface; the parser is already tolerant so a mismatch shows up as "field never populates", not a crash. Log one sample wellness record (`console.warn`, first sync only) to make this checkable from Metro.

### 1b. `DailyLog` (`src/types.ts`)
Add optional fields: `vo2max?: number`, `spo2?: number`, `steps?: number`. Doc-comment that they are intervals.icu-sourced (ground truth, like the existing four) but remain manually editable.

### 1c. Sync (`src/api/intervals-icu-sync.ts` → `wellnessToLogPatch`)
- Map `vo2max` → `patch.vo2max` (1 decimal), `spO2` → `patch.spo2` (round, clamp 50–100), `steps` → `patch.steps` (round).
- All three follow the **ground-truth rule**: overwrite when intervals.icu has a value, skip when absent.
- Extend the no-op guard's `FIELDS` list to all seven fields so unchanged days still skip the write (updatedAt churn rule — see CONTEXT.md).

### 1d. Storage / export / web
- No storage-key changes (`DailyLog` rides in `training_daily_logs`).
- `exportAllAsJson` / `importAllFromJson` / `mergeStores` need **no structural change** (whole-record LWW), but re-run `merge.test.ts` and web `tsc` to prove it.
- Web `DailyLogEditor` may optionally gain read-only display of the new fields — not required this pass.

**Files:** `src/api/intervals-icu.ts`, `src/types.ts`, `src/api/intervals-icu-sync.ts`

---

## 2. Session HR data — store it, show it

### 2a. `Session` fields (`src/types.ts`)
Add import-only optional fields:

```ts
avgHr?: number;          // average HR (bpm) from the source activity
maxHr?: number;          // max HR (bpm) observed in the activity
hrZoneTimes?: number[];  // seconds per HR zone Z1..Zn (intervals.icu icu_hr_zone_times)
```

### 2b. Sync (`activityToSession`)
Populate all three from `act.average_heartrate` / `act.max_heartrate` / `act.icu_hr_zone_times` (rounded; zone array copied with non-numeric entries coerced to 0).

**`importSig` extension:** add `avgHr`, `maxHr`, and a compact zone digest (`hrZoneTimes?.join(',')`) to `importSignature()` in `src/api/activity-map.ts`. Consequence (intended): on the next sync every **unmodified** prior import's signature no longer matches intervals.icu's freshly-built one → they all refresh once, back-filling HR data and the v6 load (§3). **User-edited imports stay protected** (their stored sig already mismatches their content, so they're left alone) — note in the report that those won't gain HR fields.

### 2c. Display — where the HR parameters show
`src/screens/AddSessionScreen.tsx` is both editor and viewer for an existing session. When the opened session has any of `avgHr`/`maxHr`/`hrZoneTimes`, render a **read-only "Heart rate" card** directly under the activity-specific fields (above notes):

- Row of stats: `Avg 152 bpm · Max 187 bpm`.
- **Zone bar:** a single horizontal stacked bar (full card width, ~14 px tall, rounded) — one segment per zone, width ∝ time share, colored Z1→Z5 with a cool→hot ramp (`#4F8CFF → #2FE6FF → #34D399 → #F59E0B → #EF4444`). Below it, a compact legend line: `Z1 12m · Z2 25m · Z3 10m · Z4 6m · Z5 4m` (omit zero zones).
- An ⓘ InfoModal: what HR zones are, that they come from intervals.icu/Garmin, and that they drive the load score for imported Runs/BJJ (§3).
- `SessionCard` (day view / Today lists) additionally appends `♥ 152` to its meta row when `avgHr` exists — small, one glyph, no layout risk.

**Files:** `src/types.ts`, `src/api/intervals-icu-sync.ts`, `src/api/activity-map.ts`, `src/screens/AddSessionScreen.tsx`, `src/components/SessionCard.tsx`

---

## 3. Load model v6 — continuous zone intensity for imported Run + BJJ

### 3a. Continuous intensity factor (Edwards-TRIMP-style)
In `src/load.ts` add:

```ts
/** Time-weighted zone intensity, normalized so steady Z2/Z3 ≈ 1.0. */
export function zoneIntensityFactor(zoneTimesSec?: number[]): number | undefined {
  // weights Z1..Z5 (pad/truncate other zone counts by linear spread)
  const W = [0.55, 0.75, 1.00, 1.35, 1.75];
  // IF = Σ(tᵢ·wᵢ) / Σtᵢ  → clamp to [0.75, 1.55]; undefined when no usable data
}
```

- < 2 zones or all-zero → `undefined` (callers fall back to the RPE path).
- Zone arrays with n ≠ 5 spread weights linearly from 0.55 to 1.75 across n zones.

### 3b. Run and BJJ formulas
`calculateLoadScore` reads `s.hrZoneTimes` (now on `LoadInput` — extend the interface):

**Imported (zone data present):**
```
load = calorieBase × subtypeMult × IF × rpeNudge
rpeNudge = 1 + (rpe − 5) × 0.01        // VERY low weight: ±5% max, RPE 5 neutral
```
- `calorieBase` = activeCalories when present, else the existing MET/RPE-energy estimate.
- `subtypeMult` = existing per-subtype tables (unchanged).
- `IF` = §3a (this replaces the v5 `intensityLoadAdjustment` step for these sessions).
- Clamp the combined `subtypeMult × IF × rpeNudge` to [0.70, 2.00].

**Manual (no zone data):** keep the current v5 behavior — normal-weight RPE via `intensityLoadAdjustment(rpe)` added to the subtype multiplier (Run), RPE-energy base × subtype mult (BJJ no-calories), calories × (subtypeMult + adjustment) (BJJ with calories). Duration keeps entering through the calorie/MET base. **No change for Lift / Rock Climb / Hiking / recovery types.**

### 3c. Version bump + migration
- `CURRENT_LOAD_MODEL_VERSION` 5 → **6** in `storage.ts`; extend the doc comment (v6 = zone-continuous intensity for imported Run/BJJ, low-weight RPE nudge).
- `migrateLoadScoresIfNeeded()` recomputes all sessions; only sessions WITH stored `hrZoneTimes` change meaningfully (manual sessions recompute to ~the same value). The §2b one-time refresh is what actually delivers zone data onto existing imports — run order (migration at app start, refresh at next sync) is fine either way since both recompute load.
- Update `AddSessionScreen`'s `buildLoadInfoContent` formula text for Run/BJJ (mention zone-driven intensity for imports).

**Unit checks (tsx, scratchpad):** IF(steady Z2) ≈ 0.75–0.85 band low; IF(heavy Z4/Z5) ≥ 1.3; equal-calorie zone-5-heavy run > zone-2 run by ≥ 25%; RPE nudge moves an imported run ≤ ±5%; manual run/BJJ still RPE-sensitive at v5 magnitudes; Lift/Climb/Hiking outputs byte-identical to v5.

**Files:** `src/load.ts`, `src/storage.ts`, `src/screens/AddSessionScreen.tsx`

---

## 4. EWMA ACWR + adaptive optimal-load band (replaces rolling ACWR everywhere it scores)

### 4a. `src/load-form.ts` (v2)
- Build a **daily load series** (sum of completed/partial `loadScore` per day) from the earliest session through `reference`.
- **EWMA acute:** λa = 2/(7+1); **EWMA chronic:** λc = 2/(28+1); both seeded at 0 from the first day of history and stepped once per day (including zero-load days — decay matters). `ratio = acuteEWMA / chronicEWMA` (uncoupled by construction).
- **Keep the HRV/sleep recovery bump on acute load** exactly as today (+7 below-baseline HRV, +8 short sleep, cap 15%) — applied to `acuteEWMA` before the adjusted ratio.
- **Adaptive optimal-load band:** `optimalWeekLow = round(chronicEWMA × 7 × 0.8)`, `optimalWeekHigh = round(chronicEWMA × 7 × 1.3)` — the Garmin-style "your body is currently adapted to X–Y points/week".
- `LoadForm` gains: `acuteEwma`, `chronicEwma` (rounded daily rates × 7 for display as weekly-equivalents), `optimalWeekLow`, `optimalWeekHigh`. Keep `acuteLoad`/`chronicLoad` (rolling sums) — the Trends charts and card stats still show them, relabeled (§8).
- Band/verdict/`ratio`/`adjustedRatio` all switch to the EWMA values; band thresholds unchanged (0.8/1.3/1.5/2.0).
- Doc-comment the change with the Williams et al. rationale (EWMA > rolling average for spike sensitivity; uncoupled).

### 4b. UI — Today + This Week (`src/components/AcwrCard.tsx`, `WeekScreen.tsx`, `TodayScreen.tsx`)
Redesign `AcwrCard` (both tabs use it, so one component change lands everywhere):

- Header: title + EWMA band chip (colored pill, e.g. `OPTIMAL`).
- **Ratio gauge:** a horizontal band-bar (Fresh | Optimal | High | Overreach | Spike zones as colored segments, 0.0–2.2 scale) with a marker at the current adjusted EWMA ratio. This replaces staring at "1.12" with an at-a-glance position.
- Stats row: `Acute (EWMA/wk)` · `Chronic (EWMA/wk)` · `Ratio` (+ `Adjusted` when a recovery penalty applies).
- **Optimal band line:** `Optimal this week: 2,800 – 4,500 pts` with a mini progress bar of the current week's completed load positioned inside/outside the band (band region tinted green). On the **This Week** tab this bar uses the *displayed* week's completed load; on **Today** it uses the current week.
- Info modal: add sections for EWMA (what/why), the adaptive band, and the recovery adjustment.
- The WeekScreen keeps both card instances (as-of-week-end + rolling today) — same component, both automatically get the new design.

**Scenario checks:** sudden 2× week → EWMA ratio exceeds rolling ratio (spike shows faster); 10 quiet days → EWMA decays below rolling; band widens/narrows with chronic.

**Files:** `src/load-form.ts`, `src/components/AcwrCard.tsx`, `src/screens/WeekScreen.tsx`, `src/screens/TodayScreen.tsx`

---

## 5. Statistical HRV & RHR (ln-transform, mean ± SD, 30-day window)

### 5a. `src/hrv.ts`
Add (keep the existing baseline fns for anything still using them):

```ts
export interface BiometricStats { mean: number; sd: number; n: number; }  // ln-space for HRV
export function hrvLnStats(logs, date, days = 30): BiometricStats | undefined  // ln(rMSSD); needs ≥ 5 readings
export function rhrStats(logs, date, days = 30): BiometricStats | undefined    // raw bpm; needs ≥ 5 readings
export function zScore(value, stats): number   // HRV: (ln(v) − mean)/sd · RHR: (v − mean)/sd
export function zToScore(z: number): number    // shared curve: z≥+1→100 · 0→88 · −1→62 · −2→30 · ≤−3→8 (smooth piecewise-linear)
```

- Windows **exclude today** (like the current baselines). SD floor: if `sd < 0.03` (HRV ln-space) / `< 1 bpm` (RHR), clamp to the floor so a hyper-stable baseline doesn't turn tiny wobbles into cliffs.
- Fewer than 5 readings → `undefined`; callers fall back to today's coarse mappings (existing behavior, unchanged UX for new users).

### 5b. Wellness (`src/wellness.ts`)
- `hrvScore` uses `hrvLnStats` + `zToScore` when stats exist (fallback chain: stats → old 14-day-ratio → coarse raw map).
- Weights/renormalization/`score:null` rule unchanged. `WellnessBreakdown` keeps `hrvRaw` etc. — **raw readings stay visible everywhere they are today.**

### 5c. Readiness (`src/readiness.ts`)
- Recovery component: HRV z-score primary (same trend kicker on the 3-day mean, but computed in z-space: mean-3 z > +0.5 → up/+5, < −0.5 → down/−8).
- **RHR becomes a modifier, not just a fallback:** when HRV is present AND `rhrStats` exist and today's RHR z > +1, subtract `min(10, round((z − 1) × 8))` from the recovery score. RHR-only days keep the fallback path (now z-based when stats exist).
- `ReadinessBreakdown` gains `recoveryZ?: number` and `rhrModifier?: number` so the UI can show them.

### 5d. Explain the scores (the "options to explain" requirement)
- `TrainingReadinessCard` / `ReadinessScreen`: extend the existing info modal with a **"How recovery is scored"** section: *"Your HRV is compared to your own last 30 days (log-transformed mean ± SD). Today's reading is expressed as a z-score — how unusual it is FOR YOU — then mapped to 0–100. Resting HR is checked the same way and can subtract up to 10 points when unusually elevated."* Show the live numbers: baseline (ms), today (ms), z, and the RHR modifier when active.
- `DailyLogScreen` wellness breakdown + `WellnessScreen`: matching info section for the wellness HRV rating.
- Raw HRV (ms) and RHR (bpm) remain displayed alongside the 0-100 ratings (readiness card readings row, wellness breakdown footer, Health Snapshot §7).

**Scenario checks:** noisy-HRV persona (CV 12%) — a −8% day scores ≥ 55 (not a cliff); steady persona (CV 3%) — same −8% day scores ≤ 45; RHR +6 bpm with normal HRV trims recovery by ~6–10; < 5 readings falls back cleanly.

**Files:** `src/hrv.ts`, `src/wellness.ts`, `src/readiness.ts`, `src/components/TrainingReadinessCard.tsx`, `src/screens/ReadinessScreen.tsx`, `src/screens/DailyLogScreen.tsx`, `src/screens/WellnessScreen.tsx`

---

## 6. Readiness ← ACWR (replace the weekly-% load component)

- Delete `loadBalanceScore(percentProjected)` usage. New load component: `loadBalanceFromAcwr(adjustedEwmaRatio)` — **export the curve from `wellness.ts`** (single shared implementation) and call `calculateLoadForm` inside `calculateReadiness` (completed/partial sessions only — this also fixes the flaw where PLANNED sessions lowered today's readiness).
- **Yesterday-strain kicker:** if yesterday's total completed load > 1.5 × `chronicEwma` (daily rate), subtract `min(8, round((ratio − 1.5) × 6))` from the final composite (floor 0). Expose as `yesterdayKicker?: number` in the breakdown and mention it in the info modal ("a very hard day costs readiness the next morning, even before HRV reacts").
- Weights stay 0.50 / 0.35 / 0.15; renormalization unchanged. `loadTrend` now derives from the EWMA ratio (rising/falling vs 3 days ago).
- `weeklyLoadPercent`/`weeklyLoadAbsolute` stay in the breakdown for the card's TODAY'S READ line (display-only).

**Files:** `src/readiness.ts`, `src/wellness.ts` (export the curve), `src/components/TrainingReadinessCard.tsx` (info modal + optional kicker line)

---

## 7. Health Snapshot card (Today tab) — biometrics + sleep debt + body battery

New component `src/components/HealthSnapshotCard.tsx`, rendered on **Today between `DailyLogRow` ("Today's log") and `AcwrCard` ("Load form")** (`FadeInView` delay slotted between theirs).

### 7a. Contents (today's `DailyLog` + today's sessions)
Top row — **Body Battery** (hero, left) + 2×3 stat grid (right):

| Stat | Source | Display |
|---|---|---|
| Resting HR | `log.restingHr` | `52 bpm` + ▲/▼ vs 30-day mean (green when below) |
| kCal burned | Σ today's completed sessions' `activeCalories` | `640 kcal` |
| Steps | `log.steps` | `8,450` |
| VO2max | latest `log.vo2max` (today or the most recent ≤ 60 days) | `52.3` + "est." |
| SpO2 | `log.spo2` | `97%` (amber < 95, red < 90) |
| Sleep debt | §7b | `−3.2 h` (green ≤ 1h, amber ≤ 4h, red > 4h) |

Missing values render `—` (never hide the row — the grid must not reflow day to day). Each stat is tappable → one shared InfoModal with a section per metric (what it is, where it comes from, how to read it).

### 7b. Sleep-debt accounting (pure fn in `src/wellness.ts` or new `src/health.ts`)
```
need = 8h/night (constant SLEEP_NEED_H — future Settings knob)
debt = Σ over the last 7 logged nights of max(0, need − sleepHours), minus
       Σ of min(1, max(0, sleepHours − need)) surplus credits (a long night
       repays up to 1h/night), clamped to [0, 10] h, 1 decimal
```

### 7c. Body-battery-style intraday drain (pure fn, same module — fully specified)
Deterministic recompute from stored data (no background process):

```
morningCharge C0 = clamp(0.60 × sleepComponent + 0.40 × recoveryComponent, 15, 100)
  sleepComponent   = wellness sleepScore(hours, quality) for today (fallback 60 when unlogged)
  recoveryComponent= zToScore(hrv z) (fallback: RHR z; fallback 65)

drain(t) = BASE_DRAIN × hoursAwake(t) + Σ completed-today sessions (loadScore / 25)
  BASE_DRAIN = 2.0 pts/h · hoursAwake from an assumed 06:30 wake, adjusted by
  sleepHours when logged (wake ≈ 06:30; cap hoursAwake at 18)

battery(t) = clamp(round(C0 − drain(t)), 0, 100)
```

Display: a ring (reuse the `WellnessRing` pattern, 64 px) with the current value, band-colored (≥ 70 green · 40–69 cyan · 20–39 amber · < 20 red), plus a thin horizontal bar underneath showing `C0 → now` (the drained span hatched/dimmed) and a one-line caption: `Started 84 · training −22 · awake −18`. Info section explains the model honestly ("modeled from sleep, recovery, and training load — not a continuous-HR measurement").

**Unit checks:** great sleep + good HRV → C0 ≥ 85; a 700-pt session drains ~28; battery never < 0/ > 100; no data at all → card renders with `—`s and battery ~55–65 neutral.

**Files:** `src/components/HealthSnapshotCard.tsx` (new), `src/health.ts` (new pure module — add to `scripts/check-pure-core.mjs` PURE list, count 13 → 14), `src/screens/TodayScreen.tsx`

---

## 8. Trends tab

### 8a. Combined ACWR line graph (replaces the two bar charts)
Remove the "Acute load (ACWR)" and "Chronic load (ACWR)" BarCharts (added last pass). In their place, ONE `LineChart` directly under "Weekly load": **"Acute vs chronic load"** — two series on the left axis (Acute = `zelda.rupeeBlue`, Chronic = `zelda.rupeePurple`), one point per week at that week's end, using the EWMA weekly-equivalents from §4. Tooltip shows both values + their ratio for that week. Subtitle: "EWMA weekly rates — acute above chronic = building".

### 8b. Training Readiness graph
In the "Wellness — weekly" section, directly **under the "Wellness score" chart**: a `LineChart` "Training readiness" — weekly average of `calculateReadiness(date …).score` computed per day across each displayed week (skip days with no recovery AND no sleep data → null gaps), gold-adjacent color distinct from wellness (use `colors.primary`), `targetLeft={70}` ("Ready" threshold), 0–100 axis.
> Perf note: readiness-per-day × 26 weeks is ~180 `calculateReadiness` calls each recompute — memoize on `[sessions, dailyLogs, range]` and early-exit days outside the logged-data span. If it still janks on-device, compute lazily per visible range only.

### 8c. Daily-range chips on "Wellness over time" (that chart only)
When mode = **Daily**: show three small range chips `1w · 4w · 8w` (default **4w**) next to the mode toggle; they control ONLY this chart's day span (7/28/56 days), overriding the global range selector for the daily view. Switching back to **Weekly avg** discards the override and snaps back to the global 4/8/12/26-week behavior (and the chips disappear). State is local to TrendsScreen (`dailySpan: '1w'|'4w'|'8w'`), reset to '4w' whenever mode flips to weekly.

### 8d. Other visual improvements (identified — implement these)
1. **Uniform chart heights** — bar charts 150, line charts 200 (wellness-over-time overlay stays 240); today they vary arbitrarily.
2. **Section subtitles tightened**: "Training load" section gains subtitle "Weekly totals + EWMA acute/chronic"; remove the now-wrong "Per week" where EWMA lines are shown.
3. **x-label collision guard** at 26w: BarChart already thins labels; apply the same `i % Math.ceil(n/6)` rule it uses to be consistent with LineChart (they currently differ).
4. **Today tab order** after §7: Readiness → Today's log → Health Snapshot → Load form (ACWR) → AI insight → Quick add… (verify FadeInView delays re-stagger 60–80 ms apart).
5. **This Week**: place the optimal-band progress (§4b) directly under the existing weekly LoadBar so target-vs-band read together; ensure the two AcwrCards don't repeat the band line twice (as-of-week-end card shows the gauge only; the rolling card shows gauge + band).
6. **Trends "By activity"**: add Run and Rock Climb to the existing BJJ/Lift charts (all four principal sports, one consistent block).

**Files:** `src/screens/TrendsScreen.tsx`, `src/components/BarChart.tsx`/`LineChart.tsx` (heights/labels only), `src/screens/WeekScreen.tsx`, `src/screens/TodayScreen.tsx`

---

## 9. Explicitly out of scope
- Foster monotony/strain, nutrition-aware energy balance in scores, Settings knob for sleep need (hard-code 8h), web-app chart parity for the new graphs (web stays as-is this pass; types must merely compile), intraday/continuous HR (no data source).

---

## 10. Verification checklist
- `npx tsc --noEmit` (root) clean · web `tsc` clean · `node scripts/check-pure-core.mjs` OK (**14 modules** after `health.ts`) · `npx tsx scripts/merge.test.ts` passes.
- Scratchpad tsx suites (import the REAL modules): §3 IF/load checks · §4 EWMA scenario checks · §5 z-score personas · §6 planned-sessions-don't-move-readiness + yesterday-kicker · §7 sleep-debt/body-battery bounds. Re-run the existing label-mapping/climb/run-map checks (no regressions).
- Existing dedup behavior unchanged: replace-on-sync, edited-import protection (now also verified with the §2b sig extension: an edited import must NOT be refreshed), permanent-delete respected.
- `npx expo export --platform android` clean.
- On-device sanity pass: Health Snapshot renders with real synced data; HR card shows zones on an imported run; EWMA card gauges on Today/Week; Trends shows the combined ACWR line + readiness line; daily-range chips behave and snap back.

## 11. When finished — update the documentation
- **CONTEXT.md:** load-math section (v6 formulas for Run/BJJ imported vs manual, IF weights/clamps), version-history line (v6), load-form section (EWMA formulas, λ values, optimal band, what `acuteLoad` vs `acuteEwma` mean), wellness/readiness sections (z-score methodology, RHR modifier, ACWR component, yesterday kicker), new `health.ts` module + pure-module count 14, `DailyLog`/`Session` new fields, Health Snapshot + Today-tab order, Trends chart inventory, storage-keys table untouched-but-verify, sync-pipeline section (new wellness fields, importSig extension + one-time refresh consequence).
- **README.md:** "The three numbers" → reflect v6 + EWMA band ("optimal weekly band adapts to your chronic load"); phone-table rows for Today (Health Snapshot) and Trends (new charts); integrations bullet gains VO2max/SpO2/steps.
- Update the project memory file if conventions changed.
- Keep this file until the owner deletes it; append nothing to it — write the implementation record as a fresh dated `report.md` entry per house style (**Completed:** line with verification results, `##` per area, **Files:** lists, root causes for anything fixed along the way, deferred items).
