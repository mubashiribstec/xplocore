'use strict';
const settings = require('../settings');
const { isOn } = require('../authz/features');
const { orgToday, addDays } = require('../time');
const { notify, holders } = require('./notify');
const { longDate } = require('./attendance');

/** Things people should hear about in time. Runs with the daily jobs; everything is told once. */
const remindOnce = async (conn, id) => (await conn.query('INSERT IGNORE INTO reminders (id, sent_at) VALUES (?, UTC_TIMESTAMP())', [String(id).slice(0, 150)])).affectedRows === 1;

const list = (lines) => (lines.length <= 8 ? lines.join('\n') : `${lines.slice(0, 8).join('\n')}\n… and ${lines.length - 8} more`);
/** One message per receiver, however many entries it is about. `person` limits it to those who may see that person; `page` is where the entries are listed. */
const tellAll = async (conn, entries, perm, { type, event, title, page }) => {
  const fresh = [];
  for (const e of entries) if (await remindOnce(conn, e.key)) fresh.push(e);
  if (!fresh.length) return 0;
  const lines = new Map();
  for (const e of fresh) {
    const all = await holders(conn, perm, e.person || null), others = all.filter(u => !u.isAdmin);
    for (const u of (others.length ? others : all)) if (u.id !== e.person?.user_id) (lines.get(u.id) || lines.set(u.id, []).get(u.id)).push(e);
  }
  for (const [id, own] of lines) await notify(conn, id, { type, event, link: own.length === 1 && own[0].open ? `${page}/${own[0].open}` : page, message: `${title(own.length)}\n${list(own.map(e => e.text))}` });
  return fresh.length;
};

const run = async (conn) => {
  const s = settings.get(), today = orgToday(), few = (n, one, many) => (n === 1 ? one : `${n} ${many}`);
  const docs = await conn.query(
    `SELECT d.id, COALESCE(d.title, o.label, d.type, 'Document') AS what, d.expires_on, e.id AS employee_id, e.user_id, e.name FROM employee_documents d JOIN employees e ON e.id = d.employee_id
       LEFT JOIN lookup_options o ON o.category = 'DOC_TYPE' AND o.value = d.type
      WHERE e.is_active = TRUE AND d.expires_on BETWEEN ? AND ? ORDER BY d.expires_on`, [addDays(today, -30), addDays(today, Number(s.document_notice_days ?? 30))]);
  await tellAll(conn, docs.map(d => ({ key: `doc:${d.id}:${d.expires_on}`, person: { employee_id: d.employee_id, user_id: d.user_id }, open: d.employee_id, text: `${d.what} of ${d.name}: ${d.expires_on < today ? 'ended' : 'ends'} ${longDate(d.expires_on)}` })),
    'hr.documents', { type: 'DOCUMENT', event: 'document', page: 'employees', title: n => few(n, 'A staff document needs attention.', 'staff documents need attention.') });

  const probation = await conn.query(
    `SELECT id AS employee_id, user_id, name, DATE_ADD(joining_date, INTERVAL COALESCE(probation_months, ?) MONTH) AS ends FROM employees
      WHERE is_active = TRUE AND joining_date IS NOT NULL AND COALESCE(probation_months, ?) > 0 HAVING ends BETWEEN ? AND ? ORDER BY ends`,
    [Number(s.default_probation_months ?? 3), Number(s.default_probation_months ?? 3), today, addDays(today, 14)]);
  await tellAll(conn, probation.map(p => ({ key: `prob:${p.employee_id}:${p.ends}`, person: p, open: p.employee_id, text: `${p.name}: ${longDate(p.ends)}` })),
    'hr.employees.manage', { type: 'PROBATION', event: 'probation', page: 'employees', title: n => few(n, 'A probation period ends soon.', 'probation periods end soon.') });

  const until = addDays(today, Number(s.warranty_notice_days ?? 30));
  if (isOn('assets')) {
    const items = await conn.query("SELECT id, name, warranty FROM items WHERE warranty BETWEEN ? AND ? AND COALESCE(is_kit, 0) = 0 AND status NOT IN ('SOLD', 'SCRAPPED', 'LOST') ORDER BY warranty", [today, until]);
    await tellAll(conn, items.map(i => ({ key: `war:${i.id}:${i.warranty}`, open: i.id, text: `${i.name} (${i.id}): warranty ends ${longDate(i.warranty)}` })), 'inv.manage', { type: 'ASSET', event: 'warranty', page: 'items', title: n => few(n, 'A warranty ends soon.', 'warranties end soon.') });
  }
  if (isOn('maintenance')) {
    const due = await conn.query("SELECT id, name, next_maintenance AS day FROM items WHERE next_maintenance BETWEEN ? AND ? AND status NOT IN ('SOLD', 'SCRAPPED', 'LOST', 'PURCHASED') ORDER BY next_maintenance", [addDays(today, -60), until]);
    await tellAll(conn, due.map(i => ({ key: `svc:${i.id}:${i.day}`, open: i.id, text: `${i.name} (${i.id}): ${i.day < today ? 'was due' : 'due'} ${longDate(i.day)}` })), 'inv.maintenance', { type: 'ASSET', event: 'warranty', page: 'items', title: n => few(n, 'An asset needs its regular service.', 'assets need their regular service.') });
    const late = await conn.query("SELECT m.id, m.vendor, m.due_on, i.name FROM maintenance_logs m JOIN items i ON i.id = m.itemId WHERE m.status IN ('OPEN', 'PENDING') AND m.due_on BETWEEN ? AND ?", [addDays(today, -30), addDays(today, -1)]);
    await tellAll(conn, late.map(m => ({ key: `fix:${m.id}:${m.due_on}`, open: m.id, text: `${m.name}${m.vendor ? ` at ${m.vendor}` : ''} was due ${longDate(m.due_on)}` })), 'inv.maintenance', { type: 'ASSET', event: 'warranty', page: 'maintenance', title: n => few(n, 'A repair is late.', 'repairs are late.') });
  }
  if (isOn('gatepass')) {
    const passes = await conn.query("SELECT id, itemName, personName, expectedReturn FROM gate_passes WHERE type = 'OUT' AND status = 'OPEN' AND expectedReturn BETWEEN ? AND ?", [addDays(today, -30), addDays(today, -1)]);
    await tellAll(conn, passes.map(p => ({ key: `pass:${p.id}:${p.expectedReturn}`, text: `${p.itemName}, taken by ${p.personName || 'unknown'}, was due ${longDate(p.expectedReturn)}` })), 'inv.move', { type: 'ASSET', event: 'warranty', page: 'gate_pass', title: n => few(n, 'An asset has not come back.', 'assets have not come back.') });
  }
  if (isOn('licences')) {
    const lic = await conn.query('SELECT id, softwareName, expiryDate FROM licenses WHERE expiryDate BETWEEN ? AND ? ORDER BY expiryDate', [today, until]);
    await tellAll(conn, lic.map(l => ({ key: `lic:${l.id}:${l.expiryDate}`, text: `${l.softwareName}: ${longDate(l.expiryDate)}` })), 'sys.licenses', { type: 'ASSET', event: 'warranty', page: 'licenses', title: n => few(n, 'A software licence ends soon.', 'software licences end soon.') });
  }
  await conn.query('DELETE FROM reminders WHERE sent_at < DATE_SUB(UTC_TIMESTAMP(), INTERVAL 400 DAY)');
};

module.exports = { run, remindOnce };
