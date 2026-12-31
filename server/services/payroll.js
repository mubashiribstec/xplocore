'use strict';
const settings = require('../settings');
const { nextId } = require('../ids');
const { cleanRow, insertSql, rowsOut } = require('../schema');
const { bad, forbidden, notFound, conflict } = require('../http');
const { employeeScope, isSelf, assertPersonInScope } = require('../authz/scope');
const { isOn } = require('../authz/features');
const { can } = require('../authz/permissions');
const { orgToday, addDays, monthsBetween, monthLabel, monthRange } = require('../time');
const { monthlySummary } = require('./timesheet');
const { money, loadRates, salaryIn, loadParts, linesFor } = require('./salaries');
const loans = require('./loans');
const { notify } = require('./notify');

/**
 * Payroll of one month. Everything is worked out here from the salary, the
 * attendance and the rules in Settings. Whoever runs payroll can change the
 * bonus, the deduction, the overtime and the loan repayment; the rest follows.
 */
const YM = /^\d{4}-(0[1-9]|1[0-2])$/;
const DRAFT = ['bonus', 'deduction', 'overtime', 'loan'];
const daysIn = (ym) => Number(monthRange(ym).to.slice(8));
const previousMonth = (ym) => addDays(`${ym}-01`, -1).slice(0, 7);

/** Load a staff record for a payroll change, checking the caller's data scope. */
const lockStaff = async (conn, user, id) => {
  const emp = (await conn.query('SELECT * FROM employees WHERE id = ? FOR UPDATE', [id]))[0];
  if (!emp) throw notFound('Staff record not found');
  await assertPersonInScope(conn, user, { employee_id: emp.id, user_id: emp.user_id });
  return emp;
};

/** Whether this person was employed in the month: null, or { partial } when they joined or left during it. */
const employedIn = (emp, ym) => {
  const { from, to } = monthRange(ym);
  const joined = emp.joining_date ? String(emp.joining_date).slice(0, 10) : null;
  const left = emp.leaving_date ? String(emp.leaving_date).slice(0, 10) : null;
  if ((joined && joined > to) || (left && left < from)) return null;
  // An inactive person is only payable for the month they left in.
  if (!emp.is_active && !(left && left <= to)) return null;
  return { partial: !!((joined && joined > from) || (left && left < to)), last: !!(left && left <= to) };
};

/** Value of one day, and the part of the month somebody was employed. */
const dayTerms = (base, ym, a) => {
  const how = settings.get().day_rate || 'WORKING', calendar = daysIn(ym), working = Number(a?.month_working_days) || 0;
  if (how === 'CALENDAR') return { day: base / calendar, share: (Number(a?.employed_calendar_days) || 0) / calendar };
  if (how === 'THIRTY') return { day: base / 30, share: Math.min(1, (Number(a?.employed_calendar_days) || 0) / 30) };
  return { day: working ? base / working : 0, share: working ? (Number(a?.employed_days) || 0) / working : 1 };
};
/** Nothing recorded all month usually means attendance is not kept for this person: never guess a deduction. */
const unpaidOf = (a) => (a.records === 0 || !isOn('attendance') ? a.unpaid_leave : a.unpaid_days);

/** The parts of a payslip that nobody types in. */
const termsFor = (emp, ym, a, base, parts) => {
  const s = settings.get();
  const joined = emp.joining_date ? String(emp.joining_date).slice(0, 10) : null;
  const months = joined ? Math.max(0, monthsBetween(joined, monthRange(ym).to)) : null;
  const onProbation = months === null ? false : months < Number(emp.probation_months ?? s.default_probation_months ?? 3);
  const pfEligible = months !== null && months >= Number(s.pf_eligible_after_months ?? 3) && !onProbation;
  const { day, share } = dayTerms(base, ym, a), part = employedIn(emp, ym)?.partial ? share : 1;
  const earned = money(base * part);
  const { earnings, deductions } = linesFor(emp, parts, earned, part);
  const pfPct = Number(s.pf_percent_of_base || 0);
  const pf = !pfEligible || earned <= 0 ? 0 : (pfPct > 0 ? money((earned * pfPct) / 100) : Math.min(earned, Number(s.pf_amount || 0)));
  const lastRaise = emp.last_increment_date ? String(emp.last_increment_date).slice(0, 10) : joined;
  return {
    base, earned_base: earned, employed_days: Number(a?.employed_days) || 0, months_of_service: months, on_probation: onProbation, pf_deduction: pf,
    day_value: money(day), allowances: earnings, other_deductions: deductions,
    increment_due: !!emp.is_active && !!lastRaise && monthsBetween(lastRaise, orgToday()) >= 12
  };
};

