/**
 * Score-parity proof for the web dashboard. Imports the SAME pure
 * modules the web dashboard imports via the `@app/*` Vite alias — here via
 * plain relative paths, since this is a standalone script run outside Vite —
 * and asserts they execute correctly outside React Native, reproducing the
 * known hiking-load anchor from the load-model spec (see CONTEXT.md
 * "Load math", §6 of the (now-merged) hiking-load spec).
 *
 * Run with: npx tsx web/scripts/parity.test.ts
 */
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import path from 'path';

import { calculateLoadScore, calculateWeeklyLoad } from '../../src/load';
import { calculateReadiness } from '../../src/readiness';
import { calculateWellness } from '../../src/wellness';
import { calculateLoadForm } from '../../src/load-form';
import { parseDateString, weekRange } from '../../src/dates';
import type { Session, DailyLog, Settings } from '../../src/types';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

let fails = 0;
function check(name: string, cond: boolean, detail = ''): void {
  if (!cond) fails++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}  ${detail}`);
}
function approx(name: string, got: number, want: number, tol: number): void {
  const ok = Math.abs(got - want) <= tol;
  if (!ok) fails++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  got=${got} want~${want} (tol ${tol})`);
}

const fixturePath = path.join(__dirname, 'fixtures', 'sample-export.json');
const raw = JSON.parse(readFileSync(fixturePath, 'utf8'));

const sessions: Session[] = raw.sessions;
const dailyLogs: DailyLog[] = raw.dailyLogs;
const settings: Settings = raw.settings;

// --- Anchor: the epic hike from the load-model spec ("Load math" §6) ------
// 25.59 mi / 4,249 ft gain / 15 lb pack / RPE 5 → loadScore ≈ 6,720.
const hike = sessions.find((s) => s.type === 'Hiking');
if (!hike) throw new Error('Fixture is missing the hiking session.');
const hikeLoad = calculateLoadScore(hike, settings.bodyWeightKg);
approx('Epic hike loadScore (25.59mi/4249ft/15lb/RPE5)', hikeLoad, 6720, 60);

// --- Prove readiness / wellness / weekly-load / ACWR run correctly outside
// React Native, using the exact functions the web dashboard calls. ---------
const readiness = calculateReadiness(
  '2026-06-01', dailyLogs, sessions, settings.defaultWeeklyTargetLoad, settings.weekStartsOn,
);
check('readiness.score is a finite number', Number.isFinite(readiness.score), `score=${readiness.score}`);
check(
  'readiness.recoverySource is hrv (HRV logged in fixture)',
  readiness.recoverySource === 'hrv',
  `source=${readiness.recoverySource}`,
);

const logForHikeDay = dailyLogs.find((l) => l.date === '2026-06-01');
const wellness = calculateWellness(
  '2026-06-01', logForHikeDay, dailyLogs, sessions, settings.defaultWeeklyTargetLoad, settings.weekStartsOn,
);
check('wellness.score is a number (recovery data present)', wellness.score != null, `score=${wellness.score}`);

const { startStr, endStr } = weekRange(parseDateString('2026-06-01'), settings.weekStartsOn);
const weekSessions = sessions.filter((s) => s.date >= startStr && s.date <= endStr);
const weekly = calculateWeeklyLoad(weekSessions, settings.defaultWeeklyTargetLoad, settings.bodyWeightKg);
check(
  'weekly.completedLoad includes the hike\'s load',
  weekly.completedLoad >= hikeLoad,
  `completedLoad=${weekly.completedLoad} hikeLoad=${hikeLoad}`,
);

const loadForm = calculateLoadForm(sessions, dailyLogs, parseDateString('2026-06-02'));
check(
  'loadForm.acuteLoad sums both fixture sessions\' stored loadScore',
  loadForm.acuteLoad === 6719 + 393,
  `acuteLoad=${loadForm.acuteLoad} want=${6719 + 393}`,
);

console.log(`\n${fails === 0 ? 'ALL PARITY CHECKS PASS' : fails + ' FAILURES'}`);
process.exit(fails === 0 ? 0 : 1);
