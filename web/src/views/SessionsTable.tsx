import { useMemo, useState } from 'react';
import { useStore } from '../data/StoreContext';
import { todayString } from '@app/dates';
import { typeColors } from '@app/theme';
import type { Session, SessionType } from '@app/types';
import { SessionEditor } from '../components/SessionEditor';

type SortKey =
  | 'date' | 'type' | 'durationMinutes' | 'loadScore' | 'miles'
  | 'elevationGainFeet' | 'activeCalories' | 'intensity';

const NUMERIC_KEYS: SortKey[] = [
  'durationMinutes', 'loadScore', 'miles', 'elevationGainFeet', 'activeCalories', 'intensity',
];

function compareRows(a: Session, b: Session, key: SortKey, dir: 'asc' | 'desc'): number {
  const mul = dir === 'asc' ? 1 : -1;
  if (NUMERIC_KEYS.includes(key)) {
    const av = (a[key] as number | undefined) ?? -Infinity;
    const bv = (b[key] as number | undefined) ?? -Infinity;
    return (av - bv) * mul;
  }
  const av = String(a[key] ?? '');
  const bv = String(b[key] ?? '');
  return av.localeCompare(bv) * mul;
}

function csvEscape(v: string): string {
  if (v.includes(',') || v.includes('"') || v.includes('\n')) {
    return '"' + v.replace(/"/g, '""') + '"';
  }
  return v;
}

/** Sortable, filterable, searchable session log with CSV export. */
export function SessionsTable() {
  const { store } = useStore();
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<SessionType | 'all'>('all');
  const [sortKey, setSortKey] = useState<SortKey>('date');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [editing, setEditing] = useState<Session | 'new' | null>(null);

  const rows = useMemo(() => {
    if (!store) return [];
    let list = store.sessions;
    if (typeFilter !== 'all') list = list.filter((s) => s.type === typeFilter);
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      list = list.filter(
        (s) =>
          (s.notes ?? '').toLowerCase().includes(q) ||
          (s.trailName ?? '').toLowerCase().includes(q) ||
          (s.subtype ?? '').toLowerCase().includes(q),
      );
    }
    return [...list].sort((a, b) => compareRows(a, b, sortKey, sortDir));
  }, [store, search, typeFilter, sortKey, sortDir]);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortKey(key);
      setSortDir('desc');
    }
  };

  const downloadCsv = () => {
    const headers = [
      'date', 'type', 'subtype', 'durationMinutes', 'loadScore', 'miles',
      'elevationGainFeet', 'activeCalories', 'intensity', 'notes',
    ];
    const lines = [headers.join(',')];
    for (const s of rows) {
      const vals = [
        s.date, csvEscape(s.type), csvEscape(s.subtype ?? ''), s.durationMinutes, s.loadScore ?? '',
        s.miles ?? '', s.elevationGainFeet ?? '', s.activeCalories ?? '', s.intensity ?? '',
        csvEscape(s.notes ?? ''),
      ];
      lines.push(vals.join(','));
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    // Local date, NOT toISOString().slice(0,10) — the documented TZ pitfall.
    a.download = `sessions-${todayString()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (!store) return null;
  const allTypes = Array.from(new Set(store.sessions.map((s) => s.type))).sort();

  return (
    <div className="sessions-table">
      <div className="sessions-table__toolbar">
        <input
          type="text"
          placeholder="Search notes / trail / subtype…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value as SessionType | 'all')}>
          <option value="all">All types</option>
          {allTypes.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
        <button className="btn" onClick={downloadCsv}>
          Download CSV ({rows.length})
        </button>
        <button className="btn btn--active" onClick={() => setEditing('new')}>
          + Add session
        </button>
      </div>
      <div className="sessions-table__scroll">
        <table>
          <thead>
            <tr>
              <Th label="Date" k="date" sortKey={sortKey} sortDir={sortDir} onClick={toggleSort} />
              <Th label="Type" k="type" sortKey={sortKey} sortDir={sortDir} onClick={toggleSort} />
              <th>Subtype</th>
              <Th label="Min" k="durationMinutes" sortKey={sortKey} sortDir={sortDir} onClick={toggleSort} />
              <Th label="Load" k="loadScore" sortKey={sortKey} sortDir={sortDir} onClick={toggleSort} />
              <Th label="Miles" k="miles" sortKey={sortKey} sortDir={sortDir} onClick={toggleSort} />
              <Th label="Elev ft" k="elevationGainFeet" sortKey={sortKey} sortDir={sortDir} onClick={toggleSort} />
              <Th label="Cal" k="activeCalories" sortKey={sortKey} sortDir={sortDir} onClick={toggleSort} />
              <Th label="RPE" k="intensity" sortKey={sortKey} sortDir={sortDir} onClick={toggleSort} />
              <th>Notes</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((s) => (
              <tr key={s.id} className="sessions-table__row--clickable" onClick={() => setEditing(s)}>
                <td>{s.date}</td>
                <td>
                  <span className="type-chip" style={{ color: typeColors[s.type] }}>
                    {s.type}
                  </span>
                </td>
                <td>{s.subtype ?? '—'}</td>
                <td>{s.durationMinutes}</td>
                <td>{s.loadScore ?? '—'}</td>
                <td>{s.miles ?? '—'}</td>
                <td>{s.elevationGainFeet ?? '—'}</td>
                <td>{s.activeCalories ?? '—'}</td>
                <td>{s.intensity ?? '—'}</td>
                <td className="sessions-table__notes">{s.notes ?? ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length === 0 && <div className="sessions-table__empty">No sessions match.</div>}
      </div>
      {editing != null && (
        <SessionEditor
          session={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

function Th({
  label, k, sortKey, sortDir, onClick,
}: {
  label: string;
  k: SortKey;
  sortKey: SortKey;
  sortDir: 'asc' | 'desc';
  onClick: (k: SortKey) => void;
}) {
  const active = sortKey === k;
  return (
    <th className={`sortable ${active ? 'sortable--active' : ''}`} onClick={() => onClick(k)}>
      {label}
      {active ? (sortDir === 'asc' ? ' ▲' : ' ▼') : ''}
    </th>
  );
}
