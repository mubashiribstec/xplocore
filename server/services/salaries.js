'use strict';
const { bad, forbidden } = require('../http');
const { isSelf } = require('../authz/scope');
const { orgToday, iso, monthsBetween } = require('../time');
const settings = require('../settings');

/** What a person earns: the salary from month to month, and the allowances and deductions that belong to it. */
const START = '0000-00';                                  // "from the beginning"
const YM = /^\d{4}-(0[1-9]|1[0-2])$/;
const money = (n) => Math.round(Number(n) * 100) / 100;
const thisMonth = () => orgToday().slice(0, 7);

// ------------------------------------------------------------------ salary per month
/** Map of staff id -> their salaries, oldest first. */
const loadRates = async (conn, ids) => {
  const map = new Map();
  if (!ids.length) return map;
  for (const r of await conn.query(`SELECT * FROM salary_rates WHERE employee_id IN (${ids.map(() => '?').join(',')}) ORDER BY from_month`, ids)) {
    (map.get(r.employee_id) || map.set(r.employee_id, []).get(r.employee_id)).push(r);
  }
  return map;
};
/** The salary that counts for a month. An old month keeps the salary of that time. */
const salaryIn = (emp, ym, rates) => {
  const list = rates.get(emp.id) || [];
  const rate = list.filter(r => r.from_month <= ym).pop() || list[0];
  return Number(rate ? rate.base_salary : emp.base_salary) || 0;
};

/**
 * Note a new salary from a month on (default: this month). Returns what the
 * staff record shows now; a rise that starts later is applied by the daily job.
 */
const setSalary = async (conn, user, emp, next, fromMonth = null, reason = null) => {
  const from = fromMonth || thisMonth(), amount = money(next), old = Number(emp.base_salary) || 0;
  if (!YM.test(from)) throw bad('Choose the month from which the salary counts');
  if (!(amount >= 0) || amount > 1e12) throw bad('The salary must be zero or more');
  if (!user.isAdmin && isSelf(user, { employee_id: emp.id, user_id: emp.user_id })) throw forbidden('You cannot change your own salary details');
  const put = (month, base, why) => conn.query(
    `INSERT INTO salary_rates (id, employee_id, from_month, base_salary, reason, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())
     ON DUPLICATE KEY UPDATE base_salary = VALUES(base_salary), reason = VALUES(reason), created_by = VALUES(created_by), created_at = VALUES(created_at)`,
    [`${emp.id}:${month}`.slice(0, 70), emp.id, month, base, why ? String(why).slice(0, 255) : null, user.id]);
  if (!(await conn.query('SELECT 1 FROM salary_rates WHERE employee_id = ? LIMIT 1', [emp.id])).length) {
    // The first note: keep what was paid until now. Without an earlier salary the new one counts for all months.
    if (old <= 0) { await put(START, amount, reason); return { base_salary: amount, paid_months: [] }; }
    await put(START, old, null);
  }
  await put(from, amount, reason);
  const paid = Array.from(await conn.query('SELECT month_year FROM salary_history WHERE employee_id = ? AND month >= ? ORDER BY month', [emp.id, from]), r => r.month_year);
  return { base_salary: salaryIn(emp, thisMonth(), await loadRates(conn, [emp.id])), paid_months: paid };
};

/** Rises whose month has come (daily job). */
const applyDue = async (conn) => {
  const r = await conn.query(
    `UPDATE employees e JOIN salary_rates s ON s.employee_id = e.id AND s.from_month = (SELECT MAX(x.from_month) FROM salary_rates x WHERE x.employee_id = e.id AND x.from_month <= ?)
        SET e.base_salary = s.base_salary WHERE e.base_salary IS NULL OR e.base_salary <> s.base_salary`, [thisMonth()]);
  return r.affectedRows;
};

/** The usual yearly raise: at most once per 12 months. */
const increment = async (conn, user, emp, { percent, from_month = null } = {}) => {
  if (!user.isAdmin && isSelf(user, { employee_id: emp.id, user_id: emp.user_id })) throw forbidden('You cannot raise your own salary');
  const pct = percent === undefined || percent === null || percent === '' ? Number(settings.get().annual_increment_percent ?? 10) : Number(percent);
  if (!Number.isFinite(pct) || pct <= 0 || pct > 100) throw bad('Increment must be between 0 and 100 percent');
  const base = Number(emp.base_salary) || 0;
  if (base <= 0) throw bad(`Set a base salary for ${emp.name} first`);
  const last = String(emp.last_increment_date || emp.joining_date || '').slice(0, 10) || null;
  if (last && monthsBetween(last, orgToday()) < 12) throw bad(`${emp.name} is not due for an increment until 12 months after ${last}`);
  const next = Math.round(base * (1 + pct / 100));
  const { base_salary, paid_months } = await setSalary(conn, user, emp, next, from_month, `Yearly increment ${pct}%`);
  await conn.query('UPDATE employees SET base_salary = ?, last_increment_date = ? WHERE id = ?', [base_salary, orgToday(), emp.id]);
  return { employee_id: emp.id, previous: base, base_salary: next, percent: pct, paid_months };
};

