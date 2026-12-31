'use strict';
const settings = require('./settings');
const { isValidZone } = require('./time-zone');

const pad = (n) => String(n).padStart(2, '0');

let clock = null, clockZone;                              // making one is slow, and downloads ask thousands of times
/** Wall-clock 'YYYY-MM-DD HH:MM:SS' in the organisation's time zone. */
const orgNow = (date = new Date()) => {
  const zone = settings.get().timezone;
  if (!clock || zone !== clockZone) {
    clock = new Intl.DateTimeFormat('en-CA', {
      timeZone: zone && isValidZone(zone) ? zone : 'UTC', hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit'
    });
    clockZone = zone;
  }
  const p = {};
  for (const { type, value } of clock.formatToParts(date)) p[type] = value;
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`;
};
const orgToday = () => orgNow().slice(0, 10);

/** UTC 'YYYY-MM-DD HH:MM:SS' for instant columns. */
const utcNow = (d = new Date()) =>
  `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;

// --- Pure date-string maths (no time zones involved) ---------------------------
const parseYmd = (s) => { const [y, m, d] = String(s).slice(0, 10).split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
const fmtYmd = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const addDays = (s, n) => { const d = parseYmd(s); d.setUTCDate(d.getUTCDate() + n); return fmtYmd(d); };
const dayOfWeek = (s) => parseYmd(s).getUTCDay();            // 0 = Sunday
const eachDay = (from, to) => { const out = []; for (let d = from; d <= to; d = addDays(d, 1)) out.push(d); return out; };
/** The same day some months later; the 31st becomes the last day of a shorter month. */
const addMonths = (s, n) => {
  const [y, m, d] = String(s).slice(0, 10).split('-').map(Number), last = new Date(Date.UTC(y, m + n, 0)).getUTCDate();
  return fmtYmd(new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))));
};
const daysBetween = (from, to) => Math.round((parseYmd(to) - parseYmd(from)) / 86400000);
const monthsBetween = (from, to) => {
  const a = parseYmd(from), b = parseYmd(to);
  let m = (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + (b.getUTCMonth() - a.getUTCMonth());
  if (b.getUTCDate() < a.getUTCDate()) m -= 1;
  return m;
};
/** Naive 'YYYY-MM-DD HH:MM:SS' -> minutes since epoch (as if UTC), for differences only. */
const naiveMinutes = (s) => {
  const m = String(s).match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return NaN;
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)) / 60000;
};

// --- Stored points in time (UTC) and the days of the organisation ----------------
/** As the JSON sends it: "2026-03-10T09:05:00Z". */
const iso = (utc) => (utc ? `${String(utc).slice(0, 19).replace(' ', 'T')}Z` : null);
/** What the organisation's clock showed at a stored point in time, with or without the "T…Z" of the JSON. */
const orgTime = (utc) => (utc ? orgNow(new Date(iso(utc))) : null);
const orgDay = (utc) => orgTime(utc)?.slice(0, 10) ?? null;
/** The point in time (UTC) at which a day of the organisation begins. */
const dayStart = (ymd) => {
  const wanted = naiveMinutes(`${ymd} 00:00`), gap = () => wanted - naiveMinutes(orgNow(new Date(t * 60000)));
  let t = wanted;
  t += gap(); t += gap();                                  // the second time because clocks may change that day
  t += Math.max(0, gap());                                 // in some countries they jump over midnight itself
  return utcNow(new Date(t * 60000));
};
const isDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s)) && !Number.isNaN(Date.parse(s));
/** "From … to" for a column with points in time, as [sql, value] pairs. Both are days of the organisation; a full time is taken as it is. */
const within = (column, from, to) => [
  ...(from ? [[`${column} >= ?`, isDay(from) ? dayStart(from) : String(from)]] : []),
  ...(to ? [isDay(to) ? [`${column} < ?`, dayStart(addDays(to, 1))] : [`${column} <= ?`, String(to)]] : [])
];

const monthLabel = (ym) => {
  const [y, m] = ym.split('-').map(Number);
  return new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, 1)));
};
const monthRange = (ym) => {
  const [y, m] = ym.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${ym}-01`, to: `${ym}-${pad(last)}` };
};

/** "2 Jan 2027", for messages and titles. */
const longDate = (d) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${String(d).slice(0, 10)}T00:00:00Z`));

module.exports = {
  isValidZone, orgNow, orgToday, iso, orgTime, orgDay, dayStart, within, utcNow, addDays, addMonths, dayOfWeek, eachDay,
  daysBetween, monthsBetween, naiveMinutes, monthLabel, monthRange, longDate };
