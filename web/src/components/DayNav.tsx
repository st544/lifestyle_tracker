import { addDays, formatPretty, parseDateString, subDays, toDateString, todayString } from '@app/dates';

/** ‹ date › day stepper with a "Today" jump. Never navigates into the future. */
export function DayNav({ date, onChange }: { date: string; onChange: (d: string) => void }) {
  const today = todayString();
  const atToday = date >= today;
  return (
    <div className="day-nav">
      <button
        className="icon-btn"
        aria-label="Previous day"
        onClick={() => onChange(toDateString(subDays(parseDateString(date), 1)))}
      >
        ‹
      </button>
      <span className="day-nav__label">{date === today ? 'Today' : formatPretty(date)}</span>
      <button
        className="icon-btn"
        aria-label="Next day"
        disabled={atToday}
        onClick={() => onChange(toDateString(addDays(parseDateString(date), 1)))}
      >
        ›
      </button>
      {date !== today && (
        <button className="btn btn--tiny" onClick={() => onChange(today)}>
          Today
        </button>
      )}
    </div>
  );
}
