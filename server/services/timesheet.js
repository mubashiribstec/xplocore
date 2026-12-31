'use strict';
const settings = require('../settings');
const { bad } = require('../http');
const { employeeScope, isSelf } = require('../authz/scope');
const { orgToday, eachDay, dayOfWeek, naiveMinutes, monthRange } = require('../time');
const { UNPAID, loadShifts, shiftOf, loadHolidays, isWorkingDay } = require('./people');

/** What the attendance entries of a period add up to: days, hours, overtime, absences. Only reads. */
const YMD = /^\d{4}-\d{2}-\d{2}$/, YM = /^\d{4}-(0[1-9]|1[0-2])$/;
const ymd = (v) => (v ? String(v).slice(0, 10) : null);

// ------------------------------------------------------------------ hours
const BREAK_AFTER = 5 * 60;       // shorter days have no unpaid break
const lessBreak = (minutes) => (minutes > BREAK_AFTER ? minutes - Number(settings.get().break_minutes || 0) : minutes);
/** Minutes worked according to one entry, without the unpaid break. */
const minutesWorked = (r) => (r?.check_in && r.check_out ? Math.max(0, lessBreak(naiveMinutes(r.check_out) - naiveMinutes(r.check_in))) : 0);
/** Minutes a shift asks for, without the unpaid break. */
const plannedMinutes = (shift) => lessBreak((shift.end - shift.start + 1440) % 1440 || 1440);

/** Rows of a table grouped per person, under the staff record and the account id. */
const byPerson = (rows) => {
  const map = new Map();
  for (const r of rows) for (const k of [r.employee_id && `e:${r.employee_id}`, r.user_id && `u:${r.user_id}`]) if (k) (map.get(k) || map.set(k, []).get(k)).push(r);
  return (p) => Array.from(new Set([...(map.get(`u:${p.user_id}`) || []), ...(map.get(`e:${p.employee_id}`) || [])]));
};
/** Limits a query to these people. With very many it is quicker to read everything. */
const ofPeople = (people) => {
  if (people.length > 500) return { sql: '', params: [] };
  const emps = people.map(p => p.employee_id).filter(Boolean), users = people.map(p => p.user_id).filter(Boolean);
  const marks = (list) => list.map(() => '?').join(',') || 'NULL';
  return { sql: ` AND (employee_id IN (${marks(emps)}) OR user_id IN (${marks(users)}))`, params: [...emps, ...users] };
};

/**
 * First day that counts for a person's absences: the date set by the administrator,
 * else the first day anything was recorded for that person. So starting with the
 * system in the middle of a month, or team by team, never creates absences.
 */
const attendanceStart = async (conn, people) => {
  const set = ymd(settings.get().attendance_start_date);
  if (set) return () => set;
  // One query per id: each is answered from its index alone, however many years there are.
  const read = async (column) => {
    const ids = people.map(p => p[column]).filter(Boolean);
    if (!ids.length) return new Map();
    const only = ids.length > 500 ? 'IS NOT NULL' : `IN (${ids.map(() => '?').join(',')})`;
    return new Map((await conn.query(`SELECT ${column} AS id, MIN(date) AS d FROM attendance WHERE ${column} ${only} GROUP BY ${column}`, ids.length > 500 ? [] : ids)).map(r => [r.id, ymd(r.d)]));
  };
  const users = await read('user_id'), staff = await read('employee_id');
  return (p) => [users.get(p.user_id), staff.get(p.employee_id)].filter(Boolean).sort()[0] || null;
};

// ------------------------------------------------------------------ summary
/**
 * Per-person attendance figures for a period: working days so far, present /
 * late / half-day / leave / absent, hours, overtime, and the unpaid-day count
 * payroll uses. Absences respect joining and leaving dates, the person's shift
 * days, holidays and approved leave; today only counts once there is a record.
 */