const round = (n) => { const step = Number(settings.get().salary_rounding || 0); return step > 0 ? Math.round(n / step) * step : money(n); };
const sum = (list) => money(list.reduce((t, x) => t + Number(x.amount), 0));

/** Everything about the month for a group of people, read once. */
const loadMonth = async (conn, ym, emps) => {
  const ids = emps.map(e => e.id), marks = ids.map(() => '?').join(','), before = previousMonth(ym);
  const by = (rows, key = 'employee_id') => new Map(rows.map(r => [r[key], r]));
  const slips = await conn.query(`SELECT * FROM salary_history WHERE month IN (?, ?) AND employee_id IN (${marks})`, [ym, before, ...ids]);
  const last = by(slips.filter(r => r.month === before && r.counted_to));
  const late = last.size ? by(await monthlySummary(conn, before, { employeeIds: Array.from(last.keys()) })) : new Map();
  return {
    ym, before, sums: by(await monthlySummary(conn, ym, { employeeIds: ids })), rates: await loadRates(conn, ids), parts: await loadParts(conn, ids),
    loans: isOn('loans') ? await loans.loadActive(conn, ids) : new Map(), paid: by(slips.filter(r => r.month === ym)), last, late,
    drafts: by(await conn.query(`SELECT * FROM payroll_adjustments WHERE month = ? AND employee_id IN (${marks})`, [ym, ...ids])),
    methods: Array.from(await conn.query("SELECT value FROM lookup_options WHERE category = 'PAYMENT_METHOD' AND active = TRUE ORDER BY sort_order"), r => r.value)
  };
};

/** One person's payslip as it would be recorded now. `typed` wins over the saved draft, the draft over the suggestion. */
const workOut = (emp, m, typed = {}) => {
  const s = settings.get(), a = m.sums.get(emp.id), base = salaryIn(emp, m.ym, m.rates), t = termsFor(emp, m.ym, a, base, m.parts);
  const unpaidDays = unpaidOf(a), draft = m.drafts.get(emp.id) || {};
  // Days of last month that turned out unpaid (or paid after all) once its payslip was already recorded.
  const slip = m.last.get(emp.id), lateRow = m.late.get(emp.id);
  const carryDays = slip && lateRow ? unpaidOf(lateRow) - Number(slip.unpaid_days || 0) : 0;
  const carry = carryDays ? { month: m.before, label: monthLabel(m.before), days: carryDays, amount: money(carryDays * dayTerms(salaryIn(emp, m.before, m.rates), m.before, lateRow).day) } : null;

  const paidHours = s.overtime === 'SUGGEST';
  const hourly = a.day_hours > 0 ? t.day_value / a.day_hours : 0;
  const overtime = paidHours ? {
    hours: a.overtime, hours_off: a.overtime_off,
    amount: money(hourly * (a.overtime * Number(s.overtime_rate ?? 1.5) + a.overtime_off * Number(s.overtime_rate_off ?? 2)))
  } : null;
  const fixed = money(t.earned_base + sum(t.allowances) - sum(t.other_deductions) - t.pf_deduction);
  const missing = money(t.day_value * unpaidDays + Math.max(0, carry?.amount || 0));
  const myLoans = m.loans.get(emp.id) || [], due = loans.dueIn(myLoans, m.ym, employedIn(emp, m.ym)?.last);
  const suggested = { bonus: money(Math.max(0, -(carry?.amount || 0))), overtime: overtime?.amount || 0, deduction: money(Math.min(Math.max(0, fixed), missing)) };
  suggested.loan = money(Math.min(due, Math.max(0, fixed + suggested.bonus + suggested.overtime - suggested.deduction)));

  const chosen = {};
  for (const k of DRAFT) {
    const v = typed[k] ?? draft[k] ?? suggested[k];
    chosen[k] = money(v || 0);
    if (!(chosen[k] >= 0)) throw bad(`${{ bonus: 'Bonus', deduction: 'Deduction', overtime: 'Overtime', loan: 'Loan repayment' }[k]} must be zero or more`);
  }
  const exact = money(fixed + chosen.bonus + chosen.overtime - chosen.deduction - chosen.loan), net = exact < 0 ? exact : round(exact);
  return {
    ...t, no_attendance: a.records === 0, unpaid_days: unpaidDays, late_days: a.late_days, carry, overtime_info: overtime, suggested, ...chosen, notes: typed.notes ?? draft.notes ?? null,
    changed: DRAFT.filter(k => chosen[k] !== suggested[k]), loans: myLoans.map(l => ({ id: l.id, kind: l.kind, balance: Number(l.balance), instalment: Number(l.instalment) })),
    rounding: money(net - exact), net, method: emp.bank_account && m.methods.includes('BANK') ? 'BANK' : (m.methods.includes('CASH') ? 'CASH' : m.methods[0] || null)
  };
};

