'use strict';
const { bad, forbidden, conflict } = require('../http');
const { ALL_PERMISSIONS, LABELS, SCOPES, ASSET_SCOPES, expand } = require('../authz/permissions');
const { bumpRoleCache, bumpUserCache, jsonList } = require('../auth/middleware');
const { THEME_COLORS } = require('../constants');
const { utcNow, orgToday } = require('../time');
const custom = require('./custom');
const { notifyAudience } = require('./notify');

/** Rules for the simple lists. Each entry holds the hooks routes/crud.js calls around a write. */
const colorOk = (c) => !c || THEME_COLORS.includes(c);
const hhmm = (v) => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(v || ''));
const filled = (v) => !!String(v ?? '').trim();
const count = async (conn, sql, params) => Number((await conn.query(sql, params))[0].c);
const unique = async (conn, table, column, value, exceptId, message) => {
  if ((await conn.query(`SELECT 1 FROM \`${table}\` WHERE \`${column}\` = ? AND id <> ?`, [value, exceptId || ''])).length) throw conflict(message);
};
const notNegative = (data, keys) => {
  for (const [k, label] of Object.entries(keys)) if (k in data && data[k] !== null && data[k] !== '' && !(Number(data[k]) >= 0)) throw bad(`${label} must be zero or more`);
};

// ------------------------------------------------------------------ departments, suppliers, budgets, licences
/** Accounts that look after further departments keep them by name: follow a rename, or take the department away. */
const changeScopes = async (conn, from, to) => {
  for (const u of await conn.query('SELECT id, scope_departments FROM users WHERE scope_departments IS NOT NULL')) {
    const list = jsonList(u.scope_departments);
    if (!list.includes(from)) continue;
    const now = list.flatMap(d => (d !== from ? [d] : to ? [to] : []));
    await conn.query('UPDATE users SET scope_departments = ? WHERE id = ?', [now.length ? JSON.stringify(now) : null, u.id]);
  }
};
const departments = {
  async beforeCreate(conn, req, data) {
    if (!filled(data.name)) throw bad('Department name is required');
    await unique(conn, 'departments', 'name', data.name, '', 'A department with that name already exists');
  },
  async beforeUpdate(conn, req, data, cur) {
    if (!('name' in data)) return;
    if (!filled(data.name)) throw bad('Department name is required');
    await unique(conn, 'departments', 'name', data.name, cur.id, 'A department with that name already exists');
  },
  async afterUpdate(conn, req, row, cur) {
    // Other tables store the department by name; follow a rename.
    if (row.name === cur.name) return;
    for (const t of ['users', 'employees', 'items', 'stock_checks', 'requests']) await conn.query(`UPDATE \`${t}\` SET department = ? WHERE department = ?`, [row.name, cur.name]);
    await conn.query("UPDATE announcements SET audience_value = ? WHERE audience = 'DEPT' AND audience_value = ?", [row.name, cur.name]);
    await changeScopes(conn, cur.name, row.name);
    conn.afterCommit.push(() => bumpUserCache());
  },
  async beforeDelete(conn, req, cur) {
    const n = await count(conn, 'SELECT COUNT(*) AS c FROM employees WHERE department = ? AND is_active = TRUE', [cur.name]);
    if (n > 0) throw conflict(`${n} active staff belong to ${cur.name}. Move them to another department first.`);
  },
  async afterDelete(conn, req, cur) {
    for (const t of ['users', 'employees', 'items']) await conn.query(`UPDATE \`${t}\` SET department = NULL WHERE department = ?`, [cur.name]);
    await conn.query('UPDATE budgets SET department_id = NULL WHERE department_id = ?', [cur.id]);
    await changeScopes(conn, cur.name);
    conn.afterCommit.push(() => bumpUserCache());
  }
};

