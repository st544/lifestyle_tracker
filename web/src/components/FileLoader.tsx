import React, { useCallback, useRef, useState } from 'react';
import { useStore } from '../data/StoreContext';

export function FileLoader() {
  const { loadFromFile, error, clear, store } = useStore();
  const [dragOver, setDragOver] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const onDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setDragOver(false);
      const file = e.dataTransfer.files?.[0];
      if (file) void loadFromFile(file);
    },
    [loadFromFile],
  );

  const onPick = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (file) void loadFromFile(file);
      e.target.value = '';
    },
    [loadFromFile],
  );

  if (store) {
    return (
      <div className="file-loader file-loader--compact">
        <span className="file-loader__status">
          Loaded export from {new Date(store.exportedAt).toLocaleString()} · {store.sessions.length} sessions
        </span>
        <button className="btn btn--ghost" onClick={() => inputRef.current?.click()}>
          Load different file
        </button>
        <button className="btn btn--ghost" onClick={clear}>
          Clear data
        </button>
        <input ref={inputRef} type="file" accept="application/json,.json" onChange={onPick} hidden />
      </div>
    );
  }

  return (
    <div
      className={`file-loader ${dragOver ? 'file-loader--drag' : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={onDrop}
    >
      <p>Drop your exported JSON file here, or</p>
      <button className="btn" onClick={() => inputRef.current?.click()}>
        Choose file
      </button>
      <input ref={inputRef} type="file" accept="application/json,.json" onChange={onPick} hidden />
      <p className="file-loader__hint">Export it from the phone app: Settings → Export.</p>
      {error && <p className="file-loader__error">{error}</p>}
    </div>
  );
}
