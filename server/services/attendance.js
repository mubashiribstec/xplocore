'use strict';
const { BlockList, isIP } = require('net');
const settings = require('../settings');
const { nextId } = require('../ids');
const { cleanRow, insertSql, rowsOut } = require('../schema');
const { bad, forbidden, notFound, conflict } = require('../http');
const { can } = require('../authz/permissions');
const { isSelf, assertPersonInScope } = require('../authz/scope');
const { orgNow, orgToday, addDays, naiveMinutes } = require('../time');
const { loadShifts, shiftOf, loadHolidays, isWorkingDay, resolvePerson, lockPerson, personWhere } = require('./people');
const { notify, notifyAll, decidersFor } = require('./notify');
const { minutesWorked } = require('./timesheet');

/** Checking in and out, entries made by managers, and corrections staff ask for. */
const STATUSES = ['PRESENT', 'LATE', 'HALF-DAY', 'ABSENT', 'ON-LEAVE'];
const NAIVE = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/, YMD = /^\d{4}-\d{2}-\d{2}$/;
const longDate = (d) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${String(d).slice(0, 10)}T00:00:00Z`));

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

/** When the shift of an entry ended, and until when the person can still check out (in minutes, see naiveMinutes). */
const closing = (r, shift) => {
  const date = String(r.date).slice(0, 10), day = shift.end <= shift.start ? addDays(date, 1) : date;
  const end = `${day} ${String(Math.floor(shift.end / 60)).padStart(2, '0')}:${String(shift.end % 60).padStart(2, '0')}:00`;
  return { end, until: Math.max(naiveMinutes(end) + 360, naiveMinutes(r.check_in) + 960) };
};

/** Days already counted in a payslip stay as they are until that payslip is undone. */
const assertNotPaid = async (conn, person, date) => {
  if (settings.get().lock_paid_months === false || !person.employee_id) return;
  const slip = (await conn.query(
    'SELECT month_year FROM salary_history WHERE employee_id = ? AND month = ? AND ? <= COALESCE(counted_to, payment_date)', [person.employee_id, date.slice(0, 7), date]))[0];
  if (slip) throw conflict(`${person.name} was already paid for ${slip.month_year}. Undo that payslip first, then change the attendance.`);
};

/** "Half a day when fewer worked than …", unless it is a day off or half of it was taken as leave. */
const isHalfDay = async (conn, person, shift, date, minutes) => {
  const limit = Number(settings.get().half_day_hours || 0) * 60;
  if (!limit || minutes >= limit || !isWorkingDay(date, shift, await loadHolidays(conn))) return false;
  const w = personWhere(person);
  return !(await conn.query(`SELECT 1 FROM leave_requests WHERE ${w.sql} AND status = 'APPROVED' AND half_day = 1 AND start_date = ?`, [...w.params, date])).length;
};

const onNetwork = (ip, list) => {
  const from = String(ip || '').replace(/^::ffff:/i, ''), allowed = new BlockList();
  for (const entry of String(list).split(/[\s,;]+/).filter(Boolean)) {
    const [address, bits] = entry.split('/'), family = isIP(address) === 6 ? 'ipv6' : 'ipv4';
    try { if (bits) allowed.addSubnet(address, Number(bits), family); else allowed.addAddress(address, family); } catch (_) { /* a mistyped line allows nothing */ }
  }
  return !!isIP(from) && allowed.check(from, isIP(from) === 6 ? 'ipv6' : 'ipv4');
};

const checkIn = async (conn, user, body, ip) => {
  const s = settings.get();
  if (s.self_checkin === false) throw forbidden('Attendance is recorded by your manager');
  const person = await resolvePerson(conn, { user_id: user.id });
  const remote = !!(await conn.query('SELECT remote_checkin FROM users WHERE id = ?', [user.id]))[0]?.remote_checkin;
  if (s.checkin_networks && !remote && !onNetwork(ip, s.checkin_networks)) throw forbidden('You can only check in from the office network. If you work from elsewhere, ask HR to allow it for you.');
  await lockPerson(conn, person);
  const now = stampNow(body.client_time);
  const shift = shiftOf(await loadShifts(conn), person.shift_id);
  const { date, status } = classify(now, shift);
  const w = personWhere(person);
  const existing = await conn.query(`SELECT id FROM attendance WHERE ${w.sql} AND date = ?`, [...w.params, date]);
  if (existing.length) throw conflict('You have already checked in for this day');
  const id = await nextId(conn, 'attendance');
  // On a day off nobody can be late.
  const working = isWorkingDay(date, shift, await loadHolidays(conn));
  const row = cleanRow('attendance', {
    id, user_id: person.user_id, employee_id: person.employee_id, username: person.name,
    date, check_in: now, status: working ? status : 'PRESENT', location: String(body.location || 'Office').slice(0, 100), logged_by: user.id
  });
  const q = insertSql('attendance', row);
  await conn.query(q.sql, q.params);
  // Someone who comes in although a day off was approved: the managers decide what happens to the leave.
  const leave = (await conn.query(`SELECT id FROM leave_requests WHERE ${w.sql} AND status = 'APPROVED' AND COALESCE(half_day, 0) = 0 AND start_date <= ? AND end_date >= ?`, [...w.params, date, date]))[0];
  if (leave) {
    await notifyAll(conn, await decidersFor(conn, 'hr.leaves.approve', person, user.id), {
      sender: user.full_name, type: 'LEAVE', event: 'attendance', link: 'leaves', message: `${person.name} checked in on ${longDate(date)} although leave is approved for that day. Change or cancel the leave if it should not count.`
    });
  }
  return { id, date, check_in: now, status: row.status, on_leave: !!leave };
};

const checkOut = async (conn, user, body) => {
  const person = await resolvePerson(conn, { user_id: user.id });
  const now = stampNow(body.client_time);
  const w = personWhere(person);
  // Only a session from today or last night can be closed by its owner; older
  // ones are "missing check-out" and need a correction.
  const open = (await conn.query(
    `SELECT id, date, status, check_in FROM attendance WHERE ${w.sql} AND check_out IS NULL AND check_in IS NOT NULL AND date >= ?
      ORDER BY date DESC LIMIT 1 FOR UPDATE`, [...w.params, addDays(now.slice(0, 10), -1)]
  ))[0];
  if (!open) throw bad('There is no open check-in to close');
  const shift = shiftOf(await loadShifts(conn), person.shift_id);
  if (naiveMinutes(now) > closing(open, shift).until) throw bad(`You did not check out on ${longDate(open.date)}. Ask for a correction of that day under Attendance, and check in for today.`);
  const gross = naiveMinutes(now) - naiveMinutes(open.check_in);
  if (gross < 0) throw bad('Check-out cannot be earlier than check-in');
  const minHours = Number(settings.get().min_checkout_hours || 0);
  if (gross < minHours * 60) throw bad(`You can check out after at least ${minHours} hour(s) of work`);
  const minutes = minutesWorked({ check_in: open.check_in, check_out: now });
  const half = ['PRESENT', 'LATE'].includes(open.status) && await isHalfDay(conn, person, shift, String(open.date).slice(0, 10), minutes);
  await conn.query(`UPDATE attendance SET check_out = ?${half ? ", status = 'HALF-DAY'" : ''} WHERE id = ?`, [now, open.id]);
  return { id: open.id, check_out: now, minutes: Math.round(minutes), half_day: half };
};

/** The person's own clock: the entry they can close, today's entry, and one they forgot to close. */
const ownDay = async (conn, person) => {
  const today = orgToday(), w = personWhere(person), shift = shiftOf(await loadShifts(conn), person.shift_id), now = naiveMinutes(orgNow());
  const rows = rowsOut('attendance', await conn.query(`SELECT * FROM attendance WHERE ${w.sql} AND date >= ? ORDER BY date DESC`, [...w.params, addDays(today, -14)]));
  const unfinished = rows.filter(r => r.check_in && !r.check_out), open = unfinished.find(r => now <= closing(r, shift).until) || null;
  const asked = new Set((await conn.query("SELECT date FROM attendance_delete_requests WHERE user_id = ? AND status = 'PENDING'", [person.user_id])).map(r => String(r.date).slice(0, 10)));
  return { open, today: rows.find(r => r.date === today) || null, forgotten: unfinished.find(r => r !== open && !asked.has(r.date)) || null };
};

/** Times of one entry: check-in on the day itself or the night after, check-out later and within a day. */
const checkTimes = (date, check_in, check_out) => {
  const at = (v) => String(v).replace('T', ' ');
  if (check_in && ![date, addDays(date, 1)].includes(at(check_in).slice(0, 10))) throw bad('The check-in does not belong to this date');
  if (check_out && !check_in) throw bad('Enter the check-in as well');
  if (!check_in || !check_out) return;
  const minutes = naiveMinutes(at(check_out)) - naiveMinutes(at(check_in));
  if (minutes < 0) throw bad('Check-out cannot be earlier than check-in');
  if (minutes > 1440) throw bad('Check-out is more than a day after check-in');
};
const assertPast = (date) => {
  if (!YMD.test(date)) throw bad('Date is required');
  // One day of slack while the organisation time zone is still unconfirmed.
  if (date > addDays(orgToday(), settings.get().timezone_confirmed ? 0 : 1)) throw bad('Attendance cannot be recorded for a future date');
};
const assertEmployed = (person, date) => {
  if (person.joining_date && date < person.joining_date) throw bad(`${person.name} joined on ${longDate(person.joining_date)}. Correct the joining date first if that is wrong.`);
  if (person.leaving_date && date > person.leaving_date) throw bad(`${person.name} left on ${longDate(person.leaving_date)}`);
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
  assertPast(date);
  assertEmployed(person, date);
  const status = data.status ?? currentRow?.status ?? 'PRESENT';
  if (!STATUSES.includes(status)) throw bad(`Status must be one of ${STATUSES.join(', ')}`);
  checkTimes(date, data.check_in !== undefined ? data.check_in : currentRow?.check_in, data.check_out !== undefined ? data.check_out : currentRow?.check_out);
  const w = personWhere(person);
  const clash = await conn.query(`SELECT id FROM attendance WHERE ${w.sql} AND date = ? AND id <> ? LIMIT 1`, [...w.params, date, currentRow?.id || '']);
  if (clash.length) throw conflict(`${person.name} already has an attendance record for ${date}`);
  await assertNotPaid(conn, person, date);
  if (currentRow && String(currentRow.date).slice(0, 10) !== date) await assertNotPaid(conn, person, String(currentRow.date).slice(0, 10));
  return {
    ...data, user_id: person.user_id, employee_id: person.employee_id, username: person.name,
    date, status, logged_by: user.id
  };
};

/** Deleting an entry follows the same rules as changing it. */
const assertMayDelete = async (conn, user, row) => {
  await assertPersonInScope(conn, user, row);
  if (isSelf(user, row) && !user.isAdmin) throw forbidden('You cannot delete your own attendance. Ask another manager.');
  await assertNotPaid(conn, { employee_id: row.employee_id, name: row.username }, String(row.date).slice(0, 10));
};

// ------------------------------------------------------------------ corrections staff ask for
const KINDS = { REMOVE: 'remove', CHANGE: 'correct', ADD: 'add' };
const clock = (v) => (v ? String(v).slice(11, 16) : '—');

/** Ask for an own entry to be corrected, added or removed. A manager decides. */
const requestChange = async (conn, user, body) => {
  const kind = String(body.kind || 'REMOVE').toUpperCase();
  if (!KINDS[kind]) throw bad('Choose what should happen');
  const person = await resolvePerson(conn, { user_id: user.id });
  let date, att = null;
  if (kind === 'ADD') { date = String(body.date || '').slice(0, 10); assertPast(date); assertEmployed(person, date); }
  else {
    att = (await conn.query('SELECT id, user_id, employee_id, date FROM attendance WHERE id = ?', [body.attendance_id]))[0];
    if (!att) throw notFound('Attendance record not found');
    if (!isSelf(user, att)) throw forbidden('You can only ask for changes to your own attendance');
    date = String(att.date).slice(0, 10);
  }
  const reason = String(body.reason || '').trim();
  if (reason.length < 3) throw bad('Please give a reason');
  const limit = Number(settings.get().correction_days ?? 31);
  if (limit === 0) throw forbidden('Corrections are made by your manager');
  if (date < addDays(orgToday(), -limit)) throw bad(`Corrections are possible for the last ${limit} days only. Please talk to your manager.`);
  await lockPerson(conn, person);
  await assertNotPaid(conn, person, date);
  const w = personWhere(person);
  let times = { check_in: null, check_out: null };
  if (kind !== 'REMOVE') {
    times = cleanRow('attendance_delete_requests', { check_in: body.check_in || null, check_out: body.check_out || null });
    if (!times.check_in) throw bad('Enter when you started');
    checkTimes(date, times.check_in, times.check_out);
    if (kind === 'ADD' && (await conn.query(`SELECT 1 FROM attendance WHERE ${w.sql} AND date = ?`, [...w.params, date])).length) throw conflict('There is already an entry for that day. Ask to correct it instead.');
  }
  if ((await conn.query("SELECT 1 FROM attendance_delete_requests WHERE user_id = ? AND date = ? AND status = 'PENDING'", [user.id, date])).length) throw conflict('You have already asked for a change of this day');
  const id = await nextId(conn, 'attendance_delete_requests');
  const q = insertSql('attendance_delete_requests', cleanRow('attendance_delete_requests', {
    id, kind, attendance_id: att?.id || null, requested_by: user.full_name, user_id: user.id, employee_id: person.employee_id, date, ...times, reason: reason.slice(0, 1000), status: 'PENDING'
  }));
  await conn.query(q.sql, q.params);
  await notifyAll(conn, await decidersFor(conn, 'hr.attendance.manage', person, user.id), {
    sender: user.full_name, type: 'ATTENDANCE', event: 'attendance', link: 'attendance',
    message: `${user.full_name} asks to ${KINDS[kind]} the attendance of ${longDate(date)}${kind === 'REMOVE' ? '' : ` (${clock(times.check_in)} to ${clock(times.check_out)})`}. Reason: ${reason.slice(0, 200)}`
  });
  return { id };
};

const decideChange = async (conn, user, id, status, note) => {
  if (!['APPROVED', 'REJECTED'].includes(status)) throw bad('Status must be APPROVED or REJECTED');
  if (!can(user, 'hr.attendance.manage')) throw forbidden();
  const r = (await conn.query('SELECT * FROM attendance_delete_requests WHERE id = ? FOR UPDATE', [id]))[0];
  if (!r) throw notFound('Request not found');
  if (r.status !== 'PENDING') return { id, status: r.status, unchanged: true };
  if (r.user_id === user.id && !user.isAdmin) throw forbidden('You cannot decide your own request');
  const att = r.attendance_id ? (await conn.query('SELECT * FROM attendance WHERE id = ?', [r.attendance_id]))[0] : null;
  const person = await resolvePerson(conn, { user_id: r.user_id || att?.user_id || null, employee_id: r.employee_id || att?.employee_id || null });
  await assertPersonInScope(conn, user, person);
  const date = String(r.date || att?.date || '').slice(0, 10), kind = r.kind || 'REMOVE';
  if (status === 'APPROVED') {
    await lockPerson(conn, person);
    if (date) await assertNotPaid(conn, person, date);
    if (kind === 'REMOVE') { if (att) await conn.query('DELETE FROM attendance WHERE id = ?', [att.id]); }
    else {
      const shift = shiftOf(await loadShifts(conn), person.shift_id);
      const working = isWorkingDay(date, shift, await loadHolidays(conn));
      const half = r.check_out && await isHalfDay(conn, person, shift, date, minutesWorked(r));
      const late = working && classify(String(r.check_in), shift).status === 'LATE';
      const row = { check_in: r.check_in, check_out: r.check_out, status: half ? 'HALF-DAY' : late ? 'LATE' : 'PRESENT', logged_by: user.id, note: 'Corrected on request' };
      const w = personWhere(person);
      const cur = att || (await conn.query(`SELECT id FROM attendance WHERE ${w.sql} AND date = ?`, [...w.params, date]))[0];
      if (cur) await conn.query('UPDATE attendance SET check_in = ?, check_out = ?, status = ?, logged_by = ?, note = ? WHERE id = ?', [...Object.values(row), cur.id]);
      else {
        const q = insertSql('attendance', { id: await nextId(conn, 'attendance'), user_id: person.user_id, employee_id: person.employee_id, username: person.name, date, location: 'Office', ...row });
        await conn.query(q.sql, q.params);
      }
    }
  }
  const why = String(note || '').trim().slice(0, 255) || null;
  await conn.query('UPDATE attendance_delete_requests SET status = ?, decided_by = ?, decided_at = UTC_TIMESTAMP(), decision_note = ? WHERE id = ?', [status, user.id, why, id]);
  if (r.user_id && r.user_id !== user.id) {
    await notify(conn, r.user_id, {
      sender: user.full_name, type: 'ATTENDANCE', event: 'attendance', link: 'attendance',
      message: `Your request to ${KINDS[kind]} the attendance${date ? ` of ${longDate(date)}` : ''} was ${status.toLowerCase()}.${why ? ` ${why}` : ''}`
    });
  }
  return { id, status };
};

// ------------------------------------------------------------------ forgotten check-outs (daily job)
/** Entries nobody can close any more: close them at the end of the shift, or remind the person once. */
const closeForgotten = async (conn, remindOnce) => {
  const now = orgNow(), close = settings.get().forgotten_checkout === 'SHIFT_END', shifts = await loadShifts(conn);
  const open = await conn.query(
    `SELECT a.id, a.user_id, a.date, a.check_in, COALESCE(u.shift_id, e.shift_id) AS shift_id FROM attendance a
       LEFT JOIN users u ON u.id = a.user_id LEFT JOIN employees e ON e.id = a.employee_id
      WHERE a.check_out IS NULL AND a.check_in IS NOT NULL AND a.date >= ?`, [addDays(now.slice(0, 10), -14)]);
  let closed = 0;
  for (const r of open) {
    const { end, until } = closing(r, shiftOf(shifts, r.shift_id)), date = String(r.date).slice(0, 10);
    if (naiveMinutes(now) <= until) continue;
    const mayClose = close && String(r.check_in) < end;
    if (mayClose) {
      await conn.query("UPDATE attendance SET check_out = ?, note = 'Check-out was forgotten; closed at the end of the shift' WHERE id = ? AND check_out IS NULL", [end, r.id]);
      closed++;
    }
    if (r.user_id && await remindOnce(conn, `out:${r.id}`)) {
      await notify(conn, r.user_id, {
        type: 'ATTENDANCE', event: 'attendance', link: 'attendance',
        message: `You did not check out on ${longDate(date)}.${mayClose ? ` The entry was closed at ${end.slice(11, 16)}.` : ''} If the time is not right, ask for a correction under Attendance.`
      });
    }
  }
  return closed;
};

module.exports = { STATUSES, classify, checkIn, checkOut, ownDay, prepareManual, assertMayDelete, assertNotPaid, requestChange, decideChange, closeForgotten, longDate, onNetwork };
