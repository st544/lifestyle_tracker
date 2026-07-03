# UPDATE.md — Implementation Report

**Completed:** 2026-06-28 · TypeScript clean (`npx tsc --noEmit` exit 0)

**Summary:** 6 epics · 16 files modified · 4 files created · 0 TS errors

---

## §9.4 — Text crash fix

- **Fixed `InfoSection` crash** in `src/components/InfoModal.tsx` — mixed children (string + React node) caused a runtime crash. Fixed by always wrapping children in `<Text>`; nested Text is valid in React Native.

**Files:** `src/components/InfoModal.tsx`

---

## §9.3 — Strava calories + run subtype

- Added `getActivityById()` to fetch the Strava detail endpoint `GET /activities/{id}` — the list endpoint silently omits `calories`.
- Sync loop now fetches the detail record for every new activity before mapping to a Session, so calories are always populated.
- New `inferRunSubtypeForActivity()`: classifies by sport_type (TrailRun), pace bands (≤6.5 min/mi → Race, ≤7.5 → Intervals, ≤8.5 → Tempo, else Easy/Z2), elevation/mile (≥150 ft/mi → Hilly), total miles (≥11 → Long easy run).
- Replaced `inferHikingDifficulty` with `classifyHikingDifficulty` (two-axis V + Dd model) in the Strava sync pipeline.

**Files:** `src/api/strava.ts`, `src/api/strava-sync.ts`

---

## §9.2 — Health Connect biometrics-only

- HC sync now imports **biometrics only** — HRV, sleep, resting HR. All exercise-session import code removed; `importedSessions` field eliminated.
- `HealthConnectSyncResult` simplified to `{ importedDailyLogs, strainDays, skipped, ranAt }`. All callers updated.
- Today's strain always uses a full-day HR read from midnight (not just the delta window), so re-syncing the same day no longer under-counts.
- 60-second debounce (`lastSyncRanAt`) prevents hammering Health Connect on rapid app-foreground events.

**Files:** `src/api/health-connect-sync.ts`, `src/screens/TodayScreen.tsx`

---

## §9.1 — Strain recompute + foreground sync

- Exported `recomputeStrain(daysBack)`: re-reads HC heart rate for the past N days and rewrites all StrainDay entries.
- `App.tsx` gained an `AppState` listener — on foreground transition, auto-syncs HC if `healthConnectEnabled` is set (Android only, debounced).
- `HealthConnectSetupScreen` got a "Recompute strain (last 90 days)" button wired to `recomputeStrain(90)`.

**Files:** `App.tsx`, `src/api/health-connect-sync.ts`, `src/screens/HealthConnectSetupScreen.tsx`

---

## §4–§5 — Hiking load model v3

New multiplicative formula replaces the old additive-bonus (v2) model.

### Formula

```
load = energyBase × structuralMult × intensityMult
```

- **Energy base:** `workKcal = totalMassKg × (0.6 × distKm + 0.0095 × elevM)`; watch calories clamped to 0.6–1.6× work-model when available.
- **Structural multiplier:** S-curve over `vol = miles + 3 × (gainKft)`, half-premium at vol = 18. Epic 25 mi / 4249 ft → ×2.09.
- **Intensity modifier:** `1 + (RPE − 5) × w`, where w = 0.02 (Methods 1/2) or 0.04 (Method 3); clamped to [0.90, 1.10] / [0.80, 1.20].

### Method classification

| Method | Condition | Energy source |
|--------|-----------|---------------|
| 1 | Calories + distance + elevation | Calories (guarded by work-model) |
| 2 | Distance + elevation, no calories | Work-model |
| 3 | No distance or elevation | Difficulty-proxy elevation × work-model |

### Two-axis difficulty classifier (`classifyHikingDifficulty`)

| Class | Conditions |
|-------|-----------|
| Very hard / mountain | V ≥ 5.5, or Dd ≥ 5.5, or steep ≥ 375 ft/mi, or (V ≥ 3 and Dd ≥ 3.5) |
| Hard / steep | V ≥ 3.0 or Dd ≥ 2.5 |
| Hilly | V + Dd ≥ 4.5 |
| Moderate | V + Dd ≥ 2.0 |
| Easy / flat | otherwise |

Where `V = gainFt/1000 + min(steep, 500)/150` and `Dd = miles/4`.

All 10 §4.5 AllTrails test cases pass. §6 load targets validated with Node script:

| Hike | Computed | Target |
|------|----------|--------|
| Epic 25.6 mi / 4249 ft, M2 | 6719 | ~6720 |
| Tammany 3.7 mi / 1217 ft | 786 | ~790 |
| Moderate 6 mi / 1200 ft | 1166 | ~1170 |
| Short 3 mi / 200 ft | 311 | ~310 |

Added `steps?: number` to the `Session` type.

**Files:** `src/load.ts`, `src/types.ts`

---

## §7 / §9.4 — AddSessionScreen UI

- **Auto-lock difficulty:** when both `miles` and `elevationGainFeet` are filled, `classifyHikingDifficulty` runs live and the Pill picker is replaced by a read-only pill with an `auto` badge. The picker is editable only in Method 3 (when one field is missing). The effective difficulty flows into load calculation and the saved session.
- **Steps input:** a "Steps" `TextInput` added in the hiking fields block (after Trail name). Value is parsed, saved to `session.steps`, and restored when editing an existing session. Stored for display; not used in load calculation.
- **Load ⓘ info button:** `information-circle-outline` icon sits next to the load score value in the Load preview section. Tapping opens an `InfoModal` via `buildLoadInfoContent()`:
  - **Hiking:** shows Method (1/2/3), energy base with guard range, structural multiplier with vol breakdown, intensity modifier, and the full multiplication chain.
  - **Other types:** formula summary and final load score.
- Preview note text updated to reflect M1/M2/M3 language.

**Files:** `src/screens/AddSessionScreen.tsx`

---

## CONTEXT.md update

Updated three sections to reflect the new implementations:

- **Load math** — hiking v3 formula, scale check, Method classification table, difficulty classifier
- **Strava sync pipeline** — detail endpoint pattern, pace-based run subtype logic
- **Health Connect sync** — biometrics-only scope, AppState foreground trigger, `recomputeStrain`, full-day today strain

**Files:** `CONTEXT.md`
