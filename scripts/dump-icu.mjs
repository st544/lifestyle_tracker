/**
 * Dump raw intervals.icu API responses so the sync layer can be checked against
 * a REAL payload instead of the API docs.
 *
 * Several DailyLog fields (vo2max / spO2 / steps / bodyBattery) and the whole
 * HR-zone load model (`icu_hr_zone_times`) were written from documentation and
 * have never been verified against live data — a wrong key name shows up as
 * "that field never populates", which is invisible without this.
 *
 * Usage (PowerShell):
 *   $env:ICU_API_KEY = "your-key-here"
 *   node scripts/dump-icu.mjs
 *
 * Usage (git bash):
 *   ICU_API_KEY=your-key-here node scripts/dump-icu.mjs
 *
 * Writes ./icu-dump/*.json and prints a field-presence report. The API key is
 * never written to a file or printed. icu-dump/ is gitignored.
 */

import { writeFileSync, mkdirSync } from 'fs';

const KEY = process.env.ICU_API_KEY?.trim();
if (!KEY) {
  console.error('Set ICU_API_KEY first. PowerShell:  $env:ICU_API_KEY = "your-key"');
  process.exit(1);
}

const BASE = 'https://intervals.icu/api/v1';
const auth = 'Basic ' + Buffer.from(`API_KEY:${KEY}`).toString('base64');
const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);

async function get(path) {
  const res = await fetch(`${BASE}${path}`, { headers: { Authorization: auth } });
  if (!res.ok) {
    throw new Error(`GET ${path} → ${res.status} ${res.statusText}\n${(await res.text()).slice(0, 300)}`);
  }
  return res.json();
}

/** List every key present with a non-null value, so missing fields are obvious. */
function report(label, obj, interesting) {
  console.log(`\n--- ${label} ---`);
  if (!obj) return console.log('  (nothing returned)');
  const present = Object.entries(obj)
    .filter(([, v]) => v !== null && v !== undefined && v !== '' && !(Array.isArray(v) && !v.length))
    .map(([k]) => k);
  console.log(`  keys with values (${present.length}): ${present.join(', ')}`);
  if (interesting) {
    console.log('  fields the app depends on:');
    for (const k of interesting) {
      const v = obj[k];
      const shown = Array.isArray(v) ? `[${v.join(', ')}]  (${v.length} zones)` : JSON.stringify(v);
      console.log(`    ${(v === undefined ? 'MISSING  ' : v === null ? 'null     ' : 'present  ')} ${k} = ${v === undefined ? '' : shown}`);
    }
  }
}

try {
  mkdirSync('icu-dump', { recursive: true });

  // 1. Wellness — the DailyLog source.
  const wellness = await get(`/athlete/0/wellness?oldest=${day(-10)}&newest=${day(1)}`);
  writeFileSync('icu-dump/wellness.json', JSON.stringify(wellness, null, 2));
  const latestWellness = [...wellness].reverse().find((w) => w && w.hrv != null) ?? wellness[wellness.length - 1];
  report('WELLNESS (most recent day with HRV)', latestWellness, [
    'hrv', 'restingHR', 'sleepSecs', 'sleepScore', 'vo2max', 'spO2', 'steps', 'bodyBattery',
  ]);

  // 2. Activities list — where the app currently reads HR zones from.
  const activities = await get(`/athlete/0/activities?oldest=${day(-45)}&newest=${day(1)}`);
  writeFileSync('icu-dump/activities.json', JSON.stringify(activities, null, 2));
  console.log(`\n  fetched ${activities.length} activities`);

  const bjj = activities.find((a) =>
    /martial|mma|jiu|grappl|bjj/i.test(`${a.type ?? ''} ${a.name ?? ''}`));
  const run = activities.find((a) => /run/i.test(`${a.type ?? ''} ${a.name ?? ''}`));

  report('ACTIVITY LIST ENTRY — BJJ', bjj, [
    'id', 'type', 'name', 'moving_time', 'calories',
    'average_heartrate', 'max_heartrate', 'icu_hr_zone_times',
  ]);
  report('ACTIVITY LIST ENTRY — Run', run, [
    'id', 'type', 'distance', 'moving_time', 'calories',
    'average_heartrate', 'max_heartrate', 'icu_hr_zone_times',
  ]);

  // 3. Full detail for one BJJ session — in case zones only exist here.
  if (bjj?.id) {
    const detail = await get(`/activity/${bjj.id}`);
    writeFileSync('icu-dump/activity-bjj-detail.json', JSON.stringify(detail, null, 2));
    report('ACTIVITY DETAIL — BJJ', detail, [
      'icu_hr_zone_times', 'icu_zone_times', 'icu_hr_zones',
      'max_heartrate', 'icu_athlete_max_hr', 'lthr', 'icu_resting_hr',
    ]);
  }

  // 4. Athlete profile — may carry Garmin's own max-HR estimate.
  try {
    const athlete = await get('/athlete/0');
    const trimmed = Object.fromEntries(
      Object.entries(athlete).filter(([k]) => /hr|zone|weight|threshold/i.test(k)),
    );
    writeFileSync('icu-dump/athlete-hr.json', JSON.stringify(trimmed, null, 2));
    report('ATHLETE HR SETTINGS (max-HR check)', trimmed);
  } catch (e) {
    console.log('\n--- ATHLETE profile unavailable (fine, skipping) ---');
  }

  console.log('\nWrote icu-dump/wellness.json, activities.json, activity-bjj-detail.json, athlete-hr.json');
  console.log('Attach those four files. They contain your training data but NOT your API key.');
} catch (err) {
  console.error('\nFailed:', err.message);
  process.exit(1);
}
