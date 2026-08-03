# DESIGN.md

> Aesthetic + animation principles. Read this before adding new screens or components so they feel like they belong.

## North star

A **dark, focused, tactile training tool** with **Zelda-inspired celebration moments**. The day-to-day UI is calm and high-contrast; rare events (streak milestones, big load jumps) trigger genuine joy via Triforce gold, particles, and "item get" overlays.

The user opens this app multiple times a day. The constant micro-feedback (haptics + press scale + count-ups) creates a steady drip of satisfaction. The rare big celebrations create memorable peaks.

## Color system

Everyday colors live in `src/theme.ts` under `colors`. They are **calm** — no neons, no rainbows. Activity types use distinct hues so the Calendar's multi-dot view is glance-readable.

| Surface | Hex | Use |
|---|---|---|
| `bg` | `#0B0F14` | App background |
| `surface` | `#141A22` | Cards |
| `surfaceAlt` | `#1B232E` | Inputs, recessed surfaces |
| `border` | `#222C38` | 1px borders |
| `text` | `#F2F4F7` | Primary text |
| `textDim` | `#9AA4B2` | Secondary text |
| `textFaint` | `#6B7480` | Tertiary |
| `primary` | `#4F8CFF` | Brand accent (Lift color too) |

Activity tints (in `typeColors`):

- BJJ `#FF6B3D` · Lift `#4F8CFF` · Run `#5DF87A` (light neon green) · Climb `#A78BFA` · **Hiking `#228B22`** (forest green, darker/distinct from Run; icon `footsteps`) · Sauna `#F59E0B` · Plunge `#22D3EE` · Mobility `#2DD4BF` · Rest `#64748B`

### Zelda palette (`src/theme.ts` → `zelda`)

Reserved for **celebration moments only**. Don't use these in normal UI chrome — that dilutes the magic.

| Token | Hex | Use |
|---|---|---|
| `triforceGold` | `#FFD23F` | Item-get, milestones, save checkmark ring |
| `triforceGoldDeep` | `#B8860B` | Outlines on triforce shapes |
| `rupeeGreen` | `#00B86B` | Particle bursts (basic rupee) |
| `rupeeBlue` | `#2EA8FF` | Particle bursts |
| `rupeeRed` | `#E53935` | Particle bursts |
| `rupeePurple` | `#A459FF` | Particle bursts |
| `rupeeSilver` | `#C0C7D1` | Particle bursts |
| `rupeeGold` | `#FFC83F` | Particle bursts |
| `heartRed` | `#FF4D6D` | (reserved for future health-style indicators) |
| `skyTeal` | `#6FDDD9` | BotW magical glow accent, light-zone hero gradient |
| `magicGlow` | `#C6F9FF` | Reserved for future glow/halo effects |
| `parchment` | `#F4E5C2` | Reserved for future "scroll" surfaces |

`rupeePalette` is the array cycled through by `TriforceBurst` particles.

## Animation philosophy

### Three tiers of motion

**Tier 1 — Constant micro-feedback (every touch, every screen open)**
Cheap, near-invisible, but cumulative. If you remove these the app feels dead.
- `Pill`, `QuickAddBar` button, `SessionCard`: press-in scale → 0.92–0.97, press-out spring back, `haptics.tap()` on press.
- All numeric values that can change: `AnimatedNumber` with 500–900ms count-up.
- All screen entries: `FadeInView` with staggered delays.
- Active tab: `AnimatedTabIcon` bounces on focus.

**Tier 2 — Earned moments (every save, every refresh)**
Slightly bigger payoffs for normal user actions.
- Save session: button morphs into `SaveCheckmark` (golden ring draws in, check strokes in), `TriforceBurst` fires from the button, `haptics.success()`.
- Pull-to-refresh on Today: if projected weekly % went up since last open, trigger a burst + success haptic.
- Mark planned → completed: burst + success haptic.
- LoadBar zone transition (Light → Moderate, etc.): 200ms opacity pulse in the new zone's color.
- Smart message typewriter on Today open.
- Hero count-up: weekly % counts from 0 → current over 900ms.

**Tier 3 — Rare jackpots (genuine milestones)**
Should be uncommon enough to remain special.
- `CelebrationOverlay` for streak milestones (4/12/26/52 consecutive weeks of hitting a goal). Modal with rotating dashed ring, Triforce icon, particles, "ACHIEVEMENT UNLOCKED" eyebrow, success haptic.

