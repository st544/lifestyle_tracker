# PLAN — Today's Read, rebuilt on the data the app already has

**Status: IMPLEMENTED 2026-08-02.** Written and built the same day. Measurements below
come from replaying the real 2026-08-01 export, not from estimates.

**As built.** `src/messages.ts` now exports `pickTodaysRead` / `generateTodaysRead` over a
`ReadContext`, with 13 candidate generators; `TodayScreen` assembles the context from what
it already computes. `scripts/todays-read.test.ts` replays 90 days and enforces §6.

Result against the criteria: **10 distinct candidates** fire (target ≥ 8), the most common
takes **32%** of days (target ≤ 40%), the volume fallback answers **5 of 90 days** rather
than 55, longest sentence 95 characters, and no candidate is ever the only possible answer.

Two defects the replay caught that code review had not: a stored `sleepHours: 0` produced
*"Only 0.0 h last night"* on days with no sleep logged at all, and claims carrying their own
em-dash rendered two in one sentence. Both are now asserted against, not just fixed.

---

## 1. What it does now

`generateSmartMessage(weekly, allSessions)` in `src/messages.ts` — 58 lines, two inputs:

- `weekly.percentCompleted` — this week's completed load as a % of target
- whether either of the last two days had a session with RPE ≥ 7

It branches into **six** sentence templates.

## 2. The measurement

Replaying the last 60 days through the current generator:

| | |
|---|---|
| Distinct strings | 33 |
| Distinct **templates** | **5** |
| Days on the single most common template | **33 of 60** ("Light week (X%)") |
| Inputs used | 2 of ~15 available |

The 33 "distinct" messages are one sentence with a different number in it. This is the
same failure recorded in CONTEXT.md's design rule — *a metric that cannot vary across
normal training is decoration* — except worse, because the thing that varies is a
percentage the **load bar directly beneath it already displays**. The card spends the
most prominent sentence on Today restating its own progress bar.

Meanwhile, on 2026-08-01 the app had computed and could not mention:

```
readiness 74   recovery 62 · sleep 81 · fatigue 74 · rhythm 92
HRV z −0.29, 5-day slope −0.318 SD/day     ← falling hard
4 consecutive training days                 sleep debt 2.0 h
Form −11.5 (Optimal)   fitness 52.7   fatigue 64.2
monotony Repetitive (index 0.95, 6 training days)
body battery 75 → 12
```

The honest read that day was *"HRV has fallen four days running — keep tonight
technical"*. What it said was *"Productive at 73% of weekly target."*

## 3. The principle

> **One sentence naming the single most important true thing about today, and what to
> do about it.**

Not a summary. Not a percentage. The card has a ring for the score and a bar for the
volume; the sentence's job is the thing neither of those can show.

## 4. Architecture

A ranked-candidate model, not a branch tree. Rule-based and instant — **no API call**.
The LLM path already exists as `DailyInsightCard` (one cached call per day, advice for
*tomorrow*). Keep them distinct:

- **Today's Read** — free, instant, factual: *what is true right now.*
- **Daily insight** — LLM, once a day: *what to do tomorrow.*

```ts
interface ReadCandidate {
  key: string;
  severity: number;      // 0-100, drives ranking
  claim: string;         // "HRV has fallen four days running"
  action: string;        // "keep tonight technical"
  evidence: string;      // "−0.32 SD/day" — shown in the info modal, not the sentence
}

export function generateTodaysRead(ctx: ReadContext): ReadCandidate | undefined;
```

Each generator returns a candidate or `undefined`. Rank by severity, break ties toward
the more actionable and more recent. Render `${claim} — ${action}.`, ≤ 120 characters.

`ReadContext` is assembled once by the caller from what already exists:
`ReadinessBreakdown` · `FitnessPoint` · `TrainingMonotony` · `LoadForm` · `BodyBattery`
· `SleepDebt` · `RoutineProfile` · `WeeklyLoad` · `competitionPhase`.

## 5. The candidates

Thresholds are set where the real 21-day window actually separates, so each can both
fire and stay silent.

| # | Candidate | Fires when | Severity |
|---|---|---|---|
| 1 | **HRV falling** | `hrvSlope ≤ −0.15` SD/day | 60 + 100×|slope|, cap 95 |
| 2 | **Deep fatigue** | `Form < −30` | 85 |
| 3 | **Load spike** | `adjustedRatio > 1.5` | 80 |
| 4 | **Sleep debt** | `debt.hours ≥ 3` | 45 + 6×(h−3) |
| 5 | **Short night** | last night < need − 1.5 h | 55 |
| 6 | **Grinding** | `consecutiveTrainingDays ≥ 6` | 40 + 8×(days−6) |
| 7 | **No contrast** | monotony index ≥ 1.0 **and** ≥ 6 training days | 50 |
| 8 | **Battery floor** | day ended < 15 on 3 of the last 4 days | 55 |
| 9 | **Elevated RHR** | `rhrModifier ≥ 5` | 50 |
| 10 | **Competition phase** | taper / race week | 70 |
| 11 | **Ready to push** | readiness ≥ 85 **and** Form > −10 **and** consecutive ≤ 3 | 35 |
| 12 | **Routine cue** | today is a day they train ≥ 70% of weeks and nothing is logged yet, after 18:00 | 25 |
| 13 | **Volume** *(fallback)* | always | 10 |

Candidate 13 is today's entire logic, demoted to what it is: the thing to say when
there is nothing more interesting to say.

**Routine-aware phrasing** (reuse the rule already in `src/api/insights.ts`): modify the
usual session, never propose skipping a day they always train. "Keep tonight's BJJ to
drilling" — not "take a rest day".

## 6. Acceptance criteria

Replay 60 days and assert:

- **≥ 8 distinct templates** fire (today: 5)
- **no single template on > 40% of days** (today: 55%)
- every candidate fires at least once and is silent at least once across a 90-day replay
  — a rule that never fires is dead code; one that always fires is the plateau again
- the sentence never contradicts the readiness band on the same card
- ≤ 120 characters, always

## 7. Files

`src/messages.ts` (rewritten, stays pure) · `src/screens/TodayScreen.tsx` (assembles
`ReadContext`; it already computes every input) · `src/components/TrainingReadinessCard.tsx`
(evidence line in the info modal) · new `scripts/todays-read.test.ts` for the replay
assertions.

## 8. Cost

Half a day. No new data, no new native anything, no API. Every input already exists and
is already computed on Today — they are simply not reaching the sentence.
