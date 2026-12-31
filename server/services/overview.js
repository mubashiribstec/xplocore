'use strict';
const { query } = require('../db');
const { can } = require('../authz/permissions');
const { isOn } = require('../authz/features');
const { employeeScope, itemScope, personScope } = require('../authz/scope');
const { orgToday, addDays, addMonths, eachDay, monthRange, monthsBetween } = require('../time');
const { assetAlerts } = require('./home');
const { GONE, IN_STOCK, WITH_PERSON, valueToday } = require('./inventory');

/** The numbers behind the two overviews. Everything follows the data scope of the caller; a part is null without the permission for it. */
const and = (f) => (f ? { sql: ` AND ${f.sql}`, params: f.params } : { sql: '', params: [] });
const num = (rows) => Array.from(rows, r => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === 'bigint' ? Number(v) : v])));
/** The last twelve months, this one included: ['2026-01', …]. */
const lastMonths = (today) => Array.from({ length: 12 }, (_, i) => addMonths(`${today.slice(0, 7)}-01`, i - 11).slice(0, 7));
/** One line per month, also for months in which nothing happened. */
const perMonth = (months, rows, empty) => { const by = new Map(rows.map(r => [r.month, r])); return months.map(month => ({ month, ...empty, ...by.get(month) })); };

const stateOf = (status) => (IN_STOCK.includes(status) ? 'stock' : WITH_PERSON.includes(status) ? 'people' : status === 'PURCHASED' ? 'order' : 'broken');
const LIVE = `COALESCE(i.is_kit, 0) = 0 AND i.status NOT IN (${GONE.map(s => `'${s}'`).join(', ')})`;

const assets = async (user) => {
  const today = orgToday(), months = lastMonths(today), since = `${months[0]}-01`, s = and(itemScope(user, 'i')), costs = can(user, 'inv.costs');
  const [alerts, rows, bought, repairs] = await Promise.all([
    assetAlerts(user, today),
    query(`SELECT i.category, NULLIF(TRIM(i.department), '') AS department, i.status, i.purchaseDate, COALESCE(i.cost, 0) AS cost, COALESCE(i.depreciation_rate_yearly, 0) AS rate FROM items i WHERE ${LIVE}${s.sql}`, s.params),
    query(`SELECT DATE_FORMAT(i.purchaseDate, '%Y-%m') AS month, COUNT(*) AS n, SUM(COALESCE(i.cost, 0)) AS cost FROM items i
            WHERE COALESCE(i.is_kit, 0) = 0 AND i.purchaseDate BETWEEN ? AND ?${s.sql} GROUP BY month`, [since, today, ...s.params]),
    isOn('maintenance') ? query(`SELECT DATE_FORMAT(m.startDate, '%Y-%m') AS month, COUNT(*) AS n, SUM(COALESCE(m.cost, 0)) AS cost FROM maintenance_logs m JOIN items i ON i.id = m.itemId
            WHERE m.startDate BETWEEN ? AND ?${s.sql} GROUP BY month`, [since, today, ...s.params]) : null
  ]);
  const states = { stock: 0, people: 0, broken: 0, order: 0 }, categories = new Map(), departments = new Map(), ages = new Map(), value = { cost: 0, today: 0 };
  for (const r of rows) {
    const state = stateOf(r.status), category = r.category || '';
    states[state]++;
    if (!categories.has(category)) categories.set(category, { id: category, stock: 0, people: 0, broken: 0, order: 0 });
    categories.get(category)[state]++;
    departments.set(r.department, (departments.get(r.department) || 0) + 1);
    if (state !== 'order') { const years = r.purchaseDate ? Math.max(0, Math.floor(monthsBetween(r.purchaseDate, today) / 12)) : null; ages.set(years, (ages.get(years) || 0) + 1); }
    value.cost += Number(r.cost); value.today += valueToday(r, today);
  }
  const priced = (list) => perMonth(months, num(list), { n: 0, cost: 0 }).map(({ cost, ...m }) => (costs ? { ...m, cost } : m));
  const most = (a, b) => b.n - a.n;
  return {
    total: rows.length, states, value: costs ? { cost: Math.round(value.cost), today: Math.round(value.today) } : null,
    categories: [...categories.values()].map(c => ({ ...c, n: c.stock + c.people + c.broken + c.order })).sort(most),
    departments: [...departments].map(([name, n]) => ({ name, n })).sort(most), ages: [...ages].map(([years, n]) => ({ years, n })),
    bought: priced(bought), repairs: repairs && priced(repairs), alerts
  };
};

