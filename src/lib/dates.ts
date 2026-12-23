/**
 * Date helpers. The server sends business dates as plain strings
 * ('2025-03-10', '2025-03-10 09:05:00') in the organisation's wall-clock time,
 * and real instants (audit log, notifications…) as ISO strings ending in "Z".
 * Never pass a plain date string to `new Date()` directly: that parses it as
 * UTC and can show the previous day.
 */

const pad = (n: number) => n.toString().padStart(2, '0');
const YMD = /^(\d{4})-(\d{2})-(\d{2})/;
const NAIVE = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/;

/** Parse a date or date-time value into a local Date (null when empty/invalid). */
export const parseDate = (input: Date | string | null | undefined): Date | null => {
  if (!input) return null;
  if (input instanceof Date) return Number.isNaN(input.getTime()) ? null : input;
  const s = String(input).trim();
  const naive = s.match(NAIVE);
  if (naive) return new Date(+naive[1], +naive[2] - 1, +naive[3], +naive[4], +naive[5], +(naive[6] || 0));
  if (s.length === 10) {
    const m = s.match(YMD);
    if (m) return new Date(+m[1], +m[2] - 1, +m[3]);
  }
  const d = new Date(s);                       // ISO with zone -> a real instant
  return Number.isNaN(d.getTime()) ? null : d;
};

/** Local YYYY-MM-DD for a Date, or the date part of a date string. */
export const ymdLocal = (input: Date | string | null | undefined = new Date()): string => {
  if (typeof input === 'string') {
    const s = input.trim();
    // Plain dates and wall-clock date-times: the date part is already right.
    if (YMD.test(s) && !/(Z|[+-]\d{2}:?\d{2})$/.test(s.slice(10))) return s.slice(0, 10);
  }
  const d = parseDate(input);
  return d ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` : '';
};
/** A stored date for a form field. Nothing stored stays empty (ymdLocal() without a value means today). */
export const toYmd = (input: Date | string | null | undefined): string => (input ? ymdLocal(input) : '');
export const todayYmd = () => ymdLocal(new Date());

/** Local 'YYYY-MM-DD HH:MM:SS' (what the server stores for wall-clock times). */
export const datetimeLocal = (input: Date | string = new Date()): string => {
  const d = parseDate(input);
  return d ? `${ymdLocal(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}` : '';
};

export const formatDate = (input: Date | string | null | undefined, fallback = '—'): string => {
  const d = parseDate(input);
  return d ? d.toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' }) : fallback;
};
export const formatTime = (input: Date | string | null | undefined, fallback = '—'): string => {
  const d = parseDate(input);
  return d ? d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) : fallback;
};
export const formatDateTime = (input: Date | string | null | undefined, fallback = '—'): string => {
  const d = parseDate(input);
  return d ? `${formatDate(d)} ${formatTime(d)}` : fallback;
};

export const addDaysYmd = (ymd: string, n: number): string => {
  const d = parseDate(ymd)!;
  d.setDate(d.getDate() + n);
  return ymdLocal(d);
};
/** Whole days from a to b (b - a), using calendar dates only. */
export const daysBetween = (a: Date | string, b: Date | string): number => {
  const x = parseDate(ymdLocal(a)), y = parseDate(ymdLocal(b));
  if (!x || !y) return 0;
  return Math.round((y.getTime() - x.getTime()) / 86400000);
};
/** 'YYYY-MM' for a date (default: this month). */
export const monthKey = (input: Date | string = new Date()): string => ymdLocal(input).slice(0, 7);
export const monthLabel = (ym: string): string => {
  const [y, m] = ym.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
};
