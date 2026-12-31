'use strict';
const { query, pool } = require('../db');
const { rowsOut } = require('../schema');
const { can, MODULES } = require('../authz/permissions');
const { isOn } = require('../authz/features');
const { employeeScope, itemScope, personScope, seesAll } = require('../authz/scope');
const { orgToday, orgNow, addDays } = require('../time');
const settings = require('../settings');
const { readFilter, audienceOf } = require('../routes/crud');
const { resolvePerson, personWhere } = require('./people');
const leave = require('./leave');
const attendance = require('./attendance');
const { teamToday } = require('./timesheet');

/** Everything the Home screen shows. A part is null when the person has no access to it. */
const withConn = async (fn) => { const conn = await pool.getConnection(); try { return await fn(conn); } finally { conn.release(); } };
const list = (rows) => Array.from(rows);
const and = (f) => (f ? { sql: ` AND ${f.sql}`, params: f.params } : { sql: '', params: [] });

/** Rows of a list the caller may read, with the same filters as the list screen. */
const visible = async (m, user, extra, params, tail) => {
  const f = readFilter(m, MODULES[m], user);
  return rowsOut(m, await query(`SELECT * FROM \`${m}\` WHERE ${[...f.where, extra].join(' AND ')} ${tail}`, [...f.params, ...params]));
};

const own = (user, today) => withConn(async (conn) => {
  const person = await resolvePerson(conn, { user_id: user.id }), w = personWhere(person), staff = person.employee_id, leaves = can(user, 'hr.leaves');
  return {
    attendance: can(user, 'hr.attendance') ? await attendance.ownDay(conn, person) : null,
    balances: leaves ? await leave.balancesFor(conn, person, Number(today.slice(0, 4))) : null,
    requests: leaves ? rowsOut('leave_requests', await conn.query(
      `SELECT * FROM leave_requests WHERE ${w.sql} AND (status = 'PENDING' OR (status = 'APPROVED' AND end_date >= ?)) ORDER BY start_date LIMIT 5`, [...w.params, today])) : null,
    assets: staff && isOn('assets') ? rowsOut('items', await conn.query(
      "SELECT id, name, serial, category, assignmentDate, confirmed_at, is_kit, kit_parent_id FROM items WHERE assigned_employee_id = ? AND status IN ('ASSIGNED', 'IN-USE') ORDER BY name", [staff])) : [],
    asked: isOn('requests') ? rowsOut('requests', await conn.query(
      "SELECT id, kind, category, item_name, details, status, created_at FROM requests WHERE user_id = ? AND status IN ('PENDING', 'ACCEPTED') ORDER BY created_at DESC LIMIT 5", [user.id])) : [],
    loans: staff && isOn('loans') ? rowsOut('loans', await conn.query(
      "SELECT id, kind, amount, instalment, balance, status, created_at FROM loans WHERE employee_id = ? AND status IN ('PENDING', 'ACTIVE') ORDER BY created_at", [staff])) : []
  };
});

const announcements = async (user) => {
  if (!isOn('announcements')) return { latest: [], to_acknowledge: [] };
  const a = audienceOf(user), now = orgNow(), live = `${a.sql} AND (expires_at IS NULL OR expires_at > ?)`;
  const [latest, open] = await Promise.all([
    query(`SELECT * FROM announcements WHERE ${live} ORDER BY pinned DESC, posted_at DESC LIMIT 4`, [...a.params, now]),
    query(`SELECT id, title, type, posted_at FROM announcements WHERE needs_ack = 1 AND COALESCE(posted_by, '') <> ? AND ${live}
             AND id NOT IN (SELECT announcement_id FROM announcement_acks WHERE user_id = ?) ORDER BY posted_at LIMIT 10`, [user.id, ...a.params, now, user.id])
  ]);
  return { latest: rowsOut('announcements', latest), to_acknowledge: rowsOut('announcements', open) };
};

/** The next three holidays; a yearly one counts for its next occurrence. */
const holidays = async (today) => {
  const y = Number(today.slice(0, 4));
  return list(await query('SELECT date, label, recurring FROM holidays')).map((r) => {
    const d = String(r.date).slice(0, 10);
    if (!r.recurring || d >= today) return { date: d, label: r.label };
    const next = `${y}${d.slice(4)}`;
    return { date: next >= today ? next : `${y + 1}${d.slice(4)}`, label: r.label };
  }).filter(r => r.date >= today).sort((a, b) => a.date.localeCompare(b.date)).slice(0, 3);
};