const staff = async (user) => {
  const today = orgToday(), months = lastMonths(today), since = `${months[0]}-01`, from = addDays(today, -29), e = and(employeeScope(user, 'e')), x = and(personScope(user, 'x'));
  const mine = employeeScope(user, 'e'), paid = mine ? { sql: ` AND s.employee_id IN (SELECT e.id FROM employees e WHERE ${mine.sql})`, params: mine.params } : { sql: '', params: [] };
  const [people, days, leave, pay] = await Promise.all([
    query(`SELECT NULLIF(TRIM(e.department), '') AS department, e.joining_date, e.leaving_date, e.is_active FROM employees e WHERE 1 = 1${e.sql}`, e.params),
    isOn('attendance') && can(user, 'hr.attendance')
      ? query(`SELECT x.date, COUNT(*) AS n, SUM(x.status = 'LATE') AS late FROM attendance x WHERE x.date BETWEEN ? AND ? AND x.status IN ('PRESENT', 'LATE', 'HALF-DAY')${x.sql} GROUP BY x.date`, [from, today, ...x.params]) : null,
    isOn('leave') && can(user, 'hr.leaves')
      ? query(`SELECT DATE_FORMAT(x.start_date, '%Y-%m') AS month, x.leave_type AS type, SUM(x.days) AS n FROM leave_requests x WHERE x.status = 'APPROVED' AND x.start_date BETWEEN ? AND ?${x.sql} GROUP BY month, x.leave_type`,
        [since, monthRange(months[11]).to, ...x.params]) : null,
    isOn('payroll') && can(user, 'hr.salaries.view')
      ? query(`SELECT s.month, COUNT(*) AS n, SUM(s.amount_paid) AS cost FROM salary_history s WHERE s.month BETWEEN ? AND ?${paid.sql} GROUP BY s.month`, [months[0], months[11], ...paid.params]) : null
  ]);
  // Somebody without a last day who is no longer active has left at an unknown time and is left out.
  const known = people.filter(p => p.is_active || p.leaving_date), employed = (p, day) => (!p.joining_date || p.joining_date <= day) && (!p.leaving_date || p.leaving_date >= day);
  const now = people.filter(p => p.is_active), departments = new Map(), service = new Map(), inMonth = (d, month) => !!d && d.slice(0, 7) === month && d <= today;
  for (const p of now) {
    departments.set(p.department, (departments.get(p.department) || 0) + 1);
    const years = p.joining_date ? Math.max(0, Math.floor(monthsBetween(p.joining_date, today) / 12)) : null;
    service.set(years, (service.get(years) || 0) + 1);
  }
  const byDay = days && new Map(num(days).map(d => [String(d.date).slice(0, 10), d])), byType = {};
  if (leave) for (const r of num(leave)) byType[r.type] = (byType[r.type] || 0) + Number(r.n);
  return {
    total: now.length,
    months: months.map(month => { const end = monthRange(month).to, day = end < today ? end : today; return { month, n: known.filter(p => employed(p, day)).length, joined: people.filter(p => inMonth(p.joining_date, month)).length, left: people.filter(p => inMonth(p.leaving_date, month)).length }; }),
    departments: [...departments].map(([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n), service: [...service].map(([years, n]) => ({ years, n })),
    days: byDay && eachDay(from, today).map(date => ({ date, n: Number(byDay.get(date)?.n || 0), late: Number(byDay.get(date)?.late || 0) })),
    leave: leave && Object.entries(byType).map(([type, n]) => ({ type, n })).sort((a, b) => b.n - a.n),
    pay: pay && perMonth(months, num(pay), { n: 0, cost: 0 })
  };
};

module.exports = { assets, staff };
