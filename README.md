# Lifestyle Stracker

A personal training tracker for one athlete: a **React Native (Expo) Android app** as the primary client, a **companion web dashboard** (Vite + React), and a **tiny Cloudflare Worker** that syncs them. Plan and log BJJ, lifts, runs, climbing, hiking, sauna, cold plunge, mobility, and rest — and see training load, readiness, and wellness at a glance.

The phone is **local-first** (AsyncStorage, fully functional offline) and stays the source of truth. The optional backend is a single-blob sync mailbox, not a server — no accounts, no database, no third-party data processors.

> **Docs map:** this README is the tour. [CONTEXT.md](./CONTEXT.md) is the engineering cheat sheet (stack, file map, storage keys, the full load/readiness/wellness math). DESIGN.md covers style/animation principles.

---

## 1. Run the mobile app

The app no longer has any native modules — Health Connect (its one native dependency) has been removed, so plain `npx expo start` in Expo Go may work again. This is **unverified on-device** as of the latest update; the dev-client build path below still works and remains the documented fallback.

Requirements: Node 18+, an Expo account (for EAS builds), an Android phone.

```bash
npm install

# One-time: build + install the dev client (cloud build, no local Android SDK needed —
# install via the EAS build URL/QR on the phone)
eas build --profile development --platform android

# Day-to-day: JS hot-reloads over Metro
npx expo start --dev-client
```

For a standalone build (JS bundled in, no Metro): `eas build --profile preview --platform android`. Rebuilds are only needed for **native** changes; everything JS hot-reloads. Each fresh install has a clean AsyncStorage sandbox — re-enter API keys and use **Settings → Restore from JSON** to bring history over.

---

## 2. Run the web dashboard

```bash
npm run web:dev     # Vite dev server for web/ (its own npm project — run `npm install` in web/ once)
npm run web:build   # production build
```

Load data either way:
- **File drop** — export from the phone (Settings → Export all data as JSON) and drop the file on the page.
- **Cloud sync** — click the gear icon in the header, enter your worker URL + token; the dashboard auto-pulls on every visit afterward.

Four views: **Dashboard** (readiness + wellness cards with day steppers, full "This Week" mirror), **Year** (12-month wellness heatmap with hover tooltip + day drill-in panel), **Trends** (weekly load, HRV, sleep, miles), **Sessions** (sortable/filterable table, CSV export). Sessions and daily logs can be **created and edited on the web** — changes push to the worker and arrive on the phone on its next app-open. The web never deletes anything; deletion happens on the phone only.

The web app imports the phone's own pure math modules directly (`load.ts`, `readiness.ts`, `wellness.ts`, …), so **scores match the phone by construction**.

---

## 3. Deploy the sync worker (optional, enables cloud sync)