// ------------------------------------------------------------------ allowances and deductions
/** All parts and who has which: { parts, own: Map(staff id -> Map(part id -> amount or null)) }. */
const loadParts = async (conn, ids) => {
  const parts = Array.from(await conn.query('SELECT * FROM salary_components WHERE active = TRUE ORDER BY sort_order, label'));
  const own = new Map();
  if (parts.length && ids.length) {
    for (const r of await conn.query(`SELECT employee_id, component_id, amount FROM employee_components WHERE employee_id IN (${ids.map(() => '?').join(',')})`, ids)) {
      (own.get(r.employee_id) || own.set(r.employee_id, new Map()).get(r.employee_id)).set(r.component_id, r.amount);
    }
  }
  return { parts, own };
};
/** Whether a part counts for a person, and with which amount. An own amount of 0 means "not for this person". */
const partFor = (part, mine) => {
  const has = !!mine?.has(part.id), own = has ? mine.get(part.id) : null;
  const applies = part.applies_to === 'SELECTED' ? has && Number(own ?? part.amount) > 0 : !(has && Number(own) === 0 && own !== null);
  return { applies, own_amount: own === undefined ? null : own, amount: Number(own ?? part.amount) || 0 };
};
/** The lines for one month: [{ id, label, amount }] added and deducted. `share` is below 1 for a part of a month. */
const linesFor = (emp, { parts, own }, earned, share) => {
  const out = { earnings: [], deductions: [] }, mine = own.get(emp.id);
  for (const p of parts) {
    const { applies, amount } = partFor(p, mine);
    if (!applies) continue;
    const value = money(p.method === 'PERCENT' ? (earned * amount) / 100 : amount * share);
    if (value > 0) out[p.kind === 'DEDUCTION' ? 'deductions' : 'earnings'].push({ id: p.id, label: p.label, amount: value });
  }
  return out;
};

/** Everything the salary window of one person shows. */
const overview = async (conn, emp) => {
  const { parts, own } = await loadParts(conn, [emp.id]), mine = own.get(emp.id);
  return {
    employee_id: emp.id, name: emp.name, base_salary: Number(emp.base_salary) || 0, last_increment_date: emp.last_increment_date,
    rates: ((await loadRates(conn, [emp.id])).get(emp.id) || []).map(r => ({ from_month: r.from_month === START ? null : r.from_month, base_salary: Number(r.base_salary), reason: r.reason, created_at: iso(r.created_at) })).reverse(),
    parts: parts.map(p => ({ id: p.id, label: p.label, kind: p.kind, method: p.method, default_amount: Number(p.amount) || 0, applies_to: p.applies_to, ...partFor(p, mine) }))
  };
};
/** Which parts a person has: [{ id, applies, amount }]; an empty amount means the general one. */
const setParts = async (conn, user, emp, list) => {
  if (!user.isAdmin && isSelf(user, { employee_id: emp.id, user_id: emp.user_id })) throw forbidden('You cannot change your own salary details');
  const { parts } = await loadParts(conn, []);
  for (const x of list) {
    const p = parts.find(y => y.id === x.id);
    if (!p) continue;
    const amount = x.amount === '' || x.amount === null || x.amount === undefined ? null : money(x.amount);
    if (amount !== null && !(amount >= 0)) throw bad(`${p.label}: the amount must be zero or more`);
    if (p.method === 'PERCENT' && amount > 100) throw bad(`${p.label}: a share cannot be more than 100 %`);
    const general = p.applies_to === 'ALL' ? x.applies && amount === null : !x.applies;
    if (general) await conn.query('DELETE FROM employee_components WHERE employee_id = ? AND component_id = ?', [emp.id, p.id]);
    else await conn.query('REPLACE INTO employee_components (id, employee_id, component_id, amount) VALUES (?, ?, ?, ?)', [`${emp.id}:${p.id}`.slice(0, 110), emp.id, p.id, x.applies ? amount : 0]);
  }
};

module.exports = { money, loadRates, salaryIn, setSalary, applyDue, increment, loadParts, linesFor, overview, setParts };
