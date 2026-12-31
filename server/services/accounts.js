'use strict';
const bcrypt = require('bcrypt');
const settings = require('../settings');
const { cleanRow, insertSql, updateSql } = require('../schema');
const { nextId } = require('../ids');
const { orgToday, utcNow } = require('../time');
const { bad, forbidden, notFound, conflict } = require('../http');
const { bumpUserCache, fetchRole, effectivePerms, overridesOf, jsonList } = require('../auth/middleware');
const { ALL_PERMISSIONS, LABELS } = require('../authz/permissions');
const { switchedOff } = require('../authz/features');
const sessions = require('../auth/sessions');

/**
 * Logins (users) and staff records (employees) describe the same person. All
 * writes that touch a login go through this file, so the access rules hold no
 * matter whether the change comes from Accounts, the Staff Directory or an import.
 */
const USERNAME = /^[A-Za-z0-9._-]{3,50}$/;
const USER_FIELDS = ['username', 'role', 'full_name', 'department', 'email', 'is_active', 'force_password_change',
  'shift_id', 'team_lead_id', 'manager_id', 'joining_date', 'designation', 'permission_overrides', 'scope_departments', 'remote_checkin'];
// login column -> staff-record column
const SHARED = {
  full_name: 'name', email: 'email', department: 'department', designation: 'role', joining_date: 'joining_date',
  is_active: 'is_active', team_lead_id: 'team_lead_id', manager_id: 'manager_id', shift_id: 'shift_id'
};
const SCOPE_RANK = { SELF: 0, TEAM: 1, DEPARTMENT: 2, ALL: 3 };
const ACCESS_FIELDS = ['role', 'permission_overrides', 'scope_departments'];
// The passwords people (and attackers) try first.
const COMMON = new Set(('password password1 password12 password123 passw0rd p@ssw0rd p@ssword1 12345678 123456789 1234567890 11111111 00000000 87654321 qwerty123 qwertyuiop '
  + 'qwerty12 asdfghjkl abc12345 abcd1234 a1b2c3d4 iloveyou1 welcome1 welcome123 admin123 admin1234 administrator changeme changeme1 letmein1 pakistan pakistan1 pakistan123 '
  + 'company123 office123 test1234 user1234 login123 xplocore xplocore1 xplocore123 smartstock 1q2w3e4r 1qaz2wsx zaq12wsx monkey123 dragon123 football1').split(' '));

/** Forget what is cached about an account, now and again once the change is really saved. */
const changed = (conn, id) => { bumpUserCache(id); conn.afterCommit?.push(() => bumpUserCache(id)); };
const same = (a, b) => String(a ?? '') === String(b ?? '');
const pick = (body, fields) => Object.fromEntries(fields.filter(k => k in body).map(k => [k, body[k]]));

const RULES = {
  ANY: [],
  MIXED: [[/\p{L}/u, 'a letter'], [/\d/, 'a number']],
  STRONG: [[/\p{Lu}/u, 'a capital letter'], [/\p{Ll}/u, 'a small letter'], [/\d/, 'a number'], [/[^\p{L}\d]/u, 'a symbol such as ! or #']]
};
/** The password rules an administrator chose in Settings. */
const validatePassword = (pw, username) => {
  const s = String(pw || ''), min = Math.max(8, Number(settings.get().password_min_length) || 8);
  if (s.length < min) throw bad(`Password must be at least ${min} characters`);
  if (Buffer.byteLength(s) > 72) throw bad('Password must be at most 72 characters');       // bcrypt ignores the rest
  const missing = (RULES[settings.get().password_rule] || RULES.MIXED).filter(([re]) => !re.test(s)).map(([, what]) => what);
  if (missing.length) throw bad(`Password must contain ${missing.join(' and ')}`);
  const name = String(username || '').toLowerCase();
  if (name && (s.toLowerCase() === name || (name.length > 3 && s.toLowerCase().includes(name)))) throw bad('Password must not contain the username');
  if (COMMON.has(s.toLowerCase())) throw bad('This password is too easy to guess. Choose another one.');
};
const validateUsername = async (conn, username, exceptId = '') => {
  if (!USERNAME.test(username)) throw bad('Username must be 3-50 letters, digits, dot, dash or underscore');
  const dupe = await conn.query('SELECT 1 FROM users WHERE username = ? AND id <> ?', [username, exceptId]);
  if (dupe.length) throw conflict('That username is already taken');
};

