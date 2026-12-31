'use strict';
const express = require('express');
const fs = require('fs');
const path = require('path');
const config = require('../config');
const { query, withTx } = require('../db');
const { cleanRow, instantsOf, rowsOut, insertSql, updateSql, columnsOf } = require('../schema');
const { nextId } = require('../ids');
const { audit, changesOf, snapshot } = require('../audit');
const { h, bad, forbidden, notFound, conflict, writeLimiter } = require('../http');
const { MODULES, NATURAL_KEY_TABLES, can, requirePerm } = require('../authz/permissions');
const { isOn, requireFeature } = require('../authz/features');
const { personScope, employeeScope, itemScope, isSelf, assertPersonInScope, seesAll } = require('../authz/scope');
const { orgNow, orgToday, within } = require('../time');
const { searchWhere } = require('../search');
const accounts = require('../services/accounts');
const attendance = require('../services/attendance');
const custom = require('../services/custom');
const inventory = require('../services/inventory');
const { requestScope } = require('../services/requests');
const { checkScope } = require('../services/stockcheck');
const lists = require('../services/lists');
const salaries = require('../services/salaries');
const { slipsOut } = require('../services/payroll');

const SEARCHABLE = {
  employees: ['id', 'name', 'email', 'phone', 'department', 'role', 'national_id', 'custom'],
  items: ['id', 'name', 'model', 'serial', 'category', 'location', 'assignedTo', 'department', 'supplier', 'custom'],
  suppliers: ['name', 'contact_person', 'email', 'phone', 'category'],
  departments: ['name', 'manager', 'head'],
  attendance: ['username', 'status', 'location'],
  movements: ['item', 'item_id', 'from', 'to', 'employee', 'department', 'status', 'note'],
  maintenance_logs: ['id', 'itemId', 'issueType', 'description', 'status', 'holder_name', 'vendor'],
  requests: ['id', 'person_name', 'department', 'category', 'item_name', 'item_id', 'details'], stock_checks: ['id', 'title', 'department', 'location', 'category'],
  leave_requests: ['username', 'leave_type', 'status', 'reason'],
  gate_passes: ['id', 'itemName', 'itemId', 'personName', 'status', 'reason'],
  budgets: ['person_name', 'category'],
  licenses: ['softwareName', 'supplier'],
  roles: ['label', 'description'],
  salary_history: ['employee_name', 'month_year', 'payment_ref', 'notes'], loans: ['id', 'employee_name', 'status', 'reason'],
  attendance_delete_requests: ['requested_by', 'status', 'reason'],
  holidays: ['label', 'type'], shifts: ['label'],
  lookup_options: ['category', 'value', 'label'],
  announcements: ['title', 'body', 'type']
};
const ORDER = {
  attendance: 'date DESC, check_in DESC', movements: 'date DESC, id DESC', leave_requests: 'start_date DESC, id DESC',
  announcements: 'pinned DESC, posted_at DESC', salary_history: 'payment_date DESC, id DESC', holidays: 'date',
  lookup_options: 'category, sort_order, label', attendance_delete_requests: 'timestamp DESC', loans: 'created_at DESC, id DESC',
  maintenance_logs: 'startDate DESC, id DESC', gate_passes: 'date DESC, id DESC', employees: 'name', departments: 'name',
  requests: "FIELD(status, 'PENDING', 'ACCEPTED') = 0, FIELD(status, 'PENDING', 'ACCEPTED'), urgency = 'HIGH' DESC, created_at DESC", stock_checks: 'started_at DESC',
  custom_fields: 'entity, sort_order, label', letter_templates: 'sort_order, name', salary_components: 'sort_order, label'
};
const DATE_COLUMN = { attendance: 'date', movements: 'date', leave_requests: 'start_date', salary_history: 'payment_date', loans: 'created_at', gate_passes: 'date', maintenance_logs: 'startDate', requests: 'created_at' };
const EQUALS = ['id', 'user_id', 'employee_id', 'itemId', 'category', 'department', 'assigned_employee_id', 'month', 'entity'];
const MAX_ROWS = 20000;
const SALARY_FIELDS = ['base_salary', 'probation_months', 'last_increment_date'];
// Only for people with "Private details" and the person themselves.
const PRIVATE_FIELDS = ['national_id', 'address', 'emergency_contact', 'bank_account', 'date_of_birth'];

