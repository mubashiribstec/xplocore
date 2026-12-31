'use strict';
const express = require('express');
const { query, pool } = require('../db');
const { rowsOut } = require('../schema');
const { audit } = require('../audit');
const { h, bad, forbidden, notFound } = require('../http');
const { can, requirePerm } = require('../authz/permissions');
const { isOn } = require('../authz/features');
const { personScope, employeeScope, itemScope } = require('../authz/scope');
const { eachDay, orgToday, orgTime, orgDay, dayStart, addDays, daysBetween } = require('../time');
const { summaryFor } = require('../services/timesheet');
const leave = require('../services/leave');
const { valueToday } = require('../services/inventory');
const settings = require('../settings');
const { toCsv } = require('../csv');

const router = express.Router();
const YMD = /^\d{4}-\d{2}-\d{2}$/;
const text = (key, label) => ({ key, label });
const num = (key, label, total = true) => ({ key, label, type: 'number', total });
const money = (key, label) => ({ key, label, type: 'money', total: true });
const date = (key, label) => ({ key, label, type: 'date' });

const withConn = async (fn) => { const conn = await pool.getConnection(); try { return await fn(conn); } finally { conn.release(); } };
/** AND-able scope fragment, or nothing. */
const and = (f) => (f ? { sql: ` AND ${f.sql}`, params: f.params } : { sql: '', params: [] });

/**
 * One entry per report: who may run it, its columns and how to get the rows.
 * To add a report, add an entry here; the screen, print view and CSV follow.
 */
