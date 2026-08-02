/**
 * Weekly planning templates — a saved seven-day routine that can be stamped
 * onto a week as Planned sessions.
 *
 * WHY: this athlete trains a fixed weekly pattern (BJJ most days, lifts on two,
 * a run midweek) and had to hand-enter all of it every week. The projected-load
 * machinery, the week ring and the training-balance metrics all read Planned
 * sessions, so the cost of not entering them was not just typing — the whole
 * forward-looking half of the app went dark until the week was already over.
 *
 * TWO DELIBERATE CHOICES worth not undoing:
 *
 *  - **Slots are Monday-first, always** (index 0 = Monday), independent of the
 *    `weekStartsOn` setting. A template describes a ROUTINE ("I lift Thursdays"),
 *    not a calendar. If the slots followed the setting, flipping the setting
 *    would silently rotate every saved template by a day.
 *  - **Applying is additive and never destructive.** It only ever adds Planned
 *    sessions, and skips any day that already has a session of that type in any
 *    state other than cancelled. Re-applying the same template is therefore a
 *    no-op rather than a duplicate-maker.
 *
 * PURE module (RN-free — consumed by web/; guarded by check-pure-core).
 */

import { Session, SessionInput, SessionType, WeeklyTemplate, WeeklyTemplateSlot } from './types';
import { TYPE_DEFAULTS } from './defaults';
import { parseDateString, toDateString, weekRange } from './dates';
import { addDays } from 'date-fns';

/** Hard cap on saved templates. Enforced in storage, not just the UI. */
export const MAX_WEEKLY_TEMPLATES = 5;

/** Monday-first day labels, matching the slot indices. */
export const TEMPLATE_DAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

/** Slot index (0 = Monday) for a date. */
export function slotIndexForDate(date: string): number {
  return (parseDateString(date).getDay() + 6) % 7;
}

/** An empty seven-day slot array. */
export function emptyTemplateDays(): WeeklyTemplateSlot[][] {
  return [[], [], [], [], [], [], []];
}

export interface TargetWeek {
  /** YYYY-MM-DD of the week start, honouring `weekStartsOn`. */
  weekStart: string;
  weekEnd: string;
  which: 'current' | 'next';
}

/**
 * Which week a template should default to applying to.
 *
 * The rule as specced is "Mon–Wed → this week, Thu–Sun → next week". Expressed
 * literally that breaks for a Sunday-start week: on Sunday it would target the
 * week AFTER the one that just began, skipping a whole fresh week. So the rule
 * is generalised to its actual intent — **the first three days of your week
 * plan that week, after that you are planning the next one** — which reduces to
 * exactly Mon–Wed when weeks start on Monday, and to Sun–Tue when they start on
 * Sunday.
 *
 * The UI must still show which week is targeted and allow switching; the
 * default being wrong should never be expensive.
 */
export function targetWeek(
  today: Date,
  weekStartsOn: 'monday' | 'sunday',
  offsetWeeks = 0,
): TargetWeek {
  const { startStr } = weekRange(today, weekStartsOn);
  const daysIn = Math.round(
    (parseDateString(toDateString(today)).getTime() - parseDateString(startStr).getTime()) / 86_400_000,
  );
  const shift = (daysIn <= 2 ? 0 : 1) + offsetWeeks;
  const start = addDays(parseDateString(startStr), shift * 7);
  return {
    weekStart: toDateString(start),
    weekEnd: toDateString(addDays(start, 6)),
    which: shift <= 0 ? 'current' : 'next',
  };
}

/**
 * Plain-language label for the week beginning `weekStart` relative to today.
 * The stepper can walk anywhere, so the header must not just say
 * "this week / next week" off the default rule — it has to name what is
 * actually on screen before anything gets written to it.
 */
export function weekOffsetLabel(
  weekStart: string,
  today: Date,
  weekStartsOn: 'monday' | 'sunday',
): string {
  const { startStr } = weekRange(today, weekStartsOn);
  const diff = Math.round(
    (parseDateString(weekStart).getTime() - parseDateString(startStr).getTime()) / (7 * 86_400_000),
  );
  if (diff === 0) return 'This week';
  if (diff === 1) return 'Next week';
  if (diff === -1) return 'Last week';
  return diff > 0 ? `In ${diff} weeks` : `${-diff} weeks ago`;
}