/** Stored payslips as the screens and prints read them. */
const slipsOut = (rows) => rowsOut('salary_history', rows).map((r) => {
  let breakdown = null;
  try { breakdown = JSON.parse(r.breakdown || 'null'); } catch (_) { /* written by hand */ }
  return { ...r, breakdown };
});

/** Everything the payroll screen needs for one month. */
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
  const m = await loadMonth(conn, ym, emps);
  const pfBy = new Map((await conn.query(`SELECT employee_id, COALESCE(SUM(pf_deduction), 0) AS t FROM salary_history WHERE employee_id IN (${emps.map(() => '?').join(',')}) GROUP BY employee_id`, emps.map(e => e.id))).map(r => [r.employee_id, Number(r.t)]));
  return {
    month: ym, month_year: label, finished: to < orgToday(),
    rows: emps.map(e => {
      const a = m.sums.get(e.id), w = workOut(e, m);
      return {
        employee_id: e.id, name: e.name, department: e.department, joining_date: e.joining_date, leaving_date: e.leaving_date, ...(can(user, 'hr.private') ? { bank_account: e.bank_account } : {}),
        self: isSelf(user, { employee_id: e.id, user_id: e.user_id }) && !user.isAdmin, base_salary: w.base, salary_missing: w.base <= 0, ...w,
        attendance: { present: a.present, late: a.late, half_day: a.half_day, on_leave: a.on_leave, unpaid_leave: a.unpaid_leave, absent: a.absent, working_days: a.month_working_days, days_off_worked: a.days_off_worked, hours: a.hours },
        suggested_deduction: w.suggested.deduction, total_pf: pfBy.get(e.id) || 0, paid: m.paid.has(e.id) ? slipsOut([m.paid.get(e.id)])[0] : null
      };
    })
  };
};

/** Keep what was typed for a person until the payslip is recorded. Empty values follow the suggestion again. */
const saveDraft = async (conn, user, ym, employeeId, body) => {
  if (!YM.test(String(ym))) throw bad('Month must be YYYY-MM');
  const emp = await lockStaff(conn, user, employeeId);
  if (!user.isAdmin && isSelf(user, { employee_id: emp.id, user_id: emp.user_id })) throw forbidden('Your own payslip is recorded as it is worked out. Ask a colleague for changes.');
  if ((await conn.query('SELECT id FROM salary_history WHERE employee_id = ? AND month = ? LIMIT 1', [emp.id, ym])).length) throw conflict(`${emp.name} has already been paid for ${monthLabel(ym)}`);
  const id = `${emp.id}:${ym}`.slice(0, 70), row = { notes: String(body.notes || '').trim().slice(0, 255) || null };
  for (const k of DRAFT) {
    row[k] = body[k] === undefined || body[k] === null || body[k] === '' ? null : money(body[k]);
    if (row[k] !== null && !(row[k] >= 0)) throw bad('Amounts must be zero or more');
  }
  if (Object.values(row).every(v => v === null)) await conn.query('DELETE FROM payroll_adjustments WHERE id = ?', [id]);
  else await conn.query('REPLACE INTO payroll_adjustments (id, employee_id, month, bonus, deduction, overtime, loan, notes, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())',
    [id, emp.id, ym, row.bonus, row.deduction, row.overtime, row.loan, row.notes, user.id]);
  const w = workOut(emp, await loadMonth(conn, ym, [emp]));
  return { net: w.net, rounding: w.rounding, changed: w.changed };
};