// ------------------------------------------------------------------ per-table rules
const HISTORY = [['salary_history', 'employee_id', 'payslip', 'payslips'], ['loans', 'employee_id', 'loan', 'loans'], ['items', 'assigned_employee_id', 'assigned asset', 'assigned assets'],
  ['attendance', 'employee_id', 'attendance entry', 'attendance entries'], ['leave_requests', 'employee_id', 'leave request', 'leave requests']];

const employees = {
  deny: ['user_id'],
  /** What the caller may not see they cannot change either. */
  strip(req, data) {
    if (!can(req.user, 'hr.salaries.edit')) for (const k of SALARY_FIELDS) delete data[k];
    if (!can(req.user, 'hr.private')) for (const k of PRIVATE_FIELDS) delete data[k];
  },
  async beforeCreate(conn, req, data) {
    if (!String(data.name || '').trim()) throw bad('Name is required');
    this.strip(req, data);
    if (!('base_salary' in data)) data.base_salary = 0;
    if (!data.joining_date) data.joining_date = orgToday();
    if (!seesAll(req.user) && !(req.user.scope === 'DEPARTMENT' && req.user.departments.includes(data.department))) {
      throw forbidden(req.user.scope === 'DEPARTMENT' ? 'You can only add staff to your own department' : 'Your role can only see its own people, so it cannot add new staff');
    }
    await custom.apply('employees', data, null, req.user, { importing: req.importing });
  },
  async beforeUpdate(conn, req, data, cur) {
    const self = isSelf(req.user, { employee_id: cur.id, user_id: cur.user_id });
    await assertPersonInScope(conn, req.user, { employee_id: cur.id, user_id: cur.user_id });
    this.strip(req, data);
    if (!req.user.isAdmin && self) {
      const next = cleanRow('employees', data);
      if (SALARY_FIELDS.some(k => k in next && String(next[k] ?? '') !== String(cur[k] ?? ''))) throw forbidden('You cannot change your own salary details');
    }
    // A new salary is noted with the month from which it counts, so older months keep the old one.
    if ('base_salary' in data) {
      const next = Number(cleanRow('employees', { base_salary: data.base_salary }).base_salary ?? 0);
      if (next !== Number(cur.base_salary || 0)) data.base_salary = (await salaries.setSalary(conn, req.user, cur, next, data.salary_from || null, data.salary_reason || null)).base_salary;
    }
    const joined = data.joining_date ?? cur.joining_date;
    if (data.leaving_date && joined && String(data.leaving_date).slice(0, 10) < String(joined).slice(0, 10)) throw bad('The leaving date cannot be before the joining date');
    if (!seesAll(req.user) && !self && 'department' in data && data.department !== cur.department && !req.user.departments.includes(data.department)) {
      throw forbidden('You can only move people between your own departments');
    }
    await accounts.assertMayEditLinkedStaff(conn, req.user, cur, data);
    // A leaving date that has already passed ends the employment right away.
    if (data.leaving_date && String(data.leaving_date).slice(0, 10) < orgToday() && !('is_active' in data && data.is_active && !cur.is_active)) data.is_active = false;
    await custom.apply('employees', data, cur, req.user, { importing: req.importing });
  },
  // The staff record and its login describe the same person: keep them in step.
  async afterUpdate(conn, req, row, cur) {
    if (!!row.is_active !== !!cur.is_active) await accounts.syncLeavingDate(conn, row.id);
    await accounts.syncAccount(conn, row, cur);
  },
  // Deleting is for records made by mistake. Anyone with a history is marked as left instead.
  async beforeDelete(conn, req, cur) {
    await assertPersonInScope(conn, req.user, { employee_id: cur.id, user_id: cur.user_id });
    if (cur.user_id) throw conflict('This person has a login. Delete the user account first (the staff record is then kept as inactive).');
    const has = [];
    for (const [t, c, one, many] of HISTORY) {
      const n = Number((await conn.query(`SELECT COUNT(*) AS c FROM \`${t}\` WHERE \`${c}\` = ?`, [cur.id]))[0].c);
      if (n) has.push(`${n} ${n === 1 ? one : many}`);
    }
    if (has.length) throw conflict(`${cur.name} has ${has.join(', ')}. Mark the person as left instead, so nothing is lost.`);
  },
  async afterDelete(conn, req, cur) {
    for (const t of ['leave_balances', 'employee_components', 'payroll_adjustments', 'salary_rates', 'employee_documents']) await conn.query(`DELETE FROM \`${t}\` WHERE employee_id = ?`, [cur.id]);
    const dir = path.join(config.UPLOAD_DIR, 'employee-docs', String(cur.id).replace(/[^A-Za-z0-9_-]/g, '_'));
    conn.afterCommit.push(() => fs.rm(dir, { recursive: true, force: true }, () => {}));
  }
};

