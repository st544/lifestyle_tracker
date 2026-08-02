# UPDATE — Readiness redesign, training-balance rebase, chart targets, routine-aware insight

**Status: IMPLEMENTED** — every section below is built and committed.

## Review record — 2026-08-02

Every section below is implemented. The final review pass re-read this document line by
line against the code and found **six** items that had already been committed as done and
were not. They are recorded in place in each section, and summarised here because the
pattern is the reusable lesson:

| # | Gap | How it was found |
|---|---|---|
| 1 | Sleep-debt penalty (§1b) — specced, never written | `grep sleepDebt src/readiness.ts` |
| 2 | Body-battery drain refit (§4d) — skipped while §4's charge fix shipped | overnight charge read 14.7 low in the §9 suite |
| 3 | Sleep weighting (§1b) — built as a 3-night mean, not last-night 60% | reading §1b against `sleepTrendScore` |
| 4 | Form zone bands **and** `LineChart`'s missing negative axis (§3c) — 12 of 26 points rendered outside the chart | reading §3c, then measuring the scale arithmetic |
| 5 | Daily insight routine/state context (§6) — helpers imported, never called | `grep` for call sites of the imports |
| 6 | Web readiness card still printing "% of wk" (§1b) | rendering the real export in a browser |

Five were visible by reading the code; **#6 only by running it**. `noUnusedLocals` is now
enabled in both tsconfigs, which would have caught #5 at build time.

---

| § | Item | Status |
|---|---|---|
| 1 | Training readiness redesign | ✅ done (`bae2e20`; sleep-debt penalty followed later) |
| 2 | Training balance rebase for a 6-day athlete | ✅ done (`bae2e20`) |
| 3 | Fitness chart bounds + target guidance (web) | ✅ done (`915ec30`) |
| 3c | Fitness / Fatigue / Form on the phone | ✅ done (`12817d7`) |
| 4 | Body battery — corrected calibration | ✅ done (`12817d7`) |
| 5 | This Week — session dates | ✅ done (`12817d7`) |
| 6 | Routine-aware daily insight | ✅ done (`1b50988`) |
| 6b | Health Snapshot expandable + history | ✅ done |
| 6c | Readiness info modal scroll + simplify | ✅ done (`bae2e20`) |
| 6d | Today header density | ✅ done (`12817d7`) |
| 6e | Weekly planning templates | ✅ done |

§5's per-day load bars on WeekScreen are now done too — a "Load by day" `BarChart` above Counts by type, with the week's daily mean as the target line.

**Original status: SPEC — not yet implemented.** Written 2026-08-02 from the 2026-08-01 export
(139 sessions, 380 daily logs) plus three weeks of Garmin HRV/sleep CSVs. Every number
quoted below was measured against that real data, not estimated.

## 0. How to work this document

- Read [`CONTEXT.md`](./CONTEXT.md) first, then this file.
- `npx tsc --noEmit` (root) and `cd web && npx tsc --noEmit` must both be clean.
  `node scripts/check-pure-core.mjs` and `npx tsx scripts/merge.test.ts` must still pass.
- Windows / PowerShell 5.1 (no `&&`) — use the Bash tool for POSIX one-liners. Verify
  pure logic with throwaway `npx tsx` scripts in the scratchpad importing the REAL
  `src/` modules (the established pattern — every finding below came from one).
- **Load-math rule that bites:** any per-activity formula change in `src/load.ts`
  REQUIRES bumping `CURRENT_LOAD_MODEL_VERSION` in `src/storage.ts`. §4 does not
  change per-activity load, so no bump is needed unless you touch `load.ts`.
- This update is JS-only. No native changes, no EAS rebuild required.

---

## THE THROUGH-LINE

Every problem in this document is the same problem wearing different clothes:

> **A metric that cannot vary across normal training is decoration, not information.**

Measured over the last 21 days:

| Metric | Behaviour | Verdict |
|---|---|---|
| ACWR band | inside the 0.80–1.30 plateau on **16 of 21 days** | always "Optimal" |
| Readiness Load Rating | exactly **100 on 16 of 21 days**; only 3 distinct values all month (88, 98, 100) | a constant wearing a percentage |
| Training balance | 6-on/1-off scores **2.45 by construction**, whatever the loads | always "Monotonous" |

