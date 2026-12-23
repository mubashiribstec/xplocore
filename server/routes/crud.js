'use strict';
const express = require('express');
const fs = require('fs');
const path = require('path');
const config = require('../config');
const { query, withTx } = require('../db');
const { cleanRow, rowsOut, insertSql, updateSql, columnsOf } = require('../schema');
const { nextId } = require('../ids');
const { logAudit } = require('../audit');
const { h, bad, forbidden, notFound, conflict, writeLimiter } = require('../http');
const { MODULES, NATURAL_KEY_TABLES, ALL_PERMISSIONS, SCOPES, can } = require('../authz/permissions');
const { personScope, employeeScope, isSelf, assertPersonInScope } = require('../authz/scope');
const { bumpRoleCache, bumpUserCache } = require('../auth/middleware');
const { orgNow, orgToday, utcNow } = require('../time');
const { THEME_COLORS } = require('../constants');
const accounts = require('../services/accounts');
const attendance = require('../services/attendance');
const inventory = require('../services/inventory');

const SEARCHABLE = {
  employees: ['id', 'name', 'email', 'department', 'role'],
  items: ['id', 'name', 'model', 'serial', 'category', 'location', 'assignedTo', 'department'],
  suppliers: ['name', 'contact_person', 'email', 'category'],
  departments: ['name', 'manager', 'head'],
  attendance: ['username', 'status', 'location'],
  movements: ['item', 'employee', 'department', 'status'],
  maintenance_logs: ['itemId', 'issueType', 'description', 'status'],
  leave_requests: ['username', 'leave_type', 'status'],
  gate_passes: ['itemName', 'personName', 'status'],
  budgets: ['person_name', 'category'],
  licenses: ['softwareName', 'supplier'],
  roles: ['label', 'description'],
  salary_history: ['employee_name', 'month_year'],
  attendance_delete_requests: ['requested_by', 'status'],
  holidays: ['label', 'type'], shifts: ['label'],
  lookup_options: ['category', 'value', 'label'],
  announcements: ['title', 'body', 'type']
};
const ORDER = {
  attendance: 'date DESC, check_in DESC', movements: 'date DESC', leave_requests: 'start_date DESC',
  announcements: 'pinned DESC, posted_at DESC', salary_history: 'payment_date DESC', holidays: 'date',
  lookup_options: 'category, sort_order', attendance_delete_requests: 'timestamp DESC',
  maintenance_logs: 'startDate DESC', gate_passes: 'date DESC', employees: 'name', departments: 'name'
};
const DATE_COLUMN = { attendance: 'date', movements: 'date', leave_requests: 'start_date', salary_history: 'payment_date', gate_passes: 'date' };
const MAX_ROWS = 20000;
const SALARY_FIELDS = ['base_salary', 'probation_months', 'last_increment_date'];
// Only for HR, payroll and the person themselves.
const PRIVATE_FIELDS = ['national_id', 'address', 'emergency_contact', 'bank_account'];
const colorOk = (c) => !c || THEME_COLORS.includes(c);
const hhmm = (v) => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(v || ''));

