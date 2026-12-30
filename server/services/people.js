'use strict';
const settings = require('../settings');
const { bad } = require('../http');
const { dayOfWeek } = require('../time');

/** The leave type without an allowance; those days are not paid. */
const UNPAID = 'UNPAID';

const parseDays = (s) => new Set(String(s || '1,2,3,4,5').split(',').map(Number).map(n => (n === 7 ? 0 : n)).filter(n => n >= 0 && n <= 6));
const hm = (s) => { const [h, m] = String(s || '00:00').split(':').map(Number); return (h || 0) * 60 + (m || 0); };

const defaultShift = () => {
  const s = settings.get();
  return { start: hm(s.working_hours_start || '09:00'), end: hm(s.working_hours_end || '17:00'), grace: Number(s.grace_minutes ?? 15), days: parseDays(s.working_days) };
};

/** Map of shift id -> shift, loaded once per request that needs it. */
const loadShifts = async (conn) => {
  const rows = await conn.query('SELECT id, start_time, end_time, grace_minutes, working_days FROM shifts');
  const map = new Map();
  for (const r of rows) {
    map.set(r.id, { start: hm(r.start_time), end: hm(r.end_time), grace: Number(r.grace_minutes ?? 15), days: parseDays(r.working_days) });
  }
  return map;
};
const shiftOf = (shifts, shiftId) => (shiftId && shifts.get(shiftId)) || defaultShift();

/** Holiday lookup that understands yearly-recurring holidays. */
const loadHolidays = async (conn) => {
  const rows = await conn.query('SELECT date, recurring FROM holidays');
  const exact = new Set(), yearly = new Set();
  for (const r of rows) {
    const d = String(r.date).slice(0, 10);
    exact.add(d);
    if (r.recurring) yearly.add(d.slice(5));
  }
  return { has: (ymd) => exact.has(ymd) || yearly.has(ymd.slice(5)) };
};

const isWorkingDay = (ymd, shift, holidays) => shift.days.has(dayOfWeek(ymd)) && !holidays.has(ymd);

/**
 * Resolve "who" from an account id and/or a staff-record id, returning both
 * ids plus the fields the HR rules need.
 */
const resolvePerson = async (conn, { user_id = null, employee_id = null }) => {
  let user = null, emp = null;
  if (user_id) user = (await conn.query('SELECT id, full_name, department, shift_id, joining_date, is_active FROM users WHERE id = ?', [user_id]))[0] || null;
  if (employee_id) emp = (await conn.query('SELECT id, user_id, name, department, joining_date, leaving_date, is_active, shift_id FROM employees WHERE id = ?', [employee_id]))[0] || null;
  if (user_id && !user) throw bad('User not found');
  if (employee_id && !emp) throw bad('Staff record not found');
  if (user && !emp) emp = (await conn.query('SELECT id, user_id, name, department, joining_date, leaving_date, is_active, shift_id FROM employees WHERE user_id = ? LIMIT 1', [user.id]))[0] || null;
  if (emp && !user && emp.user_id) user = (await conn.query('SELECT id, full_name, department, shift_id, joining_date, is_active FROM users WHERE id = ?', [emp.user_id]))[0] || null;
  if (!user && !emp) throw bad('A user or staff record is required');
  return {
    user_id: user?.id || null,
    employee_id: emp?.id || null,
    name: user?.full_name || emp?.name || '',
    department: user?.department || emp?.department || null,
    shift_id: user?.shift_id || emp?.shift_id || null,
    joining_date: String(emp?.joining_date || user?.joining_date || '').slice(0, 10) || null,
    leaving_date: String(emp?.leaving_date || '').slice(0, 10) || null,
    is_active: !!(user ? user.is_active : emp.is_active)
  };
};

/** Serialise changes for one person, so duplicate checks hold under double clicks. */
const lockPerson = async (conn, p) => {
  if (p.employee_id) await conn.query('SELECT id FROM employees WHERE id = ? FOR UPDATE', [p.employee_id]);
  else await conn.query('SELECT id FROM users WHERE id = ? FOR UPDATE', [p.user_id]);
};

/** SQL condition matching rows that belong to a person, whichever id they were filed under. */
const personWhere = (p, alias = '') => {
  const a = alias ? `${alias}.` : '';
  const parts = [], params = [];
  if (p.user_id) { parts.push(`${a}user_id = ?`); params.push(p.user_id); }
  if (p.employee_id) { parts.push(`${a}employee_id = ?`); params.push(p.employee_id); }
  return { sql: `(${parts.join(' OR ')})`, params };
};

module.exports = { UNPAID, hm, loadShifts, shiftOf, defaultShift, loadHolidays, isWorkingDay, resolvePerson, lockPerson, personWhere };
