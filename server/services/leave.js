'use strict';
const settings = require('../settings');
const { nextId } = require('../ids');
const { cleanRow, insertSql, updateSql } = require('../schema');
const { bad, forbidden, notFound, conflict } = require('../http');
const { can } = require('../authz/permissions');
const { isSelf, assertPersonInScope } = require('../authz/scope');
const { eachDay, utcNow } = require('../time');
const { loadShifts, shiftOf, loadHolidays, isWorkingDay, resolvePerson, lockPerson, personWhere } = require('./people');
const { notify } = require('./notify');

const YMD = /^\d{4}-\d{2}-\d{2}$/;
const UNPAID = 'UNPAID';          // leave type that is not limited by a balance
const MAX_SPAN_DAYS = 366;

const yearOf = (ymd) => Number(String(ymd).slice(0, 4));
const isApprover = (user) => can(user, 'hr.leaves.approve');

const assertLeaveType = async (conn, type) => {
  const rows = await conn.query("SELECT 1 FROM lookup_options WHERE category = 'LEAVE_TYPE' AND value = ? AND active = TRUE", [type]);
  if (!rows.length) throw bad(`Unknown leave type "${type}"`);
};

/** The working days between two dates for a person: their shift's days minus holidays. */
const listWorkingDays = async (conn, person, start, end) => {
  const shift = shiftOf(await loadShifts(conn), person.shift_id);
  const holidays = await loadHolidays(conn);
  return eachDay(start, end).filter(d => isWorkingDay(d, shift, holidays));
};

const balanceId = (p, type, year) => `${p.user_id || `emp-${p.employee_id}`}-${type}-${year}`;

/** Yearly allowance of a leave type when nothing was set for the person. */
const defaultDays = async (conn, type) => {
  const r = await conn.query("SELECT default_days FROM lookup_options WHERE category = 'LEAVE_TYPE' AND value = ?", [type]);
  return Number(r[0]?.default_days ?? settings.get().default_leave_days ?? 20);
};

/** Lock (creating if needed) the balance row for a person / type / year. */
const lockBalance = async (conn, person, type, year) => {
  const w = person.user_id ? { sql: 'user_id = ?', params: [person.user_id] } : { sql: 'employee_id = ? AND user_id IS NULL', params: [person.employee_id] };
  const find = () => conn.query(`SELECT * FROM leave_balances WHERE ${w.sql} AND leave_type = ? AND year = ? FOR UPDATE`, [...w.params, type, year]);
  let rows = await find();
  if (!rows.length) {
    await conn.query(
      'INSERT IGNORE INTO leave_balances (id, user_id, employee_id, leave_type, year, total_days, used_days) VALUES (?, ?, ?, ?, ?, ?, 0)',
      [balanceId(person, type, year).slice(0, 80), person.user_id, person.employee_id, type, year, await defaultDays(conn, type)]
    );
    rows = await find();
  }
  return rows[0];
};

// Days of a request that belong to the bound year: before or after New Year.
const DAYS_IN_YEAR = 'IF(YEAR(start_date) = ?, days - COALESCE(days_next_year, 0), COALESCE(days_next_year, 0))';

const pendingDays = async (conn, person, type, year, excludeId) => {
  const w = personWhere(person);
  const r = await conn.query(
    `SELECT COALESCE(SUM(${DAYS_IN_YEAR}), 0) AS d FROM leave_requests
      WHERE ${w.sql} AND leave_type = ? AND status = 'PENDING' AND YEAR(start_date) IN (?, ?) AND id <> ?`,
    [year, ...w.params, type, year, year - 1, excludeId || '']
  );
  return Number(r[0].d);
};

const assertNoOverlap = async (conn, person, start, end, excludeId) => {
  const w = personWhere(person);
  const r = await conn.query(
    `SELECT id FROM leave_requests WHERE ${w.sql} AND status IN ('PENDING', 'APPROVED')
        AND start_date <= ? AND end_date >= ? AND id <> ? LIMIT 1`,
    [...w.params, end, start, excludeId || '']
  );
  if (r.length) throw conflict('These dates overlap another leave request');
};

