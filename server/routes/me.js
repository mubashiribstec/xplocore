'use strict';
const express = require('express');
const { query, pool } = require('../db');
const { rowsOut } = require('../schema');
const { h } = require('../http');
const { can, MODULES } = require('../authz/permissions');
const { isOn, requireFeature } = require('../authz/features');
const { personScope, itemScope } = require('../authz/scope');
const { readFilter } = require('./crud');
const { orgToday, orgNow, addDays } = require('../time');
const { resolvePerson, personWhere } = require('../services/people');
const leave = require('../services/leave');
const settings = require('../settings');

const router = express.Router();

/** Rows of a list the caller may read, with the same filters as the list screen. */
const visible = (m, user, extra, params, tail) => {
  const f = readFilter(m, MODULES[m], user);
  return query(`SELECT * FROM \`${m}\` WHERE ${[...f.where, extra].join(' AND ')} ${tail}`, [...f.params, ...params]).then(r => rowsOut(m, r));
};

// Everything the home screen shows. Each part is null when the role has no access to it.
router.get('/home', h(async (req, res) => {
  const user = req.user, today = orgToday();
  const conn = await pool.getConnection();
  let me;
  try {
    const person = await resolvePerson(conn, { user_id: user.id });
    const w = personWhere(person);
    const recent = can(user, 'hr.attendance')
      ? rowsOut('attendance', await conn.query(`SELECT * FROM attendance WHERE ${w.sql} AND date >= ? ORDER BY date DESC`, [...w.params, addDays(today, -1)])) : null;
    me = {
      attendance: recent && {
        open: recent.find(r => r.check_in && !r.check_out) || null,
        today: recent.find(r => r.date === today) || null
      },
      balances: can(user, 'hr.leaves') ? await leave.balancesFor(conn, person, Number(today.slice(0, 4))) : null,
      requests: can(user, 'hr.leaves') ? rowsOut('leave_requests', await conn.query(
        `SELECT * FROM leave_requests WHERE ${w.sql} AND (status = 'PENDING' OR (status = 'APPROVED' AND end_date >= ?)) ORDER BY start_date LIMIT 5`, [...w.params, today])) : null,
      assets: person.employee_id && isOn('assets') ? rowsOut('items', await conn.query(
        "SELECT id, name, serial, category, assignmentDate FROM items WHERE assigned_employee_id = ? AND status IN ('ASSIGNED', 'IN-USE') ORDER BY name", [person.employee_id])) : []
    };
  } finally { conn.release(); }

  const others = !user.isAdmin && user.scope === 'SELF' ? null : personScope(user);
  const seesTeam = user.isAdmin || user.scope !== 'SELF', mine = itemScope(user);
  const [announcements, holidays, pendingLeave, removals, away, passes, warranties, stock] = await Promise.all([
    isOn('announcements') ? visible('announcements', user, '(expires_at IS NULL OR expires_at > ?)', [orgNow()], 'ORDER BY pinned DESC, posted_at DESC LIMIT 4') : [],
    query('SELECT date, label, recurring FROM holidays').then(rows => rows
      .map(r => { // a yearly holiday counts for its next occurrence
        const d = String(r.date).slice(0, 10);
        if (!r.recurring || d >= today) return { date: d, label: r.label };
        const y = Number(today.slice(0, 4)), next = `${y}${d.slice(4)}`;
        return { date: next >= today ? next : `${y + 1}${d.slice(4)}`, label: r.label };
      }).filter(r => r.date >= today).sort((a, b) => a.date.localeCompare(b.date)).slice(0, 3)),
    can(user, 'hr.leaves.approve')
      ? visible('leave_requests', user, `status = 'PENDING'${user.isAdmin ? '' : ' AND (user_id IS NULL OR user_id <> ?)'}`, user.isAdmin ? [] : [user.id], 'ORDER BY start_date LIMIT 20') : null,
    can(user, 'hr.attendance.manage')
      ? visible('attendance_delete_requests', user, "status = 'PENDING'", [], 'ORDER BY timestamp LIMIT 20') : null,
    can(user, 'hr.leaves') && seesTeam
      ? query(`SELECT username, leave_type, end_date FROM leave_requests WHERE status = 'APPROVED' AND start_date <= ? AND end_date >= ? ${others ? `AND ${others.sql}` : ''} ORDER BY username LIMIT 20`, [today, today, ...(others ? others.params : [])]).then(r => Array.from(r)) : null,
    can(user, ['inv.view', 'inv.move']) && isOn('gatepass')
      ? visible('gate_passes', user, "type = 'OUT' AND status = 'OPEN' AND expectedReturn < ?", [today], 'ORDER BY expectedReturn LIMIT 20')
        .then(r => r.map(({ id, itemId, itemName, personName, expectedReturn }) => ({ id, itemId, itemName, personName, expectedReturn }))) : null,
    can(user, 'inv.view')
      ? query(`SELECT id, name, warranty FROM items WHERE warranty BETWEEN ? AND ? AND COALESCE(is_kit, 0) = 0 AND status NOT IN ('SOLD', 'SCRAPPED') ${mine ? `AND ${mine.sql}` : ''} ORDER BY warranty LIMIT 20`,
        [today, addDays(today, Number(settings.get().warranty_notice_days ?? 30)), ...(mine ? mine.params : [])]).then(r => Array.from(r)) : null,
    can(user, 'inv.view')
      ? query(`SELECT COALESCE(NULLIF(category, ''), 'Uncategorised') AS category, SUM(status IN ('AVAILABLE', 'BACKUP')) AS available, MAX(COALESCE(low_stock_threshold, 0)) AS threshold
                 FROM items WHERE COALESCE(is_kit, 0) = 0 AND status NOT IN ('SOLD', 'SCRAPPED') ${mine ? `AND ${mine.sql}` : ''} GROUP BY 1 HAVING threshold > 0 AND available <= threshold ORDER BY 1`, mine ? mine.params : [])
        .then(r => Array.from(r, x => ({ category: x.category, available: Number(x.available), threshold: Number(x.threshold) }))) : null
  ]);
  res.json({
    today, now: orgNow(), server_stamped: !!settings.get().timezone_confirmed, me, announcements, holidays,
    approvals: pendingLeave || removals ? { leave: pendingLeave, removals } : null, away,
    inventory: stock || passes ? { low_stock: stock, overdue_passes: passes, warranties } : null
  });
}));

// The person's own contact details, for the profile form.
router.get('/my/contact', h(async (req, res) => {
  const r = await query('SELECT phone, address, emergency_contact FROM employees WHERE user_id = ? LIMIT 1', [req.user.id]);
  res.json(r[0] || {});
}));

// A person's own payslips; no payroll permission needed.
router.get('/my/payslips', requireFeature('payroll'), h(async (req, res) => {
  if (!req.user.employee_id) return res.json([]);
  res.json(rowsOut('salary_history', await query(
    `SELECT id, employee_id, employee_name, month_year, payment_date, base_salary, earned_base, bonus, pf_deduction, deduction, unpaid_days, amount_paid, notes
       FROM salary_history WHERE employee_id = ? ORDER BY payment_date DESC, id DESC`, [req.user.employee_id]
  )));
}));

module.exports = { router };
