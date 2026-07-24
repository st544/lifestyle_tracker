import { useCallback, useEffect, useRef, useState } from 'react';
import { useStore } from '../data/StoreContext';
import {
  type CloudSyncConfig, CloudSyncError, clearCloudSyncConfig,
  loadCloudSyncConfig, pullFromCloud, saveCloudSyncConfig,
} from '../data/cloudSync';

/**
 * Gear-icon button + popup panel for pulling from the sync worker.
 * Pulled data feeds through the SAME parseExport/loadFromJson
 * path as file-drop — no second parse path, so the two loaders can never
 * disagree about what counts as a valid export. File-drop stays the
 * always-available fallback (FileLoader is untouched by this component).
 * Auto-pulls once on mount when a URL + token are already saved.
 */
export function CloudSyncPanel() {
  const { loadFromJson } = useStore();
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState('');
  const [token, setToken] = useState('');
  const [showToken, setShowToken] = useState(false);
  const [status, setStatus] = useState<{ rev: number; updatedAt?: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pulling, setPulling] = useState(false);
  const autoPulledRef = useRef(false);

  useEffect(() => {
    const cfg = loadCloudSyncConfig();
    if (cfg) {
      setUrl(cfg.url);
      setToken(cfg.token);
    }
  }, []);

  const pull = useCallback(
    async (cfg: CloudSyncConfig) => {
      setPulling(true);
      setError(null);
      try {
        const result = await pullFromCloud(cfg);
        if (result.store != null) {
          // Same validated path as a dropped file — see StoreContext.loadFromJson.
          // A pull that reaches the worker but holds an unparseable payload is
          // still a FAILED pull — don't show the success badge for it.
          if (!loadFromJson(JSON.stringify(result.store))) {
            setError(`Pulled rev ${result.rev}, but the payload failed to parse — data not loaded.`);
            return;
          }
        }
        setStatus({ rev: result.rev, updatedAt: result.updatedAt });
      } catch (e) {
        setError(e instanceof CloudSyncError ? e.message : 'Pull failed.');
      } finally {
        setPulling(false);
      }
    },
    [loadFromJson],
  );

  // Auto-pull once on mount when a config is already saved — this is what
  // lets a browser with no cached store yet (but a saved sync config) load
  // real data without the user having to open this panel first.
  useEffect(() => {
    if (autoPulledRef.current) return;
    const cfg = loadCloudSyncConfig();
    if (cfg) {
      autoPulledRef.current = true;
      void pull(cfg);
    }
  }, [pull]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const onRefresh = () => {
    const cfg: CloudSyncConfig = { url: url.trim(), token: token.trim() };
    if (!cfg.url || !cfg.token) {
      setError('Enter both a service URL and a token.');
      return;
    }
    saveCloudSyncConfig(cfg);
    void pull(cfg);
  };

  const onClear = () => {
    clearCloudSyncConfig();
    setUrl('');
    setToken('');
    setStatus(null);
    setError(null);
  };

  return (
    <div className="cloud-sync">
      <button className="icon-btn" aria-label="Cloud sync settings" onClick={() => setOpen((v) => !v)}>
        ⚙
      </button>
      {status && !open && (
        <span className="cloud-sync__badge">
          rev {status.rev}
          {status.updatedAt ? ` · ${new Date(status.updatedAt).toLocaleString()}` : ''}
        </span>
      )}
      {open && (
        <div className="cloud-sync__panel card">
          <div className="cloud-sync__title">Cloud sync</div>
          <p className="cloud-sync__hint">Pull the snapshot last pushed from the phone (Settings → Cloud sync).</p>

          <label className="cloud-sync__label">Service URL</label>
          <input
            type="text"
            placeholder="https://ltw-sync.<subdomain>.workers.dev"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
          />

          <label className="cloud-sync__label">Token</label>
          <div className="cloud-sync__token-row">
            <input
              type={showToken ? 'text' : 'password'}
              placeholder="Bearer token"
              value={token}
              onChange={(e) => setToken(e.target.value)}
            />
            <button className="icon-btn" onClick={() => setShowToken((v) => !v)} aria-label="Toggle token visibility">
              {showToken ? '🙈' : '👁'}
            </button>
          </div>

          <div className="cloud-sync__actions">
            <button className="btn btn--pill" onClick={onRefresh} disabled={pulling}>
              {pulling ? 'Refreshing…' : 'Refresh'}
            </button>
            <button className="btn btn--ghost btn--pill" onClick={onClear}>
              Clear
            </button>
          </div>

          {status && (
            <p className="cloud-sync__status">
              rev {status.rev}
              {status.updatedAt ? ` · updated ${new Date(status.updatedAt).toLocaleString()}` : ''}
            </p>
          )}
          {error && <p className="cloud-sync__error">{error}</p>}
        </div>
      )}
    </div>
  );
}
