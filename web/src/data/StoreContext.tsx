import React, {
  createContext, useCallback, useContext, useEffect, useMemo, useRef, useState,
} from 'react';
import type { DailyLog, Session } from '@app/types';
import { type AppStore, cacheStore, clearCachedStore, loadCachedStore, parseExport } from './store';
import { CloudSyncError, loadCloudSyncConfig } from './cloudSync';
import { pushStoreToCloud } from './cloudPush';

export interface DerivedIndexes {
  /** Sessions for a date, sorted by startTime ascending. */
  sessionsByDate: Map<string, Session[]>;
  /** All sessions, sorted by date (+ startTime) ascending. */
  sessionsSorted: Session[];
  dailyLogsByDate: Map<string, DailyLog>;
}

export type PushOutcome =
  | { ok: true; rev: number }
  | { ok: false; error: string };

interface StoreContextValue {
  store: AppStore | null;
  derived: DerivedIndexes | null;
  error: string | null;
  loadFromFile: (file: File) => Promise<void>;
  /** Parse + load a raw export JSON string. Returns false (and sets `error`) on a parse failure. */
  loadFromJson: (json: string) => boolean;
  clear: () => void;
  /** Insert or update a session by id (write-back). Local-only — call pushToCloud to sync it out. */
  upsertSession: (session: Session) => void;
  /** Insert or update a daily log by date. Local-only — call pushToCloud to sync it out. */
  upsertDailyLog: (log: DailyLog) => void;
  /**
   * Push the current store to the sync worker (merge against whatever's
   * there, CAS-retry on conflict) and adopt the merged result locally.
   * Returns `{ ok: false, error: 'Cloud sync is not configured.' }` if no
   * service URL/token is saved — write-back requires Phase 2's sync panel
   * to be configured first.
   */
  pushToCloud: () => Promise<PushOutcome>;
}

const StoreContext = createContext<StoreContextValue | null>(null);

function buildDerived(store: AppStore): DerivedIndexes {
  const sessionsSorted = [...store.sessions].sort((a, b) =>
    (a.date + (a.startTime ?? '')).localeCompare(b.date + (b.startTime ?? '')),
  );
  const sessionsByDate = new Map<string, Session[]>();
  for (const s of sessionsSorted) {
    const arr = sessionsByDate.get(s.date);
    if (arr) arr.push(s);
    else sessionsByDate.set(s.date, [s]);
  }
  const dailyLogsByDate = new Map<string, DailyLog>();
  for (const l of store.dailyLogs) dailyLogsByDate.set(l.date, l);
  return { sessionsByDate, sessionsSorted, dailyLogsByDate };
}

export function StoreProvider({ children }: { children: React.ReactNode }) {
  const [store, setStore] = useState<AppStore | null>(() => loadCachedStore());
  const [error, setError] = useState<string | null>(null);
  // pushToCloud must read the LATEST store. upsertSession/upsertDailyLog are
  // always followed immediately by pushToCloud() in the editor flow, and
  // React's setState is NOT guaranteed to have run its updater (let alone
  // committed + effects) by the time the very next line executes — relying
  // on that ordering silently pushed the store from BEFORE the edit in
  // testing. So every mutator computes its `next` value in plain JS and
  // writes storeRef.current directly, synchronously, before ever calling
  // setStore; the effect below only exists to catch external store swaps
  // (loadFromJson, clear) that don't go through the ref themselves.
  const storeRef = useRef(store);
  useEffect(() => {
    storeRef.current = store;
  }, [store]);

  const loadFromJson = useCallback((json: string): boolean => {
    try {
      const parsed = parseExport(json);
      storeRef.current = parsed;
      setStore(parsed);
      setError(null);
      cacheStore(parsed);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to parse file.');
      return false;
    }
  }, []);

  const loadFromFile = useCallback(
    async (file: File) => {
      try {
        const text = await file.text();
        loadFromJson(text);
      } catch {
        // file.text() can reject (permissions, file moved mid-read) — surface
        // it inline instead of leaving an unhandled promise rejection.
        setError(`Could not read "${file.name}".`);
      }
    },
    [loadFromJson],
  );

  const clear = useCallback(() => {
    storeRef.current = null;
    setStore(null);
    setError(null);
    clearCachedStore();
  }, []);

  const upsertSession = useCallback((session: Session) => {
    const prev = storeRef.current;
    if (!prev) return;
    const idx = prev.sessions.findIndex((s) => s.id === session.id);
    const sessions = idx === -1
      ? [...prev.sessions, session]
      : prev.sessions.map((s, i) => (i === idx ? session : s));
    const next = { ...prev, sessions };
    storeRef.current = next;
    cacheStore(next);
    setStore(next);
  }, []);

  const upsertDailyLog = useCallback((log: DailyLog) => {
    const prev = storeRef.current;
    if (!prev) return;
    const idx = prev.dailyLogs.findIndex((l) => l.date === log.date);
    const dailyLogs = idx === -1
      ? [...prev.dailyLogs, log]
      : prev.dailyLogs.map((l, i) => (i === idx ? log : l));
    const next = { ...prev, dailyLogs };
    storeRef.current = next;
    cacheStore(next);
    setStore(next);
  }, []);

  const pushToCloud = useCallback(async (): Promise<PushOutcome> => {
    const cfg = loadCloudSyncConfig();
    if (!cfg) return { ok: false, error: 'Cloud sync is not configured.' };
    const current = storeRef.current;
    if (!current) return { ok: false, error: 'No data loaded yet.' };
    try {
      const result = await pushStoreToCloud(current, cfg);
      storeRef.current = result.store;
      cacheStore(result.store);
      setStore(result.store);
      return { ok: true, rev: result.rev };
    } catch (e) {
      return { ok: false, error: e instanceof CloudSyncError ? e.message : 'Push failed.' };
    }
  }, []);

  const derived = useMemo(() => (store ? buildDerived(store) : null), [store]);

  const value: StoreContextValue = {
    store, derived, error, loadFromFile, loadFromJson, clear, upsertSession, upsertDailyLog, pushToCloud,
  };
  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore(): StoreContextValue {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error('useStore must be used within a StoreProvider');
  return ctx;
}