/** What is waiting for this person's decision. */
const approvals = async (user) => {
  const notOwn = user.isAdmin ? '' : ' AND (user_id IS NULL OR user_id <> ?)', me = user.isAdmin ? [] : [user.id];
  // With two approvals, a manager is done with a request after the first one.
  const first = settings.get().leave_approval === 'TWO' && !seesAll(user) ? ' AND first_approved_by IS NULL' : '';
  const [leaves, corrections, loans, requests] = await Promise.all([
    can(user, 'hr.leaves.approve') ? visible('leave_requests', user, `status = 'PENDING'${first}${notOwn}`, me, 'ORDER BY start_date LIMIT 20') : null,
    can(user, 'hr.attendance.manage') ? visible('attendance_delete_requests', user, `status = 'PENDING'${notOwn}`, me, 'ORDER BY timestamp LIMIT 20') : null,
    can(user, 'hr.loans') ? visible('loans', user, "status = 'PENDING' AND COALESCE(employee_id, '') <> ?", [user.isAdmin ? '' : user.employee_id || ''], 'ORDER BY created_at LIMIT 20') : null,
    can(user, 'inv.requests') && isOn('requests') ? visible('requests', user, "status = 'PENDING'", [], "ORDER BY urgency = 'HIGH' DESC, created_at LIMIT 20") : null
  ]);
  return leaves || corrections || loans || requests ? { leave: leaves, corrections, loans, requests } : null;
};

const away = async (user, today) => {
  if (!can(user, 'hr.leaves') || (!user.isAdmin && user.scope === 'SELF')) return null;
  const s = and(personScope(user));
  return list(await query(`SELECT username, leave_type, end_date, half_day FROM leave_requests WHERE status = 'APPROVED' AND start_date <= ? AND end_date >= ?${s.sql} ORDER BY username LIMIT 20`, [today, today, ...s.params]));
};

/** What HR should not miss: probation, last days, papers that expire, birthdays. */
const people = async (user, today) => {
  const s = settings.get(), others = user.isAdmin || user.scope !== 'SELF', sc = and(employeeScope(user, 'e')), out = {};
  if (others && can(user, 'hr.employees.manage')) {
    const months = Number(s.default_probation_months ?? 3);
    out.probation = list(await query(
      `SELECT e.id, e.name, DATE_ADD(e.joining_date, INTERVAL COALESCE(e.probation_months, ?) MONTH) AS date FROM employees e
        WHERE e.is_active = TRUE AND e.joining_date IS NOT NULL AND COALESCE(e.probation_months, ?) > 0${sc.sql} HAVING date BETWEEN ? AND ? ORDER BY date LIMIT 20`, [months, months, ...sc.params, today, addDays(today, 14)]));
    out.leaving = list(await query(`SELECT e.id, e.name, e.leaving_date AS date FROM employees e WHERE e.is_active = TRUE AND e.leaving_date BETWEEN ? AND ?${sc.sql} ORDER BY e.leaving_date LIMIT 20`, [today, addDays(today, 30), ...sc.params]));
  }
  if (others && can(user, 'hr.documents')) {
    out.documents = list(await query(
      `SELECT e.id, e.name, COALESCE(d.title, o.label, d.type) AS what, d.expires_on AS date FROM employee_documents d JOIN employees e ON e.id = d.employee_id
         LEFT JOIN lookup_options o ON o.category = 'DOC_TYPE' AND o.value = d.type
        WHERE e.is_active = TRUE AND d.expires_on BETWEEN ? AND ?${sc.sql} ORDER BY d.expires_on LIMIT 20`, [addDays(today, -30), addDays(today, Number(s.document_notice_days ?? 30)), ...sc.params]));
  }
  if (s.show_birthdays || (others && can(user, 'hr.private'))) {
    const scope = s.show_birthdays ? { sql: '', params: [] } : sc, days = Array.from({ length: 8 }, (_, i) => addDays(today, i));
    const rows = await query(`SELECT e.name, DATE_FORMAT(e.date_of_birth, '%m-%d') AS day FROM employees e WHERE e.is_active = TRUE AND e.date_of_birth IS NOT NULL AND DATE_FORMAT(e.date_of_birth, '%m-%d') IN (${days.map(() => '?').join(',')})${scope.sql}`, [...days.map(d => d.slice(5)), ...scope.params]);
    out.birthdays = list(rows).map(r => ({ name: r.name, date: days.find(d => d.slice(5) === r.day) })).sort((a, b) => a.date.localeCompare(b.date));
  }
  return Object.keys(out).length ? out : null;
};

