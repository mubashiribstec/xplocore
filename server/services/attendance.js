'use strict';
const settings = require('../settings');
const { nextId } = require('../ids');
const { cleanRow, insertSql } = require('../schema');
const { bad, forbidden, notFound, conflict } = require('../http');
const { can } = require('../authz/permissions');
const { isSelf, assertPersonInScope, employeeScope } = require('../authz/scope');
const { orgNow, orgToday, addDays, eachDay, naiveMinutes, monthRange } = require('../time');
const { loadShifts, shiftOf, loadHolidays, isWorkingDay, resolvePerson, lockPerson, personWhere } = require('./people');
const { notify } = require('./notify');
const { UNPAID } = require('./leave');

const STATUSES = ['PRESENT', 'LATE', 'HALF-DAY', 'ABSENT', 'ON-LEAVE'];
const NAIVE = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;

/**
 * "Now" for a check-in / check-out. Once an administrator has confirmed the
 * organisation time zone the server clock is authoritative. Until then the
 * device's wall-clock time is accepted (as before the upgrade) so times do not
 * jump by the zone offset on installs that never configured one.
 */
const stampNow = (clientTime) => {
  if (!settings.get().timezone_confirmed && NAIVE.test(String(clientTime || ''))) return String(clientTime);
  return orgNow();
};

const todOf = (naive) => Number(naive.slice(11, 13)) * 60 + Number(naive.slice(14, 16));

/** Which shift day a moment belongs to, and whether it is late for that shift. */
const classify = (now, shift) => {
  let date = now.slice(0, 10);
  let minutesIntoDay = todOf(now);
  const overnight = shift.end <= shift.start;
  // After midnight but before an overnight shift ends: it is still yesterday's shift.
  if (overnight && minutesIntoDay < shift.end) { date = addDays(date, -1); minutesIntoDay += 1440; }
  return { date, status: minutesIntoDay > shift.start + shift.grace ? 'LATE' : 'PRESENT' };
};

const checkIn = async (conn, user, body) => {
  const person = await resolvePerson(conn, { user_id: user.id });
  await lockPerson(conn, person);
  const now = stampNow(body.client_time);
  const shift = shiftOf(await loadShifts(conn), person.shift_id);
  const { date, status } = classify(now, shift);
  const w = personWhere(person);
  const existing = await conn.query(`SELECT id FROM attendance WHERE ${w.sql} AND date = ?`, [...w.params, date]);
  if (existing.length) throw conflict('You have already checked in for this day');
  const id = await nextId(conn, 'attendance');
  const row = cleanRow('attendance', {
    id, user_id: person.user_id, employee_id: person.employee_id, username: person.name,
    date, check_in: now, status, location: String(body.location || 'Office').slice(0, 100), logged_by: user.id
  });
  const q = insertSql('attendance', row);
  await conn.query(q.sql, q.params);
  return { id, date, check_in: now, status };
};

const checkOut = async (conn, user, body) => {
  const person = await resolvePerson(conn, { user_id: user.id });
  const now = stampNow(body.client_time);
  const w = personWhere(person);
  // Only a session from today or last night can be closed by its owner; older
  // ones are "missing check-out" and need a manager to correct them.
  const open = await conn.query(
    `SELECT id, check_in FROM attendance WHERE ${w.sql} AND check_out IS NULL AND check_in IS NOT NULL AND date >= ?
      ORDER BY date DESC LIMIT 1 FOR UPDATE`, [...w.params, addDays(now.slice(0, 10), -1)]
  );
  if (!open.length) throw bad('There is no open check-in to close');
  const worked = naiveMinutes(now) - naiveMinutes(open[0].check_in);
  if (worked < 0) throw bad('Check-out cannot be earlier than check-in');
  const minHours = Number(settings.get().min_checkout_hours || 0);
  if (worked < minHours * 60) throw bad(`You can check out after at least ${minHours} hour(s) of work`);
  await conn.query('UPDATE attendance SET check_out = ? WHERE id = ?', [now, open[0].id]);
  return { id: open[0].id, check_out: now, minutes: Math.round(worked) };
};

