/**
 * Cloud sync to the companion web app's sync mailbox (a Cloudflare Worker +
 * KV — see worker/src/index.ts). The phone stays the
 * primary store. `pushCloudSync` merges the remote blob into local storage,
 * snapshots the full local export, and PUTs it compare-and-swapped against
 * the server's `rev` (the merge-before-export matters: the PUT overwrites
 * the whole blob). `pullCloudSync` (Phase 3) does the merge alone, so
 * web-authored sessions/logs arrive on the phone — and render — before the
 * screen's push even runs, without resurrecting anything the phone has since
 * deleted; see merge.ts's module doc for the exact rule.
 *
 * Mirrors the intervals.icu sync runner conventions: module-level debounce
 * per direction (an attempt — success or failure — resets the window),
 * safe to call from anywhere, no-ops silently when unconfigured.
 */

import { mergeStores, type SyncCollections } from '../merge';
import {
  exportAllAsJson, getDailyInsights, getDailyLogs, getFoodEntries, getIgnoredActivities,
  getRecipes, getSessions, getSettings, getTemplates, getWeeklyChecklists, getWeeklyTemplates,
  saveDailyInsights, saveDailyLogs, saveFoodEntries, saveIgnoredActivities, saveRecipes,
  saveSessions, saveSettings, saveTemplates, saveWeeklyChecklists, saveWeeklyTemplates,
} from '../storage';

/** Debounce: skip a push if one ran within this many milliseconds. */
const PUSH_DEBOUNCE_MS = 60_000;
let lastPushAt = 0;

/** Debounce: skip a pull if one ran within this many milliseconds. */
const PULL_DEBOUNCE_MS = 60_000;
let lastPullAt = 0;

interface SyncEnvelope {
  rev: number;
  store: unknown;
}

export interface PushResult {
  /** false only when skipped: unconfigured/disabled, or debounced (force=false). */
  pushed: boolean;
  /** The server's rev AFTER this push (only set when pushed is true). */
  rev?: number;
}

/**
 * Push the full store snapshot to the sync service. Returns `{ pushed: false }`
 * when skipped (unconfigured or debounced) or `{ pushed: true, rev }` on
 * success. Throws on network/server errors or an unresolved conflict —
 * callers should catch and `console.warn`, same as the other syncs.
 */
export async function pushCloudSync(force = false): Promise<PushResult> {
  const s = await getSettings();
  if (!s.cloudSyncEnabled || !s.cloudSyncUrl || !s.cloudSyncToken) return { pushed: false };

  const now = Date.now();
  if (!force && now - lastPushAt < PUSH_DEBOUNCE_MS) return { pushed: false };
  lastPushAt = now;

  const base = s.cloudSyncUrl.replace(/\/+$/, '');
  const headers = { Authorization: `Bearer ${s.cloudSyncToken}`, 'content-type': 'application/json' };

  // GET -> merge -> export -> CAS PUT, per attempt (mirrors the web client's
  // pushStoreToCloud). The PUT overwrites the whole blob, so the remote MUST
  // be merged into local storage before every export — pushing a stale
  // snapshot would wipe web-authored records the phone hasn't pulled yet
  // ("Push now" without a pull, a pull that failed, or a web push racing
  // this one), and setting cloudLastPushedAt afterward would then poison
  // those records against ever being pulled back (see merge.ts).
  for (let attempt = 0; attempt < 2; attempt++) {
    const get = await fetch(`${base}/store`, { headers });
    if (!get.ok) throw new Error(`Cloud sync GET failed (${get.status})`);
    const envelope = (await get.json()) as SyncEnvelope;
    if (envelope.store != null) {
      await mergeRemoteIntoStorage(envelope.store as Partial<SyncCollections>);
    }

    const body = await exportAllAsJson(); // strips API keys + the cloud token/url itself
    const put = await fetch(`${base}/store`, {
      method: 'PUT',
      headers: { ...headers, 'If-Match': String(envelope.rev ?? 0) },
      body,
    });
    if (put.ok) {
      const result = (await put.json()) as { rev: number };
      // Record the boundary pullCloudSync needs: anything in local storage as
      // of right now was included in this push. See merge.ts's module doc.
      await saveSettings({ ...(await getSettings()), cloudLastPushedAt: new Date().toISOString() });
      return { pushed: true, rev: result.rev };
    }
    // 409: someone pushed between our GET and PUT — loop back to re-GET,
    // re-merge, and retry once; bounded so a persistent conflict surfaces
    // as an error rather than looping.
    if (put.status === 409) continue;
    throw new Error(`Cloud sync PUT failed (${put.status})`);
  }
  throw new Error('Cloud sync conflict persisted after retry');
}

