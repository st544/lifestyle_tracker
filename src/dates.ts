import {
  startOfWeek,
  endOfWeek,
  format,
  parseISO,
  isSameDay,
  addDays,
  subDays,
} from 'date-fns';

export function toDateString(d: Date): string {
  // Local YYYY-MM-DD
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function parseDateString(s: string): Date {
  // Treat as local
  const [y, m, d] = s.split('-').map((x) => parseInt(x, 10));
  return new Date(y, m - 1, d);
}

export function todayString(): string {
  return toDateString(new Date());
}

export function weekRange(
  reference: Date,
  weekStartsOn: 'monday' | 'sunday' = 'monday'
): { start: Date; end: Date; startStr: string; endStr: string } {
  const start = startOfWeek(reference, { weekStartsOn: weekStartsOn === 'monday' ? 1 : 0 });
  const end = endOfWeek(reference, { weekStartsOn: weekStartsOn === 'monday' ? 1 : 0 });
  return {
    start,
    end,
    startStr: toDateString(start),
    endStr: toDateString(end),
  };
}

export function isInRange(dateStr: string, startStr: string, endStr: string): boolean {
  return dateStr >= startStr && dateStr <= endStr;
}

export function lastNDays(n: number, includeToday = true): string[] {
  const out: string[] = [];
  const base = new Date();
  const start = includeToday ? 0 : 1;
  for (let i = start; i < n + start; i++) {
    out.push(toDateString(subDays(base, i)));
  }
  return out;
}

export function nextNDays(n: number, includeToday = true): string[] {
  const out: string[] = [];
  const base = new Date();
  const start = includeToday ? 0 : 1;
  for (let i = start; i < n + start; i++) {
    out.push(toDateString(addDays(base, i)));
  }
  return out;
}

export function formatPretty(dateStr: string): string {
  return format(parseDateString(dateStr), 'EEE, MMM d');
}

export function formatLong(dateStr: string): string {
  return format(parseDateString(dateStr), 'EEEE, MMMM d, yyyy');
}

/**
 * Split a duration in (possibly fractional) minutes into whole h/m/s.
 * `durationMinutes` carries seconds for runs, entered on the h:m:s wheel.
 */
export function splitDuration(minutes: number): { h: number; m: number; s: number } {
  const totalSec = Math.max(0, Math.round(minutes * 60));
  return {
    h: Math.floor(totalSec / 3600),
    m: Math.floor((totalSec % 3600) / 60),
    s: totalSec % 60,
  };
}

/**
 * Long-form duration for headings, e.g. "1h 15m" · "45 min" · "39:30 min".
 * Seconds only appear when the value actually carries them.
 */
export function formatDuration(minutes: number): string {
  const { h, m, s } = splitDuration(minutes);
  if (h > 0) {
    if (s > 0) return `${h}h ${m}m ${s}s`;
    return m === 0 ? `${h}h` : `${h}h ${m}m`;
  }
  return s > 0 ? `${m}:${pad2(s)} min` : `${m} min`;
}

/**
 * Compact duration for dense meta rows, e.g. "45 min" · "39:30 min" · "2:05:30".
 */
export function formatDurationCompact(minutes: number): string {
  const { h, m, s } = splitDuration(minutes);
  if (h > 0) return `${h}:${pad2(m)}:${pad2(s)}`;
  return s > 0 ? `${m}:${pad2(s)} min` : `${m} min`;
}

/** Zero-pad to two digits — the clock/duration formatting primitive. */
export function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function formatTime(time?: string): string {
  if (!time) return '';
  const [hh, mm] = time.split(':').map((x) => parseInt(x, 10));
  const d = new Date();
  d.setHours(hh, mm, 0, 0);
  return format(d, 'h:mm a');
}

export function timeFromDate(d: Date): string {
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function parseTime(s?: string): Date {
  const d = new Date();
  if (!s) return d;
  const [hh, mm] = s.split(':').map((x) => parseInt(x, 10));
  d.setHours(hh, mm, 0, 0);
  return d;
}

export { isSameDay, parseISO, format, addDays, subDays };