/** Validate dates + type and work out the chargeable days. */
const assess = async (conn, person, { start_date, end_date, leave_type, half_day }, excludeId) => {
  if (!YMD.test(String(start_date)) || !YMD.test(String(end_date))) throw bad('Start and end dates are required');
  if (end_date < start_date) throw bad('End date must be on or after the start date');
  if (eachDay(start_date, end_date).length > MAX_SPAN_DAYS) throw bad('A leave request cannot span more than a year');
  await assertLeaveType(conn, leave_type);
  await assertNoOverlap(conn, person, start_date, end_date, excludeId);
  const list = await listWorkingDays(conn, person, start_date, end_date);
  if (!list.length) throw bad('The selected dates contain no working days');
  if (half_day) {
    if (start_date !== end_date) throw bad('Half a day can only be taken on a single date');
    return { days: 0.5, days_next_year: 0, half_day: true };
  }
  return { days: list.length, days_next_year: list.filter(d => yearOf(d) > yearOf(start_date)).length, half_day: false };
};
/** [[year, days], …] a request charges, given its row (or the result of assess + dates). */
const chargesOf = (r) => {
  const y = yearOf(r.start_date), next = Number(r.days_next_year || 0);
  return [[y, Number(r.days || 0) - next], [y + 1, next]].filter(([, n]) => n > 0);
};

const assertBalance = async (conn, person, type, charges, excludeId) => {
  if (type === UNPAID) return;
  for (const [year, days] of charges) {
    const bal = await lockBalance(conn, person, type, year);
    const remaining = Number(bal.total_days) - Number(bal.used_days) - await pendingDays(conn, person, type, year, excludeId);
    if (days > remaining) throw bad(`Only ${Math.max(0, remaining)} ${type.toLowerCase()} day(s) remaining for ${year}`);
  }
};

/** Add (sign 1) or give back (sign -1) used days. */
const moveUsed = async (conn, person, type, charges, sign) => {
  if (type === UNPAID) return;
  for (const [year, days] of charges) {
    const bal = await lockBalance(conn, person, type, year);
    await conn.query('UPDATE leave_balances SET used_days = GREATEST(0, used_days + ?) WHERE id = ?', [sign * days, bal.id]);
  }
};

const personOfRow = (row) => ({ user_id: row.user_id, employee_id: row.employee_id });

const create = async (conn, user, body) => {
  const onBehalf = (body.user_id && body.user_id !== user.id) || (body.employee_id && body.employee_id !== user.employee_id);
  const person = await resolvePerson(conn, onBehalf
    ? { user_id: body.user_id || null, employee_id: body.employee_id || null }
    : { user_id: user.id });
  if (onBehalf) {
    if (!isApprover(user)) throw forbidden('You can only request leave for yourself');
    await assertPersonInScope(conn, user, person);
  }
  await lockPerson(conn, person);
  const leave_type = String(body.leave_type || '');
  const cost = await assess(conn, person, { ...body, leave_type });
  const { days } = cost;
  await assertBalance(conn, person, leave_type, chargesOf({ ...body, ...cost }));
  const id = await nextId(conn, 'leave_requests');
  const row = cleanRow('leave_requests', {
    id, user_id: person.user_id, employee_id: person.employee_id, username: person.name,
    start_date: body.start_date, end_date: body.end_date, leave_type,
    reason: String(body.reason || '').slice(0, 2000), status: 'PENDING', ...cost,
    logged_by: user.id, created_at: utcNow()
  });
  const q = insertSql('leave_requests', row);
  await conn.query(q.sql, q.params);
  // Tell the people who can act on it.
  if (person.user_id) {
    const boss = await conn.query('SELECT team_lead_id, manager_id FROM users WHERE id = ?', [person.user_id]);
    const targets = new Set([boss[0]?.team_lead_id, boss[0]?.manager_id].filter(t => t && t !== user.id));
    for (const t of targets) {
      await notify(conn, t, {
        sender: user.full_name, type: 'LEAVE',
        message: `${person.name} requested ${leave_type.toLowerCase()} leave from ${body.start_date} to ${body.end_date} (${days} day${days === 1 ? '' : 's'}).`
      });
    }
  }
  return { id, days };
};

