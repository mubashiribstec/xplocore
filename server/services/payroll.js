'use strict';
const settings = require('../settings');
const { nextId } = require('../ids');
const { cleanRow, insertSql } = require('../schema');
const { bad, forbidden, notFound, conflict } = require('../http');
const { employeeScope, isSelf, assertPersonInScope } = require('../authz/scope');
const { orgToday, monthsBetween, monthLabel, monthRange } = require('../time');
const { monthlySummary } = require('./attendance');

const money = (n) => Math.round(Number(n) * 100) / 100;
const YM = /^\d{4}-(0[1-9]|1[0-2])$/;

/** Load a staff record for a payroll change, checking the caller's data scope. */
const lockStaff = async (conn, user, id) => {
  const emp = (await conn.query('SELECT * FROM employees WHERE id = ? FOR UPDATE', [id]))[0];
  if (!emp) throw notFound('Staff record not found');
  await assertPersonInScope(conn, user, { employee_id: emp.id, user_id: emp.user_id });
  return emp;
};

/** Undo a payslip (to correct a mistake). */
const removePayslip = async (conn, user, id) => {
  const slip = (await conn.query('SELECT employee_id FROM salary_history WHERE id = ? FOR UPDATE', [id]))[0];
  if (!slip) throw notFound('Payslip not found');
  if (slip.employee_id) await lockStaff(conn, user, slip.employee_id);
  else if (!user.isAdmin && user.scope !== 'ALL') throw forbidden();
  await conn.query('DELETE FROM salary_history WHERE id = ?', [id]);
};

/** Whether this person was employed in the month: null, or { partial } when they joined or left during it. */
const employedIn = (emp, ym) => {
  const { from, to } = monthRange(ym);
  const joined = emp.joining_date ? String(emp.joining_date).slice(0, 10) : null;
  const left = emp.leaving_date ? String(emp.leaving_date).slice(0, 10) : null;
  if ((joined && joined > to) || (left && left < from)) return null;
  // An inactive person is only payable for the month they left in.
  if (!emp.is_active && !(left && left <= to)) return null;
  return { partial: !!((joined && joined > from) || (left && left < to)) };
};

/**
 * Payroll terms for one staff record and month. `days` is that person's row of
 * the attendance summary. Someone who joined or left part-way through is paid
 * salary / working days of the month x working days employed.
 */
const termsFor = (emp, ym, days) => {
  const s = settings.get();
  const base = Number(emp.base_salary) || 0;
  const joined = emp.joining_date ? String(emp.joining_date).slice(0, 10) : null;
  const months = joined ? Math.max(0, monthsBetween(joined, monthRange(ym).to)) : null;
  const probationMonths = Number(emp.probation_months ?? s.default_probation_months ?? 3);
  const onProbation = months === null ? false : months < probationMonths;
  const pfEligible = months !== null && months >= Number(s.pf_eligible_after_months ?? 3) && !onProbation;
  const total = Number(days?.month_working_days) || 0, employed = Number(days?.employed_days) || 0;
  const earned = employedIn(emp, ym)?.partial && total > 0 ? money((base * employed) / total) : base;
  const pfPct = Number(s.pf_percent_of_base || 0);
  const pf = !pfEligible || earned <= 0 ? 0 : (pfPct > 0 ? money((earned * pfPct) / 100) : Math.min(earned, Number(s.pf_amount || 0)));
  const lastRaise = emp.last_increment_date ? String(emp.last_increment_date).slice(0, 10) : joined;
  return {
    base, earned_base: earned, employed_days: employed, months_of_service: months, on_probation: onProbation, pf_deduction: pf,
    increment_due: !!emp.is_active && !!lastRaise && monthsBetween(lastRaise, orgToday()) >= 12
  };
};