/** Shared validation for manual entries made by someone with hr.attendance.manage. */
const prepareManual = async (conn, user, data, currentRow) => {
  const person = await resolvePerson(conn, {
    user_id: data.user_id ?? currentRow?.user_id ?? null,
    employee_id: data.employee_id ?? currentRow?.employee_id ?? null
  });
  await assertPersonInScope(conn, user, person);
  if (isSelf(user, person) && !user.isAdmin) throw forbidden('You cannot record or change your own attendance. Ask another manager.');
  await lockPerson(conn, person);
  const date = String(data.date ?? currentRow?.date ?? '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw bad('Date is required');
  // One day of slack while the organisation time zone is still unconfirmed.
  if (date > addDays(orgToday(), settings.get().timezone_confirmed ? 0 : 1)) throw bad('Attendance cannot be recorded for a future date');
  const status = data.status ?? currentRow?.status ?? 'PRESENT';
  if (!STATUSES.includes(status)) throw bad(`Status must be one of ${STATUSES.join(', ')}`);
  const check_in = data.check_in !== undefined ? data.check_in : currentRow?.check_in;
  const check_out = data.check_out !== undefined ? data.check_out : currentRow?.check_out;
  if (check_in && check_out && naiveMinutes(String(check_out).replace('T', ' ')) < naiveMinutes(String(check_in).replace('T', ' '))) {
    throw bad('Check-out cannot be earlier than check-in');
  }
  const w = personWhere(person);
  const clash = await conn.query(`SELECT id FROM attendance WHERE ${w.sql} AND date = ? AND id <> ? LIMIT 1`, [...w.params, date, currentRow?.id || '']);
  if (clash.length) throw conflict(`${person.name} already has an attendance record for ${date}`);
  return {
    ...data, user_id: person.user_id, employee_id: person.employee_id, username: person.name,
    date, status, logged_by: user.id
  };
};

// ---------------------------------------------------------------- delete requests
const requestDelete = async (conn, user, body) => {
  const att = (await conn.query('SELECT id, user_id, employee_id, date FROM attendance WHERE id = ?', [body.attendance_id]))[0];
  if (!att) throw notFound('Attendance record not found');
  if (!isSelf(user, att)) throw forbidden('You can only request removal of your own attendance');
  const reason = String(body.reason || '').trim();
  if (reason.length < 3) throw bad('Please give a reason');
  const dupe = await conn.query("SELECT 1 FROM attendance_delete_requests WHERE attendance_id = ? AND status = 'PENDING'", [att.id]);
  if (dupe.length) throw conflict('A removal request for this record is already pending');
  const id = await nextId(conn, 'attendance_delete_requests');
  await conn.query(
    "INSERT INTO attendance_delete_requests (id, attendance_id, requested_by, user_id, reason, status, timestamp) VALUES (?, ?, ?, ?, ?, 'PENDING', UTC_TIMESTAMP())",
    [id, att.id, user.full_name, user.id, reason.slice(0, 1000)]
  );
  return { id };
};

const decideDelete = async (conn, user, id, status) => {
  if (!['APPROVED', 'REJECTED'].includes(status)) throw bad('Status must be APPROVED or REJECTED');
  if (!can(user, 'hr.attendance.manage')) throw forbidden();
  const r = (await conn.query('SELECT * FROM attendance_delete_requests WHERE id = ? FOR UPDATE', [id]))[0];
  if (!r) throw notFound('Request not found');
  if (r.status !== 'PENDING') return { id, status: r.status, unchanged: true };
  if (r.user_id === user.id && !user.isAdmin) throw forbidden('You cannot decide your own request');
  const att = (await conn.query('SELECT user_id, employee_id, date FROM attendance WHERE id = ?', [r.attendance_id]))[0];
  if (att) await assertPersonInScope(conn, user, att);
  if (status === 'APPROVED' && att) await conn.query('DELETE FROM attendance WHERE id = ?', [r.attendance_id]);
  await conn.query('UPDATE attendance_delete_requests SET status = ?, decided_by = ? WHERE id = ?', [status, user.id, id]);
  if (r.user_id && r.user_id !== user.id) {
    await notify(conn, r.user_id, {
      sender: user.full_name, type: 'ATTENDANCE',
      message: `Your request to remove the attendance record${att ? ` for ${String(att.date).slice(0, 10)}` : ''} was ${status.toLowerCase()}.`
    });
  }
  return { id, status };
};

// ---------------------------------------------------------------- monthly summary
/**
 * Per-person attendance figures for a period: working days so far, present /
 * late / half-day / leave / absent, hours, and the unpaid-day count payroll uses.
 * Absences respect joining and leaving dates, the person's shift days, holidays
 * and approved leave; today only counts once there is a record for it.
 */
const summaryFor = async (conn, from, to, { scopeUser = null, employeeIds = null, department = null } = {}) => {
  const today = orgToday();
  const where = ['1=1'], params = [];
  const sc = scopeUser ? employeeScope(scopeUser, 'e') : null;
  if (sc) { where.push(sc.sql); params.push(...sc.params); }
  if (department) { where.push('e.department = ?'); params.push(department); }
  if (employeeIds) { where.push(`e.id IN (${employeeIds.map(() => '?').join(',') || "''"})`); params.push(...employeeIds); }
  const people = await conn.query(
    `SELECT e.id AS employee_id, e.user_id, e.name, e.department, e.joining_date, e.leaving_date, e.is_active, COALESCE(u.shift_id, e.shift_id) AS shift_id
       FROM employees e LEFT JOIN users u ON u.id = e.user_id WHERE ${where.join(' AND ')} ORDER BY e.name`, params
  );
  const shifts = await loadShifts(conn);
  const holidays = await loadHolidays(conn);
  const att = await conn.query('SELECT user_id, employee_id, date, status, check_in, check_out FROM attendance WHERE date BETWEEN ? AND ?', [from, to]);
  const leaves = await conn.query(
    "SELECT user_id, employee_id, start_date, end_date, leave_type, half_day FROM leave_requests WHERE status = 'APPROVED' AND start_date <= ? AND end_date >= ?", [to, from]
  );
  const key = (r) => [r.employee_id && `e:${r.employee_id}`, r.user_id && `u:${r.user_id}`].filter(Boolean);
  const attBy = new Map(), leaveBy = new Map();
  for (const r of att) for (const k of key(r)) (attBy.get(k) || attBy.set(k, new Map()).get(k)).set(String(r.date).slice(0, 10), r);
  for (const r of leaves) for (const k of key(r)) (leaveBy.get(k) || leaveBy.set(k, []).get(k)).push(r);

  const startOf = await attendanceStart(conn);
  const days = eachDay(from, to);
  return people.map(p => {
    const shift = shiftOf(shifts, p.shift_id);
    const records = new Map([...(attBy.get(`u:${p.user_id}`) || []), ...(attBy.get(`e:${p.employee_id}`) || [])]);
    const myLeaves = [...(leaveBy.get(`e:${p.employee_id}`) || []), ...(p.user_id ? (leaveBy.get(`u:${p.user_id}`) || []) : [])];
    const joined = p.joining_date ? String(p.joining_date).slice(0, 10) : null;
    const left = p.leaving_date ? String(p.leaving_date).slice(0, 10) : null;
    // employed_days = working days of the month between joining and leaving, past or future.
    const s = { employed_days: 0, records: 0, hours: 0, working_days: 0, month_working_days: 0, present: 0, late: 0, half_day: 0, on_leave: 0, unpaid_leave: 0, absent: 0 };
    let unpaid = 0;
    const since = startOf(p);
    // Nothing was recorded. Before attendance was kept for this person that means nothing.
    const missed = (d) => d < today && !!joined && !!since && d >= since;
    // One code per day for the calendar grid:
    // P present, L late, D half-day, V paid leave, U unpaid leave, A absent, H holiday, O day off, '' nothing yet.
    const codes = {};
    for (const d of days) {
      const n = d;
      const working = isWorkingDay(d, shift, holidays);
      if (working) s.month_working_days++;
      const employed = !(joined && d < joined) && !(left && d > left);
      if (working && employed) s.employed_days++;
      const rec = records.get(d);
      const status = rec?.status;
      if (rec) {
        s.records++;
        if (rec.check_in && rec.check_out) s.hours += Math.max(0, naiveMinutes(rec.check_out) - naiveMinutes(rec.check_in)) / 60;
      }
      const offCode = holidays.has(d) ? 'H' : (working ? '' : 'O');
      if (!employed || d > today) { codes[n] = offCode; continue; }
      if (status === 'PRESENT' || status === 'LATE') {
        s.present++; if (status === 'LATE') s.late++; if (working) s.working_days++;
        codes[n] = status === 'LATE' ? 'L' : 'P';
        continue;
      }
      if (!working && !status) { codes[n] = offCode; continue; }
      s.working_days++;
      const leave = myLeaves.find(l => String(l.start_date).slice(0, 10) <= d && String(l.end_date).slice(0, 10) >= d);
      const freeLeave = leave && leave.leave_type !== UNPAID;
      if (status === 'HALF-DAY') { s.half_day++; if (!freeLeave) unpaid += 0.5; codes[n] = 'D'; continue; }
      if (!status && leave?.half_day) {               // half a day off; the other half was not recorded
        if (freeLeave) s.on_leave += 0.5; else { s.unpaid_leave += 0.5; unpaid += 0.5; }
        if (missed(d)) { s.absent += 0.5; unpaid += 0.5; }
        codes[n] = 'D';
        continue;
      }
      if (status === 'ON-LEAVE' || (!status && leave)) {
        if (leave && leave.leave_type === UNPAID) { s.unpaid_leave++; unpaid++; codes[n] = 'U'; } else { s.on_leave++; codes[n] = 'V'; }
        continue;
      }
      // Without a joining date we cannot know the person was employed that day,
      // so only an explicit ABSENT record counts.
      if (status === 'ABSENT' || (!status && missed(d))) { s.absent++; unpaid++; codes[n] = 'A'; }
      else { s.working_days--; codes[n] = ''; }      // nothing recorded yet, or we cannot know
    }
    return {
      employee_id: p.employee_id, user_id: p.user_id, name: p.name, department: p.department, is_active: !!p.is_active,
      ...s, hours: Math.round(s.hours * 10) / 10, unpaid_days: unpaid, days: codes
    };
  });
};

/** The same for one month (YYYY-MM), with the day codes keyed by day number for the calendar. */
const monthlySummary = async (conn, ym, opts) => {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(ym))) throw bad('Month must be YYYY-MM');
  const { from, to } = monthRange(ym);
  return (await summaryFor(conn, from, to, opts)).map(r => ({
    ...r, days: Object.fromEntries(Object.entries(r.days).map(([d, code]) => [Number(d.slice(8)), code]))
  }));
};