const loadForUpdate = async (conn, id) => {
  const rows = await conn.query('SELECT * FROM leave_requests WHERE id = ? FOR UPDATE', [id]);
  if (!rows.length) throw notFound('Leave request not found');
  return rows[0];
};

/** Change dates / type / reason. Owners while pending; approvers at any time (balance follows). */
const update = async (conn, user, id, body) => {
  const cur = await loadForUpdate(conn, id);
  const owner = isSelf(user, cur);
  if (owner && !(isApprover(user) && user.isAdmin)) {
    if (cur.status !== 'PENDING') throw bad('Only pending requests can be changed');
  } else {
    if (!isApprover(user)) throw forbidden();
    await assertPersonInScope(conn, user, personOfRow(cur));
  }
  if (cur.status === 'REJECTED' || cur.status === 'CANCELLED') throw bad(`A ${cur.status.toLowerCase()} request cannot be changed`);
  const person = await resolvePerson(conn, personOfRow(cur));
  const next = {
    start_date: body.start_date || String(cur.start_date).slice(0, 10),
    end_date: body.end_date || String(cur.end_date).slice(0, 10),
    leave_type: body.leave_type || cur.leave_type,
    half_day: 'half_day' in body ? !!body.half_day : !!cur.half_day
  };
  await lockPerson(conn, person);
  const cost = await assess(conn, person, next, id);
  const { days } = cost;
  const charges = chargesOf({ ...next, ...cost });
  if (cur.status === 'APPROVED') await moveUsed(conn, person, cur.leave_type, chargesOf(cur), -1);
  await assertBalance(conn, person, next.leave_type, charges, id);
  if (cur.status === 'APPROVED') await moveUsed(conn, person, next.leave_type, charges, 1);
  const row = cleanRow('leave_requests', { ...next, ...cost, ...('reason' in body ? { reason: String(body.reason || '').slice(0, 2000) } : {}) });
  const q = updateSql('leave_requests', row, id);
  await conn.query(q.sql, q.params);
  return { id, days };
};

const TRANSITIONS = { PENDING: ['APPROVED', 'REJECTED'], APPROVED: ['CANCELLED'], REJECTED: [], CANCELLED: [] };

/** Approve / reject / cancel. Idempotent: repeating a decision changes nothing. */
const decide = async (conn, user, id, status, note) => {
  const why = String(note || '').trim().slice(0, 255) || null;
  const cur = await loadForUpdate(conn, id);
  if (cur.status === status) return { id, status, unchanged: true };
  if (!(TRANSITIONS[cur.status] || []).includes(status)) throw bad(`A ${cur.status.toLowerCase()} request cannot be set to ${String(status).toLowerCase()}`);
  if (!isApprover(user)) throw forbidden('You do not have permission to decide leave requests');
  if (isSelf(user, cur) && !user.isAdmin) throw forbidden('You cannot decide your own leave request');
  await assertPersonInScope(conn, user, personOfRow(cur));
  const person = await resolvePerson(conn, personOfRow(cur));
  if (status === 'APPROVED') {
    if (cur.leave_type !== UNPAID) {
      for (const [year, days] of chargesOf(cur)) {
        const bal = await lockBalance(conn, person, cur.leave_type, year);
        if (days > Number(bal.total_days) - Number(bal.used_days)) throw bad(`${person.name} does not have enough ${cur.leave_type.toLowerCase()} days left in ${year}`);
      }
    }
    await moveUsed(conn, person, cur.leave_type, chargesOf(cur), 1);
  } else if (status === 'CANCELLED') {
    await moveUsed(conn, person, cur.leave_type, chargesOf(cur), -1);
  }
  await conn.query('UPDATE leave_requests SET status = ?, decided_by = ?, decided_at = UTC_TIMESTAMP(), decision_note = ? WHERE id = ?', [status, user.id, why, id]);
  if (person.user_id && person.user_id !== user.id) {
    await notify(conn, person.user_id, {
      sender: user.full_name, type: 'LEAVE',
      message: `Your ${cur.leave_type.toLowerCase()} leave from ${String(cur.start_date).slice(0, 10)} to ${String(cur.end_date).slice(0, 10)} was ${status.toLowerCase()}.${why ? ` Reason: ${why}` : ''}`
    });
  }
  return { id, status };
};