const suppliers = {
  async check(conn, data, id) {
    if ('name' in data) {
      if (!filled(data.name)) throw bad('Supplier name is required');
      await unique(conn, 'suppliers', 'name', data.name, id, 'A supplier with that name already exists');
    }
    if (filled(data.rating) && !(Number(data.rating) >= 0 && Number(data.rating) <= 5)) throw bad('Rating must be between 0 and 5');
  },
  async beforeCreate(conn, req, data) { await this.check(conn, { name: '', ...data }, ''); },
  async beforeUpdate(conn, req, data, cur) {
    if (data.name === cur.name) delete data.name;        // two old suppliers may share a name; only new names must be unique
    await this.check(conn, data, cur.id);
  },
  async afterUpdate(conn, req, row, cur) {
    if (row.name !== cur.name) for (const t of ['items', 'licenses']) await conn.query(`UPDATE \`${t}\` SET supplier = ? WHERE supplier = ?`, [row.name, cur.name]);
  },
  async afterDelete(conn, req, cur) {
    for (const t of ['items', 'licenses']) await conn.query(`UPDATE \`${t}\` SET supplier = NULL WHERE supplier = ?`, [cur.name]);
  }
};

const budgets = {
  deny: ['spent_amount'],
  async beforeCreate(conn, req, data) {
    if (!filled(data.person_name)) throw bad('Budget name is required');
    notNegative(data, { total_limit: 'Budget limit' });
  },
  async beforeUpdate(conn, req, data) {
    if ('person_name' in data && !filled(data.person_name)) throw bad('Budget name is required');
    notNegative(data, { total_limit: 'Budget limit' });
  },
  async afterDelete(conn, req, cur) { await conn.query('UPDATE items SET budget_id = NULL WHERE budget_id = ?', [cur.id]); }
};

const licenses = {
  check(data) {
    notNegative(data, { seatsTotal: 'Total seats', seatsUsed: 'Seats used', cost: 'Cost' });
    if (Number(data.seatsUsed) > Number(data.seatsTotal)) throw bad('Seats used cannot exceed total seats');
  },
  async beforeCreate(conn, req, data) { if (!filled(data.softwareName)) throw bad('Software name is required'); this.check(data); },
  async beforeUpdate(conn, req, data, cur) {
    if ('softwareName' in data && !filled(data.softwareName)) throw bad('Software name is required');
    // With names behind the seats, the number in use is counted and no longer typed.
    if (await count(conn, 'SELECT COUNT(*) AS c FROM license_seats WHERE license_id = ?', [cur.id])) delete data.seatsUsed;
    this.check({ seatsTotal: cur.seatsTotal, seatsUsed: cur.seatsUsed, ...data });
  },
  async afterDelete(conn, req, cur) { await conn.query('DELETE FROM license_seats WHERE license_id = ?', [cur.id]); }
};