const HOOKS = {
  ...lists,
  employees,
  items: inventory.itemHooks,
  maintenance_logs: inventory.maintenanceHooks,
  gate_passes: inventory.gatePassHooks,
  attendance: {
    async beforeCreate(conn, req, data) { Object.assign(data, await attendance.prepareManual(conn, req.user, data, null)); },
    async beforeUpdate(conn, req, data, cur) { Object.assign(data, await attendance.prepareManual(conn, req.user, data, cur)); },
    async beforeDelete(conn, req, cur) { await attendance.assertMayDelete(conn, req.user, cur); }
  }
};

// ------------------------------------------------------------------ read helpers
/** Announcements meant for this person. */
const audienceOf = (user) => {
  const deps = user.departments.length ? user.departments : [''];
  return {
    sql: `(audience IS NULL OR audience = 'ALL' OR (audience = 'DEPT' AND audience_value IN (${deps.map(() => '?').join(',')})) OR (audience = 'ROLE' AND audience_value = ?))`,
    params: [...deps, user.role]
  };
};
/** Rows of a table the caller may see: { where: [], params: [] }. */
const readFilter = (m, mod, user) => {
  const where = [], params = [];
  const add = (f) => { if (f) { where.push(f.sql); params.push(...f.params); } };
  if (mod.scoped === 'person') add(personScope(user));
  else if (mod.scoped === 'employee') add(employeeScope(user));
  else if (mod.scoped === 'salary') {
    const e = employeeScope(user);
    if (e) add({ sql: `employee_id IN (SELECT id FROM employees WHERE ${e.sql})`, params: e.params });
  } else if (mod.scoped === 'item') add(itemScope(user));
  else if (mod.scoped === 'itemRef' || mod.scoped === 'movement') {
    const i = itemScope(user);
    if (i) add({ sql: `${mod.scoped === 'movement' ? 'item_id' : 'itemId'} IN (SELECT id FROM items WHERE ${i.sql})`, params: i.params });
  } else if (mod.scoped === 'assetRequest') add(requestScope(user));
  else if (mod.scoped === 'stockCheck') add(checkScope(user));
  else if (mod.scoped === 'request') {
    const p = personScope(user);
    if (!can(user, 'hr.attendance.manage')) add({ sql: 'user_id = ?', params: [user.id] });
    else if (p) add({ sql: `(user_id = ? OR ${p.sql} OR attendance_id IN (SELECT id FROM attendance WHERE ${p.sql}))`, params: [user.id, ...p.params, ...p.params] });
  }
  if (m === 'announcements' && !can(user, 'hr.announce')) {
    add(audienceOf(user));
    add({ sql: '(expires_at IS NULL OR expires_at > ?)', params: [orgNow()] });
  }
  return { where, params };
};

