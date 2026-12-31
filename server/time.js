'use strict';
const settings = require('./settings');
const { isValidZone } = require('./time-zone');

const pad = (n) => String(n).padStart(2, '0');

/** Wall-clock 'YYYY-MM-DD HH:MM:SS' in the organisation's time zone. */
const orgNow = (date = new Date()) => {
  const tz = settings.get().timezone;
  const zone = tz && isValidZone(tz) ? tz : 'UTC';
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: zone, hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit'
    }).formatToParts(date).map(x => [x.type, x.value])
  );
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
  isValidZone, orgNow, orgToday, utcNow, parseYmd, fmtYmd, addDays, addMonths, dayOfWeek, eachDay,
  monthsBetween, naiveMinutes, monthLabel, monthRange, longDate };