### Easing defaults

- Standard fades and translates: `Easing.out(Easing.cubic)` for entries, `Easing.in(Easing.cubic)` for exits.
- Springs for press-out, scale-bounce, tab icon: `damping: 8–12, stiffness: 200–320`. Lower damping for celebration springs (more wobble).
- Count-up: 700–900ms feels alive without being slow. Faster = unnoticeable; slower = annoying.

### Stagger pacing

Card cascades on screen open use 60–80ms increments. Too tight feels chaotic; too loose feels sluggish. (Calendar streak chips no longer use a scale/move "ignition" — they carry a continuous gradient sheen in the activity color instead.)

### Performance rules

- Animate styles via `useAnimatedStyle` (UI thread), never via setState in a loop.
- `AnimatedNumber` uses the TextInput-animated-text trick to avoid React re-renders mid-tween.
- `TypewriterText` uses JS setInterval — fine for ≤ 200 char strings. For long strings, switch to a sharedValue + animatedProps approach.
- `TriforceBurst` mounts ~18–26 particles. Don't go past 40 without testing on a midrange Android.
- Linear gradients can be expensive on Android. Only one per screen (hero card).

## Typography

- Display headlines: `fontSize.display` (34), weight 800/900, `letterSpacing: -0.5`
- Section titles: `fontSize.lg` (17), weight 700
- Body: `fontSize.md` (15)
- Meta labels: `fontSize.xs` (11), weight 700, `letterSpacing: 0.4`, often `textTransform: uppercase` for that "HUD" feel

## Layout

- Card padding: `spacing.md` (12)
- Card border-radius: `radius.lg` (16)
- Pill radius: `radius.pill` (999)
- Section vertical rhythm: `spacing.md` gap between cards, `spacing.lg` between sections
- Container padding: `spacing.lg` (16) horizontal, `spacing.sm` (8) top

## Iconography

- Ionicons throughout (no other icon library).
- Activity icons are in `typeIcons` — flame for BJJ, barbell for Lift, walk for Run, etc.
- Reserve `flame` (filled) for **active streaks**. Inactive streak chips use the activity's own icon instead.

## Sound (future)

`src/sounds.ts` is a stub. The Zelda direction calls for:
- `playItemGet()` on `CelebrationOverlay` open (item-get jingle)
- `playRupee()` on each particle batch in `TriforceBurst` (small ding)
- `playSecret()` on streak ignition / pull-to-refresh celebration
- `playChestOpen()` on hero gradient transition into a new zone

Drop short, royalty-clean chimes into `assets/sounds/` and wire them up with `expo-audio` (bundled with SDK 54). Keep clips ≤ 1s.

## Charts

Settled 2026-08-02 after an on-device pass. The components are
`src/components/LineChart.tsx` and `BarChart.tsx`; both are hand-rolled SVG,
no charting library.

### Bars or lines?

**Lines** for continuous quantities read as a trend: weekly load, workout
minutes, miles run, acute vs chronic, fitness/fatigue, form, monotony, and the
per-day miles and BJJ-load charts on This Week.

**Bars** for discrete counts and within-period comparisons: sessions per week
(four sessions is not 4.0), load by day, per-activity counts.

A **derived** series must never look like a measured one. The ACWR ratio rides
the right axis as a thin dashed line with no dots, because it is the other two
divided by each other.

### Line treatment

- Stroke `2.4px`, round caps and joins. A dashed reference series drops to
  `1.6px` at 75% opacity so it cannot compete with a measurement.
- Dots are **rings** (page-background fill, coloured stroke) and are **sized by
  density**: `3.8px` at ≤ 16 points, `2.6` at ≤ 30, `1.8` at ≤ 60, none beyond.
  A 56-point daily series drawn with weekly-sized dots beads into an unreadable
  string of circles.
- `area` fills with a top-down gradient at `0.28 → 0.02` opacity. Use it when
  the series is a *base* something else sits on (fitness under fatigue) or when
  an empty period should read as a dip rather than as missing data (miles).
- Axis maxima come from a nice-number ladder that includes the in-between steps
  (`1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 7.5, 8, 9, 10`). The old `[1, 2, 2.5, 5,
  10]` put a 6,000-point series on a 10,000 axis — two fifths of the chart
  empty. Nothing should waste more than ~15% of its height.