const COST_FIELDS = { items: ['cost', 'salePrice'], maintenance_logs: ['cost'] };
/** Columns this caller may not see. They are not sent, and the list cannot be sorted or searched by them either. */
const hiddenColumns = (m, user) => [
  ...(m !== 'employees' || can(user, 'hr.salaries.view') ? [] : SALARY_FIELDS),
  ...(m !== 'employees' || can(user, 'hr.private') ? [] : PRIVATE_FIELDS),
  // Everybody reads the department names, but not what a department may spend.
  ...(m !== 'departments' || can(user, ['inv.budget', 'inv.costs', 'hr.departments']) ? [] : ['budget_allocated']),
  ...(can(user, 'inv.costs') ? [] : COST_FIELDS[m] || [])
];
/** Values as JSON, without what this caller may not see. */
const shapeRows = async (m, rows, user) => {
  if (m === 'salary_history') return slipsOut(rows);
  const out = rowsOut(m, rows), hide = hiddenColumns(m, user);
  // Everybody may see their own salary and private details.
  if (hide.length) for (const r of out) if (m !== 'employees' || !isSelf(user, { user_id: r.user_id, employee_id: r.id })) for (const k of hide) delete r[k];
  if (m === 'roles') {
    if (!can(user, ['system.roles', 'hr.users'])) return out.map(({ id, label, color }) => ({ id, label, color }));
    const used = Object.fromEntries((await query('SELECT role, COUNT(*) AS c FROM users WHERE is_active = TRUE GROUP BY role')).map(r => [r.role, Number(r.c)]));
    for (const r of out) r.people = used[r.id] || 0;
  }
  if (custom.ENTITIES.includes(m)) await custom.shape(m, out, user);
  if (m === 'budgets') await inventory.shapeBudgets(out);
  if (m === 'stock_checks' && out.length) {
    const n = Object.fromEntries((await query(
      `SELECT check_id AS id, SUM(COALESCE(result, '') <> 'EXTRA') AS expected, SUM(result = 'FOUND') AS found, SUM(result = 'MISSING') AS missing, SUM(result = 'EXTRA') AS extra
         FROM stock_check_lines WHERE check_id IN (${out.map(() => '?').join(',')}) GROUP BY check_id`, out.map(r => r.id))).map(({ id, ...c }) => [id, c]));
    for (const r of out) for (const k of ['expected', 'found', 'missing', 'extra']) r[k] = Number(n[r.id]?.[k] || 0);
  }
  if (m === 'licenses') {
    const n = Object.fromEntries((await query('SELECT s.license_id AS id, COUNT(*) AS named, SUM(e.is_active = 0) AS gone FROM license_seats s LEFT JOIN employees e ON e.id = s.employee_id GROUP BY s.license_id')).map(r => [r.id, r]));
    for (const r of out) Object.assign(r, { seats_named: Number(n[r.id]?.named || 0), seats_left: Number(n[r.id]?.gone || 0) });
  }
  if (m === 'announcements') {
    const done = new Set((await query('SELECT announcement_id FROM announcement_acks WHERE user_id = ?', [user.id])).map(r => r.announcement_id));
    for (const r of out) r.acked = done.has(r.id);
  }
  return out;
};
const mayUse = (m, user, perm) => (!MODULES[m].feature || isOn(MODULES[m].feature)) && can(user, perm);

// ------------------------------------------------------------------ writes (also used by the importer)
/** Insert one row through the table's hooks. `forcedId` is only for admin-chosen keys and imports. */
const createRecord = async (conn, req, m, body, forcedId = null) => {
  const hooks = HOOKS[m] || {};
  if (forcedId) {
    if (!/^[A-Za-z0-9_.-]{1,80}$/.test(forcedId)) throw bad('Invalid id');
    if ((await conn.query(`SELECT 1 FROM \`${m}\` WHERE id = ?`, [forcedId])).length) throw conflict('A record with this id already exists');
  }
  const data = { ...body };
  if (forcedId) data.id = forcedId; else delete data.id;
  if (hooks.beforeCreate) await hooks.beforeCreate(conn, req, data);
  const id = forcedId || await nextId(conn, m, { kind: hooks.idKind ? hooks.idKind(data) : undefined });
  const row = { ...cleanRow(m, data, { deny: ['id', ...(hooks.deny || [])] }), id };
  const q = insertSql(m, row);
  await conn.query(q.sql, q.params);
  const saved = (await conn.query(`SELECT * FROM \`${m}\` WHERE id = ?`, [id]))[0];
  return { id, ...((hooks.afterCreate && await hooks.afterCreate(conn, req, saved)) || {}), log: { created: snapshot(row) } };
};