// ------------------------------------------------------------------ roles
const RANK = { SELF: 0, TEAM: 1, DEPARTMENT: 2, ALL: 3 };
const parsePerms = (v) => (Array.isArray(v) ? v : String(v || '').split(',')).map(s => String(s).trim()).filter(Boolean);
/** Someone who maintains roles without being administrator can never create access they lack. */
const assertWithinOwn = (user, role) => {
  if (user.isAdmin) return;
  const beyond = [...expand(parsePerms(role.permissions))].find(p => !user.perms.has(p));
  if (beyond) throw forbidden(`You cannot give the permission "${LABELS[beyond] || beyond}" because you do not have it yourself`);
  if ((RANK[role.scope] ?? 0) > (RANK[user.scope] ?? 0)) throw forbidden('You cannot give a wider data scope than your own');
  if ((RANK[role.asset_scope] ?? 3) > (RANK[user.assetScope] ?? 0)) throw forbidden('You cannot give access to more assets than your own');
};
const roles = {
  check(req, data) {
    if (!req.user.isAdmin) delete data.delegable;
    if ('permissions' in data) {
      const keys = parsePerms(data.permissions), unknown = keys.filter(k => !ALL_PERMISSIONS.includes(k));
      if (unknown.length) throw bad(`Unknown permission: ${unknown.join(', ')}`);
      data.permissions = Array.from(expand(keys)).join(',');
    }
    if ('scope' in data && !SCOPES.includes(data.scope)) throw bad(`Scope must be one of ${SCOPES.join(', ')}`);
    if ('asset_scope' in data && !ASSET_SCOPES.includes(data.asset_scope)) throw bad(`Asset scope must be one of ${ASSET_SCOPES.join(', ')}`);
    if ('label' in data && !filled(data.label)) throw bad('Role name is required');
    if ('color' in data && !colorOk(data.color)) throw bad('Unknown colour');
  },
  async beforeCreate(conn, req, data) {
    if (!/^[A-Z][A-Z0-9_]{1,49}$/.test(String(data.id || ''))) throw bad('Role key must be 2-50 capital letters, digits or underscores');
    this.check(req, { label: '', ...data });
    data.scope ||= 'SELF'; data.asset_scope ||= 'ALL';
    this.check(req, data);
    assertWithinOwn(req.user, data);
  },
  async beforeUpdate(conn, req, data, cur) {
    if (!req.user.isAdmin) {
      if (cur.id === 'ADMIN') throw forbidden('Only an administrator can change this role');
      if (cur.id === req.user.role) throw forbidden('You cannot change your own role');
      assertWithinOwn(req.user, cur);
    }
    this.check(req, data);
    // The administrator role always holds everything; only its name and colour can change.
    if (cur.id === 'ADMIN') { for (const k of ['permissions', 'scope', 'asset_scope', 'delegable']) delete data[k]; return; }
    assertWithinOwn(req.user, { ...cur, ...data });
  },
  async afterCreate(conn) { conn.afterCommit.push(bumpRoleCache); },
  async afterUpdate(conn) { conn.afterCommit.push(bumpRoleCache); },
  async beforeDelete(conn, req, cur) {
    if (cur.id === 'ADMIN') throw bad('The administrator role cannot be deleted');
    assertWithinOwn(req.user, cur);
    const used = await count(conn, 'SELECT COUNT(*) AS c FROM users WHERE role = ?', [cur.id]);
    if (used > 0) throw conflict(`${used} user(s) still have this role. Move them to another role first.`);
  },
  async afterDelete(conn) { conn.afterCommit.push(bumpRoleCache); }
};

// ------------------------------------------------------------------ calendar
const shifts = {
  check(data) {
    if ('label' in data && !filled(data.label)) throw bad('Shift name is required');
    for (const k of ['start_time', 'end_time']) if (k in data && !hhmm(data[k])) throw bad('Shift times must be HH:MM');
    if (data.start_time && data.start_time === data.end_time) throw bad('A shift cannot start and end at the same time');
    if ('working_days' in data) {
      // 0 = Sunday … 6 = Saturday; 7 is accepted as another name for Sunday.
      const days = String(data.working_days || '').split(',').filter(Boolean).map(Number).map(n => (n === 7 ? 0 : n));
      if (!days.length || days.some(n => !(n >= 0 && n <= 6))) throw bad('Choose at least one working day');
      data.working_days = Array.from(new Set(days)).sort().join(',');
    }
    if ('grace_minutes' in data && !(Number(data.grace_minutes) >= 0 && Number(data.grace_minutes) <= 240)) throw bad('Grace minutes must be between 0 and 240');
  },
  async beforeCreate(conn, req, data) { this.check({ label: '', ...data }); this.check(data); },
  async beforeUpdate(conn, req, data) { this.check(data); },
  async afterDelete(conn, req, cur) {
    for (const t of ['users', 'employees']) await conn.query(`UPDATE \`${t}\` SET shift_id = NULL WHERE shift_id = ?`, [cur.id]);
    conn.afterCommit.push(() => bumpUserCache());
  }
};

const holidays = {
  async check(conn, data, id) {
    if ('date' in data) {
      if (!/^\d{4}-\d{2}-\d{2}/.test(String(data.date || ''))) throw bad('Holiday date is required');
      const dupe = await conn.query('SELECT label FROM holidays WHERE date = ? AND id <> ?', [String(data.date).slice(0, 10), id]);
      if (dupe.length) throw conflict(`${String(data.date).slice(0, 10)} is already marked as "${dupe[0].label}"`);
    }
    if ('label' in data && !filled(data.label)) throw bad('Holiday name is required');
  },
  async beforeCreate(conn, req, data) { await this.check(conn, { date: '', label: '', ...data }, ''); },
  async beforeUpdate(conn, req, data, cur) { await this.check(conn, data, cur.id); },
  /** Leave that was already requested or approved takes one day more or less from now on. */
  async recount(conn, ...rows) {
    const dates = rows.flatMap(r => { const d = String(r.date).slice(0, 10), y = Number(orgToday().slice(0, 4)); return r.recurring ? [d, `${y}${d.slice(4)}`, `${y + 1}${d.slice(4)}`] : [d]; });
    return { leave_changed: await require('./leave').recountAround(conn, dates) };
  },
  async afterCreate(conn, req, row) { return this.recount(conn, row); },
  async afterUpdate(conn, req, row, cur) { return this.recount(conn, row, cur); },
  async afterDelete(conn, req, cur) { return this.recount(conn, cur); }
};

