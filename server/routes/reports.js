'use strict';
const express = require('express');
const { query, pool } = require('../db');
const { rowsOut } = require('../schema');
const { audit } = require('../audit');
const { h, bad, forbidden, notFound } = require('../http');
const { can, requirePerm } = require('../authz/permissions');
const { personScope, employeeScope, itemScope } = require('../authz/scope');
const { eachDay, orgToday, monthsBetween } = require('../time');
const { summaryFor } = require('../services/attendance');
const { toCsv } = require('../csv');

const router = express.Router();
const YMD = /^\d{4}-\d{2}-\d{2}$/;
const text = (key, label) => ({ key, label });
const num = (key, label, total = true) => ({ key, label, type: 'number', total });
const money = (key, label) => ({ key, label, type: 'money', total: true });
const date = (key, label) => ({ key, label, type: 'date' });

/** AND-able scope fragment, or nothing. */
const and = (f) => (f ? { sql: ` AND ${f.sql}`, params: f.params } : { sql: '', params: [] });

/**
 * One entry per report: who may run it, its columns and how to get the rows.
 * To add a report, add an entry here; the screen, print view and CSV follow.
 */
const REPORTS = {
  attendance: {
    title: 'Attendance', perm: 'hr.attendance', hint: 'Per person for the period',
    columns: [text('name', 'Name'), text('department', 'Department'), num('working_days', 'Working days'), num('present', 'Present'), num('late', 'Late'),
      num('half_day', 'Half days'), num('on_leave', 'Leave'), num('unpaid_leave', 'Unpaid leave'), num('absent', 'Absent'), num('hours', 'Hours')],
    async rows({ user, from, to, department }) {
      const conn = await pool.getConnection();
      try { return (await summaryFor(conn, from, to, { scopeUser: user, department })).filter(r => r.is_active || r.records > 0); }
      finally { conn.release(); }
    }
  },
  leave: {
    title: 'Leave', perm: 'hr.leaves', hint: 'Requests that fall in the period',
    columns: [text('username', 'Name'), text('department', 'Department'), text('type_label', 'Type'), date('start_date', 'From'), date('end_date', 'To'), num('days', 'Days'), text('status', 'Status')],
    rows({ user, from, to, department }) {
      const s = and(personScope(user, 'l'));
      return query(
        `SELECT l.username, COALESCE(e.department, u.department) AS department, COALESCE(o.label, l.leave_type) AS type_label, l.start_date, l.end_date, l.days, l.status
           FROM leave_requests l LEFT JOIN employees e ON e.id = l.employee_id LEFT JOIN users u ON u.id = l.user_id
           LEFT JOIN lookup_options o ON o.category = 'LEAVE_TYPE' AND o.value = l.leave_type
          WHERE l.start_date <= ? AND l.end_date >= ? ${department ? 'AND COALESCE(e.department, u.department) = ?' : ''}${s.sql} ORDER BY l.start_date, l.username`,
        [to, from, ...(department ? [department] : []), ...s.params]);
    }
  },
  payroll: {
    title: 'Payroll', perm: 'hr.salaries.view', hint: 'Payslips paid in the period',
    columns: [date('payment_date', 'Paid on'), text('month_year', 'Month'), text('employee_name', 'Name'), text('department', 'Department'), text('bank_account', 'Bank account'), money('earned', 'Salary'),
      money('bonus', 'Bonus'), money('pf_deduction', 'Provident fund'), money('deduction', 'Deduction'), money('amount_paid', 'Net paid')],
    rows({ user, from, to, department }) {
      const f = employeeScope(user, 'e'), s = and(f);
      return query(
        `SELECT s.payment_date, s.month_year, s.employee_name, e.department, e.bank_account, COALESCE(s.earned_base, s.base_salary, s.amount_paid + s.pf_deduction + COALESCE(s.deduction, 0) - s.bonus) AS earned,
                s.bonus, s.pf_deduction, COALESCE(s.deduction, 0) AS deduction, s.amount_paid
           FROM salary_history s LEFT JOIN employees e ON e.id = s.employee_id
          WHERE s.payment_date BETWEEN ? AND ? ${department ? 'AND e.department = ?' : ''}${s.sql} ORDER BY s.payment_date, s.employee_name`,
        [from, to, ...(department ? [department] : []), ...s.params]);
    }
  },
  assets: {
    title: 'Assets', perm: 'inv.view', hint: 'Assets bought in the period, with their value today',
    columns: [text('id', 'Asset tag'), text('name', 'Name'), text('category', 'Category'), text('department', 'Department'), text('assignedTo', 'Assigned to'),
      text('status', 'Status'), date('purchaseDate', 'Bought'), { ...money('cost', 'Cost'), perm: 'inv.costs' }, { ...money('book_value', 'Value today'), perm: 'inv.costs' }],
    async rows({ user, from, to, department }) {
      const s = and(itemScope(user));
      const rows = await query(
        `SELECT id, name, category, department, assignedTo, status, purchaseDate, COALESCE(cost, 0) AS cost, COALESCE(depreciation_rate_yearly, 0) AS rate FROM items
          WHERE COALESCE(is_kit, 0) = 0 AND purchaseDate BETWEEN ? AND ? ${department ? 'AND department = ?' : ''}${s.sql} ORDER BY purchaseDate, id`, [from, to, ...(department ? [department] : []), ...s.params]);
      const today = orgToday();
      return Array.from(rows, ({ rate, ...r }) => ({
        ...r,
        book_value: ['SOLD', 'SCRAPPED'].includes(r.status) ? 0
          : Math.round(r.cost * Math.max(0, 1 - (rate / 100) * (Math.max(0, monthsBetween(r.purchaseDate, today)) / 12)) * 100) / 100
      }));
    }
  },
  movements: {
    title: 'Asset movements', perm: ['inv.view', 'inv.move'], hint: 'Everything that happened to assets in the period',
    columns: [{ key: 'date', label: 'When', type: 'datetime' }, text('item', 'Asset'), text('from', 'From'), text('to', 'To'), text('status', 'What happened'), text('by_name', 'Recorded by'), text('note', 'Note')],
    async rows({ user, from, to, department }) {
      const i = itemScope(user);
      return rowsOut('movements', await query(
        `SELECT m.date, m.item, m.\`from\`, m.\`to\`, m.status, u.full_name AS by_name, m.note FROM movements m LEFT JOIN users u ON u.id = m.logged_by
          WHERE m.date >= ? AND m.date < DATE_ADD(?, INTERVAL 1 DAY) ${department ? 'AND m.department = ?' : ''}${i ? ` AND m.item_id IN (SELECT id FROM items WHERE ${i.sql})` : ''} ORDER BY m.date DESC LIMIT 20000`, [from, to, ...(department ? [department] : []), ...(i ? i.params : [])]));
    }
  }
};