// ------------------------------------------------------------------ per-table rules
const HOOKS = {
  items: inventory.itemHooks,
  maintenance_logs: inventory.maintenanceHooks,
  gate_passes: inventory.gatePassHooks,

  employees: {
    deny: ['user_id'],
    strip(req, data) { if (!can(req.user, 'hr.salaries')) for (const k of SALARY_FIELDS) delete data[k]; },
    async beforeCreate(conn, req, data) {
      if (!String(data.name || '').trim()) throw bad('Name is required');
      this.strip(req, data);
      if (!('base_salary' in data)) data.base_salary = 0;
      if (!data.joining_date) data.joining_date = orgToday();
      if (req.user.scope === 'DEPARTMENT' && !req.user.isAdmin && data.department !== req.user.department) {
        throw forbidden('You can only add staff to your own department');
      }
    },
    async beforeUpdate(conn, req, data, cur) {
      await assertPersonInScope(conn, req.user, { employee_id: cur.id, user_id: cur.user_id });
      this.strip(req, data);
      if (!req.user.isAdmin && isSelf(req.user, { employee_id: cur.id, user_id: cur.user_id })) {
        const next = cleanRow('employees', data);
        if (SALARY_FIELDS.some(k => k in next && String(next[k] ?? '') !== String(cur[k] ?? ''))) throw forbidden('You cannot change your own salary details');
      }
      const joined = data.joining_date ?? cur.joining_date;
      if (data.leaving_date && joined && String(data.leaving_date).slice(0, 10) < String(joined).slice(0, 10)) throw bad('The leaving date cannot be before the joining date');
      await accounts.assertMayEditLinkedStaff(conn, req.user, cur, data);
      // A leaving date that has already passed ends the employment right away.
      if (data.leaving_date && String(data.leaving_date).slice(0, 10) < orgToday() && !('is_active' in data && data.is_active && !cur.is_active)) data.is_active = false;
    },
    // The staff record and its login describe the same person: keep them in step.
    async afterUpdate(conn, req, row, cur) {
      if (!!row.is_active !== !!cur.is_active) await accounts.syncLeavingDate(conn, row.id);
      await accounts.syncAccount(conn, row, cur);
    },
    async beforeDelete(conn, req, cur) {
      await assertPersonInScope(conn, req.user, { employee_id: cur.id, user_id: cur.user_id });
      if (cur.user_id) throw conflict('This person has a login. Delete the user account first (the staff record is then kept as inactive).');
    },
    async afterDelete(conn, req, cur) {
      for (const t of ['attendance', 'leave_requests', 'leave_balances', 'salary_history']) {
        await conn.query(`UPDATE \`${t}\` SET employee_id = NULL WHERE employee_id = ?`, [cur.id]);
      }
      await conn.query('UPDATE items SET assigned_employee_id = NULL WHERE assigned_employee_id = ?', [cur.id]);
      await conn.query('DELETE FROM employee_documents WHERE employee_id = ?', [cur.id]);
      const dir = path.join(config.UPLOAD_DIR, 'employee-docs', String(cur.id).replace(/[^A-Za-z0-9_-]/g, '_'));
      fs.rm(dir, { recursive: true, force: true }, () => {});
    }
  },

  attendance: {
    async beforeCreate(conn, req, data) { Object.assign(data, await attendance.prepareManual(conn, req.user, data, null)); },
    async beforeUpdate(conn, req, data, cur) { Object.assign(data, await attendance.prepareManual(conn, req.user, data, cur)); },
    async beforeDelete(conn, req, cur) { await assertPersonInScope(conn, req.user, cur); }
  },

  departments: {
    async beforeCreate(conn, req, data) {
      if (!String(data.name || '').trim()) throw bad('Department name is required');
      const dupe = await conn.query('SELECT 1 FROM departments WHERE name = ?', [data.name]);
      if (dupe.length) throw conflict('A department with that name already exists');
    },
    async beforeUpdate(conn, req, data, cur) {
      if ('name' in data) {
        if (!String(data.name || '').trim()) throw bad('Department name is required');
        const dupe = await conn.query('SELECT 1 FROM departments WHERE name = ? AND id <> ?', [data.name, cur.id]);
        if (dupe.length) throw conflict('A department with that name already exists');
      }
    },
    async afterUpdate(conn, req, row, cur) {
      // Other tables store the department by name; follow a rename.
      if (row.name !== cur.name) {
        for (const t of ['users', 'employees', 'items']) await conn.query(`UPDATE \`${t}\` SET department = ? WHERE department = ?`, [row.name, cur.name]);
        await conn.query("UPDATE announcements SET audience_value = ? WHERE audience = 'DEPT' AND audience_value = ?", [row.name, cur.name]);
        bumpUserCache();
      }
    },
    async afterDelete(conn, req, cur) {
      for (const t of ['users', 'employees', 'items']) await conn.query(`UPDATE \`${t}\` SET department = '' WHERE department = ?`, [cur.name]);
      bumpUserCache();
    }
  },

  suppliers: {
    async beforeCreate(conn, req, data) { if (!String(data.name || '').trim()) throw bad('Supplier name is required'); },
    async afterUpdate(conn, req, row, cur) {
      if (row.name !== cur.name) for (const t of ['items', 'licenses']) await conn.query(`UPDATE \`${t}\` SET supplier = ? WHERE supplier = ?`, [row.name, cur.name]);
    },
    async afterDelete(conn, req, cur) {
      for (const t of ['items', 'licenses']) await conn.query(`UPDATE \`${t}\` SET supplier = NULL WHERE supplier = ?`, [cur.name]);
    }
  },

  budgets: {
    deny: ['spent_amount'],
    check(data) { if ('total_limit' in data && !(Number(data.total_limit) >= 0)) throw bad('Budget limit must be zero or more'); },
    async beforeCreate(conn, req, data) {
      if (!String(data.person_name || '').trim()) throw bad('Budget name is required');
      this.check(data); data._zero = true;
    },
    async afterCreate(conn, req, row) { await conn.query('UPDATE budgets SET spent_amount = 0 WHERE id = ?', [row.id]); },
    async beforeUpdate(conn, req, data) { this.check(data); },
    async afterDelete(conn, req, cur) { await conn.query('UPDATE items SET budget_id = NULL WHERE budget_id = ?', [cur.id]); }
  },

  licenses: {
    check(data) {
      for (const k of ['seatsTotal', 'seatsUsed', 'cost']) if (k in data && data[k] !== null && data[k] !== '' && !(Number(data[k]) >= 0)) throw bad(`${k} must be zero or more`);
      if (Number(data.seatsUsed) > Number(data.seatsTotal)) throw bad('Seats used cannot exceed total seats');
    },
    async beforeCreate(conn, req, data) { if (!String(data.softwareName || '').trim()) throw bad('Software name is required'); this.check(data); },
    async beforeUpdate(conn, req, data, cur) { this.check({ seatsTotal: cur.seatsTotal, seatsUsed: cur.seatsUsed, ...data }); }
  },

  roles: {
    check(req, data) {
      if (!req.user.isAdmin) delete data.delegable;
      if ('permissions' in data) {
        const keys = String(data.permissions || '').split(',').map(s => s.trim()).filter(Boolean);
        const unknown = keys.filter(k => !ALL_PERMISSIONS.includes(k) && k !== 'system.users');
        if (unknown.length) throw bad(`Unknown permission: ${unknown.join(', ')}`);
        data.permissions = Array.from(new Set(keys)).join(',');
      }
      if ('scope' in data && !SCOPES.includes(data.scope)) throw bad(`Scope must be one of ${SCOPES.join(', ')}`);
      if ('color' in data && !colorOk(data.color)) throw bad('Unknown colour');
    },
    async beforeCreate(conn, req, data) {
      if (!/^[A-Z][A-Z0-9_]{1,49}$/.test(String(data.id || ''))) throw bad('Role key must be 2-50 capital letters, digits or underscores');
      if (!String(data.label || '').trim()) throw bad('Role name is required');
      this.check(req, data);
      if (!data.scope) data.scope = 'SELF';
    },
    async beforeUpdate(conn, req, data, cur) {
      this.check(req, data);
      if (cur.id === 'ADMIN' && 'scope' in data && data.scope !== 'ALL') throw bad('The administrator role always has full scope');
    },
    async afterCreate() { bumpRoleCache(); },
    async afterUpdate() { bumpRoleCache(); },
    async beforeDelete(conn, req, cur) {
      if (cur.id === 'ADMIN') throw bad('The administrator role cannot be deleted');
      const used = await conn.query('SELECT COUNT(*) AS c FROM users WHERE role = ?', [cur.id]);
      if (Number(used[0].c) > 0) throw conflict(`${used[0].c} user(s) still have this role. Move them to another role first.`);
    },
    async afterDelete() { bumpRoleCache(); }
  },

  shifts: {
    check(data) {
      for (const k of ['start_time', 'end_time']) if (k in data && !hhmm(data[k])) throw bad('Shift times must be HH:MM');
      if ('working_days' in data) {
        // 0 = Sunday … 6 = Saturday; 7 is accepted as another name for Sunday.
        const days = String(data.working_days || '').split(',').filter(Boolean).map(Number).map(n => (n === 7 ? 0 : n));
        if (!days.length || days.some(n => !(n >= 0 && n <= 6))) throw bad('Choose at least one working day');
        data.working_days = Array.from(new Set(days)).sort().join(',');
      }
      if ('grace_minutes' in data && !(Number(data.grace_minutes) >= 0 && Number(data.grace_minutes) <= 240)) throw bad('Grace minutes must be between 0 and 240');
    },
    async beforeCreate(conn, req, data) { if (!String(data.label || '').trim()) throw bad('Shift name is required'); this.check(data); },
    async beforeUpdate(conn, req, data) { this.check(data); },
    async afterDelete(conn, req, cur) { for (const t of ['users', 'employees']) await conn.query(`UPDATE \`${t}\` SET shift_id = NULL WHERE shift_id = ?`, [cur.id]); bumpUserCache(); }
  },

  holidays: {
    async beforeCreate(conn, req, data) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(data.date || ''))) throw bad('Holiday date is required');
      if (!String(data.label || '').trim()) throw bad('Holiday name is required');
      const dupe = await conn.query('SELECT label FROM holidays WHERE date = ?', [data.date]);
      if (dupe.length) throw conflict(`${data.date} is already marked as "${dupe[0].label}"`);
    }
  },

  lookup_options: {
    async beforeCreate(conn, req, data) {
      if (!/^[A-Z_]{2,40}$/.test(String(data.category || ''))) throw bad('Invalid category');
      if (!String(data.value || '').trim() || !String(data.label || '').trim()) throw bad('Value and label are required');
      const dupe = await conn.query('SELECT 1 FROM lookup_options WHERE category = ? AND value = ?', [data.category, data.value]);
      if (dupe.length) throw conflict('That value already exists in this list');
    }
  },

  announcements: {
    deny: ['posted_by', 'posted_by_name', 'posted_at'],
    async beforeCreate(conn, req, data) {
      if (!String(data.title || '').trim()) throw bad('Title is required');
      data._author = true;
    },
    async afterCreate(conn, req, row) {
      await conn.query('UPDATE announcements SET posted_by = ?, posted_by_name = ?, posted_at = ? WHERE id = ?', [req.user.id, req.user.full_name, utcNow(), row.id]);
    }
  }
};