// ------------------------------------------------------------------ dropdown lists
/** Where the values of a list are stored, so that a change can be followed. */
const USED_IN = {
  LEAVE_TYPE: [['leave_requests', 'leave_type'], ['leave_balances', 'leave_type']],
  ASSET_CATEGORY: [['items', 'category'], ['stock_checks', 'category'], ['requests', 'category']],
  BUDGET_CATEGORY: [['budgets', 'category']],
  ISSUE_TYPE: [['maintenance_logs', 'issueType']],
  DOC_TYPE: [['employee_documents', 'type']],
  HOLIDAY_TYPE: [['holidays', 'type']],
  PAYMENT_METHOD: [['salary_history', 'payment_method']],
  JOB_TITLE: [['employees', 'role'], ['users', 'designation']],
  LOCATION: [['items', 'location'], ['stock_checks', 'location']],
  LEAVING_REASON: [['employees', 'leaving_reason']]
};
const lookup_options = {
  check(data) {
    if ('label' in data && !filled(data.label)) throw bad('A name is required');
    if ('value' in data && !filled(data.value)) throw bad('A value is required');
    if ('color' in data && !colorOk(data.color)) throw bad('Unknown colour');
    notNegative(data, { default_days: 'Days a year', carry_forward_max: 'Days carried over', notice_days: 'Notice', min_stock: 'Low stock', depreciation: 'Loss of value' });
    if (Number(data.depreciation) > 100) throw bad('Loss of value cannot be more than 100 % a year');
  },
  async beforeCreate(conn, req, data) {
    if (!USED_IN[data.category]) throw bad('Invalid category');
    if (!filled(data.value)) data.value = data.label;
    this.check({ label: '', value: '', ...data });
    if (data.category === 'LEAVE_TYPE') data.value = String(data.value).trim().toUpperCase().replace(/[^\p{L}\p{N}]+/gu, '_').slice(0, 20);
    if ((await conn.query('SELECT 1 FROM lookup_options WHERE category = ? AND value = ?', [data.category, data.value])).length) throw conflict('That entry already exists in this list');
  },
  async beforeUpdate(conn, req, data, cur) {
    delete data.category;
    this.check(data);
    if ('value' in data && data.value !== cur.value) {
      if (cur.value === 'UNPAID') throw bad('The software needs this entry; only its name can be changed');
      if ((await conn.query('SELECT 1 FROM lookup_options WHERE category = ? AND value = ? AND id <> ?', [cur.category, data.value, cur.id])).length) throw conflict('That entry already exists in this list');
    }
  },
  async afterUpdate(conn, req, row, cur) {
    if (row.value !== cur.value) for (const [t, c] of USED_IN[cur.category] || []) await conn.query(`UPDATE \`${t}\` SET \`${c}\` = ? WHERE \`${c}\` = ?`, [row.value, cur.value]);
  },
  async beforeDelete(conn, req, cur) {
    if (cur.value === 'UNPAID') throw bad('The software needs this entry. You can switch it off instead.');
    let used = 0;
    for (const [t, c] of USED_IN[cur.category] || []) used += await count(conn, `SELECT COUNT(*) AS c FROM \`${t}\` WHERE \`${c}\` = ?`, [cur.value]);
    if (used > 0) throw conflict(`"${cur.label}" is used by ${used} record(s). Switch it off instead: it then no longer appears in forms.`);
  }
};