Three separate features, one failure mode. **Design rule going forward: before adding
a metric, check whether it moves across this athlete's normal week. If it doesn't, it
doesn't belong on the screen.**

---

## 1. Training readiness — redesign

### 1a. Why the current model fails

Weighting today is 50% recovery / 35% sleep / 15% load, minus a yesterday kicker.

**The load term is dead.** `loadBalanceFromAcwr` (in `src/wellness.ts`) returns a
**flat 100 for any ratio between 0.80 and 1.30** — a 50-point-wide plateau. This
athlete's adjusted ACWR sits at 1.10–1.32. Result: 100 on 16 of 21 days. Fifteen
percent of the headline number is a constant that only ever props the score up.

**The recovery term missed a real signal.** HRV ran 84 → 80 → 78 → 73 → **70** across
Jul 28–Aug 1 — four consecutive days of decline, ending at the bottom of Garmin's
69–91 baseline. The app scored today **z = −0.35, i.e. "normal"**, because the
60-day baseline still contains the July suppression (HRV 49–62), which drags the mean
down and makes a genuinely low reading look average. Nothing in the model scores
*direction* over multiple days.

The RHR modifier did work — z = +1.72 fired and cost 6 points. That part stays.

Net: readiness read **80** where Garmin read **44**.

### 1b. The redesign

Principle: **readiness answers "how much capacity do I have today"**, and that has two
halves — how recovered you are, and how much fatigue you are carrying. The current
model is 85% the first half and 15% a constant. **Every component must be continuous.
No plateaus anywhere.**

| Component | Weight | Contents |
|---|---|---|
| **Recovery** | 40% | HRV z-score vs a robust baseline · **multi-day HRV slope** · RHR modifier |
| **Sleep** | 25% | last night 60% / 3-night mean 40% · **minus sleep-debt penalty** |
| **Fatigue** | 20% | **Form** (fitness − fatigue) from `src/fitness.ts` |
| **Rhythm** | 15% | consecutive training days · yesterday-strain kicker |

**Recovery (40%)**
- Keep `hrvZ`/`zToScore`, but make the baseline **robust and shorter**: 42-day window,
  **median-based** rather than mean-based, so a past suppression block cannot drag the
  centre. (The 60-day window was itself a fix for the opposite failure — see CONTEXT's
  calibration section. 42 + median satisfies both: long enough that a bad fortnight
  can't redefine normal, robust enough that it isn't dragged by one.)
- **New: HRV slope term.** Linear slope of ln(HRV) over the last 5 logged days,
  expressed in SD units per day. Subtract up to 12 points for a sustained decline,
  add up to 6 for a sustained rise. This is the single biggest gap — it is what
  separates "70 ms after four days of decline" from "70 ms on the way back up".
- Keep the RHR modifier exactly as-is.

**Sleep (25%)**
- Last night 60% / 3-night mean 40%, using the existing `sleepComponentScore`.
  - **Implemented 2026-08-02**, also later than the rest of §1: the first pass scored the
    3-night MEAN alone (weighting hours 60 / quality 40 — the right numbers on the wrong
    axis), so a single bad night was diluted to a third of its weight and the one input
    the athlete can actually feel this morning barely moved the score. `sleepTrendScore`
    now takes one slot per night with holes preserved — compacting the array would let a
    two-day-old reading masquerade as last night. Over the 21-day window the component
    now spans **63–93 across 14 distinct values**, and 7/23 (5.5 h last night) is
    correctly its lowest day.
- **New: sleep-debt penalty.** `sleepDebt()` already exists in `src/health.ts` and
  readiness ignores it entirely. Subtract up to 10 points scaled on debt beyond 2 h.
  - **Implemented 2026-08-02**, later than the rest of §1 — it was specced here and
    silently skipped in the first pass. `calculateReadiness` gained a trailing
    optional `sleepNeedHours` (defaulting to `DEFAULT_SLEEP_NEED_H`), threaded from
    `settings.sleepNeedHours` at all 7 call sites so phone and web cannot disagree.
  - Slope is **1.25 pts/h beyond 2 h**, reaching −10 only at the 10 h cap `sleepDebt`
    itself imposes. The first attempt used 2.5 pts/h and pinned the penalty at −10 on
    10 of 21 days at an 8 h need — the same plateau failure this document exists to
    remove. At the user's actual setting (7 h) the penalty spans 0–2 over the window;
    at 7.5 h it spans 0–6.
  - Surfaced as `· −N debt` on the sleep row of both readiness cards and as a sentence
    in the phone info modal, so a lowered sleep score is never unexplained.