const summaryFor = async (conn, from, to, { scopeUser = null, employeeIds = null, department = null } = {}) => {
  const today = orgToday(), s0 = settings.get();
  const where = ['1=1'], params = [];
  const sc = scopeUser ? employeeScope(scopeUser, 'e') : null;
  if (sc) { where.push(sc.sql); params.push(...sc.params); }
  if (department) { where.push('e.department = ?'); params.push(department); }
  if (employeeIds) { where.push(`e.id IN (${employeeIds.map(() => '?').join(',') || "''"})`); params.push(...employeeIds); }
  const people = await conn.query(
    `SELECT e.id AS employee_id, e.user_id, e.name, e.department, e.joining_date, e.leaving_date, e.is_active, COALESCE(u.shift_id, e.shift_id) AS shift_id
       FROM employees e LEFT JOIN users u ON u.id = e.user_id WHERE ${where.join(' AND ')} ORDER BY e.name`, params
  );
  if (!people.length) return [];
  const only = ofPeople(people);
  const shifts = await loadShifts(conn), holidays = await loadHolidays(conn);
  const recordsOf = byPerson(await conn.query(`SELECT user_id, employee_id, date, status, check_in, check_out FROM attendance WHERE date BETWEEN ? AND ?${only.sql}`, [from, to, ...only.params]));
  const leavesOf = byPerson(await conn.query(
    `SELECT user_id, employee_id, start_date, end_date, leave_type, half_day FROM leave_requests WHERE status = 'APPROVED' AND start_date <= ? AND end_date >= ?${only.sql}`, [to, from, ...only.params]
  ));
  const startOf = await attendanceStart(conn, people);
  const days = eachDay(from, to).map(d => ({ d, weekday: dayOfWeek(d), holiday: holidays.has(d) }));
  const latesPerHalf = Number(s0.lates_per_half_day || 0), overtimeAfter = Number(s0.overtime_after ?? 30);

  return people.map(p => {
    const shift = shiftOf(shifts, p.shift_id), planned = plannedMinutes(shift);
    const records = new Map(recordsOf(p).map(r => [ymd(r.date), r])), leaves = leavesOf(p);
    const joined = ymd(p.joining_date), left = ymd(p.leaving_date);
    // employed_days = working days of the period between joining and leaving, past or future.
    const s = {
      employed_days: 0, employed_calendar_days: 0, records: 0, working_days: 0, month_working_days: 0,
      present: 0, late: 0, half_day: 0, on_leave: 0, unpaid_leave: 0, absent: 0, days_off_worked: 0
    };
    let unpaid = 0, worked = 0, over = 0, overOff = 0;
    const since = startOf(p);
    // Nothing was recorded. Before attendance was kept for this person that means nothing.
    const missed = (d) => d < today && !!joined && !!since && d >= since;
    // One code per day for the calendar grid:
    // P present, L late, D half-day, V paid leave, U unpaid leave, A absent, H holiday, O day off, '' nothing yet.
    const codes = {};
    for (const { d, weekday, holiday } of days) {
      const working = !holiday && shift.days.has(weekday);
      if (working) s.month_working_days++;
      const employed = !(joined && d < joined) && !(left && d > left);
      if (employed) { s.employed_calendar_days++; if (working) s.employed_days++; }
      const rec = records.get(d), status = rec?.status;
      const leave = leaves.find(l => ymd(l.start_date) <= d && ymd(l.end_date) >= d);
      if (rec) {
        s.records++;
        const m = minutesWorked(rec);
        worked += m;
        if (!working) overOff += m;
        else {
          const extra = m - (leave?.half_day ? planned / 2 : planned);
          if (extra > 0 && extra >= overtimeAfter) over += extra;
        }
      }
      const offCode = holiday ? 'H' : (working ? '' : 'O');
      if (!employed || d > today) { codes[d] = offCode; continue; }
      if (!working) {
        // Nothing can be missed on a day off or a holiday, whatever was entered. Whoever came anyway worked extra.
        const came = { PRESENT: 1, LATE: 1, 'HALF-DAY': 0.5 }[status] || 0;
        s.days_off_worked += came;
        codes[d] = came ? (came === 1 ? 'P' : 'D') : offCode;
        continue;
      }
      s.working_days++;
      if (status === 'PRESENT' || status === 'LATE') {
        s.present++; if (status === 'LATE') s.late++;
        codes[d] = status === 'LATE' ? 'L' : 'P';
        continue;
      }
      const freeLeave = leave && leave.leave_type !== UNPAID;
      if (status === 'HALF-DAY') { s.half_day++; if (!freeLeave) unpaid += 0.5; codes[d] = 'D'; continue; }
      if (!status && leave?.half_day) {               // half a day off; the other half was not recorded
        if (freeLeave) s.on_leave += 0.5; else { s.unpaid_leave += 0.5; unpaid += 0.5; }
        if (missed(d)) { s.absent += 0.5; unpaid += 0.5; }
        codes[d] = 'D';
        continue;
      }
      if (status === 'ON-LEAVE' || (!status && leave)) {
        if (leave && leave.leave_type === UNPAID) { s.unpaid_leave++; unpaid++; codes[d] = 'U'; } else { s.on_leave++; codes[d] = 'V'; }
        continue;
      }
      // Without a joining date we cannot know the person was employed that day,
      // so only an explicit ABSENT record counts.
      if (status === 'ABSENT' || (!status && missed(d))) { s.absent++; unpaid++; codes[d] = 'A'; }
      else { s.working_days--; codes[d] = ''; }      // nothing recorded yet, or we cannot know
    }
    // "Three times late is half a day", when the administrator set such a rule.
    const lateDays = latesPerHalf > 0 ? Math.floor(s.late / latesPerHalf) * 0.5 : 0;
    const hours = (minutes) => Math.round(minutes / 6) / 10;
    return {
      employee_id: p.employee_id, user_id: p.user_id, name: p.name, department: p.department, is_active: !!p.is_active,
      ...s, hours: hours(worked), overtime: hours(over), overtime_off: hours(overOff), day_hours: planned / 60,
      late_days: lateDays, unpaid_days: unpaid + lateDays, days: codes
    };
  });
};