/** Owners may withdraw a pending request; approvers may delete any (approved days are given back). */
const remove = async (conn, user, id) => {
  const cur = await loadForUpdate(conn, id);
  if (isSelf(user, cur) && cur.status === 'PENDING') { /* withdraw own */ }
  else {
    // Deleting approved leave gives the days back, so nobody may do that for themselves.
    if (!isApprover(user) || (isSelf(user, cur) && !user.isAdmin)) throw forbidden(isSelf(user, cur) ? 'Only pending requests can be withdrawn' : undefined);
    await assertPersonInScope(conn, user, personOfRow(cur));
  }
  if (cur.status === 'APPROVED') {
    const person = await resolvePerson(conn, personOfRow(cur)).catch(() => personOfRow(cur));
    await moveUsed(conn, person, cur.leave_type, chargesOf(cur), -1);
  }
  await conn.query('DELETE FROM leave_requests WHERE id = ?', [id]);
};

/** Balances for one person and year, with defaults filled in for every active leave type. */
const balancesFor = async (conn, person, year) => {
  const w = person.user_id ? { sql: 'user_id = ?', params: [person.user_id] } : { sql: 'employee_id = ? AND user_id IS NULL', params: [person.employee_id] };
  const rows = await conn.query(`SELECT * FROM leave_balances WHERE ${w.sql} AND year = ?`, [...w.params, year]);
  const types = await conn.query("SELECT value, default_days FROM lookup_options WHERE category = 'LEAVE_TYPE' AND active = TRUE AND value <> ? ORDER BY sort_order", [UNPAID]);
  const pw = personWhere(person);
  const pend = await conn.query(
    `SELECT leave_type, COALESCE(SUM(${DAYS_IN_YEAR}), 0) AS d FROM leave_requests
      WHERE ${pw.sql} AND status = 'PENDING' AND YEAR(start_date) IN (?, ?) GROUP BY leave_type`, [year, ...pw.params, year, year - 1]
  );
  const pendMap = new Map(pend.map(r => [r.leave_type, Number(r.d)]));
  const def = Number(settings.get().default_leave_days ?? 20);
  return types.map(({ value, default_days }) => {
    const row = rows.find(r => r.leave_type === value);
    const total = Number(row?.total_days ?? default_days ?? def), used = Number(row?.used_days ?? 0), pending = pendMap.get(value) || 0;
    return {
      id: row?.id || balanceId(person, value, year), user_id: person.user_id, employee_id: person.employee_id,
      leave_type: value, year, total_days: total, used_days: used, pending_days: pending,
      remaining_days: Math.max(0, total - used - pending)
    };
  });
};

/** Set the yearly allowance. Never touches used days. */
const allocate = async (conn, user, body) => {
  if (!isApprover(user)) throw forbidden('You do not have permission to set leave allowances');
  const person = await resolvePerson(conn, { user_id: body.user_id || null, employee_id: body.employee_id || null });
  if (isSelf(user, person) && !user.isAdmin) throw forbidden('You cannot change your own leave allowance');
  await assertPersonInScope(conn, user, person);
  const type = String(body.leave_type || '');
  await assertLeaveType(conn, type);
  const year = Number(body.year);
  const total = Number(body.total_days);
  if (!Number.isInteger(year) || year < 2000 || year > 2100) throw bad('Invalid year');
  if (!Number.isFinite(total) || total < 0 || total > 366) throw bad('Total days must be between 0 and 366');
  const bal = await lockBalance(conn, person, type, year);
  if (total < Number(bal.used_days)) throw bad(`${person.name} has already used ${bal.used_days} day(s); the allowance cannot be lower`);
  await conn.query('UPDATE leave_balances SET total_days = ?, employee_id = COALESCE(employee_id, ?) WHERE id = ?', [total, person.employee_id, bal.id]);
  return { id: bal.id };
};

module.exports = { create, update, decide, remove, balancesFor, allocate, UNPAID };
