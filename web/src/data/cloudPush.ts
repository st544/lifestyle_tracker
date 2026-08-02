/**
 * Web-side write-back push (Phase 3). Unlike the Phase-2 pull
 * (read-only), this reconciles the CURRENT in-memory store against whatever
 * is on the worker right now, then overwrites it: GET rev/store -> merge via
 * the shared `mergeStores` (src/merge.ts, imported through the `@app` alias
 * like the rest of the pure core) -> PUT with If-Match -> on 409 (someone
 * else — almost certainly the phone — pushed in between) re-GET, re-merge,
 * retry, bounded.
 *
 * The web has no delete concept, so it passes `-Infinity` as the
 * "lastPushedAt" threshold to `mergeStores` — every remote-only record is
 * always kept (a plain union), never treated as something to skip.
 *
 * Settings are phone-authoritative: the web never edits them, so the merged
 * push keeps the REMOTE copy of `settings` (freshest from whichever phone
 * push produced it) rather than the web's own possibly-stale cached copy.
 */

import { mergeStores, type SyncCollections } from '@app/merge';
import type { AppStore } from './store';
import { CloudSyncError, type CloudSyncConfig } from './cloudSync';

function toCollections(store: AppStore): SyncCollections {
  return {
    sessions: store.sessions,
    templates: store.templates,
    weeklyTemplates: store.weeklyTemplates,
    dailyLogs: store.dailyLogs,
    weeklyChecklists: store.weeklyChecklists,
    dailyInsights: store.dailyInsights,
    foodEntries: store.foodEntries,
    recipes: store.recipes,
    ignoredActivities: store.ignoredActivities,
  };
}

export interface PushToCloudResult {
  /** The merged store — the caller should adopt this as the new local store + cache. */
  store: AppStore;
  rev: number;
}

const MAX_ATTEMPTS = 3;

/** Push the given store to the sync worker, merging against whatever is there. Throws CloudSyncError on failure. */
export async function pushStoreToCloud(store: AppStore, cfg: CloudSyncConfig): Promise<PushToCloudResult> {
  const base = cfg.url.replace(/\/+$/, '');
  const headers = { Authorization: `Bearer ${cfg.token}` };

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    let getRes: Response;
    try {
      getRes = await fetch(`${base}/store`, { headers });
    } catch (e) {
      throw new CloudSyncError(e instanceof Error ? e.message : 'Network error reaching the sync service');
    }
    if (!getRes.ok) throw new CloudSyncError(`Pull failed (${getRes.status})`, getRes.status);
    const envelope = (await getRes.json()) as { rev: number; store: Partial<AppStore> | null };
    const remoteStore = envelope.store ?? {};

    const mergedCollections = mergeStores(toCollections(store), remoteStore, -Infinity);
    const mergedStore: AppStore = {
      ...store,
      ...mergedCollections,
      settings: remoteStore.settings ?? store.settings,
      schemaVersion: remoteStore.schemaVersion ?? store.schemaVersion,
      exportedAt: new Date().toISOString(),
    };

    let putRes: Response;
    try {
      putRes = await fetch(`${base}/store`, {
        method: 'PUT',
        headers: { ...headers, 'If-Match': String(envelope.rev), 'content-type': 'application/json' },
        body: JSON.stringify(mergedStore),
      });
    } catch (e) {
      throw new CloudSyncError(e instanceof Error ? e.message : 'Network error reaching the sync service');
    }
    if (putRes.ok) {
      const result = (await putRes.json()) as { rev: number };
      return { store: mergedStore, rev: result.rev };
    }
    if (putRes.status === 409) continue; // stale rev — re-GET, re-merge, retry
    throw new CloudSyncError(`Push failed (${putRes.status})`, putRes.status);
  }
  throw new CloudSyncError('Push conflict persisted after retries');
}