**Fatigue (20%)**
- **Delete `loadBalanceFromAcwr` from the readiness path.** Replace with **Form** from
  `src/fitness.ts`, which is a difference rather than a banded ratio and therefore
  cannot plateau.
- Map: Form `+10 → 100` · `0 → 88` · `−15 → 70` · `−30 → 50` · `−50 → 30`, smooth
  piecewise-linear, same shape as `zToScore`.
- Note the sign convention deliberately differs from the chart's zones: for *readiness*
  deeply negative Form means less capacity today, even though the same value is
  labelled "Optimal" on the fitness chart because it is where adaptation happens.
  Document this in both info modals — it is the most confusable thing in the app.
  - Done on the readiness side ("Why negative Form is normal" in the card's modal) and,
    after an audit found only that half in place, on the fitness side too: the phone
    Form chart's subtitle and the web chart's caption now both say the same value lowers
    today's readiness.

**Rhythm (15%)**
- **Consecutive training days** since the last true rest day (using §2's low-day rule).
  This athlete is at **9 consecutive days with load** as of Aug 1 and the model has no
  term for it at all. Full credit at ≤ 2 days, falling to ~40 by 7+ consecutive days.
  - **Built with a deliberate deviation:** the ladder is ≤2 → 100 · ≤4 → 92 · ≤5 → 82 ·
    ≤6 → 70 · ≤7 → 58 · ≤9 → 46 · else 35, so 7 days reads 58 rather than the ~40 asked
    for here. Flattening to ~40 at 7+ would make every value above 7 identical, which is
    the plateau this document exists to remove — and for a six-day athlete the seventh
    consecutive day is common enough that it should not immediately bottom out. The
    ladder still reaches the mid-30s, just further along.
- Fold the existing yesterday-strain kicker in here rather than applying it to the
  composite.

**Also:** the card prints `"{load} · {n}% of wk"` beneath a rating derived from ACWR.
That subtitle is what led the athlete to conclude the rating used weekly projection.
Replace it with the actual driver (Form, and days since rest).
- Done on the phone in the first pass and **missed on the web card**, which still read
  "Load Rating · 3646 pts · 73% of wk" — caught by actually rendering the dashboard
  against the real export during the §9 web check, not by reading the code. The web card
  now mirrors the phone: Fatigue (`form +2.1`) plus a Rhythm row.

**Expected effect** (state honestly in the PR, do not overclaim): recovery penalised by
the four-day slope, fatigue no longer pinned, rhythm penalised for nine straight days →
today lands well below 80. **This will not reproduce Garmin's 44** — different model,
different inputs — but it should move in that direction and, critically, *vary*.

**Files:** `src/readiness.ts`, `src/hrv.ts`, `src/wellness.ts` (curve stays for wellness
only), `src/fitness.ts`, `src/components/TrainingReadinessCard.tsx`, `src/screens/ReadinessScreen.tsx`

---

## 2. Training balance for a 6-day athlete

### 2a. What's wrong

The formula is correct Foster; the **thresholds are wrong for this sport**. For a
perfectly regular week of equal-load days:

| Training days/week | Monotony | Current band |
|---|---|---|
| 4 | 1.15 | Balanced |
| 5 | 1.58 | Repetitive |
| **6** | **2.45** | **Monotonous** |
| 7 | ∞ | Monotonous |

A 6-on/1-off week scores 2.45 **regardless of how much the loads vary**. Foster's 2.0
threshold comes from endurance athletes whose daily load swings tenfold and who take
frequent full rest days. A martial artist training six days a week reads "Monotonous"
essentially always.

Measured 2026-08-01: monotony **2.33**, strain **10,232**, **0 rest days**, 626/day —
flagged Monotonous. But the week's loads ran 106 → 926, a **9× spread**, which is *more*
varied than the 2.45 archetype. The metric punished a genuinely well-structured week.

### 2b. Fixes

- **Rebase the bands** so they discriminate within a 6-day pattern rather than
  condemning it. Target behaviour: a normal 6-day week with real hard/easy contrast
  reads Balanced; the same six days at flat identical load reads Monotonous. Calibrate
  against the real export and state the chosen thresholds in CONTEXT.md.
- **Count low days as rest.** `restDays` currently tests `load <= 0`. The Tuesday sauna
  scored **106 points** and cancelled a rest day the athlete genuinely took. Treat any
  day under ~25% of the window's mean daily load as recovery. Report it as such
  ("1 rest + 1 active recovery") rather than silently reclassifying.
- **Auto-derive training days** from entered activities and **surface the count on the
  card**. Monotony is uninterpretable without it; "2.33" means nothing, "6 training days,
  1 active recovery" means something immediately.
- Rewrite the advice strings so they are actionable for a 6-day athlete — "make one day
  genuinely easy" rather than "take a rest day", which this athlete will not do.

**Files:** `src/training-plan.ts`, `src/components/MonotonyCard.tsx`,
`web/src/components/TrainingBalanceCard.tsx`

---

## 3. Fitness / Fatigue / Form chart — bounds and targets (web)

### 3a. The line escapes the plot

`FitnessChart.tsx` sets p95 axis domains with `allowDataOverflow`, which makes recharts
draw out-of-range points **outside the plot area** rather than clipping them. That is
the overflow being seen. Fix: clamp the plotted series into the domain and mark where a
value was clipped, so the outlier is visible as an outlier rather than as a line
wandering across the card. The p95 domain itself is correct and should stay — one
25-mile hike is worth 6,262 points and would otherwise squash ten months into a sliver.

### 3b. The chart doesn't say what "good" is

Currently it shows three numbers with no reference for whether they are healthy. Add
guidance bands:

- **Fitness (CTL)** — ~30–50 recreational · **50–80 serious amateur** · 100+ elite
  endurance. This athlete is at **52.7**: solidly in the amateur band, and the number
  that matters is its *trend*, not its level.
- **Form (TSB)** — **+5 to +25** race-ready · **−10 to −30** productive overload
  (where fitness is built; expect to feel tired) · **below −30** overreaching ·
  **above +25** sustained means detraining. Currently **−11.5**, i.e. building.
- **Ramp rate** — CTL change per week. **3–7 points/week is sustainable; above 8** is
  the classic injury flag. Not currently computed at all; add it as a readout, since
  it's the number that predicts trouble earliest.

Render these as reference bands on the chart so it interprets itself, and add a short
info panel explaining that negative Form is normal and desirable outside competition.

**Files:** `web/src/components/FitnessChart.tsx`, `src/fitness.ts` (ramp rate)

---

## 3c. Fitness / Fatigue / Form on the PHONE

Currently web-only. Add it to the phone Trends screen, positioned **below "Acute vs
chronic load" and above "Training monotony"** — the three load charts then read as a
progression: volume → balance → fatigue state.

`src/fitness.ts` is already a shared pure module, so this is a rendering job only, no new
math. Reuse the existing `LineChart` component (multi-series, tap-to-tooltip, null-gap
tolerant) rather than introducing a second charting approach.

- Two series on one chart: Fitness (`zelda.rupeeBlue`) and Fatigue (`zelda.rupeePurple`).
- Form on its own compact chart beneath, with the zone bands from §3b.
- A current-state readout (Fitness / Fatigue / Form + zone) mirroring the web card, since
  that is the part read day to day.
- Same p95 axis treatment and clamping as §3a — the 25-mile hike outlier applies here too.

**As built, plus a bug the first pass shipped.** The chart went in without the zone bands,
and — worse — `LineChart`'s left axis ran **0 → max** with no negative range, so
`yAt(negative)` returned a y BELOW the plot rect. Form is negative most of the time:
**12 of the 26 plotted points were rendering outside the chart**, the exact §3a failure
mode reproduced on the phone. `LineChart` now scales `min → max` (`leftMin` is 0 for every
non-negative series, so every other chart in the app renders byte-identically), draws a
dashed zero line only when the axis crosses zero, and takes an optional `bandsLeft` for
reference zones. Verified by reimplementing the scale arithmetic against the real weekly
Form values: 12/26 outside before, **0/26 after**.

The p95 clamping is deliberately NOT ported. The phone samples one point per week end, and
measured on the real export that alone bounds the series: the daily series reaches
form −117 / fatigue 181, the weekly-sampled series only −28..24 / max 80. Adding the
machinery would have been cargo-culting the web's fix for a problem the phone does not
have. Bands are clipped into the data-driven axis rather than widening it, for the same
reason — letting a band edge set the floor pushed it to −100 for a series that never went
below −28.

**Files:** `src/screens/TrendsScreen.tsx`, new `src/components/FitnessCard.tsx`

---

## 4. Body battery — correcting a bad calibration

⚠️ **The existing calibration is wrong, and so was the first draft of this section.**
Both errors came from the same mistake: comparing the model's *wake value* against a
Garmin series that is actually the *overnight charge*.

### 4a. What the Garmin data actually is

The `Body Battery` column in the sleep CSV is **the overnight charge — the amount gained
during sleep — not the value at wake.** Verified against the Garmin Body Battery 4-week
screens: `High − Low` reproduces the CSV column within 1 point on **12 of 20 days**
(e.g. Aug 1: High 59, Low 7, CSV 52).

The correct ground truth for the model's `morning` is therefore the **daily High**, not
the CSV column.

### 4b. `MORNING_CHARGE_OFFSET = 15` should be roughly **zero**

Re-scored against the High series across 20 days:

| | vs overnight-charge (what was used) | vs daily High (correct) |
|---|---|---|
| correlation | 0.955 | **0.844** |
| mean bias | ~0 after the −15 offset | **−13.6** (model reads LOW) |
| MAE | 4.6 | **13.6** |

The −15 offset was introduced to fix an apparent 15-point over-read that was an artifact
of the wrong comparison. Against the right series the model now reads **13.6 points too
low, every day**. Aug 1: model 59, Garmin High 59 — the one day it happens to agree.

**Action:** re-derive the offset against daily High values (expect it to land near 0,
i.e. effectively removed). Correct the calibration record in CONTEXT.md, which currently
cites r = 0.955 as evidence for a constant that the evidence does not support.

### 4c. Flooring at zero is NOT a defect — drop that argument

Garmin's own daily **Low is ≤ 9 on 17 of 20 days, and exactly 5 on 13 of them.** The
reference implementation bottoms out routinely. The first draft of this section argued
the app must not floor; that argument is withdrawn. Whatever the divisor becomes, it
should not be chosen to keep the number off the floor.

### 4d. Awake drain looks too low

Aug 1 gives a rare clean data point. Garmin: 59 at wake (08:30) → **31 at 15:20**, a
28-point drop over 6.83 h awake ≈ **4.1 pts/h** — and Garmin **did not see the BJJ**
(11:00–12:30 was recorded on a separate HR strap). The app uses `BASE_DRAIN_PER_H = 2.0`.

Careful: Garmin's 4.1 pts/h *includes* ambient activity and stress, which the app models
separately as training drain. Raising the app's awake rate to 4.1 would double-count.
Re-derive both constants **together** against the High → Low trajectories, and validate
that a rest day and a hard training day land in visibly different places.

**As built (2026-08-02, later than the rest of §4 — the first pass fixed the charge and
skipped this).** Grid-searched both constants against the 20 High → Low trajectories.
`BASE_DRAIN_PER_H` **2.0 → 3.0**: MAE 18.1 → 10.1, bias −16.6 → −0.6, training days
+1.7. `LOAD_DRAIN_DIVISOR` **stays 25** — the unconstrained fit wants 59 because Garmin
barely separates a hard session from a rest day, and taking it would price a 900-pt BJJ
session at 15 points instead of 36, i.e. exactly the advantage §4e says to protect. The
warning above was right: the zero-load days imply 3.85 pts/h, but that plus the training
term over-drains training days by +16 and floors 15 of 20 days at six distinct values —
the plateau failure. 3.0 is the documented compromise; the residual −13.7 on rest days is
accepted. Validated: 7/28 (light) ends at 27, 7/29 (hard) at 0; the model floors on 6 of
20 days against Garmin's own 17 of 20; and `overnightCharge` bias against the sleep
column fell from −14.7 to 0.1 as a side effect.

### 4e. This is where the app can beat Garmin

Garmin read 31 at 15:20 having completely missed 90 minutes of hard sparring. The app
read 5 having counted it, and the athlete's own report — "I feel pretty drained right
now" — sides with the app. Same coverage advantage as the fitness chart: **the app sees
training Garmin doesn't.** Calibrate the *shape* against Garmin, but do not treat
Garmin's value as truth on days it missed a session.

**Files:** `src/health.ts`, and the calibration record in `CONTEXT.md`

---

## 5. This Week — day-level visibility

Completed sessions in the week list are sorted by date but **`SessionCard` never renders
the date** — only start time. In a week view every card looks like it could be any day,
so day-to-day load variation is invisible. This is the same information gap that makes
training balance feel opaque: the athlete is being told a week is "monotonous" while
having no way to see the shape of the week.

- Add an optional date label to `SessionCard` for multi-day lists (Today's list keeps
  time-only — the date is redundant there).
- Add a **per-day load breakdown** to `WeekScreen` — seven small bars, one per day, with
  the day letter. Makes the week's actual distribution legible at a glance and gives the
  monotony number something to point at.

**Files:** `src/components/SessionCard.tsx`, `src/screens/WeekScreen.tsx`

---

## 6. Routine-aware daily insight

`generateDailyInsight` builds a 14-day context of raw sessions and logs. It does not
know the athlete's *pattern*, so it proposes rest days that were never going to be taken
and its advice is routinely ignored — which makes the whole card, and its per-call cost,
worthless.

Feed it structure rather than only history:

- **Weekly pattern** derived from the last 4–6 weeks: typical training days per week,
  which weekday usually holds which activity (BJJ 6×/wk, lifts Thu/Fri, sauna Tue,
  run Wed), and typical session load by type.
- **Current state**: monotony + training-day count, ACWR, Fitness/Fatigue/Form,
  consecutive training days, sleep debt.
- **Sharpen the system prompt**: advice must fit *within* the existing routine. Prefer
  "make Thursday's lift lighter" or "keep Wednesday's run easy" over "take a rest day".
  Only recommend a full rest day when the recovery signals genuinely justify overriding
  the athlete's schedule, and say why in terms of the specific readings.

**Files:** `src/api/insights.ts`, `src/api/anthropic.ts` (prompt only)

---

## 6b. Health Snapshot — expandable detail + history

The card shows one number with no way to see how it got there, and no history.

- **Expandable.** Tapping the card expands it to show the day's arc explicitly:
  **overnight charge → morning value → training drain → awake drain → current value.**
  The components already exist on the `BodyBattery` return type (`morning`,
  `trainingDrain`, `awakeDrain`); they are simply not surfaced.
- **Overnight charge** becomes a first-class displayed value. Per §4a this is what the
  Garmin sleep export actually reports, so it is directly comparable to what the athlete
  sees in Garmin — unlike the modelled wake value.
- **7-day high/low trend.** A small chart of each day's peak and trough, mirroring
  Garmin's own Body Battery 4-week view. This is the display that makes the number
  interpretable: a day ending at 5 means nothing alone, but "ended at 5 for the fourth
  day running" means a great deal.
- **Day navigation.** ‹ › stepper (and/or horizontal swipe) to review previous days'
  battery and biometrics, following the `DayDetailScreen` pattern where the displayed
  date is local state seeded from today.

**Files:** `src/components/HealthSnapshotCard.tsx`, `src/health.ts` (expose a
`bodyBatteryRange(logs, sessions, date)` returning the day's high/low for the trend)

**As built.** `src/health.ts` gained `overnightCharge()` (today's morning minus where
yesterday ended — the value that matches Garmin's sleep screen, returning `undefined`
rather than a modeled guess when neither day has a log) and `bodyBatteryHistory()`.
The card tracks `expanded` + `viewDate` locally; every derived value reads the VIEWED
day, not the prop, and collapsing resets to today so it can never reopen stale. The
range chart is local SVG — `BarChart` cannot draw bars that start off zero.

**Worth knowing:** no daily log in the 2026-08-01 export carries `bodyBattery`, so
`bodyBattery()`'s `measured` branch never fires in practice today and the modeled
path is what everyone sees. On Aug 1 the model reads high 75 / charge 44 against
Garmin's 59 / 52.

---

## 6c. Training readiness info modal — fix and simplify

Two problems, one structural and one editorial.

- **It is cut off at the bottom with no scroll.** `InfoModal` needs its content in a
  `ScrollView` with the modal height capped, so long content is reachable. Check every
  other consumer of `InfoModal` at the same time — this affects all of them, not just
  readiness.
- **It is bloated.** Keep: what the score means, the component weights, and the live
  numbers driving today's value. Cut: the methodology essay. The z-score explanation can
  compress to one sentence. A user opening an info modal wants "why is it 62 today", not
  a statistics lecture.

**Files:** `src/components/InfoModal.tsx`, `src/components/TrainingReadinessCard.tsx`

---

## 6d. Today header — density

The top of Today is sparse and the right side has dead space.

- Add the **year** to the date line.
- Tighten the empty space in the top-right without relayouting — the streak chip,
  days-ring and action buttons keep their positions and roles.
- Explicitly NOT a redesign. Minimal diff.

**Files:** `src/screens/TodayScreen.tsx`

---

## 6e. Weekly planning templates

The single biggest workflow gap: this athlete trains a **fixed weekly pattern** and has
to hand-enter it every week.

**The model.** A `WeeklyTemplate` holds a name plus seven day-slots, each with zero or
more planned activities (type + optional subtype/duration). Example:

| Mon | Tue | Wed | Thu | Fri | Sat | Sun |
|---|---|---|---|---|---|---|
| BJJ | Rest | Run + BJJ | Lift | BJJ | BJJ | Lift |

- **Max 5 saved versions.** Enforce at the storage layer, not just the UI.
- New storage key `training_weekly_templates`, included in `exportAllAsJson` /
  `importAllFromJson` / `mergeStores` (whole-record LWW — no structural merge change).

**Which week does it apply to.** Wednesday is the cutoff:

- **Mon–Wed** → the **current** week
- **Thu–Sun** → **next** week

⚠️ The request phrased this two ways ("next week if before Sunday/Monday… Wed can be the
cutoff"). Implement the Wednesday rule above, but **always show which week is targeted
and let the user switch** before applying, so the default being wrong is never costly.

**Planning Mode screen.**
- Grid of the seven days with the planned activities for the targeted week.
- **Apply a saved template** in one tap; **save the current week as a template**; edit
  a template by adding/removing default planned activities per day.
- Applying is **additive and non-destructive**: it adds `Planned` sessions and must
  never overwrite or delete anything already `Completed`. Skip a day-slot when a
  matching completed session already exists there.
- Sessions created this way use `TYPE_DEFAULTS` for duration/intensity and status
  `Planned`, so the existing projected-load machinery works unchanged.

**Files:** `src/types.ts`, `src/storage.ts`, `src/defaults.ts`, new
`src/screens/PlanningScreen.tsx`, `src/navigation.ts`, `src/screens/AddTabScreen.tsx`
(entry point)

**As built.** The rules live in a new pure module `src/weekly-template.ts` (the 18th —
`check-pure-core` updated), so they are testable without RN and available to web later:
`targetWeek`, `weekOffsetLabel`, `templateDaysFromWeek`, `applyTemplateToWeek`,
`describeTemplate`.

- **Slots are Monday-first ALWAYS**, independent of `weekStartsOn`. A template describes
  a routine, not a calendar; if slots followed the setting, flipping it would silently
  rotate every saved template by a day. `applyTemplateToWeek` maps slot → date, so a
  Sunday-start week still puts the Monday slot on Monday (verified: with weekStart
  2026-08-02 the Sunday slot lands on 8/2 and the Monday slot on 8/3).
- **The Wednesday cutoff is generalised to its intent**: the first three days of YOUR
  week target that week, after that the next one. Taken literally, "Thu–Sun → next week"
  breaks for a Sunday-start user — on Sunday it would skip the week that just began.
  This reduces to exactly Mon–Wed for Monday-start weeks and Sun–Tue for Sunday-start.
  The header names the week either way and the ‹ › stepper overrides it.
- **Applying is additive**, skips days that already have that activity in any state
  except Skipped/Moved, and skips days already past. Verified: re-applying the same
  template creates 0 sessions, and applying on Thursday only fills Thu–Sat.
- Cap of 5 is enforced in `saveWeeklyTemplates` (oldest dropped), not just the UI, since
  sync and import can both introduce templates the screen never saw.
- `weeklyTemplates` joins `exportAllAsJson` / `importAllFromJson` / `SyncCollections` /
  the web `AppStore`, so it round-trips through cloud sync like everything else.

---

**As built — and it was HALF built until an audit caught it.** The commit that closed §6
rewrote the system prompt to reason about Form, the HRV slope, monotony and consecutive
training days, and imported `deriveRoutine`/`describeRoutine`/`calculateMonotony`/
`calculateFitnessSeries`/`sleepDebt` into `insights.ts` — **but never called any of them**.
The imports sat dead while the prompt instructed the model to weigh numbers that were
nowhere in its context, which is worse than omitting the instruction: it invites
invention. `buildContext` now emits a routine block (`describeRoutine`, per weekday, from
the real six-week history) and a state block (readiness with all four components, the
recovery z and 5-day ln(HRV) slope, consecutive training days, sleep debt, Fitness/
Fatigue/Form, EWMA ACWR with the adapted weekly band, and the monotony band with its
training/rest/active-recovery day counts). Verified by capturing the actual request body
with `fetch` stubbed — no network call — and reading the prompt the model would receive.

---

## 7. Systems-level observations

No code. Worth recording because it is the most transferable lesson here.

1. **Plateaus kill metrics.** Three separate features failed identically — ACWR, Load
   Rating, monotony — because each has a wide band inside which the output never
   changes. Any new metric must be checked against the athlete's *normal* week before
   it ships.
2. **Absolute thresholds imported from other sports are usually wrong.** Foster's
   monotony bands, Friel's TSB zones and the ACWR 0.8–1.3 window all come from endurance
   populations. They need re-anchoring against this athlete's own distribution, exactly
   as the HR zone references were in v8.
3. **The recurring blind spot is direction, not level.** HRV at 70 ms is unremarkable;
   HRV falling for four straight days is the signal. Several metrics score a point in
   time when the derivative carries the information.
4. **Coverage beats sophistication.** The single largest accuracy win in this app was
   not a better formula — it was counting the lifting sessions Garmin never sees. 122 of
   139 sessions are manual. Any future integration should be judged on coverage first.

---

## 8. Explicitly out of scope

Notifications beyond the existing morning reminder; nutrition changes; per-activity load
formula changes (no `CURRENT_LOAD_MODEL_VERSION` bump); phone parity for the fitness
chart; the EAS rebuild (already owed separately for the icon, `expo-notifications` and
the Health Connect removal).

---

## 9. Verification checklist

- `npx tsc --noEmit` (root) clean · web `tsc` clean · `node scripts/check-pure-core.mjs`
  OK · `npx tsx scripts/merge.test.ts` passes · `npx expo export --platform android`
  clean · `cd web && npx vite build` clean.
- **Scratchpad tsx suites against the REAL 2026-08-01 export:**
  - Readiness **varies** across the 21-day window — assert the fatigue component takes
    more than 3 distinct values (it currently takes exactly 3, and 100 on 16/21 days).
  - Today's readiness lands materially below the current 80.
  - Tuesday 2026-07-28 (106-pt sauna) counts as active recovery, not a training day.
  - A flat 6-day week still reads Monotonous; the real 9×-spread week does not.
  - Body battery morning charge tracks Garmin's daily **High** (not the sleep CSV
    column) with mean bias under ~5 points across the 20-day window.
  - A rest day and a hard training day end in visibly different places. Do NOT
    assert the value stays off zero — Garmin's own low is 5 on 13 of 20 days.
  - Ramp rate computes and lands in a sane range for the export.
- On-device sanity: readiness card explains its new drivers; Week screen shows dates and
  the per-day bars; balance card shows the training-day count.
- Web: render against the real export and confirm **no line escapes the plot area** at
  all three ranges, and that the guidance bands render.
  - **Done 2026-08-02.** Loaded the real 139-session export into the dashboard and
    measured every plotted path's bounding box against the grid rect at 12w / 26w / 52w:
    **0 escaping paths at every range**, 4 fitness bands + 5 Form bands rendering, no
    console errors. This is also the check that caught the stale web readiness card.

## 10. When finished — update the documentation

- **CONTEXT.md**: readiness section (new weights + components), the training-balance
  rebase with chosen thresholds, fitness-chart targets, and a note in the calibration
  section recording the plateau finding. **Correct the body-battery entry**: it cites
  r = 0.955 against what turned out to be the overnight-charge series, and states a
  −15 offset that the correct comparison does not support. Record what the sleep
  CSV column actually is (overnight charge = High − Low) so nobody repeats the error.
- **README.md**: "The three numbers" if readiness weighting changed.
- Update the project memory file if conventions changed.
- Keep this file until the owner deletes it; write the implementation record as a fresh
  dated `report.md` per house style, then fold both into CONTEXT.md and delete them.