`worker/` is a Cloudflare Worker + KV namespace holding one JSON blob (the phone's export payload) behind a bearer token, with `rev` + `If-Match` compare-and-swap. To deploy:

```bash
cd worker
npm install
npx wrangler kv namespace create STORE   # paste the returned id into wrangler.toml
npx wrangler secret put SYNC_TOKEN       # choose a private token — never commit it
npx wrangler deploy                      # note the *.workers.dev URL it prints
```

Then enter the URL + token on the phone (Settings → Cloud sync, enable + "Push now") and in the web app's gear panel. Local testing without deploying: `npx wrangler dev`.

**Sync model:** the phone pushes full snapshots (debounced, on app open/foreground + manual). Both phone and web merge the remote blob before overwriting it (last-write-wins by `updatedAt`), and a resurrection guard (`cloudLastPushedAt`) ensures records deleted on the phone stay deleted. No CRDTs, no per-record API, no realtime — single user, two devices.

---

## 4. What's on the phone

| Screen | What you do there |
|---|---|
| Today | Hero date, training-readiness card (ring + HRV/sleep/load ratings + today's read), daily log row (wellness ring), **Health Snapshot** (body battery, RHR, kcal, steps, VO2max, SpO2, sleep debt — tap to expand the day's battery arc, a 7-day high/low trend and a day stepper), EWMA ACWR gauge card with the adaptive optimal-load band, AI insight card, quick-add, today's sessions (tap a planned session to open the holographic detail panel), week summary, nutrition panel |
| Calendar | Month view with session-type dots + wellness-tinted days, streak chips, milestone celebrations |
| Add | Tiles per type, **Planning Mode** (apply a saved weekly template to a whole week), single-session planning, saved session templates |
| This Week | Load bar vs target, completed/planned totals, 7-day averages, an ACWR (load form) card as of the week's end, **load-by-day bars** plus per-day **miles** and **BJJ load** lines, activity minutes/miles, meal-prep checklist, counts by type, and completed/planned sessions **grouped by day** with each day's load total |
| Trends | 4–26-week charts: weekly load, acute-vs-chronic EWMA line, **fitness/fatigue/form**, **training monotony**, sessions, minutes, miles, per-activity (BJJ/Lift/Run/Climb), wellness overlays with daily 1w/4w/8w spans, weekly HRV/sleep/quality/wellness/readiness lines |
| Add Session | One-screen form with activity-specific fields (RPE, distance, elevation, calories, hiking difficulty auto-classified from distance+elevation, pack weight) + live load preview with a ⓘ breakdown |
| Day Detail / Backfill | Per-day sessions with quick-add; one-tap catch-up for the last 7 days |
| Daily Log | HRV, sleep hours/quality, resting HR, notes — drives wellness/readiness |
| Wellness / Readiness | Drill-in screens with history charts and rule-based insights |
| Nutrition / Recipe Builder | Daily calorie + macro log via USDA food search, reusable recipes, goal + burned-calorie context |
| Settings | Week start, HR bounds, body weight, intervals.icu, CSV import, JSON export/restore, cloud sync, API keys |

### Integrations

- **intervals.icu** — the app's sole automatic sync source: activities (with avg/max HR + time-in-zone) AND wellness (HRV, resting HR, sleep hours, sleep quality, VO2max, SpO2, steps) auto-import on app open (throttled to at most once every 15 minutes; "Sync now" in Settings forces an immediate sync). One-time setup: free intervals.icu account → connect Garmin → paste your personal API key into Settings. First sync pulls your **full intervals.icu history**. intervals.icu is **ground truth for all four biometrics** (its value overwrites the daily log) and, for activities, **replace-on-sync**: an import replaces a matching manual, planned, or Strava-era session — so you can plan a run to see its projected load and have it become the real Garmin activity once it syncs — while leaving a prior import you've *hand-edited* untouched. RPE is derived from HR zones; run subtypes from pace; a permanently-deleted session is never re-imported. (Replaced Strava — paywalled June 2026 — and Health Connect biometrics, both fully removed.)
- **Anthropic API** — one Claude call per day builds a training recommendation for tomorrow from your last 14 days (bring your own key; cached, never more than one call per target date).
- **USDA FoodData Central** — food search for the nutrition log (free key).

All keys are entered in-app, stored locally, and **stripped from exports and the sync blob**.

---

## 5. The three numbers

Full formulas live in [CONTEXT.md](./CONTEXT.md) — treat that as the spec. In brief:

- **Load** (per session) — a calorie/MET-equivalent model: `loadScore = baseEnergyEquivalent × stressMultiplier`, using real active calories when the watch provides them. Hiking uses a v3 energy × progressive-structural-premium model driven by distance + elevation + pack mass (an epic 25 mi / 4,200 ft day ≈ 6,700 pts; a short flat walk ≈ 300). **Imported Runs and BJJ use a continuous, Edwards-TRIMP-style time-in-HR-zone intensity factor** (load model v9) — full zone resolution, so a zone-5 interval run scores like the effort it was; manual entries stay RPE-weighted; Lift/Rock Climb keep their RPE adjustments. Weekly target defaults to 4,000 pts. Zones: 0–40% Light · 40–70% Moderate · 70–90% Productive · 90–110% High · 110%+ Overreaching.
- **Wellness** (0–100, today) — 40% HRV + 40% sleep (hours + quality) + 20% load balance (from ACWR). HRV is scored as a **z-score against your own 30-day ln(rMSSD) normal range** — Whoop/Garmin-style, judged against your variability rather than fixed thresholds. No HRV *and* no sleep logged → no score (deliberately).
- **Readiness** (0–100, forward-looking) — **40% recovery** (HRV z-score against a 42-day median baseline, plus a multi-day ln(HRV) slope; resting-HR fallback and an elevation modifier when RHR runs unusually high) + **25% sleep** (last 3 nights, minus a 7-night sleep-debt penalty) + **20% fatigue** (Form = fitness − fatigue, from the Banister model) + **15% rhythm** (consecutive training days since a real rest day) − a kicker when yesterday was unusually big. The Today hero card. The v1 load term was replaced because it returned a flat 100 for any ACWR in 0.80–1.30 — the whole range a consistent athlete lives in — so 15% of the score was a constant.

Plus **EWMA ACWR** (exponentially-weighted acute:chronic workload ratio) with an HRV/sleep-aware recovery adjustment and an **adaptive optimal weekly band** (your chronic load × 0.8–1.3) shown on Today and This Week — bands from Fresh (<0.8) to Spike (>2.0). A **Health Snapshot** card on Today rounds it out: modeled body battery, resting HR vs baseline, calories burned, steps, VO2max, SpO2, and 7-night sleep debt. Tap it to expand the day's battery arc (overnight charge → waking → training drain → awake drain → now), a 7-day high/low chart, and a day stepper. **Burned** is resting + training + everyday steps, not just sessions: resting burn is not published by intervals.icu, so it is a Settings value (default 1,684 kcal/day) pro-rated by time of day, and steps already inside a recorded run or hike are discounted so they are not counted twice.

**Today's Read** — the sentence under the readiness ring — is chosen from 13 ranked candidates over everything above (HRV slope, Form, monotony, sleep debt, consecutive days, body battery, the ACWR, your actual weekly routine, competition phase). It is rule-based and instant; the separate **AI insight** card is the one that costs an API call, and it advises on *tomorrow* rather than today.

> ⚠️ If you change any per-activity formula in `src/load.ts`, bump `CURRENT_LOAD_MODEL_VERSION` in `src/storage.ts` (currently **9**) so historical sessions recompute onto the new scale.

---

## 6. Repo layout

```
.
├── App.tsx                # Navigation root (tabs + modal stack), foreground sync triggers
├── src/
│   ├── types.ts / theme.ts / defaults.ts / dates.ts / navigation.ts
│   ├── load.ts / load-form.ts / wellness.ts / readiness.ts / hrv.ts / rpe.ts
│   ├── fitness.ts / health.ts / training-plan.ts / weekly-template.ts / num.ts
│   ├── messages.ts        # Today's Read — ranked candidates, not a branch tree
│   │                      # ← the shared pure math (RN-free; consumed read-only by web/)
│   ├── merge.ts           # cloud-sync reconciliation (LWW + resurrection guard), shared with web/
│   ├── storage.ts         # AsyncStorage CRUD, export/import JSON, migrations
│   ├── api/               # intervals-icu(-sync), activity-map, cloud-sync, anthropic, insights, usda
│   ├── components/        # cards (incl. AcwrCard), charts, rings, animations (see CONTEXT.md for the full list)
│   └── screens/           # Today, Calendar, Week, Trends, Add, Settings, setup + drill-in modals
├── web/                   # Vite + React dashboard (own package.json; imports src/* via @app alias)
├── worker/                # Cloudflare Worker + KV sync mailbox (own package.json; wrangler)
├── scripts/
│   ├── check-pure-core.mjs  # guards that the shared modules stay RN/expo-free
│   ├── merge.test.ts        # unit tests for the sync merge logic
│   └── todays-read.test.ts  # 90-day replay: message variety + copy rules
├── metro.config.js        # keeps Metro out of web/ and worker/
└── CONTEXT.md · DESIGN.md   # the only two docs — everything else is folded into these
```

`npm run check:core` verifies the pure-core invariant; `npx tsc --noEmit` at the root typechecks the mobile app only (web and worker have their own).

> `npx tsx` is **not** installed here and `npx` hangs trying to fetch it. To run a TypeScript script, bundle it first — esbuild lives in `web/node_modules`:
> ```bash
> web/node_modules/.bin/esbuild scripts/merge.test.ts --bundle --platform=node --format=cjs --outfile=out.cjs && node out.cjs
> ```

---

## 7. Customization knobs

- **Weekly target + per-activity goals**: Goals screen in-app (persisted in Settings).
- **Defaults per type** (duration, RPE, subtypes): `src/defaults.ts`.
- **Colors / type icons**: `src/theme.ts` (the web reads the same palette via CSS variables).
- **Smart messages**: `src/messages.ts`.
- **Load multipliers / zones**: `src/load.ts` — enumerated in CONTEXT.md; treat as spec and remember the model-version bump.