/** Record one payslip. The amounts are computed here, not taken from the client. */
const pay = async (conn, user, body) => {
  const ym = String(body.month || ''), today = orgToday();
  if (!YM.test(ym)) throw bad('Month must be YYYY-MM');
  if (ym > today.slice(0, 7)) throw bad('Salary cannot be paid for a future month');
  const emp = await lockStaff(conn, user, body.employee_id), label = monthLabel(ym), { from, to } = monthRange(ym);
  if (!employedIn(emp, ym)) throw bad(`${emp.name} was not employed in ${label}`);
  const m = await loadMonth(conn, ym, [emp]);
  if (m.paid.has(emp.id)) throw conflict(`${emp.name} has already been paid for ${label}`);
  const typed = Object.fromEntries(DRAFT.filter(k => body[k] !== undefined && body[k] !== null && body[k] !== '').map(k => [k, Number(body[k])]));
  if (Object.values(typed).some(v => !(v >= 0))) throw bad('Bonus and deduction must be zero or more');
  const w = workOut(emp, m, { ...typed, notes: body.notes });
  if (w.base <= 0) throw bad(`Set a base salary for ${emp.name} before paying`);
  if (!user.isAdmin && isSelf(user, { employee_id: emp.id, user_id: emp.user_id })) {
    const s = w.suggested;
    if (w.bonus > s.bonus || w.overtime > s.overtime || w.deduction < s.deduction || w.loan < s.loan) throw forbidden('You cannot improve your own payslip. Ask a colleague to record it.');
  }
  if (w.net < 0) throw bad(`Deductions exceed the salary of ${emp.name}`);
  const paidOn = body.payment_date ? String(body.payment_date).slice(0, 10) : today;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(paidOn) || paidOn < from || paidOn > addDays(today, 31)) throw bad('The payment date must be between the start of the month and one month from now');
  const id = await nextId(conn, 'salary_history'), a = m.sums.get(emp.id);
  const taken = w.loan > 0 ? await loans.settle(conn, user, m.loans.get(emp.id), ym, w.loan, id) : [];
  const row = cleanRow('salary_history', {
    id, employee_id: emp.id, employee_name: emp.name, base_salary: w.base, earned_base: w.earned_base, amount_paid: w.net,
    pf_deduction: w.pf_deduction, bonus: w.bonus, deduction: w.deduction, unpaid_days: w.unpaid_days,
    allowances: sum(w.allowances), other_deductions: sum(w.other_deductions), overtime_pay: w.overtime, loan_deduction: w.loan, rounding: w.rounding,
    overtime_hours: w.overtime > 0 ? a.overtime + a.overtime_off : 0,
    breakdown: JSON.stringify({
      allowances: w.allowances, deductions: w.other_deductions, pf_label: settings.get().pf_label || 'Provident fund', carry: w.carry, loans: taken,
      attendance: { present: a.present, late: a.late, half_day: a.half_day, on_leave: a.on_leave, absent: a.absent, working_days: a.month_working_days, employed_days: a.employed_days, days_off_worked: a.days_off_worked, hours: a.hours, late_days: a.late_days },
      ...(emp.role ? { job_title: emp.role } : {}), ...(emp.department ? { department: emp.department } : {})
    }),
    notes: String(w.notes || '').slice(0, 255) || null, payment_date: paidOn, month_year: label, month: ym, paid_by: user.id,
    counted_to: to < today ? to : addDays(today, -1),
    payment_method: body.payment_method || w.method, payment_ref: String(body.payment_ref || '').trim().slice(0, 100) || null
  });
  const q = insertSql('salary_history', row);
  await conn.query(q.sql, q.params);
  await conn.query('DELETE FROM payroll_adjustments WHERE employee_id = ? AND month = ?', [emp.id, ym]);
  if (emp.user_id && emp.user_id !== user.id) await notify(conn, emp.user_id, { sender: user.full_name, type: 'PAYROLL', event: 'payslip', link: 'my-payslips', message: `Your payslip for ${label} is ready. You find it under My pay.` });
  return { id, employee_name: emp.name, amount_paid: w.net, pf_deduction: w.pf_deduction, month_year: label };
};

/** Undo a payslip (to correct a mistake). What it took for loans is open again. */
const removePayslip = async (conn, user, id) => {
  const slip = (await conn.query('SELECT * FROM salary_history WHERE id = ? FOR UPDATE', [id]))[0];
  if (!slip) throw notFound('Payslip not found');
  if (slip.employee_id) {
    const emp = await lockStaff(conn, user, slip.employee_id);
    if (!user.isAdmin && isSelf(user, { employee_id: emp.id, user_id: emp.user_id })) throw forbidden('Someone else must undo your own payslip');
  } else if (!user.isAdmin && user.scope !== 'ALL') throw forbidden();
  await loans.unsettle(conn, id);
  await conn.query('DELETE FROM salary_history WHERE id = ?', [id]);
  return slip;
};

module.exports = { slipsOut, preview, saveDraft, pay, removePayslip, lockStaff, employedIn };
