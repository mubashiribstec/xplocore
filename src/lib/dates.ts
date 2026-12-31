import { plural } from './text.ts';
/**
 * Date helpers. The server sends business dates as plain strings
 * ('2025-03-10', '2025-03-10 09:05:00') in the organisation's wall-clock time,
 * and real instants (audit log, notifications…) as ISO strings ending in "Z".
 * Never pass a plain date string to `new Date()` directly: that parses it as
 * UTC and can show the previous day.
 *
 * All pages follow the organisation's clock, on every device: use now() and
 * todayYmd(), not `new Date()`. A Date in here is therefore not a real instant;
 * its hours and days are what that clock shows.
 */

const pad = (n: number) => n.toString().padStart(2, '0');
const YMD = /^(\d{4})-(\d{2})-(\d{2})/;
const NAIVE = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/;

/** The organisation's clock. Null = this device is in that time zone, or nobody has confirmed one yet. */
let clock: Intl.DateTimeFormat | null = null;
const onClock = (instant: Date): Date => {
  if (!clock) return instant;
  const p: Record<string, number> = {};
  for (const { type, value } of clock.formatToParts(instant)) p[type] = Number(value);
  return new Date(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
};
export const now = (): Date => onClock(new Date());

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
  return Number.isNaN(d.getTime()) ? null : onClock(d);
};

/** Local YYYY-MM-DD for a Date, or the date part of a date string. */
export const ymdLocal = (input: Date | string | null | undefined = now()): string => {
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
export const todayYmd = () => ymdLocal(now());

/** 'YYYY-MM-DD HH:MM:SS' (what the server stores for wall-clock times). */
export const datetimeLocal = (input: Date | string = now()): string => {
  const d = parseDate(input);
  return d ? `${ymdLocal(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}` : '';
};

/** How dates are written and which clock they follow, as chosen under Settings → Region and format. */
let style = { date: 'D MMM YYYY', time: '24', weekStart: 1 };
export const setDateStyle = (s: { date_format?: string; time_format?: string; week_start?: string | number; timezone?: string; timezone_confirmed?: boolean }) => {
  style = { date: s.date_format || 'D MMM YYYY', time: s.time_format || '24', weekStart: Number(s.week_start ?? 1) };
  clock = null;
  if (!s.timezone_confirmed || !s.timezone || s.timezone === Intl.DateTimeFormat().resolvedOptions().timeZone) return;
  try {
    clock = new Intl.DateTimeFormat('en-US', { timeZone: s.timezone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
  } catch { /* a zone this browser does not know: its own clock */ }
};
/** 0 = Sunday … 6 = Saturday. */
export const weekStart = () => style.weekStart;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const formatDate = (input: Date | string | null | undefined, fallback = '—'): string => {
  const d = parseDate(input);
  if (!d) return fallback;
  const y = d.getFullYear(), m = d.getMonth(), day = d.getDate();
  if (style.date === 'DD/MM/YYYY') return `${pad(day)}/${pad(m + 1)}/${y}`;
  if (style.date === 'MM/DD/YYYY') return `${pad(m + 1)}/${pad(day)}/${y}`;
  if (style.date === 'YYYY-MM-DD') return `${y}-${pad(m + 1)}-${pad(day)}`;
  return `${day} ${MONTHS[m]} ${y}`;
};
export const formatTime = (input: Date | string | null | undefined, fallback = '—'): string => {
  const d = parseDate(input);
  if (!d) return fallback;
  const h = d.getHours(), min = pad(d.getMinutes());
  return style.time === '12' ? `${h % 12 || 12}:${min} ${h < 12 ? 'AM' : 'PM'}` : `${pad(h)}:${min}`;
};
/** A plain "HH:MM" from a shift or a setting. */
export const formatClock = (hhmm?: string | null, fallback = '—'): string => (hhmm && /^\d{1,2}:\d{2}/.test(hhmm) ? formatTime(`2000-01-01 ${hhmm.slice(0, 5).padStart(5, '0')}:00`) : fallback);
/** "today", "yesterday", "3 days ago" … for things that happened recently. */
export const formatAgo = (input: Date | string | null | undefined, fallback = 'never'): string => {
  const d = parseDate(input);
  if (!d) return fallback;
  const min = Math.round((now().getTime() - d.getTime()) / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const days = daysBetween(d, now());
  if (days === 0) return `today ${formatTime(d)}`;
  if (days === 1) return `yesterday ${formatTime(d)}`;
  return days < 30 ? `${days} days ago` : formatDate(d);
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
export const monthKey = (input: Date | string = now()): string => ymdLocal(input).slice(0, 7);
export const monthLabel = (ym: string): string => {
  const [y, m] = ym.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
};

/** "Jan" */
export const monthShort = (ym: string): string => monthLabel(ym).slice(0, 3);

/** "2 Jan 2027 · in 3 days" */
export const soon = (today: string, date: string) => { const n = daysBetween(today, date); return `${formatDate(date)} · ${n < 0 ? `${plural(-n, 'day')} ago` : n === 0 ? 'today' : n === 1 ? 'tomorrow' : `in ${n} days`}`; };
