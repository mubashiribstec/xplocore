'use strict';
const express = require('express');
const { query, withTx, pool } = require('../db');
const { rowsOut } = require('../schema');
const { toCsv } = require('../csv');
const { audit, snapshot } = require('../audit');
const { h, bad, notFound, writeLimiter } = require('../http');
const { requirePerm } = require('../authz/permissions');
const { requireFeature } = require('../authz/features');
const payroll = require('../services/payroll');
const salaries = require('../services/salaries');
const loans = require('../services/loans');
const { orgToday } = require('../time');

/** Payslips, salaries, advances and loans. The rules are in services/payroll.js, salaries.js and loans.js. */
const router = express.Router();
const withConn = async (fn) => { const conn = await pool.getConnection(); try { return await fn(conn); } finally { conn.release(); } };

// ------------------------------------------------------------------ the month
router.get('/payroll/preview', requirePerm('hr.salaries.view'), h(async (req, res) => {
  res.json(await withConn(conn => payroll.preview(conn, req.user, String(req.query.month || orgToday().slice(0, 7)))));
}));
router.put('/payroll/:month/:employeeId', writeLimiter, requirePerm('hr.salaries'), h(async (req, res) => {
  res.json({ success: true, ...await withTx(conn => payroll.saveDraft(conn, req.user, req.params.month, req.params.employeeId, req.body || {})) });
}));
const payOne = async (req, body) => {
  const out = await withTx(conn => payroll.pay(conn, req.user, body));
  await audit(req, 'PAY', 'salary_history', out.id, { created: { employee_name: out.employee_name, month_year: out.month_year, amount_paid: out.amount_paid } });
  return out;
};
router.post('/salary_history', writeLimiter, requirePerm('hr.salaries'), h(async (req, res) => {
  res.status(201).json({ success: true, ...await payOne(req, req.body || {}) });
}));
// Several people at once, as worked out and saved. One that cannot be paid does not stop the others.
router.post('/payroll/:month/pay', writeLimiter, requirePerm('hr.salaries'), h(async (req, res) => {
  const { employee_ids: ids, payment_date, payment_method, payment_ref } = req.body || {};
  if (!Array.isArray(ids) || !ids.length) throw bad('Choose at least one person');
  if (ids.length > 2000) throw bad('Too many people at once');
  const paid = [], errors = [];
  for (const employee_id of ids) {
    try { paid.push(await payOne(req, { month: req.params.month, employee_id, payment_date, payment_method, payment_ref })); }
    catch (e) {
      if (!e.expose) console.error(`[payroll] ${employee_id}:`, e.message);
      errors.push({ employee_id, error: e.expose ? e.message : 'Could not be saved. Please try again.' });
    }
  }
  res.json({ success: true, paid: paid.length, total: salaries.money(paid.reduce((t, p) => t + p.amount_paid, 0)), errors });
}));
// For the bank: who gets how much into which account.
router.get('/payroll/:month/bank-list', requirePerm('hr.salaries'), requirePerm('hr.private'), requirePerm('data.export'), h(async (req, res) => {
  const { rows } = await withConn(conn => payroll.preview(conn, req.user, req.params.month));
  const list = rows.filter(r => (r.paid ? r.paid.payment_method : r.method) === 'BANK' && (r.paid || (r.net > 0 && !r.salary_missing))).map(r => ({
    id: r.employee_id, name: r.name, account: r.bank_account || '', amount: r.paid ? r.paid.amount_paid : r.net, state: r.paid ? 'Paid' : 'To pay', paid_on: r.paid?.payment_date || '', ref: r.paid?.payment_ref || ''
  }));
  await audit(req, 'EXPORT', 'salary_history', req.params.month, `Bank list, ${list.length} people`);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="bank_list_${req.params.month}.csv"`);
  res.send(toCsv(list, [['id', 'Staff number'], ['name', 'Name'], ['account', 'Bank account'], ['amount', 'Amount'], ['state', 'State'], ['paid_on', 'Paid on'], ['ref', 'Reference']].map(([key, label]) => ({ key, label }))));
}));
router.delete('/salary_history/:id', writeLimiter, requirePerm('hr.salaries'), h(async (req, res) => {
  const slip = await withTx(conn => payroll.removePayslip(conn, req.user, req.params.id));
  const { breakdown: _b, ...row } = snapshot(slip);
  await audit(req, 'DELETE', 'salary_history', req.params.id, { deleted: row });
  res.json({ success: true });
}));

// ------------------------------------------------------------------ salaries
router.get('/employees/:id/salary', requirePerm('hr.salaries.view'), h(async (req, res) => {
  res.json(await withTx(async conn => salaries.overview(conn, await payroll.lockStaff(conn, req.user, req.params.id))));
}));
router.put('/employees/:id/salary', writeLimiter, requirePerm('hr.salaries.edit'), h(async (req, res) => {
  const b = req.body || {};
  const out = await withTx(async (conn) => {
    const emp = await payroll.lockStaff(conn, req.user, req.params.id);
    let done = { base_salary: Number(emp.base_salary) || 0, paid_months: [] };
    if (b.base_salary !== undefined && b.base_salary !== '') {
      done = await salaries.setSalary(conn, req.user, emp, b.base_salary, b.from_month, b.reason);
      await conn.query('UPDATE employees SET base_salary = ? WHERE id = ?', [done.base_salary, emp.id]);
    }
    if (Array.isArray(b.parts)) await salaries.setParts(conn, req.user, emp, b.parts);
    return { ...done, previous: Number(emp.base_salary) || 0 };
  });
  await audit(req, 'UPDATE', 'employees', req.params.id, { changes: { ...(b.base_salary !== undefined ? { base_salary: [out.previous, Number(b.base_salary)], ...(b.from_month ? { from_month: [null, b.from_month] } : {}) } : {}), ...(Array.isArray(b.parts) ? { salary_parts: [null, 'changed'] } : {}) } });
  res.json({ success: true, ...out });
}));
router.post('/employees/:id/increment', writeLimiter, requirePerm('hr.salaries.edit'), h(async (req, res) => {
  const out = await withTx(async conn => salaries.increment(conn, req.user, await payroll.lockStaff(conn, req.user, req.params.id), req.body || {}));
  await audit(req, 'INCREMENT', 'employees', req.params.id, { changes: { base_salary: [out.previous, out.base_salary] } });
  res.json({ success: true, ...out });
}));

// ------------------------------------------------------------------ advances and loans
const loanWrite = [writeLimiter, requireFeature('loans')];
router.get('/my/loans', requireFeature('loans'), h(async (req, res) => {
  if (!req.user.employee_id) return res.json([]);
  const rows = rowsOut('loans', await query('SELECT * FROM loans WHERE employee_id = ? ORDER BY created_at DESC', [req.user.employee_id]));
  const pays = rowsOut('loan_payments', await query('SELECT loan_id, month, amount, method, paid_at FROM loan_payments WHERE loan_id IN (SELECT id FROM loans WHERE employee_id = ?) ORDER BY paid_at, id', [req.user.employee_id]));
  res.json(rows.map(r => ({ ...r, payments: pays.filter(p => p.loan_id === r.id) })));
}));
router.get('/loans/:id/payments', requirePerm('hr.loans'), h(async (req, res) => {
  const loan = (await query('SELECT employee_id FROM loans WHERE id = ?', [req.params.id]))[0];
  if (!loan) throw notFound();
  await withTx(conn => payroll.lockStaff(conn, req.user, loan.employee_id));                     // checks the data scope
  res.json(rowsOut('loan_payments', await query('SELECT p.*, u.full_name AS recorded_by_name FROM loan_payments p LEFT JOIN users u ON u.id = p.recorded_by WHERE p.loan_id = ? ORDER BY p.paid_at, p.id', [req.params.id])));
}));
router.post('/loans', ...loanWrite, h(async (req, res) => {
  const out = await withTx(conn => loans.create(conn, req.user, req.body || {}));
  await audit(req, 'CREATE', 'loans', out.id, { created: snapshot(req.body) });
  res.status(201).json({ success: true, ...out });
}));
router.post('/loans/:id/decision', ...loanWrite, requirePerm('hr.loans'), h(async (req, res) => {
  const status = String(req.body?.status || '').toUpperCase(), out = await withTx(conn => loans.decide(conn, req.user, req.params.id, status, req.body || {}));
  if (!out.unchanged) await audit(req, status, 'loans', req.params.id, req.body?.note);
  res.json({ success: true, ...out });
}));
router.put('/loans/:id', ...loanWrite, requirePerm('hr.loans'), h(async (req, res) => {
  const out = await withTx(conn => loans.change(conn, req.user, req.params.id, req.body || {}));
  await audit(req, 'UPDATE', 'loans', req.params.id, { created: snapshot(req.body) });
  res.json({ success: true, ...out });
}));
router.post('/loans/:id/payments', ...loanWrite, requirePerm('hr.loans'), h(async (req, res) => {
  const out = await withTx(conn => loans.repay(conn, req.user, req.params.id, req.body || {}));
  await audit(req, 'REPAID', 'loans', req.params.id, `${req.body.amount}, ${out.balance} open`);
  res.status(201).json({ success: true, ...out });
}));
router.post('/loans/:id/write-off', ...loanWrite, requirePerm('hr.loans'), h(async (req, res) => {
  const out = await withTx(conn => loans.writeOff(conn, req.user, req.params.id, req.body?.note));
  await audit(req, 'WRITTEN-OFF', 'loans', req.params.id, `${out.amount}: ${req.body.note}`);
  res.json({ success: true, ...out });
}));
router.delete('/loans/:id', ...loanWrite, h(async (req, res) => {
  const row = await withTx(conn => loans.remove(conn, req.user, req.params.id));
  await audit(req, 'DELETE', 'loans', req.params.id, { deleted: snapshot(row) });
  res.json({ success: true });
}));

module.exports = { router };
