import { useEffect, useMemo, useState, type MouseEvent as ReactMouseEvent } from 'react';
import { useStore } from '../data/StoreContext';
import type { DerivedIndexes } from '../data/StoreContext';
import { calculateWellness, wellnessBand } from '@app/wellness';
import { formatPretty, toDateString } from '@app/dates';
import { typeColors } from '@app/theme';
import type { Session } from '@app/types';
import { DayPanel } from '../components/DayPanel';

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const TOOLTIP_W = 300;
const TOOLTIP_H = 240; // generous estimate for clamping

interface HoverState {
  date: string;
  x: number;
  y: number;
}

/**
 * 12-month wellness heatmap. Hovering a day with data shows a FLOATING
 * fixed-position tooltip (never reflows the page); clicking a day opens the
 * right-side DayPanel with the full day metrics + that week's summary.
 */
export function YearCalendar() {
  const { store, derived } = useStore();
  const [hover, setHover] = useState<HoverState | null>(null);
  const [selected, setSelected] = useState<string | null>(null);

  const years = useMemo(() => {
    if (!store) return [new Date().getFullYear()];
    const s = new Set<number>();
    for (const l of store.dailyLogs) s.add(parseInt(l.date.slice(0, 4), 10));
    for (const sess of store.sessions) s.add(parseInt(sess.date.slice(0, 4), 10));
    if (s.size === 0) s.add(new Date().getFullYear());
    return Array.from(s).sort((a, b) => b - a);
  }, [store]);
  const [year, setYear] = useState<number>(() => years[0]);

  const scoreByDate = useMemo(() => {
    const m = new Map<string, number | null>();
    if (!store) return m;
    for (const log of store.dailyLogs) {
      const w = calculateWellness(
        log.date, log, store.dailyLogs, store.sessions,
        store.settings.defaultWeeklyTargetLoad, store.settings.weekStartsOn,
      );
      m.set(log.date, w.score);
    }
    return m;
  }, [store]);

  // Escape closes the day panel.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelected(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (!store || !derived) return null;
  const selectableYears = years.includes(year) ? years : [year, ...years];

  const dayHasData = (date: string) =>
    derived.sessionsByDate.has(date) || derived.dailyLogsByDate.has(date);

  return (
    <div className={`year-cal ${selected ? 'year-cal--panel-open' : ''}`}>
      <div className="year-cal__header">
        <select value={year} onChange={(e) => setYear(parseInt(e.target.value, 10))}>
          {selectableYears.map((y) => (
            <option key={y} value={y}>{y}</option>
          ))}
        </select>
        <span className="dim year-cal__hint">Hover a day for a summary · click for full details</span>
      </div>

      <div className="year-cal__grid">
        {MONTH_NAMES.map((name, mIdx) => (
          <MonthGrid
            key={mIdx}
            year={year}
            monthIndex={mIdx}
            monthName={name}
            scoreByDate={scoreByDate}
            derived={derived}
            selected={selected}
            onHover={(date, e) => {
              if (date && dayHasData(date) && e) setHover({ date, x: e.clientX, y: e.clientY });
              else setHover(null);
            }}
            onSelect={(date) => setSelected(date)}
          />
        ))}
      </div>

      {hover && !selected && (
        <HoverTooltip hover={hover} derived={derived} scoreByDate={scoreByDate} />
      )}

      {selected && (
        <DayPanel
          date={selected}
          store={store}
          derived={derived}
          onClose={() => setSelected(null)}
          onChangeDate={(d) => setSelected(d)}
        />
      )}
    </div>
  );
}

function MonthGrid({
  year, monthIndex, monthName, scoreByDate, derived, selected, onHover, onSelect,
}: {
  year: number;
  monthIndex: number;
  monthName: string;
  scoreByDate: Map<string, number | null>;
  derived: DerivedIndexes;
  selected: string | null;
  onHover: (date: string | null, e?: ReactMouseEvent) => void;
  onSelect: (date: string) => void;
}) {
  const firstOfMonth = new Date(year, monthIndex, 1);
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
  const startWeekday = firstOfMonth.getDay(); // 0 = Sun
  const cells: (string | null)[] = [];
  for (let i = 0; i < startWeekday; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(toDateString(new Date(year, monthIndex, d)));

  return (
    <div className="month-grid">
      <div className="month-grid__title">{monthName}</div>
      <div className="month-grid__cells">
        {cells.map((date, i) => {
          if (!date) return <div key={`e${i}`} className="day-cell day-cell--empty" />;
          const score = scoreByDate.get(date) ?? null;
          const band = score != null ? wellnessBand(score) : null;
          const sessions = derived.sessionsByDate.get(date) ?? [];
          const types = Array.from(new Set(sessions.map((s) => s.type)));
          return (
            <button
              key={date}
              className={`day-cell ${selected === date ? 'day-cell--selected' : ''}`}
              style={band ? { backgroundColor: band.color + '30', borderColor: band.color + '90' } : undefined}
              onMouseEnter={(e) => onHover(date, e)}
              onMouseMove={(e) => onHover(date, e)}
              onMouseLeave={() => onHover(null)}
              onClick={() => onSelect(date)}
            >
              <span className="day-cell__num">{parseInt(date.slice(8, 10), 10)}</span>
              {types.length > 0 && (
                <span className="day-cell__dots">
                  {types.slice(0, 4).map((t) => (
                    <span key={t} className="day-cell__dot" style={{ backgroundColor: typeColors[t] }} />
                  ))}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Floating fixed-position summary — never affects page layout. */
function HoverTooltip({
  hover, derived, scoreByDate,
}: {
  hover: HoverState;
  derived: DerivedIndexes;
  scoreByDate: Map<string, number | null>;
}) {
  const { date } = hover;
  const sessions: Session[] = derived.sessionsByDate.get(date) ?? [];
  const log = derived.dailyLogsByDate.get(date);
  const score = scoreByDate.get(date) ?? null;
  const band = score != null ? wellnessBand(score) : null;

  // Clamp to the viewport so the tooltip never clips off-screen.
  const left = Math.min(hover.x + 16, window.innerWidth - TOOLTIP_W - 12);
  const top = hover.y + 18 + TOOLTIP_H > window.innerHeight ? hover.y - TOOLTIP_H - 8 : hover.y + 18;

  return (
    <div className="hover-tip" style={{ left, top, width: TOOLTIP_W }}>
      <div className="hover-tip__head">
        <span className="hover-tip__date">{formatPretty(date)}</span>
        {band && score != null && (
          <span className="hover-tip__score" style={{ color: band.color }}>
            {Math.round(score)} · {band.label}
          </span>
        )}
      </div>
      {sessions.map((s) => (
        <div key={s.id} className="hover-tip__row">
          <span className="hover-tip__dot" style={{ background: typeColors[s.type] }} />
          <span style={{ color: typeColors[s.type], fontWeight: 700 }}>{s.type}</span>
          <span className="dim">
            {s.subtype ? ` ${s.subtype} ·` : ''} {s.durationMinutes}m
            {s.loadScore != null ? ` · ${s.loadScore} pts` : ''}
          </span>
        </div>
      ))}
      {log && (
        <div className="hover-tip__log">
          {log.hrv != null ? `HRV ${log.hrv}ms` : ''}
          {log.sleepHours != null ? `${log.hrv != null ? ' · ' : ''}sleep ${log.sleepHours.toFixed(1)}h` : ''}
          {log.sleepQuality != null ? ` · Q${log.sleepQuality}` : ''}
        </div>
      )}
      <div className="hover-tip__cta">Click for full details</div>
    </div>
  );
}
