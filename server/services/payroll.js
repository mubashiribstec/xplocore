'use strict';
const settings = require('../settings');
const { nextId } = require('../ids');
const { cleanRow, insertSql } = require('../schema');
const { bad, notFound, conflict } = require('../http');
const { employeeScope } = require('../authz/scope');
const { orgToday, monthsBetween, monthLabel, monthRange } = require('../time');
const { monthlySummary } = require('./attendance');

const money = (n) => Math.round(Number(n) * 100) / 100;
const YM = /^\d{4}-(0[1-9]|1[0-2])$/;

/** Payroll terms for one staff record as of the end of the given month. */
const termsFor = (emp, ym) => {
  const s = settings.get();
  const base = Number(emp.base_salary) || 0;
  const asOf = monthRange(ym).to;
  const joined = emp.joining_date ? String(emp.joining_date).slice(0, 10) : null;
  const months = joined ? Math.max(0, monthsBetween(joined, asOf)) : null;
  const probationMonths = Number(emp.probation_months ?? s.default_probation_months ?? 3);
  const onProbation = months === null ? false : months < probationMonths;
  const pfEligible = months !== null && months >= Number(s.pf_eligible_after_months ?? 3) && !onProbation;
  const pfPct = Number(s.pf_percent_of_base || 0);
  const pf = !pfEligible || base <= 0 ? 0 : (pfPct > 0 ? money((base * pfPct) / 100) : Math.min(base, Number(s.pf_amount || 0)));
  const lastRaise = emp.last_increment_date ? String(emp.last_increment_date).slice(0, 10) : joined;
  const incrementDue = !!lastRaise && monthsBetween(lastRaise, orgToday()) >= 12;
  return { base, months_of_service: months, on_probation: onProbation, pf_deduction: pf, increment_due: incrementDue };
};

/** Everything the payroll screen needs for one month, computed on the server. */
const preview = async (conn, user, ym) => {
  if (!YM.test(String(ym))) throw bad('Month must be YYYY-MM');
  const sc = employeeScope(user, 'e');
  const emps = await conn.query(
    `SELECT e.* FROM employees e WHERE e.is_active = TRUE ${sc ? `AND ${sc.sql}` : ''} ORDER BY e.name`, sc ? sc.params : []
  );
  const label = monthLabel(ym);
  const paid = await conn.query('SELECT * FROM salary_history WHERE month_year = ?', [label]);
  const paidBy = new Map(paid.map(r => [r.employee_id, r]));
  const pfTotals = await conn.query('SELECT employee_id, COALESCE(SUM(pf_deduction), 0) AS t FROM salary_history GROUP BY employee_id');
  const pfBy = new Map(pfTotals.map(r => [r.employee_id, Number(r.t)]));
  const summary = await monthlySummary(conn, ym, { employeeIds: emps.map(e => e.id) });
  const sumBy = new Map(summary.map(r => [r.employee_id, r]));
  return {
    month: ym, month_year: label,
    rows: emps.map(e => {
      const t = termsFor(e, ym);
      const a = sumBy.get(e.id) || { unpaid_days: 0, month_working_days: 0, absent: 0, unpaid_leave: 0, half_day: 0, late: 0, present: 0, on_leave: 0 };
      const perDay = a.month_working_days > 0 ? t.base / a.month_working_days : 0;
      return {
        employee_id: e.id, name: e.name, department: e.department, joining_date: e.joining_date,
        base_salary: t.base, salary_missing: t.base <= 0, ...t,
        attendance: { present: a.present, late: a.late, half_day: a.half_day, on_leave: a.on_leave, unpaid_leave: a.unpaid_leave, absent: a.absent, working_days: a.month_working_days },
        unpaid_days: a.unpaid_days,
        suggested_deduction: money(Math.min(t.base, perDay * a.unpaid_days)),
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
  const emp = (await conn.query('SELECT * FROM employees WHERE id = ? FOR UPDATE', [body.employee_id]))[0];
  if (!emp) throw notFound('Staff record not found');
  if (!emp.is_active) throw bad(`${emp.name} is inactive`);
  const t = termsFor(emp, ym);
  if (t.base <= 0) throw bad(`Set a base salary for ${emp.name} before paying`);
  const bonus = money(body.bonus || 0), deduction = money(body.deduction || 0);
  if (!(bonus >= 0) || !(deduction >= 0)) throw bad('Bonus and deduction must be zero or more');
  const net = money(t.base - t.pf_deduction + bonus - deduction);
  if (net < 0) throw bad('Deductions exceed the salary');
  const label = monthLabel(ym);
  const dupe = await conn.query('SELECT id FROM salary_history WHERE employee_id = ? AND month_year = ?', [emp.id, label]);
  if (dupe.length) throw conflict(`${emp.name} has already been paid for ${label}`);
  const id = await nextId(conn, 'salary_history');
  const row = cleanRow('salary_history', {
    id, employee_id: emp.id, employee_name: emp.name, base_salary: t.base, amount_paid: net,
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
  const emp = (await conn.query('SELECT * FROM employees WHERE id = ? FOR UPDATE', [employeeId]))[0];
  if (!emp) throw notFound('Staff record not found');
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

module.exports = { preview, pay, increment, termsFor };
