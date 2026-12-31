'use strict';
const settings = require('../settings');
const { nextId } = require('../ids');
const { cleanRow, insertSql } = require('../schema');
const { bad, forbidden, notFound, conflict } = require('../http');
const { can } = require('../authz/permissions');
const { isSelf, assertPersonInScope } = require('../authz/scope');
const { orgToday, utcNow } = require('../time');
const { notify, notifyAll, decidersFor } = require('./notify');
const { money } = require('./salaries');

/**
 * Advances and loans. PENDING -> ACTIVE (money handed out) or REJECTED. While
 * ACTIVE, every payslip takes the monthly instalment until nothing is left (PAID).
 */
const KINDS = { ADVANCE: 'an advance', LOAN: 'a loan' };
const YM = /^\d{4}-(0[1-9]|1[0-2])$/;

const staffOf = async (conn, id) => {
  const emp = id && (await conn.query('SELECT * FROM employees WHERE id = ? FOR UPDATE', [id]))[0];
  if (!emp) throw bad('Staff record not found');
  return emp;
};
const lockLoan = async (conn, user, id) => {
  const loan = (await conn.query('SELECT * FROM loans WHERE id = ? FOR UPDATE', [id]))[0];
  if (!loan) throw notFound('Not found');
  const emp = await staffOf(conn, loan.employee_id), person = { employee_id: emp.id, user_id: emp.user_id };
  const self = isSelf(user, person);
  if (!self || can(user, 'hr.loans')) {
    if (!can(user, 'hr.loans')) throw forbidden();
    await assertPersonInScope(conn, user, person);
  }
  return { loan, emp, self: self && !user.isAdmin };
};

/** Amount, monthly repayment and first month, checked. */
const terms = async (conn, emp, { kind = 'ADVANCE', amount, instalment, start_month }, exceptId = '') => {
  if (!KINDS[kind]) throw bad('Choose advance or loan');
  const total = money(amount || 0);
  if (!(total > 0)) throw bad('Enter the amount');
  const monthly = instalment === undefined || instalment === null || instalment === '' ? total : money(instalment);
  if (!(monthly > 0) || monthly > total) throw bad('The monthly repayment must be between 0 and the whole amount');
  const month = start_month || orgToday().slice(0, 7);
  if (!YM.test(month)) throw bad('Choose the month of the first repayment');
  const max = Number(settings.get().loan_max_salaries || 0);
  if (max > 0) {
    const open = Number((await conn.query("SELECT COALESCE(SUM(balance), 0) AS b FROM loans WHERE employee_id = ? AND status = 'ACTIVE' AND id <> ?", [emp.id, exceptId]))[0].b);
    if (total + open > max * (Number(emp.base_salary) || 0)) throw bad(`Together with what is still open this is more than ${max} monthly salaries`);
  }
  return { kind, amount: total, instalment: monthly, start_month: month };
};

/** Ask for an own advance, or (with "Advances and loans") record one for somebody. */
const create = async (conn, user, body) => {
  const emp = await staffOf(conn, body.employee_id || user.employee_id), person = { employee_id: emp.id, user_id: emp.user_id };
  const own = isSelf(user, person) && !user.isAdmin;
  if (own) {
    if (settings.get().loan_requests === false) throw forbidden('Advances are recorded by the payroll office');
    if ((await conn.query("SELECT 1 FROM loans WHERE employee_id = ? AND status = 'PENDING'", [emp.id])).length) throw conflict('You already have a request that is waiting for a decision');
  } else {
    if (!can(user, 'hr.loans')) throw forbidden();
    await assertPersonInScope(conn, user, person);
  }
  if (!emp.is_active) throw bad(`${emp.name} no longer works here`);
  const t = await terms(conn, emp, body), id = await nextId(conn, 'loans');
  const q = insertSql('loans', cleanRow('loans', {
    id, employee_id: emp.id, employee_name: emp.name, ...t, reason: String(body.reason || '').trim().slice(0, 1000) || null, requested_by: user.id, created_at: utcNow(),
    ...(own ? { status: 'PENDING', balance: 0 } : { status: 'ACTIVE', balance: t.amount, decided_by: user.id, decided_at: utcNow() })
  }));
  await conn.query(q.sql, q.params);
  if (own) {
    await notifyAll(conn, await decidersFor(conn, 'hr.loans', person, user.id), {
      sender: user.full_name, type: 'LOAN', event: 'loan', link: 'salaries/loans', message: `${emp.name} asks for ${KINDS[t.kind]} of ${settings.get().currency_symbol || ''} ${t.amount.toLocaleString('en-US')}.${body.reason ? ` Reason: ${String(body.reason).slice(0, 200)}` : ''}`
    });
  }
  return { id, status: own ? 'PENDING' : 'ACTIVE' };
};