// ------------------------------------------------------------------ read helpers
const readFilter = (m, mod, user) => {
  const where = [], params = [];
  let sc = null;
  if (mod.scoped === 'person') sc = personScope(user);
  else if (mod.scoped === 'employee') sc = employeeScope(user);
  else if (mod.scoped === 'salary') {
    const e = employeeScope(user);
    if (e) sc = { sql: `employee_id IN (SELECT id FROM employees WHERE ${e.sql})`, params: e.params };
  }
  else if (mod.scoped === 'request') {
    const p = personScope(user);
    if (!can(user, 'hr.attendance.manage')) sc = { sql: 'user_id = ?', params: [user.id] };
    else if (p) sc = { sql: `(user_id = ? OR attendance_id IN (SELECT id FROM attendance WHERE ${p.sql}))`, params: [user.id, ...p.params] };
  }
  if (sc) { where.push(sc.sql); params.push(...sc.params); }
  if (m === 'announcements' && !can(user, 'hr.announce')) {
    where.push("(audience IS NULL OR audience = 'ALL' OR (audience = 'DEPT' AND audience_value = ?) OR (audience = 'ROLE' AND audience_value = ?))");
    params.push(user.department || '', user.role);
    where.push('(expires_at IS NULL OR expires_at > ?)');
    params.push(orgNow());
  }
  return { where, params };
};