router.use('/reports', requirePerm('reports.view'));
router.get('/reports', (req, res) => res.json(Object.entries(REPORTS)
  .filter(([, r]) => can(req.user, r.perm)).map(([id, { title, hint }]) => ({ id, title, hint }))));

router.get('/reports/:id', h(async (req, res) => {
  const report = Object.hasOwn(REPORTS, req.params.id) ? REPORTS[req.params.id] : null;
  if (!report) throw notFound('Report not found');
  if (!can(req.user, report.perm)) throw forbidden();
  const from = String(req.query.from || ''), to = String(req.query.to || '');
  if (!YMD.test(from) || !YMD.test(to) || Number.isNaN(Date.parse(from)) || Number.isNaN(Date.parse(to))) throw bad('Choose a start and an end date');
  if (to < from) throw bad('The end date must not be before the start date');
  if (Date.parse(to) - Date.parse(from) > 366 * 86400000 || eachDay(from, to).length > 366) throw bad('A report can cover at most one year');
  const department = req.query.department ? String(req.query.department) : null;
  const columns = report.columns.filter(c => can(req.user, c.perm)).map(({ perm: _p, ...c }) => c);
  const keys = columns.map(c => c.key);
  const rows = Array.from(await report.rows({ user: req.user, from, to, department }), r => Object.fromEntries(keys.map(k => [k, r[k] ?? null])));
  if (req.query.format === 'csv') {
    if (!can(req.user, 'data.export')) throw forbidden('You do not have permission to download data');
    await audit(req, 'EXPORT', `report:${req.params.id}`, rows.length, `${from}..${to}${department ? ` ${department}` : ''}`);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${req.params.id}_${from}_${to}.csv"`);
    return res.send(toCsv(rows, columns));
  }
  const totals = Object.fromEntries(columns.filter(c => c.total)
    .map(c => [c.key, Math.round(rows.reduce((a, r) => a + (Number(r[c.key]) || 0), 0) * 100) / 100]));
  res.json({ id: req.params.id, title: report.title, columns, rows, totals, from, to, department });
}));

module.exports = { router };