const decide = async (conn, user, id, status, body = {}) => {
  if (!['APPROVED', 'REJECTED'].includes(status)) throw bad('Status must be APPROVED or REJECTED');
  const { loan, emp, self } = await lockLoan(conn, user, id);
  if (!can(user, 'hr.loans')) throw forbidden();
  if (self) throw forbidden('You cannot decide your own request');
  if (loan.status !== 'PENDING') return { id, status: loan.status, unchanged: true };
  const why = String(body.note || '').trim().slice(0, 255) || null;
  if (status === 'APPROVED') {
    const t = await terms(conn, emp, { kind: loan.kind, amount: body.amount ?? loan.amount, instalment: body.instalment ?? loan.instalment, start_month: body.start_month ?? loan.start_month }, id);
    await conn.query("UPDATE loans SET status = 'ACTIVE', amount = ?, instalment = ?, start_month = ?, balance = ? WHERE id = ?", [t.amount, t.instalment, t.start_month, t.amount, id]);
  } else await conn.query("UPDATE loans SET status = 'REJECTED' WHERE id = ?", [id]);
  await conn.query('UPDATE loans SET decided_by = ?, decided_at = UTC_TIMESTAMP(), decision_note = ? WHERE id = ?', [user.id, why, id]);
  if (emp.user_id && emp.user_id !== user.id) {
    await notify(conn, emp.user_id, { sender: user.full_name, type: 'LOAN', event: 'loan', link: 'my-payslips', message: `Your request for ${KINDS[loan.kind] || 'an advance'} was ${status === 'APPROVED' ? 'approved' : 'declined'}.${why ? ` ${why}` : ''}` });
  }
  return { id, status: status === 'APPROVED' ? 'ACTIVE' : 'REJECTED' };
};

/** Change how a running loan is paid back. */
const change = async (conn, user, id, body) => {
  const { loan, self } = await lockLoan(conn, user, id);
  if (!can(user, 'hr.loans') || self) throw forbidden(self ? 'You cannot change your own loan' : undefined);
  if (loan.status !== 'ACTIVE') throw bad('Only a running advance or loan can be changed');
  const monthly = money(body.instalment ?? loan.instalment), month = body.start_month ?? loan.start_month;
  if (!(monthly > 0)) throw bad('Enter the monthly repayment');
  if (!YM.test(String(month))) throw bad('Choose the month of the next repayment');
  await conn.query('UPDATE loans SET instalment = ?, start_month = ? WHERE id = ?', [monthly, month, id]);
  return { id };
};