- The left axis runs `min → max`, not `0 → max`. It ran `0 → max` until
  2026-08-02, which drew every negative point BELOW the plot rect — 12 of 26
  Form points were escaping the chart.
- Reference bands (`bandsLeft`) are clipped into the data-driven axis. A band
  must never widen the axis; the data decides the range and the band decorates
  it.
- `showLatest` turns the legend into a name-over-latest-value readout in the
  top right. The current number is what a chart is usually consulted for, and
  making someone tap for it is a poor trade.

### Bar treatment

- Bars cap at `18px` wide with a `2px` gap. The **slot** keeps its full width so
  x-positions and hit targets are unchanged; only the drawn bar narrows.
- The whole column is the tap target, not just the bar.
- Axis labels can be terse where the tooltip is not: the day axis reads `S`, the
  tooltip reads `Saturday` (`BarPoint.tooltipLabel`).

---

## Modals and touch

Two rules, both learned from bugs that shipped.

**Never put a `Pressable` above a scrollable.** A `Pressable` ancestor claims the
Android touch responder and the `ScrollView` inside it silently stops scrolling.
Tap-outside-to-dismiss must be an absolutely-positioned **sibling behind** the
card, never a wrapper around it. This froze the `InfoModal` body and all three
columns of `DurationWheel` at once.

**A backdrop carries no padding.** An absolutely-positioned child is laid out
inside its parent's padding box, so padding on the backdrop leaves a dead ring
around the card that ignores taps. The inset comes from the card's own width.

**A bare `<Modal>` draws from y=0**, under the status bar and over the gesture
bar. Screens in the navigator get their insets from it; a raw Modal has to ask
via `useSafeAreaInsets` — full-screen ones need `paddingTop`, bottom sheets need
`paddingBottom`.

**Give a fragile gesture a second way in.** The duration wheel's rows are
tappable as well as scrollable, because a scroll gesture is exactly the thing a
stray ancestor can silently break.

---

## Motion budget: the emblem

`HolyMoonlightSword` is the one always-on animation in the app, so its cost is
capped and written into the component header. Current budget: **three animated
groups**, all on the UI thread — the aura breathes (`0.22 → 1.00` over 1.9s), a
second larger aura swells in **antiphase** beneath it so the glow never flattens
to a single dim state, and a glint sweeps the blade every 3.6s. No geometry is
recomputed per frame.

It was originally `0.45 → 0.80` over 2.6s, which was real motion nobody could
see — the emblem read as a static image. If you widen it further, widen the
budget note too rather than quietly exceeding it.

---

## Copy: Today's Read

The sentence under the readiness ring. Rules, from `src/messages.ts`:

- **One sentence**, `claim — action.`, at most **120 characters**.
- The claim never carries its own em-dash — the renderer supplies one, and two
  in a sentence reads as a typo.
- **Name the thing, not the number you already show.** The card has a ring for
  the score and a bar for the volume; the sentence's job is what neither can
  show. It spent years restating the progress bar directly beneath it.
- **Modify the usual session, never propose skipping it.** "Keep tonight's
  rounds light" lands with someone who trains six days a week; "take a rest day"
  gets ignored. Same rule as the AI insight prompt.
- Missing data is not a value. A stored `sleepHours: 0` means *unlogged*, and
  saying "Only 0.0 h last night" is worse than saying nothing.

---

## Don't-do list

- No emojis as core UI elements (the user didn't ask for them and they'd clash with the Zelda restraint).
- No rainbow gradients. The hero gradient shifts subtly by zone color only.
- No screen-wide background animations (too much motion behind content fatigues).
- No confetti — `TriforceBurst` is the Zelda-equivalent and we should commit to it over generic celebration libraries. (We added `react-native-confetti-cannon` to package.json as a fallback, but unused so far.)
- No motion on text that the user is reading. The typewriter is the only exception, and it runs once on open.
- No metric on screen that cannot move. See CONTEXT.md's design rules — this is an aesthetic rule as much as a statistical one, because a number that never changes trains the eye to skip the card it sits on.

## Accessibility

- Press targets ≥ 44pt on any tappable.
- Color contrast: tested against `colors.text` on `colors.surface`; meets WCAG AA.
- All animations respect that they should still leave the final state visible if the animation is interrupted (i.e. don't gate content visibility on the animation completing).
- Future: respect `AccessibilityInfo.isReduceMotionEnabled()` and skip Tier-3 celebrations / shorten Tier-1 counts. Not implemented yet — flagged in ROADMAP.