/** Everything the payroll screen needs for one month, computed on the server. */
const preview = async (conn, user, ym) => {
  if (!YM.test(String(ym))) throw bad('Month must be YYYY-MM');
  const { from, to } = monthRange(ym);
  const sc = employeeScope(user, 'e');
  const label = monthLabel(ym);
  const all = await conn.query(
    `SELECT e.* FROM employees e
      WHERE (e.joining_date IS NULL OR e.joining_date <= ?) AND (e.is_active = TRUE OR e.leaving_date >= ?) ${sc ? `AND ${sc.sql}` : ''} ORDER BY e.name`,
    [to, from, ...(sc ? sc.params : [])]
  );
  const emps = all.filter(e => employedIn(e, ym));
  if (!emps.length) return { month: ym, month_year: label, rows: [] };
  const ids = emps.map(e => e.id), marks = ids.map(() => '?').join(',');
  const paidBy = new Map((await conn.query(`SELECT * FROM salary_history WHERE month_year = ? AND employee_id IN (${marks})`, [label, ...ids])).map(r => [r.employee_id, r]));
  const pfBy = new Map((await conn.query(`SELECT employee_id, COALESCE(SUM(pf_deduction), 0) AS t FROM salary_history WHERE employee_id IN (${marks}) GROUP BY employee_id`, ids)).map(r => [r.employee_id, Number(r.t)]));
  const sumBy = new Map((await monthlySummary(conn, ym, { employeeIds: ids })).map(r => [r.employee_id, r]));
  return {
    month: ym, month_year: label,
    rows: emps.map(e => {
      const a = sumBy.get(e.id);
      const t = termsFor(e, ym, a);
      // Nothing recorded all month usually means attendance is not kept for this
      // person, not that they were absent every day: never guess a deduction.
      const noAttendance = a.records === 0;
      const unpaid = noAttendance ? a.unpaid_leave : a.unpaid_days;
      const perDay = a.month_working_days > 0 ? t.base / a.month_working_days : 0;
      return {
        employee_id: e.id, name: e.name, department: e.department, joining_date: e.joining_date, leaving_date: e.leaving_date,
        base_salary: t.base, salary_missing: t.base <= 0, ...t, no_attendance: noAttendance,
        attendance: { present: a.present, late: a.late, half_day: a.half_day, on_leave: a.on_leave, unpaid_leave: a.unpaid_leave, absent: a.absent, working_days: a.month_working_days },
        unpaid_days: unpaid,
        suggested_deduction: money(Math.min(Math.max(0, t.earned_base - t.pf_deduction), perDay * unpaid)),
        total_pf: pfBy.get(e.id) || 0,
        paid: paidBy.get(e.id) || null
      };
    })
  };
};

/** Record one payslip. The amounts are computed here, not taken from the client. */
const pay = async (conn, user, body) => {
  const ym = String(body.month || '');
  if (!YM.test(ym)) throw bad('Month must be YYYY-MM');
  if (ym > orgToday().slice(0, 7)) throw bad('Salary cannot be paid for a future month');
  const emp = await lockStaff(conn, user, body.employee_id);
  if (!employedIn(emp, ym)) throw bad(`${emp.name} was not employed in ${monthLabel(ym)}`);
  const t = termsFor(emp, ym, (await monthlySummary(conn, ym, { employeeIds: [emp.id] }))[0]);
  if (t.base <= 0) throw bad(`Set a base salary for ${emp.name} before paying`);
  const bonus = money(body.bonus || 0), deduction = money(body.deduction || 0);
  if (!(bonus >= 0) || !(deduction >= 0)) throw bad('Bonus and deduction must be zero or more');
  if (bonus > 0 && !user.isAdmin && isSelf(user, { employee_id: emp.id, user_id: emp.user_id })) throw forbidden('You cannot give yourself a bonus');
  const net = money(t.earned_base - t.pf_deduction + bonus - deduction);
  if (net < 0) throw bad('Deductions exceed the salary');
  const label = monthLabel(ym);
  const dupe = await conn.query('SELECT id FROM salary_history WHERE employee_id = ? AND month_year = ?', [emp.id, label]);
  if (dupe.length) throw conflict(`${emp.name} has already been paid for ${label}`);
  const id = await nextId(conn, 'salary_history');
  const row = cleanRow('salary_history', {
    id, employee_id: emp.id, employee_name: emp.name, base_salary: t.base, earned_base: t.earned_base, amount_paid: net,
    pf_deduction: t.pf_deduction, bonus, deduction, unpaid_days: Number(body.unpaid_days) || 0,
    notes: String(body.notes || '').slice(0, 255) || null,
    payment_date: orgToday(), month_year: label, paid_by: user.id
  });
  const q = insertSql('salary_history', row);
  await conn.query(q.sql, q.params);
  return { id, amount_paid: net, pf_deduction: t.pf_deduction, month_year: label };
};

/** Yearly raise: at most once per 12 months, recorded on the staff record. */
const increment = async (conn, user, employeeId, percent) => {
  const emp = await lockStaff(conn, user, employeeId);
  if (!user.isAdmin && isSelf(user, { employee_id: emp.id, user_id: emp.user_id })) throw forbidden('You cannot raise your own salary');
  const pct = percent === undefined || percent === null || percent === '' ? Number(settings.get().annual_increment_percent ?? 10) : Number(percent);
  if (!Number.isFinite(pct) || pct <= 0 || pct > 100) throw bad('Increment must be between 0 and 100 percent');
  const base = Number(emp.base_salary) || 0;
  if (base <= 0) throw bad(`Set a base salary for ${emp.name} first`);
  const last = emp.last_increment_date ? String(emp.last_increment_date).slice(0, 10) : (emp.joining_date ? String(emp.joining_date).slice(0, 10) : null);
  if (last && monthsBetween(last, orgToday()) < 12) throw bad(`${emp.name} is not due for an increment until 12 months after ${last}`);
  const next = Math.round(base * (1 + pct / 100));
  await conn.query('UPDATE employees SET base_salary = ?, last_increment_date = ? WHERE id = ?', [next, orgToday(), employeeId]);
  return { employee_id: employeeId, previous: base, base_salary: next, percent: pct };
};

module.exports = { preview, pay, removePayslip, increment, termsFor, employedIn };