// ------------------------------------------------------------------ access rules
/** With the data scope "own things only" these show nobody but the person, so they give nothing away. */
const OWN_THINGS = new Set(['hr.view', 'hr.attendance', 'hr.leaves']);
/** What an account allows beyond the actor's own access, or null when nothing. */
const accessBeyond = async (actor, account) => {
  if (actor.isAdmin) return null;
  if (account.role === 'ADMIN') return 'administrator access';
  const role = await fetchRole(account.role), off = switchedOff();
  // The administrator can allow others to hand out a role that carries more than they have.
  const trusted = role.delegable && !role.perms.has('system.settings') && !role.perms.has('system.roles');
  const extra = trusted ? overridesOf(account).add : [...effectivePerms(role, account)];
  for (const p of extra) if (!actor.perms.has(p) && !off.has(p) && !(role.scope === 'SELF' && OWN_THINGS.has(p))) return `"${LABELS[p] || p}"`;
  if (trusted) return null;
  if ((SCOPE_RANK[role.scope] ?? 0) > (SCOPE_RANK[actor.scope] ?? 0)) return 'a wider data scope';
  if (extra.some(p => p.startsWith('inv.')) && (SCOPE_RANK[role.assetScope] ?? 0) > (SCOPE_RANK[actor.assetScope] ?? 0)) return 'assets of other departments';
  if (actor.scope !== 'ALL' && jsonList(account.scope_departments).some(d => !(actor.departments || []).includes(d))) return 'departments';
  return null;
};
/** A non-admin may only hand out access they have themselves. */
const assertMayGive = async (conn, actor, account) => {
  if (!(await conn.query('SELECT 1 FROM roles WHERE id = ?', [account.role])).length) throw bad(`Role "${account.role}" does not exist`);
  const extra = await accessBeyond(actor, account);
  if (extra) throw forbidden(`Only an administrator can give this access: it includes ${extra}, which you do not have. An administrator can allow it under Roles & Permissions.`);
};
/** Password, e-mail, username and role decide who controls a login. */
const assertMayControl = async (actor, account) => {
  if (account.id === actor.id) return;
  const extra = await accessBeyond(actor, account);
  if (extra) throw forbidden(`This account has ${extra}, which you do not have, so you cannot change its sign-in details`);
};
/** Exceptions and extra departments arrive as lists; keep only what exists. */
const cleanAccess = async (conn, patch) => {
  if ('permission_overrides' in patch) {
    const raw = typeof patch.permission_overrides === 'string' ? overridesOf(patch) : (patch.permission_overrides || {});
    const only = (v) => Array.from(new Set([].concat(v || []).map(String))).filter(k => ALL_PERMISSIONS.includes(k));
    const add = only(raw.add), remove = only(raw.remove).filter(k => !add.includes(k));
    patch.permission_overrides = add.length || remove.length ? JSON.stringify({ add, remove }) : null;
  }
  if ('scope_departments' in patch) {
    const raw = Array.isArray(patch.scope_departments) ? patch.scope_departments.map(String) : jsonList(patch.scope_departments);
    const known = new Set((await conn.query('SELECT name FROM departments')).map(d => d.name));
    const list = Array.from(new Set(raw)).filter(d => known.has(d));
    patch.scope_departments = list.length ? JSON.stringify(list) : null;
  }
  return patch;
};
const assertNotLastAdmin = async (conn, actor, account) => {
  if (account.role !== 'ADMIN' || !account.is_active) return;
  if (account.id === actor.id) throw bad('You cannot remove your own administrator access');
  const r = await conn.query("SELECT COUNT(*) AS c FROM users WHERE role = 'ADMIN' AND is_active = TRUE AND id <> ?", [account.id]);
  if (!Number(r[0].c)) throw bad('At least one active administrator is required');
};
/** Moving yourself to another department would move your own data scope with it. */
const assertOwnScopeUnchanged = (actor, isOwn, from, to) => {
  if (isOwn && !actor.isAdmin && actor.scope === 'DEPARTMENT' && to !== undefined && !same(from, to)) {
    throw forbidden('You cannot change your own department');
  }
};

// ------------------------------------------------------------------ keeping both sides in step
/** An inactive person has a leaving date (payroll needs it for the last month); an active one has no past one. */
const syncLeavingDate = (conn, employeeId) => conn.query(
  `UPDATE employees SET leaving_date = CASE
      WHEN is_active = 0 THEN COALESCE(leaving_date, ?)
      WHEN leaving_date < ? THEN NULL ELSE leaving_date END WHERE id = ?`, [orgToday(), orgToday(), employeeId]);