const REPORTS = {
  attendance: {
    title: 'Attendance', group: 'Staff', feature: 'attendance', perm: 'hr.attendance', hint: 'Per person for the period',
    columns: [text('name', 'Name'), text('department', 'Department'), num('working_days', 'Working days'), num('present', 'Present'), num('days_off_worked', 'On days off'), num('late', 'Late'),
      num('half_day', 'Half days'), num('on_leave', 'Leave'), num('unpaid_leave', 'Unpaid leave'), num('absent', 'Absent'), num('unpaid_days', 'Days not paid'), num('hours', 'Hours'), num('extra', 'Overtime hours')],
    rows: ({ user, from, to, department }) => withConn(async conn => (await summaryFor(conn, from, to, { scopeUser: user, department }))
      .filter(r => r.is_active || r.records > 0).map(r => ({ ...r, extra: Math.round((r.overtime + r.overtime_off) * 10) / 10 })))
  },
  leave: {
    title: 'Leave', group: 'Staff', feature: 'leave', perm: 'hr.leaves', hint: 'Requests that fall in the period',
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
  leave_days: {
    title: 'Leave days left', group: 'Staff', feature: 'leave', perm: 'hr.leaves.approve', hint: 'For the year in which the period ends',
    columns: [text('name', 'Name'), text('department', 'Department'), text('type_label', 'Type'), num('total_days', 'Days a year', false), num('carried_days', 'Carried over', false),
      num('used_days', 'Used'), num('pending_days', 'Waiting'), num('remaining_days', 'Left')],
    rows: ({ user, to, department }) => withConn(async (conn) => {
      const labels = Object.fromEntries((await conn.query("SELECT value, label FROM lookup_options WHERE category = 'LEAVE_TYPE'")).map(r => [r.value, r.label]));
      return (await leave.balancesOfAll(conn, user, Number(to.slice(0, 4)), department)).flatMap(p => p.balances.map(b => ({ name: p.name, department: p.department, type_label: labels[b.leave_type] || b.leave_type, ...b })));
    })
  },
  staff: {
    title: 'Joined and left', group: 'Staff', perm: 'hr.view', hint: 'Staff who started or finished in the period',
    columns: [text('name', 'Name'), text('department', 'Department'), text('role', 'Job title'), text('what', 'What'), date('date', 'Date'), text('reason', 'Reason')],
    rows({ user, from, to, department }) {
      const s = and(employeeScope(user, 'e')), dep = department ? ' AND e.department = ?' : '', p = [from, to, ...(department ? [department] : []), ...s.params];
      return query(
        `SELECT e.name, e.department, e.role, 'Joined' AS what, e.joining_date AS date, NULL AS reason FROM employees e WHERE e.joining_date BETWEEN ? AND ?${dep}${s.sql}
         UNION ALL SELECT e.name, e.department, e.role, 'Left', e.leaving_date, COALESCE(o.label, e.leaving_reason) FROM employees e
           LEFT JOIN lookup_options o ON o.category = 'LEAVING_REASON' AND o.value = e.leaving_reason WHERE e.leaving_date BETWEEN ? AND ?${dep}${s.sql} ORDER BY date, name`, [...p, ...p]);
    }
  },
  documents: {
    title: 'Documents that expire', group: 'Staff', perm: 'hr.documents', hint: 'Staff documents that are valid until a day in the period', ahead: true,
    columns: [date('expires_on', 'Valid until'), text('name', 'Name'), text('department', 'Department'), text('kind', 'Kind'), text('title', 'Document')],
    rows({ user, from, to, department }) {
      const s = and(employeeScope(user, 'e'));
      return query(
        `SELECT d.expires_on, e.name, e.department, COALESCE(o.label, d.type) AS kind, COALESCE(d.title, d.original_filename) AS title FROM employee_documents d JOIN employees e ON e.id = d.employee_id
           LEFT JOIN lookup_options o ON o.category = 'DOC_TYPE' AND o.value = d.type
          WHERE e.is_active = TRUE AND d.expires_on BETWEEN ? AND ?${department ? ' AND e.department = ?' : ''}${s.sql} ORDER BY d.expires_on, e.name`, [from, to, ...(department ? [department] : []), ...s.params]);
    }
  },
  payroll: {
    title: 'Payroll', group: 'Pay', feature: 'payroll', perm: 'hr.salaries.view', hint: 'Payslips paid in the period',
    columns: [date('payment_date', 'Paid on'), text('month_year', 'Month'), text('employee_name', 'Name'), text('department', 'Department'), money('earned', 'Salary'), money('allowances', 'Allowances'), money('overtime_pay', 'Overtime'),
      money('bonus', 'Bonus'), { ...money('pf_deduction', 'Provident fund'), setting: 'pf_label' }, money('other_deductions', 'Other deductions'), money('loan_deduction', 'Advance or loan'),
      money('deduction', 'Deduction'), money('amount_paid', 'Net paid')],
    rows({ user, from, to, department }) {
      const f = employeeScope(user, 'e'), s = and(f);
      return query(
        `SELECT s.payment_date, s.month_year, s.employee_name, e.department, s.allowances, s.overtime_pay, s.other_deductions, s.loan_deduction, COALESCE(s.earned_base, s.base_salary, s.amount_paid + s.pf_deduction + COALESCE(s.deduction, 0) - s.bonus) AS earned,
                s.bonus, s.pf_deduction, COALESCE(s.deduction, 0) AS deduction, s.amount_paid
           FROM salary_history s LEFT JOIN employees e ON e.id = s.employee_id
          WHERE s.payment_date BETWEEN ? AND ? ${department ? 'AND e.department = ?' : ''}${s.sql} ORDER BY s.payment_date, s.employee_name`,
        [from, to, ...(department ? [department] : []), ...s.params]);
    }
  },
  bank: {
    title: 'Bank transfers', group: 'Pay', feature: 'payroll', perm: 'hr.salaries.view', hint: 'What the bank needs: everyone paid by transfer in the period',
    columns: [text('employee_name', 'Name'), { ...text('bank_account', 'Bank account'), perm: 'hr.private' }, text('month_year', 'Month'), date('payment_date', 'Paid on'), text('payment_ref', 'Reference'), money('amount_paid', 'Amount')],
    rows({ user, from, to, department }) {
      const s = and(employeeScope(user, 'e'));
      return query(
        `SELECT s.employee_name, e.bank_account, s.month_year, s.payment_date, s.payment_ref, s.amount_paid FROM salary_history s LEFT JOIN employees e ON e.id = s.employee_id
          WHERE s.payment_date BETWEEN ? AND ? AND COALESCE(s.payment_method, 'BANK') = 'BANK'${department ? ' AND e.department = ?' : ''}${s.sql} ORDER BY s.payment_date, s.employee_name`, [from, to, ...(department ? [department] : []), ...s.params]);
    }
  },
  fund: {
    title: 'Provident fund', group: 'Pay', feature: 'payroll', setting: 'pf_label', perm: 'hr.salaries.view', hint: 'Taken from salaries in the period, and altogether',
    columns: [text('employee_name', 'Name'), text('department', 'Department'), num('slips', 'Payslips'), money('period', 'In the period'), money('so_far', 'Altogether')],
    rows({ user, from, to, department }) {
      const s = and(employeeScope(user, 'e'));
      return query(
        `SELECT MAX(s.employee_name) AS employee_name, e.department, SUM(s.payment_date BETWEEN ? AND ? AND s.pf_deduction > 0) AS slips,
                SUM(IF(s.payment_date BETWEEN ? AND ?, s.pf_deduction, 0)) AS period, SUM(IF(s.payment_date <= ?, s.pf_deduction, 0)) AS so_far
           FROM salary_history s LEFT JOIN employees e ON e.id = s.employee_id WHERE 1 = 1${department ? ' AND e.department = ?' : ''}${s.sql}
          GROUP BY s.employee_id, e.department HAVING so_far > 0 ORDER BY 1`, [from, to, from, to, to, ...(department ? [department] : []), ...s.params]);
    }
  },
  loans: {
    title: 'Advances and loans', group: 'Pay', feature: 'loans', perm: 'hr.loans', hint: 'Given in the period, and everything that is still open',
    columns: [text('employee_name', 'Name'), text('department', 'Department'), text('kind', 'Kind'), date('given', 'Given on'), text('status', 'Status'), money('amount', 'Amount'), money('paid_back', 'Paid back'), money('open', 'Open')],
    async rows({ user, from, to, department }) {
      const s = and(employeeScope(user, 'e')), given = 'COALESCE(l.decided_at, l.created_at)';
      return Array.from(await query(
        `SELECT l.employee_name, e.department, IF(l.kind = 'LOAN', 'Loan', 'Advance') AS kind, ${given} AS given, CASE l.status WHEN 'ACTIVE' THEN 'Running' WHEN 'PAID' THEN 'Paid back' ELSE 'Written off' END AS status,
                l.amount, (SELECT COALESCE(SUM(p.amount), 0) FROM loan_payments p WHERE p.loan_id = l.id) AS paid_back, IF(l.status = 'ACTIVE', l.balance, 0) AS open
           FROM loans l LEFT JOIN employees e ON e.id = l.employee_id
          WHERE l.status IN ('ACTIVE', 'PAID', 'WRITTEN_OFF') AND (l.status = 'ACTIVE' OR (${given} >= ? AND ${given} < ?))${department ? ' AND e.department = ?' : ''}${s.sql} ORDER BY l.employee_name, given`,
        [dayStart(from), dayStart(addDays(to, 1)), ...(department ? [department] : []), ...s.params]), r => ({ ...r, given: orgDay(r.given) }));
    }
  },
  assets: {
    title: 'Assets', group: 'Assets', feature: 'assets', perm: 'inv.view', hint: 'Assets bought in the period, with their value today',
    columns: [text('id', 'Asset tag'), text('name', 'Name'), text('category', 'Category'), text('department', 'Department'), text('assignedTo', 'Assigned to'),
      text('status', 'Status'), date('purchaseDate', 'Bought'), { ...money('cost', 'Cost'), perm: 'inv.costs' }, { ...money('book_value', 'Value today'), perm: 'inv.costs' }],
    async rows({ user, from, to, department }) {
      const s = and(itemScope(user));
      const rows = await query(
        `SELECT id, name, category, department, assignedTo, status, purchaseDate, COALESCE(cost, 0) AS cost, COALESCE(depreciation_rate_yearly, 0) AS rate FROM items
          WHERE COALESCE(is_kit, 0) = 0 AND purchaseDate BETWEEN ? AND ? ${department ? 'AND department = ?' : ''}${s.sql} ORDER BY purchaseDate, id`, [from, to, ...(department ? [department] : []), ...s.params]);
      const today = orgToday();
      return Array.from(rows, ({ rate, ...r }) => ({ ...r, book_value: valueToday({ ...r, rate }, today) }));
    }
  },
  holders: {
    title: 'Who has what', group: 'Assets', feature: 'assets', perm: 'inv.view', hint: 'Assets that are with somebody today', now: true,
    columns: [text('assignedTo', 'Person'), text('department', 'Department'), text('id', 'Asset tag'), text('name', 'Asset'), text('category', 'Category'), text('serial', 'Serial number'), date('since', 'Since'),
      { key: 'confirmed_at', label: 'Confirmed', type: 'datetime' }, { ...money('cost', 'Cost'), perm: 'inv.costs' }],
    async rows({ user, department }) {
      const s = and(itemScope(user));
      return rowsOut('items', await query(
        `SELECT assignedTo, department, id, name, category, serial, assignmentDate AS since, confirmed_at, COALESCE(cost, 0) AS cost FROM items
          WHERE status IN ('ASSIGNED', 'IN-USE')${department ? ' AND department = ?' : ''}${s.sql} ORDER BY assignedTo, name`, [...(department ? [department] : []), ...s.params]));
    }
  },
  repairs: {
    title: 'Repairs', group: 'Assets', feature: 'maintenance', perm: ['inv.maintenance', 'inv.view'], hint: 'Tickets opened in the period and what they cost',
    columns: [text('id', 'Ticket'), text('item', 'Asset'), text('itemId', 'Asset tag'), text('issueType', 'Problem'), text('vendor', 'Repaired by'), date('startDate', 'Opened'), date('closed', 'Closed'), num('days', 'Days', false), text('status', 'Status'), { ...money('cost', 'Cost'), perm: 'inv.costs' }],
    async rows({ user, from, to, department }) {
      const s = and(itemScope(user, 'i'));
      return Array.from(await query(
        `SELECT m.id, i.name AS item, m.itemId, m.issueType, m.vendor, m.startDate, m.resolved_at, m.status, COALESCE(m.cost, 0) AS cost
           FROM maintenance_logs m JOIN items i ON i.id = m.itemId WHERE m.startDate BETWEEN ? AND ?${department ? ' AND COALESCE(m.holder_department, i.department) = ?' : ''}${s.sql} ORDER BY m.startDate, m.id`, [from, to, ...(department ? [department] : []), ...s.params]),
      ({ resolved_at: at, ...r }) => ({ ...r, closed: orgDay(at), days: daysBetween(r.startDate, orgDay(at) || orgToday()) }));
    }
  },
  disposed: {
    title: 'Sold, scrapped and lost', group: 'Assets', feature: 'assets', perm: 'inv.view', hint: 'Assets that left the register in the period',
    columns: [date('saleDate', 'Date'), text('id', 'Asset tag'), text('name', 'Name'), text('category', 'Category'), text('department', 'Department'), text('status', 'What happened'), text('buyerName', 'Buyer'), { ...money('cost', 'Cost'), perm: 'inv.costs' }, { ...money('salePrice', 'Sold for'), perm: 'inv.costs' }],
    rows({ user, from, to, department }) {
      const s = and(itemScope(user));
      return query(
        `SELECT saleDate, id, name, category, department, status, buyerName, COALESCE(cost, 0) AS cost, COALESCE(salePrice, 0) AS salePrice FROM items
          WHERE status IN ('SOLD', 'SCRAPPED', 'LOST') AND saleDate BETWEEN ? AND ?${department ? ' AND department = ?' : ''}${s.sql} ORDER BY saleDate, id`, [from, to, ...(department ? [department] : []), ...s.params]);
    }
  },
  asset_dates: {
    title: 'Warranties and services', group: 'Assets', feature: 'assets', perm: 'inv.view', hint: 'What ends or is due in the period', ahead: true,
    columns: [date('date', 'Date'), text('what', 'What'), text('id', 'Asset tag'), text('name', 'Name'), text('category', 'Category'), text('department', 'Department'), text('supplier', 'Supplier')],
    rows({ user, from, to, department }) {
      const s = and(itemScope(user)), dep = department ? ' AND department = ?' : '', p = [from, to, ...(department ? [department] : []), ...s.params];
      const part = (column, what) => `SELECT ${column} AS date, '${what}' AS what, id, name, category, department, supplier FROM items WHERE ${column} BETWEEN ? AND ? AND status NOT IN ('SOLD', 'SCRAPPED', 'LOST')${dep}${s.sql}`;
      return query(`${part('warranty', 'Warranty ends')} UNION ALL ${part('next_maintenance', 'Service due')} ORDER BY date, id`, [...p, ...p]);
    }
  },
  movements: {
    title: 'Asset movements', group: 'Assets', feature: 'assets', perm: ['inv.view', 'inv.move'], hint: 'Everything that happened to assets in the period',
    columns: [{ key: 'date', label: 'When', type: 'datetime' }, text('item', 'Asset'), text('from', 'From'), text('to', 'To'), text('status', 'What happened'), text('by_name', 'Recorded by'), text('note', 'Note')],
    async rows({ user, from, to, department }) {
      const i = itemScope(user);
      return rowsOut('movements', await query(
        `SELECT m.date, m.item, m.\`from\`, m.\`to\`, m.status, u.full_name AS by_name, m.note FROM movements m LEFT JOIN users u ON u.id = m.logged_by
          WHERE m.date >= ? AND m.date < ? ${department ? 'AND m.department = ?' : ''}${i ? ` AND m.item_id IN (SELECT id FROM items WHERE ${i.sql})` : ''} ORDER BY m.date DESC LIMIT 20000`, [dayStart(from), dayStart(addDays(to, 1)), ...(department ? [department] : []), ...(i ? i.params : [])]));
    }
  }
};

// Some titles are chosen in Settings, such as the name of the provident fund.
const named = (x, fallback) => (x.setting && settings.get()[x.setting]) || fallback;
router.use('/reports', requirePerm('reports.view'));
const reportsFor = (user) => Object.entries(REPORTS).filter(([, r]) => can(user, r.perm) && (!r.feature || isOn(r.feature)))
  .map(([id, r]) => ({ id, title: named(r, r.title), hint: r.hint, group: r.group, ahead: !!r.ahead, now: !!r.now }));
router.get('/reports', (req, res) => res.json(reportsFor(req.user)));

router.get('/reports/:id', h(async (req, res) => {
  const report = Object.hasOwn(REPORTS, req.params.id) ? REPORTS[req.params.id] : null;
  if (!report || (report.feature && !isOn(report.feature))) throw notFound('Report not found');
  if (!can(req.user, report.perm)) throw forbidden();
  const from = String(req.query.from || ''), to = String(req.query.to || '');
  if (!YMD.test(from) || !YMD.test(to) || Number.isNaN(Date.parse(from)) || Number.isNaN(Date.parse(to))) throw bad('Choose a start and an end date');
  if (to < from) throw bad('The end date must not be before the start date');
  if (Date.parse(to) - Date.parse(from) > 366 * 86400000 || eachDay(from, to).length > 366) throw bad('A report can cover at most one year');
  const department = req.query.department ? String(req.query.department) : null;
  const columns = report.columns.filter(c => can(req.user, c.perm)).map(({ perm: _p, setting, ...c }) => ({ ...c, label: named({ setting }, c.label) }));
  const keys = columns.map(c => c.key);
  const rows = Array.from(await report.rows({ user: req.user, from, to, department }), r => Object.fromEntries(keys.map(k => [k, r[k] ?? null])));
  if (req.query.format === 'csv') {
    if (!can(req.user, 'data.export')) throw forbidden('You do not have permission to download data');
    await audit(req, 'EXPORT', `report:${req.params.id}`, rows.length, `${from}..${to}${department ? ` ${department}` : ''}`);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${req.params.id}_${from}_${to}.csv"`);
    for (const { key } of columns.filter(c => c.type === 'datetime')) for (const r of rows) r[key] = orgTime(r[key]);
    return res.send(toCsv(rows, columns));
  }
  const totals = Object.fromEntries(columns.filter(c => c.total)
    .map(c => [c.key, Math.round(rows.reduce((a, r) => a + (Number(r[c.key]) || 0), 0) * 100) / 100]));
  res.json({ id: req.params.id, title: named(report, report.title), columns, rows, totals, from, to, department });
}));

module.exports = { router, reportsFor };