const book = async (conn, loan, amount, row) => {
  await conn.query('INSERT INTO loan_payments (id, loan_id, salary_id, month, amount, method, note, paid_at, recorded_by) VALUES (?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(), ?)',
    [await nextId(conn, 'loan_payments'), loan.id, row.salary_id || null, row.month || null, amount, row.method, row.note ? String(row.note).slice(0, 255) : null, row.by]);
  const left = money(Number(loan.balance) - amount);
  await conn.query('UPDATE loans SET balance = ?, status = ? WHERE id = ?', [Math.max(0, left), left <= 0 ? 'PAID' : 'ACTIVE', loan.id]);
  return Math.max(0, left);
};
/** A repayment outside the payroll, for example in cash. */
const repay = async (conn, user, id, body) => {
  const { loan, self } = await lockLoan(conn, user, id);
  if (!can(user, 'hr.loans') || self) throw forbidden(self ? 'Someone else must record your own repayment' : undefined);
  if (loan.status !== 'ACTIVE') throw bad('Nothing is open here');
  const amount = money(body.amount || 0);
  if (!(amount > 0) || amount > Number(loan.balance)) throw bad(`Enter an amount up to ${Number(loan.balance).toLocaleString('en-US')}`);
  return { id, balance: await book(conn, loan, amount, { method: 'DIRECT', note: body.note, by: user.id }) };
};
/** Give up what is still open. */
const writeOff = async (conn, user, id, note) => {
  const { loan, self } = await lockLoan(conn, user, id);
  if (!can(user, 'hr.loans') || self) throw forbidden(self ? 'You cannot write off your own loan' : undefined);
  if (loan.status !== 'ACTIVE') throw bad('Nothing is open here');
  const why = String(note || '').trim();
  if (why.length < 3) throw bad('Please give a reason');
  await conn.query("UPDATE loans SET status = 'WRITTEN_OFF', decision_note = ? WHERE id = ?", [why.slice(0, 255), id]);
  return { id, amount: Number(loan.balance) };
};
/** Withdraw an own request, or remove an entry made by mistake. */
const remove = async (conn, user, id) => {
  const { loan, self } = await lockLoan(conn, user, id);
  if (self ? loan.status !== 'PENDING' : !can(user, 'hr.loans')) throw forbidden(self ? 'Only a request that is still waiting can be withdrawn' : undefined);
  if ((await conn.query('SELECT 1 FROM loan_payments WHERE loan_id = ? LIMIT 1', [id])).length) throw conflict('Something was already paid back. Write off the rest instead.');
  await conn.query('DELETE FROM loans WHERE id = ?', [id]);
  return loan;
};

// ------------------------------------------------------------------ payroll side
/** Map of staff id -> running loans, oldest first. */
const loadActive = async (conn, ids) => {
  const map = new Map();
  if (!ids.length) return map;
  for (const r of await conn.query(`SELECT * FROM loans WHERE status = 'ACTIVE' AND employee_id IN (${ids.map(() => '?').join(',')}) ORDER BY created_at, id`, ids)) {
    (map.get(r.employee_id) || map.set(r.employee_id, []).get(r.employee_id)).push(r);
  }
  return map;
};
/** What a month's payslip should take. With the last payslip everything that is open. */
const dueIn = (loans, ym, last) => money((loans || []).reduce((sum, l) => sum + (last ? Number(l.balance) : l.start_month > ym ? 0 : Math.min(Number(l.instalment) || 0, Number(l.balance))), 0));
/** Book what a payslip took, oldest loan first: what is due, then the rest. */
const settle = async (conn, user, loans, ym, amount, salaryId) => {
  let left = money(amount);
  const take = new Map();
  for (const limit of [l => (l.start_month > ym ? 0 : Math.min(Number(l.instalment) || 0, Number(l.balance))), l => Number(l.balance)]) {
    for (const l of loans || []) {
      const part = Math.min(left, money(limit(l) - (take.get(l) || 0)));
      if (part > 0) { take.set(l, money((take.get(l) || 0) + part)); left = money(left - part); }
    }
  }
  if (left > 0) throw bad('More is taken for the loan than is still open');
  const out = [];
  for (const [l, part] of take) out.push({ id: l.id, kind: l.kind, amount: part, balance: await book(conn, l, part, { salary_id: salaryId, month: ym, method: 'PAYROLL', by: user.id }) });
  return out;
};
/** A payslip was undone: what it took is open again. */
const unsettle = async (conn, salaryId) => {
  for (const p of await conn.query('SELECT * FROM loan_payments WHERE salary_id = ?', [salaryId])) {
    await conn.query("UPDATE loans SET balance = balance + ?, status = IF(status = 'PAID', 'ACTIVE', status) WHERE id = ?", [p.amount, p.loan_id]);
    await conn.query('DELETE FROM loan_payments WHERE id = ?', [p.id]);
  }
};

module.exports = { create, decide, change, repay, writeOff, remove, loadActive, dueIn, settle, unsettle };