const shapeRows = (m, rows, user) => {
  const out = rowsOut(m, rows);
  if (m === 'employees') {
    const hide = [...(can(user, 'hr.salaries') ? [] : SALARY_FIELDS), ...(can(user, ['hr.salaries', 'hr.employees.manage']) ? [] : PRIVATE_FIELDS)];
    for (const r of out) if (r.user_id !== user.id) for (const k of hide) delete r[k];
  }
  return out;
};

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
  return { id, ...((hooks.afterCreate && await hooks.afterCreate(conn, req, saved)) || {}) };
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
  return { id, ...((hooks.afterUpdate && await hooks.afterUpdate(conn, req, saved, cur)) || {}), fields: Object.keys(row) };
};

// ------------------------------------------------------------------ routes
const router = express.Router();

for (const [m, mod] of Object.entries(MODULES)) {
  if (m === 'users') continue;                 // dedicated router (routes/users.js)
  const hooks = HOOKS[m] || {};

  router.get(`/${m}`, h(async (req, res) => {
    if (!can(req.user, mod.read)) throw forbidden();
    const { where, params } = readFilter(m, mod, req.user);
    const search = String(req.query.search || '').trim();
    if (search && SEARCHABLE[m]) {
      where.push(`(${SEARCHABLE[m].map(c => `\`${c}\` LIKE ?`).join(' OR ')})`);
      SEARCHABLE[m].forEach(() => params.push(`%${search}%`));
    }
    if (req.query.status && columnsOf(m).includes('status')) { where.push('`status` = ?'); params.push(String(req.query.status)); }
    const dc = DATE_COLUMN[m];
    if (dc && req.query.from) { where.push(`\`${dc}\` >= ?`); params.push(String(req.query.from)); }
    if (dc && req.query.to) { where.push(`\`${dc}\` <= ?`); params.push(String(req.query.to).length === 10 && m === 'movements' ? `${req.query.to} 23:59:59` : String(req.query.to)); }
    for (const k of ['user_id', 'employee_id', 'itemId', 'category']) {
      if (req.query[k] && columnsOf(m).includes(k)) { where.push(`\`${k}\` = ?`); params.push(String(req.query[k])); }
    }
    if (m === 'movements' && req.query.item_id) {
      // Entries from before 2.0 only carry the asset's name.
      where.push('(item_id = ? OR (item_id IS NULL AND item = (SELECT name FROM items WHERE id = ?)))');
      params.push(String(req.query.item_id), String(req.query.item_id));
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const orderSql = ORDER[m] ? `ORDER BY ${ORDER[m]}` : '';
    if (req.query.page !== undefined) {
      const page = Math.max(1, parseInt(req.query.page, 10) || 1);
      const limit = Math.min(500, Math.max(1, parseInt(req.query.limit, 10) || 50));
      const [rows, count] = await Promise.all([
        query(`SELECT * FROM \`${m}\` ${whereSql} ${orderSql} LIMIT ? OFFSET ?`, [...params, limit, (page - 1) * limit]),
        query(`SELECT COUNT(*) AS total FROM \`${m}\` ${whereSql}`, params)
      ]);
      return res.json({ data: shapeRows(m, rows, req.user), total: Number(count[0].total), page, limit });
    }
    res.json(shapeRows(m, await query(`SELECT * FROM \`${m}\` ${whereSql} ${orderSql} LIMIT ${MAX_ROWS}`, params), req.user));
  }));

  if (mod.write === false) continue;           // written only through dedicated routes

  router.post(`/${m}`, writeLimiter, h(async (req, res) => {
    if (!can(req.user, mod.write)) throw forbidden();
    const body = req.body || {};
    const forcedId = NATURAL_KEY_TABLES.has(m) && body.id ? String(body.id) : null;
    const out = await withTx(conn => createRecord(conn, req, m, body, forcedId));
    await logAudit(req.user.id, 'CREATE', m, out.id);
    res.status(201).json({ success: true, ...out });
  }));

  router.put(`/${m}/:id`, writeLimiter, h(async (req, res) => {
    if (!can(req.user, mod.write)) throw forbidden();
    const id = req.params.id;
    const upsert = NATURAL_KEY_TABLES.has(m) && !!req.query.upsert;
    const { fields, created, ...out } = await withTx(async (conn) => {
      if (upsert && !(await conn.query(`SELECT 1 FROM \`${m}\` WHERE id = ?`, [id])).length) {
        return { ...(await createRecord(conn, req, m, req.body || {}, id)), created: true };
      }
      return updateRecord(conn, req, m, id, req.body || {});
    });
    await logAudit(req.user.id, created ? 'CREATE' : 'UPDATE', m, id, fields?.join(','));
    res.json({ success: true, ...out });
  }));

  router.delete(`/${m}/:id`, writeLimiter, h(async (req, res) => {
    if (!can(req.user, mod.write)) throw forbidden();
    const id = req.params.id;
    await withTx(async (conn) => {
      const cur = (await conn.query(`SELECT * FROM \`${m}\` WHERE id = ? FOR UPDATE`, [id]))[0];
      if (!cur) throw notFound('Record not found');
      if (hooks.beforeDelete) await hooks.beforeDelete(conn, req, cur);
      await conn.query(`DELETE FROM \`${m}\` WHERE id = ?`, [id]);
      if (hooks.afterDelete) await hooks.afterDelete(conn, req, cur);
    });
    await logAudit(req.user.id, 'DELETE', m, id);
    res.json({ success: true });
  }));
}

module.exports = { router, readFilter, shapeRows, createRecord, updateRecord };
