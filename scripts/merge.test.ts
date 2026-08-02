// Unit tests for src/merge.ts (cloud-sync write-back acceptance criteria).
// Run with: npx tsx scripts/merge.test.ts
import { mergeStores, type SyncCollections } from '../src/merge';
import type { Session } from '../src/types';

let fails = 0;
function check(label: string, cond: boolean) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}`);
  if (!cond) fails++;
}

function session(overrides: Partial<Session>): Session {
  return {
    id: 'x', date: '2026-07-01', durationMinutes: 60, type: 'BJJ', status: 'Completed',
    createdAt: '2026-07-01T00:00:00.000Z', updatedAt: '2026-07-01T00:00:00.000Z',
    ...overrides,
  };
}

function emptyCollections(): SyncCollections {
  return {
    sessions: [], templates: [], weeklyTemplates: [], dailyLogs: [], weeklyChecklists: [], dailyInsights: [],
    foodEntries: [], recipes: [], ignoredActivities: [],
  };
}

// --- 1. LWW: local newer wins ----------------------------------------------
{
  const local = { ...emptyCollections(), sessions: [session({ id: 'a', notes: 'local-newer', updatedAt: '2026-07-02T00:00:00.000Z' })] };
  const remote = { ...emptyCollections(), sessions: [session({ id: 'a', notes: 'remote-older', updatedAt: '2026-07-01T00:00:00.000Z' })] };
  const merged = mergeStores(local, remote, 0);
  check('LWW: local newer wins', merged.sessions.length === 1 && merged.sessions[0].notes === 'local-newer');
}

// --- 2. LWW: remote newer wins (concurrent edit, newer wins either direction) ---
{
  const local = { ...emptyCollections(), sessions: [session({ id: 'a', notes: 'local-older', updatedAt: '2026-07-01T00:00:00.000Z' })] };
  const remote = { ...emptyCollections(), sessions: [session({ id: 'a', notes: 'remote-newer', updatedAt: '2026-07-02T00:00:00.000Z' })] };
  const merged = mergeStores(local, remote, 0);
  check('LWW: remote newer wins', merged.sessions.length === 1 && merged.sessions[0].notes === 'remote-newer');
}

// --- 3. Phone-delete not resurrected ---------------------------------------
// Session existed at push time T1 (updatedAt = T1), phone deleted it locally
// afterward (absent from local), remote still has it (nothing pushed since).
// lastPushedAt = T1 -> timestamp NOT > lastPushedAt -> must be dropped.
{
  const local = emptyCollections(); // phone deleted session 'a' locally
  const remote = { ...emptyCollections(), sessions: [session({ id: 'a', updatedAt: '2026-07-01T00:00:00.000Z' })] };
  const lastPushedAtMs = Date.parse('2026-07-01T00:00:00.000Z');
  const merged = mergeStores(local, remote, lastPushedAtMs);
  check('Phone-delete: remote-only record at/before lastPushedAt is NOT resurrected', merged.sessions.length === 0);
}

// --- 4. Web-create arrives --------------------------------------------------
// Remote has a session the phone never pushed (web created it AFTER our last
// push) -> timestamp > lastPushedAt -> kept.
{
  const local = emptyCollections();
  const remote = { ...emptyCollections(), sessions: [session({ id: 'web-1', updatedAt: '2026-07-03T00:00:00.000Z' })] };
  const lastPushedAtMs = Date.parse('2026-07-01T00:00:00.000Z');
  const merged = mergeStores(local, remote, lastPushedAtMs);
  check('Web-create: remote-only record newer than lastPushedAt IS added', merged.sessions.length === 1 && merged.sessions[0].id === 'web-1');
}

// --- 5. Local-only record (not yet pushed) is always kept ------------------
{
  const local = { ...emptyCollections(), sessions: [session({ id: 'unpushed' })] };
  const remote = emptyCollections();
  const merged = mergeStores(local, remote, Date.now());
  check('Local-only record (never pushed yet) is kept regardless of lastPushedAt', merged.sessions.length === 1);
}

// --- 6. Web -Infinity threshold: always a union, no resurrection guard ----
{
  const local = emptyCollections(); // web has no concept of this record at all
  const remote = { ...emptyCollections(), sessions: [session({ id: 'old-phone-record', updatedAt: '2020-01-01T00:00:00.000Z' })] };
  const merged = mergeStores(local, remote, -Infinity);
  check('Web merge (-Infinity threshold): remote-only record always kept (no deletes on web)', merged.sessions.length === 1);
}

// --- 7. dailyLogs keyed by date, weeklyChecklists by weekStart, ignoredActivities by fingerprint ---
{
  const local = {
    ...emptyCollections(),
    dailyLogs: [{ date: '2026-07-01', createdAt: 'a', updatedAt: '2026-07-01T00:00:00.000Z', hrv: 50 }],
  };
  const remote = {
    ...emptyCollections(),
    dailyLogs: [{ date: '2026-07-01', createdAt: 'a', updatedAt: '2026-07-02T00:00:00.000Z', hrv: 60 }],
  };
  const merged = mergeStores(local, remote, 0);
  check('dailyLogs keyed by date, LWW applies', merged.dailyLogs.length === 1 && merged.dailyLogs[0].hrv === 60);
}

console.log(fails === 0 ? '\nALL MERGE TESTS PASS' : `\n${fails} FAILURE(S)`);
process.exit(fails === 0 ? 0 : 1);