/**
 * First day that counts for a person's absences: the date set by the administrator,
 * else the first day anything was recorded for that person. So starting with the
 * system in the middle of a month, or team by team, never creates absences.
 */
const attendanceStart = async (conn) => {
  const set = settings.get().attendance_start_date;
  if (set) return () => String(set).slice(0, 10);
  const first = new Map();
  for (const r of await conn.query('SELECT user_id, employee_id, MIN(date) AS d FROM attendance GROUP BY user_id, employee_id')) {
    for (const k of [r.employee_id && `e:${r.employee_id}`, r.user_id && `u:${r.user_id}`]) {
      if (k && (!first.has(k) || String(r.d) < first.get(k))) first.set(k, String(r.d).slice(0, 10));
    }
  }
  return (p) => [first.get(`e:${p.employee_id}`), first.get(`u:${p.user_id}`)].filter(Boolean).sort()[0] || null;
};

/** Everyone the caller manages, with what is known about one day. */
const daySheet = async (conn, user, date) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date))) throw bad('Date is required');
  const sc = employeeScope(user, 'e');
  const people = await conn.query(
    `SELECT e.id AS employee_id, e.user_id, e.name, e.department, COALESCE(u.shift_id, e.shift_id) AS shift_id
       FROM employees e LEFT JOIN users u ON u.id = e.user_id
      WHERE (e.joining_date IS NULL OR e.joining_date <= ?) AND (e.is_active = TRUE OR e.leaving_date >= ?) AND (e.leaving_date IS NULL OR e.leaving_date >= ?)
        ${sc ? `AND ${sc.sql}` : ''} ORDER BY e.department, e.name`, [date, date, date, ...(sc ? sc.params : [])]
  );
  const mine = (rows, p) => rows.find(r => (r.employee_id && r.employee_id === p.employee_id) || (r.user_id && r.user_id === p.user_id)) || null;
  const att = await conn.query('SELECT id, user_id, employee_id, status, check_in, check_out, note FROM attendance WHERE date = ?', [date]);
  const leaves = await conn.query("SELECT user_id, employee_id, leave_type, half_day FROM leave_requests WHERE status = 'APPROVED' AND start_date <= ? AND end_date >= ?", [date, date]);
  const shifts = await loadShifts(conn), holidays = await loadHolidays(conn);
  const clock = (m) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  return {
    date, today: orgToday(), holiday: holidays.has(date),
    rows: people.map(p => {
      const shift = shiftOf(shifts, p.shift_id), r = mine(att, p), l = mine(leaves, p);
      return {
        employee_id: p.employee_id, name: p.name, department: p.department, has_login: !!p.user_id,
        self: isSelf(user, p) && !user.isAdmin, working: isWorkingDay(date, shift, holidays), shift_start: clock(shift.start), shift_end: clock(shift.end),
        leave: l && { type: l.leave_type, half_day: !!l.half_day },
        record: r && { id: r.id, status: r.status, check_in: r.check_in && String(r.check_in).slice(11, 16), check_out: r.check_out && String(r.check_out).slice(11, 16), note: r.note }
      };
    })
  };
};

/** Deleting an entry follows the same rules as changing it. */
const assertMayDelete = async (conn, user, row) => {
  await assertPersonInScope(conn, user, row);
  if (isSelf(user, row) && !user.isAdmin) throw forbidden('You cannot delete your own attendance. Ask another manager.');
};

module.exports = { STATUSES, assertMayDelete, daySheet, summaryFor, checkIn, checkOut, prepareManual, requestDelete, decideDelete, monthlySummary, classify };