/** Change only the given fields of one row, through the table's hooks. */
const updateRecord = async (conn, req, m, id, body) => {
  const hooks = HOOKS[m] || {};
  const cur = (await conn.query(`SELECT * FROM \`${m}\` WHERE id = ? FOR UPDATE`, [id]))[0];
  if (!cur) throw notFound('Record not found');
  const data = { ...body };
  delete data.id;
  if (hooks.beforeUpdate) await hooks.beforeUpdate(conn, req, data, cur);
  const row = cleanRow(m, data, { deny: ['id', ...(hooks.deny || [])] });
  const q = updateSql(m, row, id);
  if (!q.empty) await conn.query(q.sql, q.params);
  const saved = (await conn.query(`SELECT * FROM \`${m}\` WHERE id = ?`, [id]))[0];
  return { id, ...((hooks.afterUpdate && await hooks.afterUpdate(conn, req, saved, cur)) || {}), log: { changes: changesOf(cur, saved) } };
};

const removeRecord = async (conn, req, m, id) => {
  const hooks = HOOKS[m] || {};
  const cur = (await conn.query(`SELECT * FROM \`${m}\` WHERE id = ? FOR UPDATE`, [id]))[0];
  if (!cur) throw notFound('Record not found');
  if (hooks.beforeDelete) await hooks.beforeDelete(conn, req, cur);
  await conn.query(`DELETE FROM \`${m}\` WHERE id = ?`, [id]);
  if (hooks.afterDelete) await hooks.afterDelete(conn, req, cur);
  return snapshot(cur);
};

// ------------------------------------------------------------------ routes
/** Everything a list request can ask for, as WHERE parts and an ORDER BY. */
const listQuery = async (m, req) => {
  const q = req.query, cols = columnsOf(m), hide = hiddenColumns(m, req.user), { where, params } = readFilter(m, MODULES[m], req.user);
  const add = (sql, ...values) => { where.push(sql); params.push(...values); };
  if (q.search) {
    if (custom.ENTITIES.includes(m) && (await custom.fieldsOf(m)).some(f => custom.hidden(f, req.user))) hide.push('custom');
    const s = searchWhere((SEARCHABLE[m] || []).filter(k => !hide.includes(k)), q.search);
    if (s) add(s.sql, ...s.params);
  }
  const dc = DATE_COLUMN[m];
  if (instantsOf(m).includes(dc)) for (const [sql, value] of within(`\`${dc}\``, q.from, q.to)) add(sql, value);
  else {
    if (dc && q.from) add(`\`${dc}\` >= ?`, String(q.from));
    if (dc && q.to) add(`\`${dc}\` <= ?`, String(q.to));
  }
  for (const k of EQUALS) if (q[k] && cols.includes(k)) add(`\`${k}\` = ?`, String(q[k]));
  // One status, or several with commas between them.
  const states = q.status && cols.includes('status') ? String(q.status).split(',').slice(0, 20) : [];
  if (states.length) add(`\`status\` IN (${states.map(() => '?').join(',')})`, ...states);
  if (q.is_active !== undefined && cols.includes('is_active')) add('`is_active` = ?', q.is_active === '1' || q.is_active === 'true' ? 1 : 0);
  // Entries from before 2.0 only carry the asset's name.
  if (m === 'movements' && q.item_id) add('(item_id = ? OR (item_id IS NULL AND item = (SELECT name FROM items WHERE id = ?)))', String(q.item_id), String(q.item_id));
  const sort = cols.includes(String(q.sort)) && !hide.includes(q.sort) ? `\`${q.sort}\` ${q.dir === 'desc' ? 'DESC' : 'ASC'}, id` : ORDER[m];
  return { whereSql: where.length ? `WHERE ${where.join(' AND ')}` : '', orderSql: sort ? `ORDER BY ${sort}` : '', params };
};

const router = express.Router();

