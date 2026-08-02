/**
 * Pure merge logic for the cloud-sync mailbox. Used by
 * BOTH sides of the sync: the phone reconciles a pulled remote blob against
 * its own AsyncStorage before writing it back (src/api/cloud-sync.ts), and
 * the web app reconciles a freshly-fetched remote blob against its in-memory
 * edits before pushing (web/src/data/cloudPush.ts). No RN/expo imports —
 * kept in the shared pure-core set so the web app can import it directly via
 * the `@app` alias (see scripts/check-pure-core.mjs).
 *
 * The single-JSON-blob wire format never merges "server-side" — whichever
 * client pushes last simply overwrites the blob. All reconciliation happens
 * client-side, before that overwrite, via `mergeCollection`:
 *
 * - A record present on both sides is resolved last-write-wins by
 *   `updatedAt ?? createdAt` (or whatever timestamp field the collection
 *   uses — see the getters below).
 * - A record present only locally is kept (it's either new-and-not-yet-
 *   pushed, or the remote side simply hasn't seen it yet).
 * - A record present only remotely is kept ONLY if its timestamp is newer
 *   than `lastPushedAtMs` — i.e. it was added by someone else *after* our
 *   last successful push. If its timestamp is at or before our last push,
 *   we must have already had it as of that push and no longer do, which
 *   means WE deleted it locally since then — dropping it (not re-adding it)
 *   is what prevents deleted-record resurrection. The web app has no delete
 *   concept at all, so it passes `-Infinity` for this threshold, which
 *   always keeps remote-only records (a plain union on its side).
 */

import type {
  DailyInsight, DailyLog, FoodEntry, IgnoredActivity, Recipe, Session, Template,
  WeeklyChecklist, WeeklyTemplate,
} from './types';

export interface SyncCollections {
  sessions: Session[];
  templates: Template[];
  weeklyTemplates: WeeklyTemplate[];
  dailyLogs: DailyLog[];
  weeklyChecklists: WeeklyChecklist[];
  dailyInsights: DailyInsight[];
  foodEntries: FoodEntry[];
  recipes: Recipe[];
  ignoredActivities: IgnoredActivity[];
}

/** Parses a timestamp string to epoch ms; unparseable/missing → -Infinity (always loses LWW, never blocks a remote-only add). */
function ts(iso: string | undefined | null): number {
  if (!iso) return -Infinity;
  const n = Date.parse(iso);
  return Number.isNaN(n) ? -Infinity : n;
}

/**
 * Merge one collection. `getTimestamp` should return `updatedAt ?? createdAt`
 * (or the closest equivalent) for LWW comparisons.
 */
export function mergeCollection<T>(
  local: T[],
  remote: T[] | undefined,
  keyOf: (t: T) => string,
  getTimestamp: (t: T) => number,
  lastPushedAtMs: number,
): T[] {
  const localMap = new Map(local.map((r) => [keyOf(r), r]));
  const remoteMap = new Map((remote ?? []).map((r) => [keyOf(r), r]));
  const result = new Map<string, T>();

  for (const [key, localRec] of localMap) {
    const remoteRec = remoteMap.get(key);
    if (!remoteRec) {
      result.set(key, localRec);
      continue;
    }
    result.set(key, getTimestamp(remoteRec) > getTimestamp(localRec) ? remoteRec : localRec);
  }

  for (const [key, remoteRec] of remoteMap) {
    if (localMap.has(key)) continue;
    if (getTimestamp(remoteRec) > lastPushedAtMs) result.set(key, remoteRec);
  }

  return Array.from(result.values());
}

/**
 * Merge every collection in a store snapshot. `remote` fields may be absent
 * (an old export, or a partial payload) — treated as empty.
 */
export function mergeStores(
  local: SyncCollections,
  remote: Partial<SyncCollections>,
  lastPushedAtMs: number,
): SyncCollections {
  return {
    sessions: mergeCollection(
      local.sessions, remote.sessions, (s) => s.id,
      (s) => ts(s.updatedAt ?? s.createdAt), lastPushedAtMs,
    ),
    templates: mergeCollection(
      local.templates, remote.templates, (t) => t.id,
      (t) => ts(t.createdAt), lastPushedAtMs,
    ),
    weeklyTemplates: mergeCollection(
      local.weeklyTemplates, remote.weeklyTemplates, (t) => t.id,
      (t) => ts(t.updatedAt ?? t.createdAt), lastPushedAtMs,
    ),
    dailyLogs: mergeCollection(
      local.dailyLogs, remote.dailyLogs, (l) => l.date,
      (l) => ts(l.updatedAt ?? l.createdAt), lastPushedAtMs,
    ),
    weeklyChecklists: mergeCollection(
      local.weeklyChecklists, remote.weeklyChecklists, (c) => c.weekStart,
      (c) => ts(c.updatedAt ?? c.createdAt), lastPushedAtMs,
    ),
    dailyInsights: mergeCollection(
      local.dailyInsights, remote.dailyInsights, (i) => i.date,
      (i) => ts(i.generatedAt), lastPushedAtMs,
    ),
    foodEntries: mergeCollection(
      local.foodEntries, remote.foodEntries, (f) => f.id,
      (f) => ts(f.createdAt), lastPushedAtMs,
    ),
    recipes: mergeCollection(
      local.recipes, remote.recipes, (r) => r.id,
      (r) => ts(r.createdAt), lastPushedAtMs,
    ),
    ignoredActivities: mergeCollection(
      local.ignoredActivities, remote.ignoredActivities, (i) => i.fingerprint,
      (i) => ts(i.createdAt), lastPushedAtMs,
    ),
  };
}