/** The same for one month (YYYY-MM), with the day codes keyed by day number for the calendar. */
const monthlySummary = async (conn, ym, opts) => {
  if (!YM.test(String(ym))) throw bad('Month must be YYYY-MM');
  const { from, to } = monthRange(ym);
  return (await summaryFor(conn, from, to, opts)).map(r => ({
    ...r, days: Object.fromEntries(Object.entries(r.days).map(([d, code]) => [Number(d.slice(8)), code]))
  }));
};

// ------------------------------------------------------------------ one day
/** Everyone the caller manages, with what is known about one day. */
const daySheet = async (conn, user, date) => {
  if (!YMD.test(String(date))) throw bad('Date is required');
  const sc = employeeScope(user, 'e');
  const people = await conn.query(
    `SELECT e.id AS employee_id, e.user_id, e.name, e.department, COALESCE(u.shift_id, e.shift_id) AS shift_id,
            EXISTS (SELECT 1 FROM salary_history s WHERE s.employee_id = e.id AND s.month = ? AND ? <= COALESCE(s.counted_to, s.payment_date)) AS paid
       FROM employees e LEFT JOIN users u ON u.id = e.user_id
      WHERE (e.joining_date IS NULL OR e.joining_date <= ?) AND (e.is_active = TRUE OR e.leaving_date >= ?) AND (e.leaving_date IS NULL OR e.leaving_date >= ?)
        ${sc ? `AND ${sc.sql}` : ''} ORDER BY e.department, e.name`, [date.slice(0, 7), date, date, date, date, ...(sc ? sc.params : [])]
  );
  const recordOf = byPerson(await conn.query('SELECT id, user_id, employee_id, status, check_in, check_out, note FROM attendance WHERE date = ?', [date]));
  const leaveOf = byPerson(await conn.query("SELECT user_id, employee_id, leave_type, half_day FROM leave_requests WHERE status = 'APPROVED' AND start_date <= ? AND end_date >= ?", [date, date]));
  const shifts = await loadShifts(conn), holidays = await loadHolidays(conn);
  const clock = (m) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  const lock = settings.get().lock_paid_months !== false;
  return {
    date, today: orgToday(), holiday: holidays.has(date),
    rows: people.map(p => {
      const shift = shiftOf(shifts, p.shift_id), r = recordOf(p)[0], l = leaveOf(p)[0];
      return {
        employee_id: p.employee_id, name: p.name, department: p.department, has_login: !!p.user_id, locked: lock && !!p.paid,
        self: isSelf(user, p) && !user.isAdmin, working: isWorkingDay(date, shift, holidays), shift_start: clock(shift.start), shift_end: clock(shift.end),
        leave: l ? { type: l.leave_type, half_day: !!l.half_day } : null,
        record: r ? { id: r.id, status: r.status, check_in: r.check_in && String(r.check_in).slice(11, 16), check_out: r.check_out && String(r.check_out).slice(11, 16), note: r.note } : null
      };
    })
  };
};

/** How the caller's people are doing right now, for the Home screen. */
const teamToday = async (conn, user) => {
  const { rows } = await daySheet(conn, user, orgToday());
  const out = { total: rows.length, in: 0, done: 0, late: 0, on_leave: 0, absent: 0, off: 0, waiting: [] };
  for (const r of rows) {
    const st = r.record?.status;
    if (st === 'LATE') out.late++;
    if (r.record?.check_in) out[r.record.check_out ? 'done' : 'in']++;
    else if (st === 'ON-LEAVE' || (!st && r.leave && !r.leave.half_day)) out.on_leave++;
    else if (st === 'ABSENT') out.absent++;
    else if (st) out.done++;
    else if (!r.working) out.off++;
    else out.waiting.push(r.name);
  }
  return out;
};

module.exports = { minutesWorked, plannedMinutes, summaryFor, monthlySummary, daySheet, teamToday };