/** Lists keep a person's name next to the id: follow a rename. */
const followName = async (conn, { user_id, employee_id }, name) => {
  if (!name) return;
  if (employee_id) {
    await conn.query('UPDATE items SET assignedTo = ? WHERE assigned_employee_id = ? AND assignedTo <> ?', [name, employee_id, name]);
    await conn.query('UPDATE loans SET employee_name = ? WHERE employee_id = ?', [name, employee_id]);
    await conn.query('UPDATE maintenance_logs SET holder_name = ? WHERE holder_employee_id = ?', [name, employee_id]);
    await conn.query('UPDATE license_seats SET person_name = ? WHERE employee_id = ?', [name, employee_id]);
  }
  for (const t of ['attendance', 'leave_requests']) {
    await conn.query(`UPDATE \`${t}\` SET username = ? WHERE (employee_id = ? OR user_id = ?) AND username <> ?`, [name, employee_id || '', user_id || '', name]);
  }
};

/** Copy the shared fields of a login onto its staff record (creating one when asked). */
const syncEmployee = async (conn, userId, u, { create = false, salary } = {}) => {
  const emp = {};
  for (const [from, to] of Object.entries(SHARED)) if (from in u) emp[to] = u[from];
  const existing = await conn.query('SELECT id FROM employees WHERE user_id = ? LIMIT 1', [userId]);
  if (existing.length) {
    const q = updateSql('employees', cleanRow('employees', emp), existing[0].id);
    if (!q.empty) await conn.query(q.sql, q.params);
    if ('is_active' in emp) await syncLeavingDate(conn, existing[0].id);
    await followName(conn, { user_id: userId, employee_id: existing[0].id }, emp.name);
    return existing[0].id;
  }
  if (!create) return null;
  const id = await nextId(conn, 'employees');
  const q = insertSql('employees', cleanRow('employees', {
    ...emp, id, user_id: userId, base_salary: salary?.base_salary ?? 0,
    probation_months: salary?.probation_months ?? settings.get().default_probation_months ?? 3
  }));
  await conn.query(q.sql, q.params);
  return id;
};

/** Check a staff-record edit against the login it is linked to (before saving). */
const assertMayEditLinkedStaff = async (conn, actor, cur, data) => {
  const { can } = require('../authz/permissions');
  assertOwnScopeUnchanged(actor, cur.user_id === actor.id, cur.department, data.department);
  if (!cur.user_id) return;
  const edited = [...Object.values(SHARED), 'leaving_date'].filter(k => k in data && !same(cleanRow('employees', { [k]: data[k] })[k], cur[k]));
  if (!edited.length) return;
  const account = (await conn.query('SELECT id, role, is_active, permission_overrides, scope_departments FROM users WHERE id = ?', [cur.user_id]))[0];
  if (!account) return;
  if (account.role === 'ADMIN' && !actor.isAdmin) throw forbidden('Only an administrator can change an administrator\'s details');
  if (edited.includes('email')) {
    if (!can(actor, 'hr.users')) throw forbidden('This person has a login. Changing its e-mail needs the "Manage accounts" permission.');
    await assertMayControl(actor, account);
  }
  if (edited.includes('is_active') || (edited.includes('leaving_date') && data.leaving_date)) await assertNotLastAdmin(conn, actor, account);
};
/** Copy the shared fields of a saved staff record onto its login. */
const syncAccount = async (conn, row, before) => {
  if (row.name !== before.name) await followName(conn, { user_id: row.user_id, employee_id: row.id }, row.name);
  if (!row.user_id) return;
  const cols = Object.entries(SHARED);
  await conn.query(`UPDATE users SET ${cols.map(([c]) => `\`${c}\` = ?`).join(', ')} WHERE id = ?`, [...cols.map(([, c]) => row[c]), row.user_id]);
  if (before.is_active && !row.is_active) await sessions.endAll(conn, row.user_id);
  changed(conn, row.user_id);
};

// ------------------------------------------------------------------ create / update
const createAccount = async (conn, actor, input, { salary } = {}) => {
  // Giving a login to someone who already has a staff record: start from it.
  let emp = null, body = input;
  if (input.employee_id) {
    emp = (await conn.query('SELECT * FROM employees WHERE id = ? FOR UPDATE', [input.employee_id]))[0];
    if (!emp) throw bad('Staff record not found');
    if (emp.user_id) throw conflict('That staff record already has an account');
    body = { ...input };
    for (const [to, from] of Object.entries(SHARED)) if (body[to] === undefined || body[to] === null || body[to] === '') body[to] = emp[from];
  }
  const username = String(body.username || '').trim();
  await validateUsername(conn, username);
  if (!String(body.full_name || '').trim()) throw bad('Full name is required');
  validatePassword(body.password, username);
  const role = String(body.role || 'STAFF');
  body = await cleanAccess(conn, { ...body, role });
  await assertMayGive(conn, actor, body);
  const id = await nextId(conn, 'users');
  const row = cleanRow('users', {
    ...pick(body, USER_FIELDS), id, username, role,
    password: await bcrypt.hash(String(body.password), 10),
    is_active: body.is_active ?? true,
    joining_date: body.joining_date || orgToday(),
    force_password_change: body.force_password_change ?? true, password_changed_at: utcNow()
  });
  const q = insertSql('users', row);
  await conn.query(q.sql, q.params);
  if (!emp) return { id, employee_id: await syncEmployee(conn, id, row, { create: true, salary }) };

  // Their history was filed under the staff record alone: attach it to the login too.
  await conn.query('UPDATE employees SET user_id = ? WHERE id = ?', [id, emp.id]);
  for (const t of ['attendance', 'leave_requests', 'leave_balances']) {
    await conn.query(`UPDATE \`${t}\` SET user_id = ? WHERE employee_id = ? AND user_id IS NULL`, [id, emp.id]);
  }
  await syncEmployee(conn, id, row);
  return { id, employee_id: emp.id };
};

