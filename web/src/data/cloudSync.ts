/**
 * Web-side client for the sync worker. Pull-only — the web
 * app never writes here in Phase 2. Config (service URL + token) lives in
 * localStorage, separate from the cached store (`ltw_store`, see store.ts).
 */

const URL_KEY = 'ltw_sync_url';
const TOKEN_KEY = 'ltw_sync_token';

export interface CloudSyncConfig {
  url: string;
  token: string;
}

export function loadCloudSyncConfig(): CloudSyncConfig | null {
  try {
    const url = localStorage.getItem(URL_KEY);
    const token = localStorage.getItem(TOKEN_KEY);
    if (!url || !token) return null;
    return { url, token };
  } catch {
    return null;
  }
}

export function saveCloudSyncConfig(cfg: CloudSyncConfig): void {
  try {
    localStorage.setItem(URL_KEY, cfg.url);
    localStorage.setItem(TOKEN_KEY, cfg.token);
  } catch {
    // localStorage can throw (quota, private mode) — non-fatal.
  }
}

export function clearCloudSyncConfig(): void {
  try {
    localStorage.removeItem(URL_KEY);
    localStorage.removeItem(TOKEN_KEY);
  } catch {
    // ignore
  }
}

export class CloudSyncError extends Error {
  status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.name = 'CloudSyncError';
    this.status = status;
  }
}

export interface PullResult {
  rev: number;
  store: unknown | null;
  updatedAt?: string;
}

/** GET the current blob from the sync worker. Throws CloudSyncError on failure. */
export async function pullFromCloud(cfg: CloudSyncConfig): Promise<PullResult> {
  const base = cfg.url.replace(/\/+$/, '');
  let res: Response;
  try {
    res = await fetch(`${base}/store`, { headers: { Authorization: `Bearer ${cfg.token}` } });
  } catch (e) {
    throw new CloudSyncError(e instanceof Error ? e.message : 'Network error reaching the sync service');
  }
  if (!res.ok) {
    throw new CloudSyncError(`Pull failed (${res.status})`, res.status);
  }
  return (await res.json()) as PullResult;
}
