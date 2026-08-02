import type {
  Session, Template, DailyLog, WeeklyChecklist, DailyInsight,
  FoodEntry, Recipe, IgnoredActivity, Settings, WeeklyTemplate,
} from '@app/types';

/** Settings minus the fields exportAllAsJson() strips (API keys / secrets). */
export type SafeSettings = Omit<
  Settings,
  'anthropicApiKey' | 'usdaApiKey' | 'cloudSyncToken' | 'cloudSyncUrl' | 'intervalsIcuApiKey'
>;

/** Mirrors the payload produced by exportAllAsJson() in src/storage.ts. */
export interface AppStore {
  exportedAt: string;
  schemaVersion: number;
  sessions: Session[];
  templates: Template[];
  weeklyTemplates: WeeklyTemplate[];
  dailyLogs: DailyLog[];
  weeklyChecklists: WeeklyChecklist[];
  dailyInsights: DailyInsight[];
  foodEntries: FoodEntry[];
  recipes: Recipe[];
  ignoredActivities: IgnoredActivity[];
  settings: SafeSettings;
}

export class ParseExportError extends Error {}

function asArray<T>(v: unknown): T[] {
  return Array.isArray(v) ? (v as T[]) : [];
}

/**
 * Parse + validate a JSON string produced by exportAllAsJson(). Missing
 * arrays are treated as empty (an export may predate a field added later);
 * throws a readable ParseExportError on malformed / unexpected JSON.
 */
export function parseExport(json: string): AppStore {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    throw new ParseExportError('Not valid JSON.');
  }
  if (!data || typeof data !== 'object') {
    throw new ParseExportError('Unexpected JSON shape — expected an object.');
  }
  const d = data as Record<string, unknown>;
  if (d.sessions !== undefined && !Array.isArray(d.sessions)) {
    throw new ParseExportError('Expected "sessions" to be an array.');
  }
  if (typeof d.settings !== 'object' || d.settings === null) {
    throw new ParseExportError(
      'Missing or invalid "settings" object — is this an export from the app\'s Settings → Export?',
    );
  }

  return {
    exportedAt: typeof d.exportedAt === 'string' ? d.exportedAt : new Date(0).toISOString(),
    schemaVersion: typeof d.schemaVersion === 'number' ? d.schemaVersion : 1,
    sessions: asArray<Session>(d.sessions),
    templates: asArray<Template>(d.templates),
    weeklyTemplates: asArray<WeeklyTemplate>(d.weeklyTemplates),
    dailyLogs: asArray<DailyLog>(d.dailyLogs),
    weeklyChecklists: asArray<WeeklyChecklist>(d.weeklyChecklists),
    dailyInsights: asArray<DailyInsight>(d.dailyInsights),
    foodEntries: asArray<FoodEntry>(d.foodEntries),
    recipes: asArray<Recipe>(d.recipes),
    ignoredActivities: asArray<IgnoredActivity>(d.ignoredActivities),
    settings: d.settings as SafeSettings,
  };
}

const STORAGE_KEY = 'ltw_store';

export function cacheStore(store: AppStore): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch {
    // localStorage can throw (quota, private mode) — non-fatal, just skip caching.
  }
}

export function loadCachedStore(): AppStore | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return parseExport(raw);
  } catch {
    return null;
  }
}

export function clearCachedStore(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
}