/** The seven dates of the week beginning `weekStart`, in calendar order. */
export function weekDates(weekStart: string): string[] {
  const start = parseDateString(weekStart);
  return Array.from({ length: 7 }, (_, i) => toDateString(addDays(start, i)));
}

/** Sessions that block a slot: anything not explicitly abandoned. */
function occupiesSlot(s: Session): boolean {
  return s.status !== 'Skipped' && s.status !== 'Moved';
}

/**
 * Turn a week of existing sessions into template slots, so "save this week as a
 * template" needs no re-entry. Skipped/Moved sessions are left out — they are
 * what did NOT happen, and a routine built from them would be wrong.
 */
export function templateDaysFromWeek(
  sessions: Session[],
  weekStart: string,
): WeeklyTemplateSlot[][] {
  const dates = weekDates(weekStart);
  const days = emptyTemplateDays();
  for (const s of sessions) {
    const idx = dates.indexOf(s.date);
    if (idx < 0 || !occupiesSlot(s)) continue;
    const slotIdx = slotIndexForDate(s.date);
    if (days[slotIdx].some((slot) => slot.type === s.type)) continue; // one slot per type per day
    days[slotIdx].push({
      type: s.type,
      subtype: s.subtype,
      durationMinutes: s.durationMinutes,
      intensity: s.intensity,
    });
  }
  return days;
}

export interface TemplateApplication {
  /** Planned sessions to create. */
  toCreate: SessionInput[];
  /** Slots skipped because that day already had a session of the same type. */
  skipped: Array<{ date: string; type: SessionType }>;
}

/**
 * Work out what applying `template` to the week beginning `weekStart` would
 * add. Returns the new sessions rather than writing them — the caller persists,
 * which keeps this module pure and makes the result previewable before commit.
 *
 * `loadScore` is intentionally left off: `addSession` computes it, and a planned
 * session with a hand-set score would drift from the live load model.
 */
export function applyTemplateToWeek(
  template: WeeklyTemplate,
  weekStart: string,
  existing: Session[],
  now: Date = new Date(),
): TemplateApplication {
  const dates = weekDates(weekStart);
  const byDate = new Map<string, Session[]>();
  for (const s of existing) {
    if (!dates.includes(s.date) || !occupiesSlot(s)) continue;
    const list = byDate.get(s.date) ?? [];
    list.push(s);
    byDate.set(s.date, list);
  }

  const toCreate: SessionInput[] = [];
  const skipped: TemplateApplication['skipped'] = [];
  const todayStr = toDateString(now);

  for (let i = 0; i < 7; i++) {
    const date = dates[slotIndexToOffset(i, weekStart)];
    // Past days are left alone entirely — planning yesterday is meaningless and
    // would quietly change this week's projected load after the fact.
    if (date < todayStr) continue;
    for (const slot of template.days[i] ?? []) {
      if ((byDate.get(date) ?? []).some((s) => s.type === slot.type)) {
        skipped.push({ date, type: slot.type });
        continue;
      }
      const def = TYPE_DEFAULTS[slot.type];
      toCreate.push({
        date,
        type: slot.type,
        subtype: slot.subtype,
        status: 'Planned',
        durationMinutes: slot.durationMinutes ?? def.durationMinutes,
        intensity: slot.intensity ?? def.intensity,
      });
    }
  }
  return { toCreate, skipped };
}

/**
 * Slot index (Monday-first) → position within `weekDates(weekStart)`, which
 * follows the user's week start. The indirection exists so a Sunday-start week
 * still puts the Monday slot on Monday.
 */
function slotIndexToOffset(slotIdx: number, weekStart: string): number {
  const startSlot = slotIndexForDate(weekStart);
  return (slotIdx - startSlot + 7) % 7;
}

/** Human summary for a template card: "BJJ · Rest · Run+BJJ · Lift · …". */
export function describeTemplate(template: WeeklyTemplate): string {
  return template.days
    .map((slots) => (slots.length ? slots.map((s) => s.type).join('+') : '—'))
    .join(' · ');
}

/** Total planned sessions across the week — the cheapest sanity check on a template. */
export function templateSessionCount(template: WeeklyTemplate): number {
  return template.days.reduce((a, d) => a + d.length, 0);
}
