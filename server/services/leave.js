'use strict';
const settings = require('../settings');
const { nextId } = require('../ids');
const { cleanRow, insertSql, updateSql } = require('../schema');
const { bad, forbidden, notFound, conflict } = require('../http');
const { can } = require('../authz/permissions');
const { isSelf, assertPersonInScope, personScope, employeeScope, seesAll } = require('../authz/scope');
const { eachDay, utcNow, orgToday, addDays, monthRange, longDate } = require('../time');
const { UNPAID, loadShifts, shiftOf, loadHolidays, isWorkingDay, resolvePerson, lockPerson, personWhere } = require('./people');
const { notify, notifyAll, holders, decidersFor } = require('./notify');

/** Requests for time off, their approval, and how many days a person has. */
const YMD = /^\d{4}-\d{2}-\d{2}$/;
const MAX_SPAN_DAYS = 366;
const yearOf = (ymd) => Number(String(ymd).slice(0, 4));
const ymd = (v) => (v ? String(v).slice(0, 10) : null);
const half = (n) => Math.round(Number(n) * 2) / 2;
const isApprover = (user) => can(user, 'hr.leaves.approve');

const loadType = async (conn, value) => (await conn.query("SELECT value, label, default_days, carry_forward_max, notice_days, active FROM lookup_options WHERE category = 'LEAVE_TYPE' AND value = ?", [value]))[0] || null;
const assertLeaveType = async (conn, value) => {
  const t = await loadType(conn, value);
  if (!t || !t.active) throw bad(`Unknown leave type "${value}"`);
  return t;
};

// ------------------------------------------------------------------ allowances
/** How many days of a type a person gets in a year when nobody set it by hand. */
const byRule = (type, person, year) => {
  const s = settings.get(), full = Number(type.default_days ?? s.default_leave_days ?? 20), joined = ymd(person.joining_date);
  if (!s.leave_prorate || !joined || yearOf(joined) !== year) return full;
  const months = 12 - Number(joined.slice(5, 7)) + (Number(joined.slice(8, 10)) <= 15 ? 1 : 0);
  return half((full * months) / 12);
};
/**
 * Allowance, carried and used days of one person, type and year. `rows` are the
 * stored balances of that person. A stored value of null follows the rules, so
 * changing a rule changes everybody who was not set by hand.
 */
const figures = (type, person, year, rows, firstYear) => {
  const rowOf = (y) => rows.find(r => r.leave_type === type.value && Number(r.year) === y);
  const totalOf = (y) => Number(rowOf(y)?.total_days ?? byRule(type, person, y));
  const max = Number(type.carry_forward_max || 0), joined = ymd(person.joining_date);
  // Days left at the end of a year move to the next one, up to the limit of the type.
  const start = Math.max(year - 3, firstYear ?? year, joined ? yearOf(joined) : 0);
  let carried = 0;
  for (let y = start; y < year; y++) {
    const left = totalOf(y) + Number(rowOf(y)?.carried_days ?? carried) - Number(rowOf(y)?.used_days || 0);
    carried = Math.max(0, Math.min(max, half(left)));
  }
  const row = rowOf(year);
  const byRules = max > 0 ? carried : 0;
  return { row, total: totalOf(year), carried: Number(row?.carried_days ?? byRules), used: Number(row?.used_days || 0), rule_days: byRule(type, person, year), rule_carried: byRules };
};
/** The first year in which leave was kept here. Nothing is carried over from before that. */
const firstLeaveYear = async (conn) => Number((await conn.query('SELECT MIN(YEAR(start_date)) AS y FROM leave_requests'))[0]?.y) || null;

const balanceWhere = (p) => (p.user_id ? { sql: 'user_id = ?', params: [p.user_id] } : { sql: 'employee_id = ? AND user_id IS NULL', params: [p.employee_id] });
const balanceId = (p, type, year) => `${p.user_id || `emp-${p.employee_id}`}-${type}-${year}`;