const updateAccount = async (conn, actor, id, body) => {
  const cur = (await conn.query('SELECT * FROM users WHERE id = ? FOR UPDATE', [id]))[0];
  if (!cur) throw notFound('User not found');
  if (cur.role === 'ADMIN' && !actor.isAdmin) throw forbidden('Only an administrator can edit an administrator account');
  const patch = await cleanAccess(conn, pick(body, USER_FIELDS));
  if ('username' in patch) patch.username = String(patch.username).trim();
  if ('full_name' in patch && !String(patch.full_name || '').trim()) throw bad('Full name is required');
  const accessChanged = ACCESS_FIELDS.some(k => k in patch && !same(patch[k], cur[k]));
  if (body.password || accessChanged || ['username', 'email'].some(k => k in patch && !same(patch[k], cur[k]))) await assertMayControl(actor, cur);
  assertOwnScopeUnchanged(actor, id === actor.id, cur.department, patch.department);
  if ('username' in patch && patch.username !== cur.username) await validateUsername(conn, patch.username, id);
  if (accessChanged) {
    if (id === actor.id && !actor.isAdmin) throw forbidden('You cannot change your own role or permissions');
    await assertMayGive(conn, actor, { ...cur, ...patch, role: String(patch.role ?? cur.role) });
  }
  const row = cleanRow('users', patch);
  if (('role' in row && row.role !== 'ADMIN') || ('is_active' in row && !row.is_active)) await assertNotLastAdmin(conn, actor, cur);
  let revoke = ('role' in row && row.role !== cur.role) || ('is_active' in row && !row.is_active);
  if (body.password) {
    validatePassword(body.password, row.username || cur.username);
    row.password = await bcrypt.hash(String(body.password), 10);
    row.password_changed_at = utcNow();
    revoke = true;
  }
  const q = updateSql('users', row, id);
  if (!q.empty) await conn.query(q.sql, q.params);
  if (revoke && id !== actor.id) await sessions.endAll(conn, id);
  await syncEmployee(conn, id, row, { create: true });    // salary and probation are never touched here
  changed(conn, id);
  return { before: cur, after: row };
};

const deleteAccount = async (conn, actor, id) => {
  if (id === actor.id) throw bad('You cannot delete your own account');
  const cur = (await conn.query('SELECT id, role, is_active, permission_overrides, scope_departments FROM users WHERE id = ? FOR UPDATE', [id]))[0];
  if (!cur) throw notFound('User not found');
  if (cur.role === 'ADMIN' && !actor.isAdmin) throw forbidden('Only an administrator can delete an administrator account');
  await assertMayControl(actor, cur);
  await assertNotLastAdmin(conn, actor, cur);
  await conn.query('DELETE FROM users WHERE id = ?', [id]);
  await sessions.endAll(conn, id);
  // History stays, linked to the staff record, which is kept but marked inactive.
  await conn.query('UPDATE employees SET is_active = 0, leaving_date = COALESCE(leaving_date, ?), user_id = NULL WHERE user_id = ?', [orgToday(), id]);
  for (const t of ['attendance', 'leave_requests', 'leave_balances']) await conn.query(`UPDATE \`${t}\` SET user_id = NULL WHERE user_id = ?`, [id]);
  await conn.query('DELETE FROM notifications WHERE recipient_id = ?', [id]);
  for (const t of ['users', 'employees']) {
    for (const c of ['team_lead_id', 'manager_id']) await conn.query(`UPDATE \`${t}\` SET ${c} = NULL WHERE ${c} = ?`, [id]);
  }
  changed(conn, id);
};

module.exports = {
  validatePassword, accessBeyond, assertMayControl, followName, syncEmployee, syncLeavingDate, assertMayEditLinkedStaff, syncAccount,
  createAccount, updateAccount, deleteAccount
};