export interface PullResult {
  /** false when skipped: unconfigured/disabled, debounced, or nothing has been pushed yet. */
  pulled: boolean;
  rev?: number;
}

/**
 * Pull the latest remote snapshot and merge it into local storage
 * (`mergeStores` — LWW by `updatedAt ?? createdAt`, remote-only records kept
 * only if newer than `cloudLastPushedAt`). Call this BEFORE `pushCloudSync`
 * in the app-open flow so a subsequent push carries the merged result
 * forward. Never deletes anything the phone currently has; only adds/updates.
 */
export async function pullCloudSync(force = false): Promise<PullResult> {
  const s = await getSettings();
  if (!s.cloudSyncEnabled || !s.cloudSyncUrl || !s.cloudSyncToken) return { pulled: false };

  const now = Date.now();
  if (!force && now - lastPullAt < PULL_DEBOUNCE_MS) return { pulled: false };
  lastPullAt = now;

  const base = s.cloudSyncUrl.replace(/\/+$/, '');
  const headers = { Authorization: `Bearer ${s.cloudSyncToken}` };
  const res = await fetch(`${base}/store`, { headers });
  if (!res.ok) throw new Error(`Cloud sync pull GET failed (${res.status})`);
  const envelope = (await res.json()) as { rev: number; store: unknown };
  if (envelope.store == null) return { pulled: false }; // nothing pushed from anywhere yet

  await mergeRemoteIntoStorage(envelope.store as Partial<SyncCollections>);
  return { pulled: true, rev: envelope.rev };
}

/**
 * Merge a remote blob into local AsyncStorage via `mergeStores` (LWW by
 * `updatedAt ?? createdAt`; remote-only records kept only if newer than
 * `cloudLastPushedAt`). Shared by pullCloudSync and pushCloudSync — the push
 * must also merge before it exports, since its PUT overwrites the whole blob.
 */
async function mergeRemoteIntoStorage(remote: Partial<SyncCollections>): Promise<void> {
  const [
    s, sessions, templates, weeklyTemplates, dailyLogs, weeklyChecklists, dailyInsights,
    foodEntries, recipes, ignoredActivities,
  ] = await Promise.all([
    getSettings(),
    getSessions(), getTemplates(), getWeeklyTemplates(), getDailyLogs(), getWeeklyChecklists(),
    getDailyInsights(), getFoodEntries(), getRecipes(), getIgnoredActivities(),
  ]);
  const local: SyncCollections = {
    sessions, templates, weeklyTemplates, dailyLogs, weeklyChecklists, dailyInsights,
    foodEntries, recipes, ignoredActivities,
  };
  const lastPushedAtMs = s.cloudLastPushedAt ? Date.parse(s.cloudLastPushedAt) : 0;
  const merged = mergeStores(local, remote, lastPushedAtMs);

  await Promise.all([
    saveSessions(merged.sessions),
    saveTemplates(merged.templates),
    saveWeeklyTemplates(merged.weeklyTemplates),
    saveDailyLogs(merged.dailyLogs),
    saveWeeklyChecklists(merged.weeklyChecklists),
    saveDailyInsights(merged.dailyInsights),
    saveFoodEntries(merged.foodEntries),
    saveRecipes(merged.recipes),
    saveIgnoredActivities(merged.ignoredActivities),
  ]);
}
