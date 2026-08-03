/**
 * Today's Read — replay assertions.
 *
 * The point of this file is the anti-decoration rule from CONTEXT.md: a
 * candidate that can never fire is dead code, and one that always fires is a
 * plateau wearing a sentence. Both directions are asserted here against a real
 * export rather than synthetic data, because synthetic data can be made to
 * satisfy any rule.
 *
 * Run:
 *   web/node_modules/.bin/esbuild scripts/todays-read.test.ts --bundle \
 *     --platform=node --format=cjs --outfile=out.cjs && node out.cjs
 *
 * Needs a real export at EXPORT_PATH; skips (exit 0) if it isn't there, so it
 * never breaks a machine that doesn't have the author's data.
 */

import { existsSync, readFileSync } from 'fs';
import { subDays } from 'date-fns';
import { pickTodaysRead, ReadContext } from '../src/messages';
import { calculateWeeklyLoad, isCompletedSession } from '../src/load';
import { calculateReadiness } from '../src/readiness';
import { calculateLoadForm } from '../src/load-form';
import { calculateMonotony, competitionPhase, deriveRoutine } from '../src/training-plan';
import { calculateFitnessSeries, currentFitness } from '../src/fitness';
import { bodyBattery } from '../src/health';
import { weekRange, isInRange, parseDateString, toDateString } from '../src/dates';
import type { DailyLog, Session, Settings } from '../src/types';

const EXPORT_PATH = 'C:/Users/strie/Downloads/training-export-2026-08-01.json';
const REPLAY_DAYS = 90;
const END = new Date('2026-08-01T19:00:00');

if (!existsSync(EXPORT_PATH)) {
  console.log(`SKIP — no export at ${EXPORT_PATH}`);
  process.exit(0);
}

const data = JSON.parse(readFileSync(EXPORT_PATH, 'utf8')) as {
  sessions: Session[]; dailyLogs: DailyLog[]; settings: Settings;
};
const S = data.settings;

let fails = 0;
const check = (name: string, ok: boolean, detail: string) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name} — ${detail}`);
  if (!ok) fails += 1;
};

/** Build the same context TodayScreen builds, for an arbitrary day. */
function contextFor(date: string, hour: number): ReadContext {
  const asOf = parseDateString(date);
  // Only what was known on that day — replaying with future sessions visible
  // would let candidates "see" training that had not happened yet.
  const sessions = data.sessions.filter((s) => s.date <= date);
  const logs = data.dailyLogs.filter((l) => l.date <= date);

  const { startStr, endStr } = weekRange(asOf, S.weekStartsOn);
  const weekSessions = sessions.filter((s) => isInRange(s.date, startStr, endStr));
  const weekly = calculateWeeklyLoad(weekSessions, S.defaultWeeklyTargetLoad, S.bodyWeightKg);
  const readiness = calculateReadiness(
    date, logs, sessions, S.defaultWeeklyTargetLoad, S.weekStartsOn, S.sleepNeedHours,
  );
  const fitnessNow = currentFitness(calculateFitnessSeries(sessions, { through: asOf }));
  const routine = deriveRoutine(sessions, asOf);
  const weekdayRate = routine?.byWeekday.find((d) => d.weekday === asOf.getDay())?.trainingRate;

  return {
    date,
    weekly,
    sessions,
    readiness,
    fitness: fitnessNow ? { form: fitnessNow.form, zone: fitnessNow.zone } : undefined,
    loadForm: calculateLoadForm(sessions, logs, asOf),
    monotony: calculateMonotony(sessions, asOf),
    lastNightSleep: logs.find((l) => l.date === date)?.sleepHours,
    sleepNeedHours: S.sleepNeedHours,
    phase: competitionPhase(S.competitionDate, date),
    recentBattery: [3, 2, 1, 0].map((n) =>
      bodyBattery(logs, sessions, toDateString(subDays(asOf, n))).value),
    weekdayTrainingRate: weekdayRate,
    hour,
  };
}

// --- replay ----------------------------------------------------------------
const picks: Array<{ date: string; key: string; sentence: string }> = [];
for (let i = REPLAY_DAYS - 1; i >= 0; i--) {
  const date = toDateString(subDays(END, i));
  const read = pickTodaysRead(contextFor(date, 19));
  picks.push({
    date,
    key: read?.key ?? 'NONE',
    sentence: read ? `${read.claim} — ${read.action}.` : '',
  });
}

const counts = new Map<string, number>();
picks.forEach((p) => counts.set(p.key, (counts.get(p.key) ?? 0) + 1));
const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]);

console.log(`=== ${REPLAY_DAYS}-day replay: ${counts.size} distinct candidates ===`);
ranked.forEach(([k, n]) => {
  const example = picks.find((p) => p.key === k)!;
  console.log(`  ${String(n).padStart(2)}×  ${k.padEnd(14)} ${example.sentence.slice(0, 78)}`);
});

// --- acceptance criteria (PLAN-todays-read.md §6) ---------------------------
const topShare = ranked[0][1] / picks.length;
check('at least 8 distinct candidates fire', counts.size >= 8,
  `${counts.size} distinct (old generator: 5 templates)`);
check('no candidate dominates more than 40% of days', topShare <= 0.4,
  `most common is ${ranked[0][0]} at ${Math.round(topShare * 100)}% (old generator: 55%)`);
check('the volume fallback is not the usual answer',
  (counts.get('volume-light') ?? 0) + (counts.get('volume-mid') ?? 0)
  + (counts.get('volume-high') ?? 0) + (counts.get('volume-over') ?? 0) < picks.length * 0.5,
  `volume-* on ${ranked.filter(([k]) => k.startsWith('volume')).reduce((a, [, n]) => a + n, 0)} of ${picks.length} days`);
check('something is always said', !picks.some((p) => p.key === 'NONE'),
  `${picks.filter((p) => p.key === 'NONE').length} days with no read`);

const tooLong = picks.filter((p) => p.sentence.length > 120);
check('every sentence is at most 120 characters', tooLong.length === 0,
  tooLong.length ? `longest ${Math.max(...tooLong.map((p) => p.sentence.length))}` : `max ${Math.max(...picks.map((p) => p.sentence.length))}`);

// Every candidate that fires must also be SILENT sometimes, or it is a plateau.
// A claim containing its own em-dash renders as two in one sentence.
const doubleDash = picks.filter((p) => (p.sentence.match(/—/g) ?? []).length > 1);
check('no sentence contains two em-dashes', doubleDash.length === 0,
  doubleDash.length ? doubleDash[0].sentence : 'claims never carry their own dash');

// "Only 0.0 h last night" — a stored zero is missing data, not a real night.
const zeroSleep = picks.filter((p) => /Only 0\.0 h/.test(p.sentence));
check('an unlogged night never becomes a claim', zeroSleep.length === 0,
  zeroSleep.length ? `${zeroSleep.length} days` : 'zero-hour nights are treated as unlogged');

const alwaysOn = ranked.filter(([, n]) => n === picks.length);
check('no candidate fires on every single day', alwaysOn.length === 0,
  alwaysOn.length ? alwaysOn.map(([k]) => k).join(', ') : 'all candidates yield to others at least once');

console.log(`\n${fails === 0 ? 'ALL CHECKS PASS' : `${fails} CHECK(S) FAILED`}`);
process.exit(fails ? 1 : 0);