const inventory = async (user, today) => {
  const until = addDays(today, Number(settings.get().warranty_notice_days ?? 30)), mine = and(itemScope(user)), joined = and(itemScope(user, 'i')), sees = can(user, 'inv.view');
  const [low_stock, overdue_passes, warranties, services, repairs, licences] = await Promise.all([
    sees ? query(`SELECT o.value AS category, o.label, o.min_stock AS threshold, SUM(i.id IS NOT NULL) AS available
                    FROM lookup_options o LEFT JOIN items i ON i.category = o.value AND COALESCE(i.is_kit, 0) = 0 AND i.status IN ('AVAILABLE', 'BACKUP')${joined.sql}
                   WHERE o.category = 'ASSET_CATEGORY' AND o.active = 1 AND o.min_stock IS NOT NULL GROUP BY o.id HAVING available <= threshold ORDER BY o.sort_order, o.label`, joined.params)
      .then(r => list(r).map(x => ({ category: x.category, label: x.label, available: Number(x.available), threshold: Number(x.threshold) }))) : null,
    can(user, ['inv.view', 'inv.move']) && isOn('gatepass')
      ? visible('gate_passes', user, "type = 'OUT' AND status = 'OPEN' AND expectedReturn < ?", [today], 'ORDER BY expectedReturn LIMIT 20')
        .then(r => r.map(({ id, itemId, itemName, personName, expectedReturn }) => ({ id, itemId, itemName, personName, expectedReturn }))) : null,
    sees ? query(`SELECT id, name, warranty FROM items WHERE warranty BETWEEN ? AND ? AND COALESCE(is_kit, 0) = 0 AND status NOT IN ('SOLD', 'SCRAPPED', 'LOST')${mine.sql} ORDER BY warranty LIMIT 20`, [today, until, ...mine.params]).then(list) : null,
    sees && isOn('maintenance') ? query(`SELECT id, name, next_maintenance AS date FROM items WHERE next_maintenance <= ? AND status NOT IN ('SOLD', 'SCRAPPED', 'LOST', 'PURCHASED')${mine.sql} ORDER BY next_maintenance LIMIT 20`, [until, ...mine.params]).then(list) : null,
    can(user, 'inv.maintenance') ? visible('maintenance_logs', user, "status IN ('OPEN', 'PENDING') AND due_on < ?", [today], 'ORDER BY due_on LIMIT 20')
      .then(async (r) => { const names = r.length ? Object.fromEntries((await query(`SELECT id, name FROM items WHERE id IN (${r.map(() => '?').join(',')})`, r.map(x => x.itemId))).map(x => [x.id, x.name])) : {}; return r.map(x => ({ id: x.id, itemId: x.itemId, name: names[x.itemId] || x.itemId, vendor: x.vendor, date: x.due_on })); }) : null,
    can(user, 'sys.licenses') ? query('SELECT id, softwareName AS name, expiryDate AS date FROM licenses WHERE expiryDate BETWEEN ? AND ? ORDER BY expiryDate LIMIT 20', [today, until]).then(list) : null
  ]);
  return low_stock || overdue_passes || repairs || licences ? { low_stock, overdue_passes, warranties, services, repairs, licences } : null;
};

/** First steps for whoever sets up a new installation, until all are done or the list is hidden. */
const setup = async (user) => {
  const s = settings.get();
  if (!can(user, 'system.settings') || s.setup_hidden) return null;
  const n = (await query('SELECT (SELECT COUNT(*) FROM departments) AS departments, (SELECT COUNT(*) FROM employees) AS staff, (SELECT COUNT(*) FROM holidays) AS holidays'))[0];
  const steps = [
    ['company', !!s.company_name && !!s.company_address], ['region', !!s.timezone_confirmed], ['departments', Number(n.departments) > 0],
    ['staff', Number(n.staff) > 1], ['holidays', Number(n.holidays) > 0], ['email', !!s.smtp_host]
  ].map(([id, done]) => ({ id, done }));
  return steps.every(x => x.done) ? null : steps;
};

const home = async (user) => {
  const today = orgToday();
  const [me, news, nextHolidays, waiting, team, isAway, hr, stock, first] = await Promise.all([
    own(user, today), announcements(user), holidays(today), approvals(user),
    can(user, 'hr.attendance.manage') ? withConn(conn => teamToday(conn, user)) : null,
    away(user, today), people(user, today), inventory(user, today), setup(user)
  ]);
  return {
    today, now: orgNow(), server_stamped: !!settings.get().timezone_confirmed, me: { ...me, to_acknowledge: news.to_acknowledge },
    announcements: news.latest, holidays: nextHolidays, approvals: waiting, team, away: isAway, people: hr, inventory: stock, setup: first
  };
};

module.exports = { home, assetAlerts: inventory };
