/**
 * Dump raw intervals.icu API responses so the sync layer can be checked against
 * a REAL payload instead of the API docs.
 *
 * Several DailyLog fields (vo2max / spO2 / steps / bodyBattery) and the whole
 * HR-zone load model (`icu_hr_zone_times`) were written from documentation and
 * have never been verified against live data — a wrong key name shows up as
 * "that field never populates", which is invisible without this.
 *
 * Usage — pass the key as an argument (works in any shell):
 *   node scripts/dump-icu.mjs YOUR_KEY_HERE
 *
 * Or via the environment, if you would rather keep it out of shell history:
 *   PowerShell:  $env:ICU_API_KEY = "your-key"; node scripts/dump-icu.mjs
 *   git bash:    ICU_API_KEY=your-key node scripts/dump-icu.mjs
 *
 * Both forms must run in ONE shell — setting the variable in PowerShell and
 * then running node from a different shell leaves it unset.
 *
 * Writes ./icu-dump/*.json and prints a field-presence report. The API key is
 * never written to a file or printed. icu-dump/ is gitignored.
 */

import { writeFileSync, mkdirSync } from 'fs';

// Key from argv (survives any shell) or the env var. Strip stray wrapping
// quotes — pasting `"abc"` into PowerShell's assignment is an easy mistake and
// produces a key that looks right but authenticates as `"abc"` including the
// quote characters.
const RAW = (process.argv[2] ?? process.env.ICU_API_KEY ?? '').trim();
const KEY = RAW.replace(/^['"]|['"]$/g, '').trim();

if (!KEY) {
  console.error(
    'No API key given.\n\n' +
    'Simplest form — pass it directly, works in any shell:\n' +
    '  node scripts/dump-icu.mjs YOUR_KEY_HERE\n\n' +
    'Get the key at intervals.icu -> Settings -> Developer.',
  );
  process.exit(1);
}

// Sanity-check the key WITHOUT printing it: a good intervals.icu key is a
// longish run of alphanumerics with no whitespace.
console.log(`Key loaded: ${KEY.length} chars${/\s/.test(KEY) ? '  ** contains whitespace — likely a bad paste **' : ''}`);
if (RAW !== KEY) console.log('  (stripped wrapping quotes from the value)');
if (KEY.length < 10) console.log('  ** looks too short — probably truncated **');

const BASE = 'https://intervals.icu/api/v1';
const auth = 'Basic ' + Buffer.from(`API_KEY:${KEY}`).toString('base64');
const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);

async function get(path) {
  const res = await fetch(`${BASE}${path}`, { headers: { Authorization: auth } });
  if (!res.ok) {
    const body = (await res.text().catch(() => '')).slice(0, 400);
    if (res.status === 401 || res.status === 403) {
      throw new Error(
        `intervals.icu rejected the key (${res.status}).\n` +
        `Response: ${body || '(empty)'}\n\n` +
        'Checks, in order of likelihood:\n' +
        '  1. Is this the key from intervals.icu -> Settings -> DEVELOPER?\n' +
        '     (Not your password, and not the Garmin connection.)\n' +
        '  2. Did the whole key get pasted? Compare the char count above\n' +
        '     against the key on the website.\n' +
        '  3. Regenerating a key invalidates the old one — if you have\n' +
        '     regenerated since setting up the phone app, the phone has the\n' +
        '     stale one and this has the new one (or vice versa).\n' +
        '  4. Try the key that is currently in the phone app\n' +
        '     (Settings -> intervals.icu sync) since that one demonstrably works.',
      );
    }
    throw new Error(`GET ${path} -> ${res.status} ${res.statusText}\n${body}`);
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