/** Lock (creating if needed) the balance row for a person / type / year. */
const lockBalance = async (conn, person, type, year) => {
  const w = balanceWhere(person);
  const find = () => conn.query(`SELECT * FROM leave_balances WHERE ${w.sql} AND leave_type = ? AND year = ? FOR UPDATE`, [...w.params, type, year]);
  let rows = await find();
  if (!rows.length) {
    await conn.query('INSERT IGNORE INTO leave_balances (id, user_id, employee_id, leave_type, year, total_days, carried_days, used_days) VALUES (?, ?, ?, ?, ?, NULL, NULL, 0)',
      [balanceId(person, type, year).slice(0, 80), person.user_id, person.employee_id, type, year]);
    rows = await find();
  }
  return rows[0];
};
/** What is left for a person / type / year, with the balance row locked. */
const leftFor = async (conn, person, type, year) => {
  await lockBalance(conn, person, type.value, year);
  const w = balanceWhere(person);
  const f = figures(type, person, year, await conn.query(`SELECT * FROM leave_balances WHERE ${w.sql} AND leave_type = ?`, [...w.params, type.value]), await firstLeaveYear(conn));
  return f.total + f.carried - f.used;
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

/** Balances of many people for one year, with every active leave type filled in. */
const balanceTable = async (conn, people, year) => {
  const def = await conn.query("SELECT value, label, default_days, carry_forward_max FROM lookup_options WHERE category = 'LEAVE_TYPE' AND active = TRUE AND value <> ? ORDER BY sort_order, label", [UNPAID]);
  if (!people.length || !def.length) return [];
  const one = people.length === 1 ? personWhere(people[0]) : { sql: '1 = 1', params: [] };
  const own = people.length === 1 ? balanceWhere(people[0]) : { sql: '1 = 1', params: [] };
  const rows = await conn.query(`SELECT * FROM leave_balances WHERE ${own.sql} AND year BETWEEN ? AND ?`, [...own.params, year - 3, year]);
  const pend = await conn.query(
    `SELECT user_id, employee_id, leave_type, SUM(${DAYS_IN_YEAR}) AS d FROM leave_requests
      WHERE ${one.sql} AND status = 'PENDING' AND YEAR(start_date) IN (?, ?) GROUP BY user_id, employee_id, leave_type`, [year, ...one.params, year, year - 1]);
  const first = await firstLeaveYear(conn);
  const group = (list, key) => { const m = new Map(); for (const r of list) { const k = key(r); (m.get(k) || m.set(k, []).get(k)).push(r); } return m; };
  const key = (r) => (r.user_id ? `u:${r.user_id}` : `e:${r.employee_id}`);
  const rowsOfPerson = group(rows, key), pendOf = group(pend, key);
  return people.map(p => {
    const mine = rowsOfPerson.get(key(p)) || [], waiting = pendOf.get(key(p)) || [];
    return {
      person: p,
      balances: def.map(t => {
        const f = figures(t, p, year, mine, first), pending = Number(waiting.find(r => r.leave_type === t.value)?.d || 0);
        return {
          id: f.row?.id || balanceId(p, t.value, year), user_id: p.user_id, employee_id: p.employee_id, leave_type: t.value, year,
          total_days: f.total, carried_days: f.carried, used_days: f.used, pending_days: pending,
          remaining_days: Math.max(0, f.total + f.carried - f.used - pending), set_by_hand: (f.row?.total_days ?? null) !== null, carried_by_hand: (f.row?.carried_days ?? null) !== null,
          rule_days: f.rule_days, rule_carried: f.rule_carried
        };
      })
    };
  });
};
const balancesFor = async (conn, person, year) => (await balanceTable(conn, [person], year))[0]?.balances || [];

/** Everyone the caller may see, with their days left in a year. */
const balancesOfAll = async (conn, user, year, department = null) => {
  const sc = employeeScope(user, 'e');
  const people = await conn.query(
    `SELECT e.id AS employee_id, e.user_id, e.name, e.department, e.joining_date FROM employees e
      WHERE e.is_active = TRUE${department ? ' AND e.department = ?' : ''}${sc ? ` AND ${sc.sql}` : ''} ORDER BY e.name`, [...(department ? [department] : []), ...(sc ? sc.params : [])]);
  return (await balanceTable(conn, Array.from(people), year)).map(({ person, balances }) => ({ employee_id: person.employee_id, user_id: person.user_id, name: person.name, department: person.department, balances }));
};

// ------------------------------------------------------------------ requests
/** The days a request takes from the allowance: working days, or every day when the administrator chose so. */
const countedDays = async (conn, person, start, end) => {
  const all = eachDay(start, end);
  if (settings.get().leave_counting === 'CALENDAR') return all;
  const shift = shiftOf(await loadShifts(conn), person.shift_id), holidays = await loadHolidays(conn);
  return all.filter(d => isWorkingDay(d, shift, holidays));
};
const costOf = (list, start) => ({ days: list.length, days_next_year: list.filter(d => yearOf(d) > yearOf(start)).length });

const assertNoOverlap = async (conn, person, start, end, excludeId) => {
  const w = personWhere(person);
  const r = await conn.query(
    `SELECT id FROM leave_requests WHERE ${w.sql} AND status IN ('PENDING', 'APPROVED')
        AND start_date <= ? AND end_date >= ? AND id <> ? LIMIT 1`,
    [...w.params, end, start, excludeId || '']
  );
  if (r.length) throw conflict('These dates overlap another leave request');
};

/** Limits that count for staff only; approvers may record what really happened. */
const assertInTime = (type, start) => {
  const s = settings.get(), today = orgToday(), back = Number(s.leave_backdate_days ?? 31), ahead = Number(s.leave_ahead_days ?? 400), notice = Number(type.notice_days || 0);
  if (start < addDays(today, -back)) throw bad(back ? `Leave can be requested at most ${back} days back. Please talk to your manager.` : 'Leave cannot be requested for past dates. Please talk to your manager.');
  if (start > addDays(today, ahead)) throw bad(`Leave can be requested at most ${ahead} days ahead`);
  if (notice > 0 && start < addDays(today, notice)) throw bad(`${type.label} must be requested at least ${notice} day${notice === 1 ? '' : 's'} ahead. Please talk to your manager if it is urgent.`);
};

/** Validate dates + type and work out the chargeable days. */
const assess = async (conn, person, type, { start_date, end_date, half_day }, { excludeId, own }) => {
  if (!YMD.test(String(start_date)) || !YMD.test(String(end_date))) throw bad('Start and end dates are required');
  if (end_date < start_date) throw bad('End date must be on or after the start date');
  if (eachDay(start_date, end_date).length > MAX_SPAN_DAYS) throw bad('A leave request cannot span more than a year');
  if (!person.is_active) throw bad(`${person.name} no longer works here`);
  if (person.joining_date && start_date < person.joining_date) throw bad(`${person.name} joined on ${longDate(person.joining_date)}`);
  if (person.leaving_date && end_date > person.leaving_date) throw bad(`${person.name} leaves on ${longDate(person.leaving_date)}`);
  if (own) assertInTime(type, start_date);
  await assertNoOverlap(conn, person, start_date, end_date, excludeId);
  const list = await countedDays(conn, person, start_date, end_date);
  if (!list.length) throw bad('The selected dates contain no working days');
  if (half_day) {
    if (start_date !== end_date) throw bad('Half a day can only be taken on a single date');
    return { days: 0.5, days_next_year: 0, half_day: true };
  }
  return { ...costOf(list, start_date), half_day: false };
};
/** [[year, days], …] a request charges, given its row (or the result of assess + dates). */
const chargesOf = (r) => {
  const y = yearOf(r.start_date), next = Number(r.days_next_year || 0);
  return [[y, Number(r.days || 0) - next], [y + 1, next]].filter(([, n]) => n > 0);
};

const assertBalance = async (conn, person, type, charges, excludeId) => {
  if (type.value === UNPAID) return;
  for (const [year, days] of charges) {
    const remaining = await leftFor(conn, person, type, year) - await pendingDays(conn, person, type.value, year, excludeId);
    if (days > remaining) throw bad(`Only ${Math.max(0, remaining)} ${type.label.toLowerCase()} day(s) left in ${year}`);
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
const labelOf = async (conn, value) => (await loadType(conn, value))?.label || value;
const span = (r) => (ymd(r.start_date) === ymd(r.end_date) ? `on ${longDate(r.start_date)}` : `from ${longDate(r.start_date)} to ${longDate(r.end_date)}`);
const dayCount = (n) => (Number(n) === 0.5 ? 'half a day' : `${Number(n)} day${Number(n) === 1 ? '' : 's'}`);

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
  const type = await assertLeaveType(conn, String(body.leave_type || ''));
  const cost = await assess(conn, person, type, body, { own: !onBehalf && !user.isAdmin });
  await assertBalance(conn, person, type, chargesOf({ ...body, ...cost }));
  const id = await nextId(conn, 'leave_requests');
  const row = cleanRow('leave_requests', {
    id, user_id: person.user_id, employee_id: person.employee_id, username: person.name,
    start_date: body.start_date, end_date: body.end_date, leave_type: type.value,
    reason: String(body.reason || '').slice(0, 2000), status: 'PENDING', ...cost,
    logged_by: user.id, created_at: utcNow()
  });
  const q = insertSql('leave_requests', row);
  await conn.query(q.sql, q.params);
  // An approver who records leave for someone else can approve it in the same step.
  if (body.approve && onBehalf) return { days: cost.days, ...(await decide(conn, user, id, 'APPROVED')) };
  await notifyAll(conn, await decidersFor(conn, 'hr.leaves.approve', person, user.id), {
    sender: user.full_name, type: 'LEAVE', event: 'leave_request', link: 'leaves',
    message: `${person.name} asks for ${type.label.toLowerCase()} ${span(row)} (${dayCount(cost.days)}).${row.reason ? ` Reason: ${row.reason.slice(0, 200)}` : ''}`
  });
  return { id, days: cost.days, status: 'PENDING' };
};

/** What a request would take from the allowance, so the form can say it before it is sent. */
const quote = async (conn, user, q) => {
  let person, own = false;
  const row = q.id ? (await conn.query('SELECT * FROM leave_requests WHERE id = ?', [q.id]))[0] : null;
  if (q.id && !row) throw notFound('Leave request not found');
  if (row ? isSelf(user, row) : !q.employee_id || q.employee_id === user.employee_id) {
    person = await resolvePerson(conn, row ? personOfRow(row) : { user_id: user.id });
    own = !user.isAdmin;
  } else {
    if (!isApprover(user)) throw forbidden('You can only request leave for yourself');
    person = await resolvePerson(conn, row ? personOfRow(row) : { employee_id: q.employee_id });
    await assertPersonInScope(conn, user, person);
  }
  const type = (await loadType(conn, String(q.leave_type || ''))) || { value: '', label: 'Leave' };
  const { days, days_next_year } = await assess(conn, person, type, { start_date: q.start_date, end_date: q.end_date, half_day: String(q.half_day) === 'true' && q.start_date === q.end_date }, { excludeId: q.id, own });
  return { days, days_next_year };
};

const loadForUpdate = async (conn, id) => {
  const rows = await conn.query('SELECT * FROM leave_requests WHERE id = ? FOR UPDATE', [id]);
  if (!rows.length) throw notFound('Leave request not found');
  return rows[0];
};
const tell = async (conn, user, person, message) => {
  if (person.user_id && person.user_id !== user.id) await notify(conn, person.user_id, { sender: user.full_name, type: 'LEAVE', event: 'leave_decision', link: 'leaves', message });
};

/** Change dates / type / reason. Owners while pending; approvers at any time (balance follows). */
const update = async (conn, user, id, body) => {
  const cur = await loadForUpdate(conn, id);
  const owner = isSelf(user, cur) && !user.isAdmin;
  if (owner) {
    if (cur.status !== 'PENDING') throw bad('Only pending requests can be changed');
  } else {
    if (!isApprover(user)) throw forbidden();
    await assertPersonInScope(conn, user, personOfRow(cur));
  }
  if (cur.status === 'REJECTED' || cur.status === 'CANCELLED') throw bad(`A ${cur.status.toLowerCase()} request cannot be changed`);
  const person = await resolvePerson(conn, personOfRow(cur));
  const next = {
    start_date: body.start_date || ymd(cur.start_date), end_date: body.end_date || ymd(cur.end_date),
    leave_type: body.leave_type || cur.leave_type, half_day: 'half_day' in body ? !!body.half_day : !!cur.half_day
  };
  await lockPerson(conn, person);
  const type = next.leave_type === cur.leave_type ? (await loadType(conn, cur.leave_type)) || { value: cur.leave_type, label: cur.leave_type } : await assertLeaveType(conn, next.leave_type);
  const cost = await assess(conn, person, type, next, { excludeId: id, own: owner });
  const charges = chargesOf({ ...next, ...cost });
  if (cur.status === 'APPROVED') await moveUsed(conn, person, cur.leave_type, chargesOf(cur), -1);
  await assertBalance(conn, person, type, charges, id);
  if (cur.status === 'APPROVED') await moveUsed(conn, person, type.value, charges, 1);
  const row = cleanRow('leave_requests', {
    ...next, ...cost, ...('reason' in body ? { reason: String(body.reason || '').slice(0, 2000) } : {}),
    // Other dates need the first approval again.
    ...(owner ? { first_approved_by: null, first_approved_at: null } : {})
  });
  const q = updateSql('leave_requests', row, id);
  await conn.query(q.sql, q.params);
  if (!owner && (next.start_date !== ymd(cur.start_date) || next.end_date !== ymd(cur.end_date) || next.leave_type !== cur.leave_type || Number(cost.days) !== Number(cur.days))) {
    await tell(conn, user, person, `Your leave was changed. It is now ${type.label.toLowerCase()} ${span(next)} (${dayCount(cost.days)}).`);
  }
  return { id, days: cost.days };
};

const TRANSITIONS = { PENDING: ['APPROVED', 'REJECTED'], APPROVED: ['CANCELLED'], REJECTED: [], CANCELLED: [] };

/** Approve / reject / cancel. Idempotent: repeating a decision changes nothing. */
const decide = async (conn, user, id, status, note) => {
  const why = String(note || '').trim().slice(0, 255) || null;
  const cur = await loadForUpdate(conn, id);
  if (cur.status === status) return { id, status, unchanged: true };
  if (!(TRANSITIONS[cur.status] || []).includes(status)) throw bad(`A ${cur.status.toLowerCase()} request cannot be set to ${String(status).toLowerCase()}`);
  const self = isSelf(user, cur) && !user.isAdmin;
  const person = await resolvePerson(conn, personOfRow(cur));
  if (self && status === 'CANCELLED' && settings.get().leave_self_cancel !== false) {
    // Plans change: approved leave that has not started can be given back by the person.
    if (ymd(cur.start_date) <= orgToday()) throw forbidden('This leave has already started. Ask your manager to change it.');
  } else {
    if (!isApprover(user)) throw forbidden('You do not have permission to decide leave requests');
    if (self) throw forbidden('You cannot decide your own leave request');
    await assertPersonInScope(conn, user, personOfRow(cur));
  }
  const label = (await labelOf(conn, cur.leave_type)).toLowerCase();
  if (status === 'APPROVED') {
    if (settings.get().leave_approval === 'TWO' && !seesAll(user)) {
      if (cur.first_approved_by) throw bad('The first approval is already given. HR decides now.');
      await conn.query('UPDATE leave_requests SET first_approved_by = ?, first_approved_at = UTC_TIMESTAMP() WHERE id = ?', [user.id, id]);
      const all = (await holders(conn, 'hr.leaves.approve')).filter(u => seesAll(u) && u.id !== user.id && u.id !== person.user_id), hr = all.filter(u => !u.isAdmin);
      await notifyAll(conn, (hr.length ? hr : all).map(u => u.id), {
        sender: user.full_name, type: 'LEAVE', event: 'leave_request', link: 'leaves', message: `${user.full_name} approved ${label} for ${person.name} ${span(cur)}. Your approval is needed as well.`
      });
      return { id, status: 'PENDING', first_approved: true };
    }
    const type = (await loadType(conn, cur.leave_type)) || { value: cur.leave_type, label: cur.leave_type };
    if (type.value !== UNPAID) {
      for (const [year, days] of chargesOf(cur)) if (days > await leftFor(conn, person, type, year)) throw bad(`${person.name} does not have enough ${label} days left in ${year}`);
    }
    await moveUsed(conn, person, cur.leave_type, chargesOf(cur), 1);
  } else if (status === 'CANCELLED') {
    await moveUsed(conn, person, cur.leave_type, chargesOf(cur), -1);
  }
  await conn.query('UPDATE leave_requests SET status = ?, decided_by = ?, decided_at = UTC_TIMESTAMP(), decision_note = ? WHERE id = ?', [status, user.id, why, id]);
  if (self) {
    await notifyAll(conn, await decidersFor(conn, 'hr.leaves.approve', person, user.id), { sender: user.full_name, type: 'LEAVE', event: 'leave_request', link: 'leaves', message: `${person.name} cancelled ${label} ${span(cur)}.` });
  } else {
    await tell(conn, user, person, `Your ${label} ${span(cur)} was ${status === 'REJECTED' ? 'declined' : status.toLowerCase()}.${why ? ` ${why}` : ''}`);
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
  return cur;
};

/** Set the yearly allowance by hand; empty goes back to the rules. Never touches used days. */
const allocate = async (conn, user, body) => {
  if (!isApprover(user)) throw forbidden('You do not have permission to set leave allowances');
  const person = await resolvePerson(conn, { user_id: body.user_id || null, employee_id: body.employee_id || null });
  if (isSelf(user, person) && !user.isAdmin) throw forbidden('You cannot change your own leave allowance');
  await assertPersonInScope(conn, user, person);
  const type = await assertLeaveType(conn, String(body.leave_type || ''));
  const year = Number(body.year);
  if (!Number.isInteger(year) || year < 2000 || year > 2100) throw bad('Invalid year');
  const read = (v, label) => {
    if (v === undefined) return undefined;
    if (v === null || v === '') return null;
    if (!(Number(v) >= 0 && Number(v) <= 366)) throw bad(`${label} must be between 0 and 366`);
    return half(v);
  };
  const total = read(body.total_days, 'Total days'), carried = read(body.carried_days, 'Carried days');
  const bal = await lockBalance(conn, person, type.value, year);
  await conn.query('UPDATE leave_balances SET total_days = ?, carried_days = ?, employee_id = COALESCE(employee_id, ?) WHERE id = ?',
    [total === undefined ? bal.total_days : total, carried === undefined ? bal.carried_days : carried, person.employee_id, bal.id]);
  if (await leftFor(conn, person, type, year) < 0) throw bad(`${person.name} has already used ${Number(bal.used_days)} day(s); the allowance cannot be lower`);
  return { id: bal.id };
};

/** A holiday was added, moved or removed: requests on these dates may need more or fewer days. */
const recountAround = async (conn, dates) => {
  const thisYear = yearOf(orgToday()), list = Array.from(new Set(dates)).filter(d => yearOf(d) >= thisYear);
  if (!list.length || settings.get().leave_counting === 'CALENDAR') return 0;
  const rows = await conn.query(
    `SELECT * FROM leave_requests WHERE status IN ('PENDING', 'APPROVED') AND COALESCE(half_day, 0) = 0 AND (${list.map(() => '(start_date <= ? AND end_date >= ?)').join(' OR ')}) FOR UPDATE`, list.flatMap(d => [d, d]));
  let changed = 0;
  for (const r of rows) {
    const person = await resolvePerson(conn, personOfRow(r)).catch(() => null);
    if (!person) continue;
    const cost = costOf(await countedDays(conn, person, ymd(r.start_date), ymd(r.end_date)), ymd(r.start_date));
    if (cost.days === Number(r.days) && cost.days_next_year === Number(r.days_next_year || 0)) continue;
    if (r.status === 'APPROVED') {
      await moveUsed(conn, person, r.leave_type, chargesOf(r), -1);
      await moveUsed(conn, person, r.leave_type, chargesOf({ ...r, ...cost }), 1);
    }
    await conn.query('UPDATE leave_requests SET days = ?, days_next_year = ? WHERE id = ?', [cost.days, cost.days_next_year, r.id]);
    changed++;
  }
  return changed;
};

// ------------------------------------------------------------------ calendar
/** Who is away in a month. Approvers see their people with the kind of leave; others only who and when, if that is switched on. */
const calendar = async (conn, user, ym) => {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(ym))) throw bad('Month must be YYYY-MM');
  const { from, to } = monthRange(ym), show = settings.get().leave_visible || 'NONE';
  const base = `SELECT l.id, l.user_id, l.employee_id, l.username, l.start_date, l.end_date, l.half_day, l.status, l.leave_type, COALESCE(e.department, u.department) AS department
     FROM leave_requests l LEFT JOIN employees e ON e.id = l.employee_id LEFT JOIN users u ON u.id = l.user_id WHERE l.start_date <= ? AND l.end_date >= ?`;
  const mine = personScope(user, 'l');
  const rows = Array.from(await conn.query(`${base} AND l.status IN ('PENDING', 'APPROVED')${mine ? ` AND ${mine.sql}` : ''} ORDER BY l.username, l.start_date`, [to, from, ...(mine ? mine.params : [])]));
  // The kind of leave is only for the person and for those who decide about it.
  const kindFor = new Set(isApprover(user) ? rows.map(r => r.id) : []);
  if (mine && show !== 'NONE') {
    const seen = new Set(rows.map(r => r.id)), deps = user.departments.length ? user.departments : [''];
    const more = await conn.query(
      `${base} AND l.status = 'APPROVED'${show === 'ALL' ? '' : ` AND COALESCE(e.department, u.department) IN (${deps.map(() => '?').join(',')})`} ORDER BY l.username, l.start_date`, [to, from, ...(show === 'ALL' ? [] : deps)]);
    rows.push(...Array.from(more).filter(r => !seen.has(r.id)));
  }
  const holidays = await loadHolidays(conn);
  return {
    month: ym, from, to, holidays: eachDay(from, to).filter(d => holidays.has(d)),
    rows: rows.map(({ user_id, employee_id, leave_type, half_day, ...r }) => ({ ...r, half_day: !!half_day, person: employee_id || user_id, self: isSelf(user, { user_id, employee_id }), leave_type: kindFor.has(r.id) || isSelf(user, { user_id, employee_id }) ? leave_type : null }))
  };
};

module.exports = { create, quote, update, decide, remove, balancesFor, balancesOfAll, allocate, recountAround, calendar, UNPAID };