// "I have read this" on an announcement, and who has done so.
const announcementFor = async (req) => {
  const f = readFilter('announcements', MODULES.announcements, req.user);
  const a = (await query(`SELECT * FROM announcements WHERE ${[...f.where, 'id = ?'].join(' AND ')}`, [...f.params, req.params.id]))[0];
  if (!a) throw notFound('Announcement not found');
  return a;
};
router.post('/announcements/:id/ack', writeLimiter, requireFeature('announcements'), h(async (req, res) => {
  const a = await announcementFor(req);
  await query('INSERT IGNORE INTO announcement_acks (id, announcement_id, user_id, acked_at) VALUES (?, ?, ?, UTC_TIMESTAMP())', [`${a.id}:${req.user.id}`.slice(0, 110), a.id, req.user.id]);
  res.json({ success: true });
}));
router.get('/announcements/:id/acks', requirePerm('hr.announce'), h(async (req, res) => {
  const a = await announcementFor(req);
  const rows = await query(
    `SELECT u.id, u.full_name, u.department, k.acked_at FROM users u LEFT JOIN announcement_acks k ON k.user_id = u.id AND k.announcement_id = ?
      WHERE u.is_active = TRUE AND (? IN ('', 'ALL') OR (? = 'DEPT' AND u.department = ?) OR (? = 'ROLE' AND u.role = ?)) ORDER BY k.acked_at IS NOT NULL, u.full_name`,
    [a.id, a.audience || '', a.audience || '', a.audience_value || '', a.audience || '', a.audience_value || '']);
  res.json(rowsOut('announcement_acks', rows));
}));

for (const [m, mod] of Object.entries(MODULES)) {
  if (m === 'users') continue;                 // dedicated router (routes/users.js)
  const allow = (perm) => (req, _res, next) => next(mayUse(m, req.user, perm) ? undefined : forbidden());

  router.get(`/${m}`, allow(mod.read), h(async (req, res) => {
    const { whereSql, orderSql, params } = await listQuery(m, req);
    if (req.query.page === undefined) return res.json(await shapeRows(m, await query(`SELECT * FROM \`${m}\` ${whereSql} ${orderSql} LIMIT ${MAX_ROWS}`, params), req.user));
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(500, Math.max(1, parseInt(req.query.limit, 10) || 50));
    const [rows, count] = await Promise.all([
      query(`SELECT * FROM \`${m}\` ${whereSql} ${orderSql} LIMIT ? OFFSET ?`, [...params, limit, (page - 1) * limit]),
      query(`SELECT COUNT(*) AS total FROM \`${m}\` ${whereSql}`, params)
    ]);
    res.json({ data: await shapeRows(m, rows, req.user), total: Number(count[0].total), page, limit });
  }));

  if (mod.write === false) continue;           // written only through dedicated routes

  router.post(`/${m}`, writeLimiter, allow(mod.write), h(async (req, res) => {
    const body = req.body || {};
    const forcedId = NATURAL_KEY_TABLES.has(m) && body.id ? String(body.id) : null;
    const { log, ...out } = await withTx(conn => createRecord(conn, req, m, body, forcedId));
    await audit(req, 'CREATE', m, out.id, log);
    res.status(201).json({ success: true, ...out });
  }));

  router.put(`/${m}/:id`, writeLimiter, allow(mod.write), h(async (req, res) => {
    const id = req.params.id, upsert = NATURAL_KEY_TABLES.has(m) && !!req.query.upsert;
    const { log, ...out } = await withTx(async (conn) => {
      if (upsert && !(await conn.query(`SELECT 1 FROM \`${m}\` WHERE id = ?`, [id])).length) return createRecord(conn, req, m, req.body || {}, id);
      return updateRecord(conn, req, m, id, req.body || {});
    });
    if (log.created || Object.keys(log.changes).length) await audit(req, log.created ? 'CREATE' : 'UPDATE', m, id, log);
    res.json({ success: true, ...out });
  }));

  router.delete(`/${m}/:id`, writeLimiter, allow(mod.remove || mod.write), h(async (req, res) => {
    const deleted = await withTx(conn => removeRecord(conn, req, m, req.params.id));
    await audit(req, 'DELETE', m, req.params.id, { deleted });
    res.json({ success: true });
  }));
}

module.exports = { router, listQuery, readFilter, audienceOf, shapeRows, createRecord, updateRecord, mayUse, SALARY_FIELDS, PRIVATE_FIELDS };