// ------------------------------------------------------------------ own fields, letters, salary parts
const custom_fields = {
  check(data) {
    if ('label' in data && !filled(data.label)) throw bad('A name is required');
    if ('type' in data && !custom.TYPES.includes(data.type)) throw bad(`Type must be one of ${custom.TYPES.join(', ')}`);
    if (data.type === 'CHOICE' && 'options' in data && !custom.optionsOf(data).length) throw bad('Write at least one choice');
  },
  async beforeCreate(conn, req, data) {
    if (!custom.ENTITIES.includes(data.entity)) throw bad('Choose where the field belongs');
    data.type ||= 'TEXT';
    this.check({ label: '', options: '', ...data });
    if ((await conn.query('SELECT 1 FROM custom_fields WHERE entity = ? AND label = ?', [data.entity, data.label])).length) throw conflict('A field with that name already exists');
  },
  async beforeUpdate(conn, req, data, cur) { delete data.entity; this.check({ type: cur.type, ...data }); },
  async afterCreate(conn) { conn.afterCommit.push(custom.bump); },
  async afterUpdate(conn) { conn.afterCommit.push(custom.bump); },
  async beforeDelete(conn, req, cur) {
    const n = await count(conn, `SELECT COUNT(*) AS c FROM \`${cur.entity}\` WHERE custom LIKE ?`, [`%"${cur.id}"%`]);
    if (n > 0) throw conflict(`${n} record(s) have something written in "${cur.label}". Switch the field off instead, then nothing is lost.`);
  },
  async afterDelete(conn) { conn.afterCommit.push(custom.bump); }
};
const letter_templates = {
  async beforeCreate(conn, req, data) { if (!filled(data.name) || !filled(data.body)) throw bad('Name and text are required'); },
  async beforeUpdate(conn, req, data) { if (('name' in data && !filled(data.name)) || ('body' in data && !filled(data.body))) throw bad('Name and text are required'); }
};
const salary_components = {
  check(data) {
    if ('label' in data && !filled(data.label)) throw bad('A name is required');
    if ('kind' in data && !['EARNING', 'DEDUCTION'].includes(data.kind)) throw bad('Choose whether this is added or deducted');
    if ('method' in data && !['FIXED', 'PERCENT'].includes(data.method)) throw bad('Choose a fixed amount or a share of the salary');
    if ('applies_to' in data && !['ALL', 'SELECTED'].includes(data.applies_to)) throw bad('Choose who receives it');
    notNegative(data, { amount: 'Amount' });
    if (data.method === 'PERCENT' && Number(data.amount) > 100) throw bad('A share cannot be more than 100 %');
  },
  async beforeCreate(conn, req, data) { this.check({ label: '', ...data }); },
  async beforeUpdate(conn, req, data, cur) { this.check({ method: cur.method, amount: cur.amount, ...data }); },
  async afterDelete(conn, req, cur) { await conn.query('DELETE FROM employee_components WHERE component_id = ?', [cur.id]); }
};

// ------------------------------------------------------------------ announcements
const announcements = {
  deny: ['posted_by', 'posted_by_name', 'posted_at'],
  check(data) {
    if ('title' in data && !filled(data.title)) throw bad('Title is required');
    if ('audience' in data && data.audience && !['ALL', 'DEPT', 'ROLE'].includes(data.audience)) throw bad('Unknown audience');
    if (['DEPT', 'ROLE'].includes(data.audience) && !filled(data.audience_value)) throw bad('Choose who the announcement is for');
    // "Until the 30th" includes the 30th.
    if (/^\d{4}-\d{2}-\d{2}$/.test(String(data.expires_at || ''))) data.expires_at = `${data.expires_at} 23:59:59`;
  },
  async beforeCreate(conn, req, data) { this.check({ title: '', ...data }); this.check(data); },
  async beforeUpdate(conn, req, data) { this.check(data); },
  async afterCreate(conn, req, row) {
    await conn.query('UPDATE announcements SET posted_by = ?, posted_by_name = ?, posted_at = ? WHERE id = ?', [req.user.id, req.user.full_name, utcNow(), row.id]);
    await notifyAudience(conn, row, req.user);
  },
  async afterDelete(conn, req, cur) { await conn.query('DELETE FROM announcement_acks WHERE announcement_id = ?', [cur.id]); }
};

module.exports = {
  departments, suppliers, budgets, licenses, roles, shifts, holidays, lookup_options,
  custom_fields, letter_templates, salary_components, announcements
};
