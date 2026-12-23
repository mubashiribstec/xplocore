'use strict';
const bcrypt = require('bcrypt');
const settings = require('../settings');
const { cleanRow, insertSql, updateSql } = require('../schema');
const { nextId } = require('../ids');
const { orgToday } = require('../time');
const { bad, forbidden, notFound, conflict } = require('../http');
const { bumpUserCache, fetchRole } = require('../auth/middleware');

/**
 * Logins (users) and staff records (employees) describe the same person. All
 * writes that touch a login go through this file, so the access rules hold no
 * matter whether the change comes from Accounts, the Staff Directory or an import.
 */
const MIN_PASSWORD = 8;
const USERNAME = /^[A-Za-z0-9._-]{3,50}$/;
const USER_FIELDS = ['username', 'role', 'full_name', 'department', 'email', 'is_active', 'force_password_change',
  'shift_id', 'shift_start_time', 'team_lead_id', 'manager_id', 'joining_date', 'designation'];
// login column -> staff-record column
const SHARED = {
  full_name: 'name', email: 'email', department: 'department', designation: 'role', joining_date: 'joining_date',
  is_active: 'is_active', team_lead_id: 'team_lead_id', manager_id: 'manager_id', shift_id: 'shift_id'
};
const SCOPE_RANK = { SELF: 0, TEAM: 1, DEPARTMENT: 2, ALL: 3 };

const same = (a, b) => String(a ?? '') === String(b ?? '');
const pick = (body, fields) => Object.fromEntries(fields.filter(k => k in body).map(k => [k, body[k]]));

const validatePassword = (pw, username) => {
  const s = String(pw || '');
  if (s.length < MIN_PASSWORD) throw bad(`Password must be at least ${MIN_PASSWORD} characters`);
  if (Buffer.byteLength(s) > 72) throw bad('Password must be at most 72 characters');       // bcrypt ignores the rest
  if (username && s.toLowerCase() === String(username).toLowerCase()) throw bad('Password must not be the same as the username');
};
const validateUsername = async (conn, username, exceptId = '') => {
  if (!USERNAME.test(username)) throw bad('Username must be 3-50 letters, digits, dot, dash or underscore');
  const dupe = await conn.query('SELECT 1 FROM users WHERE username = ? AND id <> ?', [username, exceptId]);
  if (dupe.length) throw conflict('That username is already taken');
};

// ------------------------------------------------------------------ access rules
/** What a role allows beyond the actor's own access, or null when nothing. */
const accessBeyond = async (actor, roleId) => {
  if (actor.isAdmin) return null;
  if (roleId === 'ADMIN') return 'administrator access';
  const role = await fetchRole(roleId);
  if (role.delegable && !role.perms.has('system.settings')) return null;      // the administrator allowed it
  for (const p of role.perms) if (!actor.perms.has(p)) return `"${p}"`;
  if ((SCOPE_RANK[role.scope] ?? 0) > (SCOPE_RANK[actor.scope] ?? 0)) return 'a wider data scope';
  return null;
};
/** A non-admin may only hand out roles that carry no more access than their own. */
const assertMayAssignRole = async (conn, actor, roleId) => {
  if (!(await conn.query('SELECT 1 FROM roles WHERE id = ?', [roleId])).length) throw bad(`Role "${roleId}" does not exist`);
  const extra = await accessBeyond(actor, roleId);
  if (extra) throw forbidden(`Only an administrator can give this role: it includes ${extra}, which you do not have. An administrator can allow it under Roles & Permissions.`);
};
/** Password, e-mail, username and role decide who controls a login. */
const assertMayControl = async (actor, account) => {
  if (account.id === actor.id) return;
  const extra = await accessBeyond(actor, account.role);
  if (extra) throw forbidden(`This account has ${extra}, which you do not have, so you cannot change its sign-in details`);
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

/** Copy the shared fields of a login onto its staff record (creating one when asked). */
const syncEmployee = async (conn, userId, u, { create = false, salary } = {}) => {
  const emp = {};
  for (const [from, to] of Object.entries(SHARED)) if (from in u) emp[to] = u[from];
  const existing = await conn.query('SELECT id FROM employees WHERE user_id = ? LIMIT 1', [userId]);
  if (existing.length) {
    const q = updateSql('employees', cleanRow('employees', emp), existing[0].id);
    if (!q.empty) await conn.query(q.sql, q.params);
    if ('is_active' in emp) await syncLeavingDate(conn, existing[0].id);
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
  const changed = [...Object.values(SHARED), 'leaving_date'].filter(k => k in data && !same(cleanRow('employees', { [k]: data[k] })[k], cur[k]));
  if (!changed.length) return;
  const account = (await conn.query('SELECT id, role, is_active FROM users WHERE id = ?', [cur.user_id]))[0];
  if (!account) return;
  if (account.role === 'ADMIN' && !actor.isAdmin) throw forbidden('Only an administrator can change an administrator\'s details');
  if (changed.includes('email')) {
    if (!can(actor, 'hr.users')) throw forbidden('This person has a login. Changing its e-mail needs the "Manage accounts" permission.');
    await assertMayControl(actor, account);
  }
  if (changed.includes('is_active') || (changed.includes('leaving_date') && data.leaving_date)) await assertNotLastAdmin(conn, actor, account);
};
/** Copy the shared fields of a saved staff record onto its login. */
const syncAccount = async (conn, row, before) => {
  if (!row.user_id) return;
  const cols = Object.entries(SHARED);
  await conn.query(`UPDATE users SET ${cols.map(([c]) => `\`${c}\` = ?`).join(', ')} WHERE id = ?`, [...cols.map(([, c]) => row[c]), row.user_id]);
  if (before.is_active && !row.is_active) await conn.query('UPDATE users SET token_version = token_version + 1 WHERE id = ?', [row.user_id]);
  bumpUserCache(row.user_id);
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
  await assertMayAssignRole(conn, actor, role);
  const id = await nextId(conn, 'users');
  const row = cleanRow('users', {
    ...pick(body, USER_FIELDS), id, username, role,
    password: await bcrypt.hash(String(body.password), 10),
    is_active: body.is_active ?? true,
    joining_date: body.joining_date || orgToday(),
    force_password_change: body.force_password_change ?? true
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
  const cur = (await conn.query('SELECT id, username, role, is_active, email, department FROM users WHERE id = ? FOR UPDATE', [id]))[0];
  if (!cur) throw notFound('User not found');
  if (cur.role === 'ADMIN' && !actor.isAdmin) throw forbidden('Only an administrator can edit an administrator account');
  const patch = pick(body, USER_FIELDS);
  if ('username' in patch) patch.username = String(patch.username).trim();
  if (body.password || ['username', 'email', 'role'].some(k => k in patch && !same(patch[k], cur[k]))) await assertMayControl(actor, cur);
  assertOwnScopeUnchanged(actor, id === actor.id, cur.department, patch.department);
  if ('username' in patch && patch.username !== cur.username) await validateUsername(conn, patch.username, id);
  if ('role' in patch && patch.role !== cur.role && id === actor.id && !actor.isAdmin) throw forbidden('You cannot change your own role');
  if ('role' in patch && patch.role !== cur.role) await assertMayAssignRole(conn, actor, String(patch.role));
  const row = cleanRow('users', patch);
  if (('role' in row && row.role !== 'ADMIN') || ('is_active' in row && !row.is_active)) await assertNotLastAdmin(conn, actor, cur);
  let revoke = ('role' in row && row.role !== cur.role) || ('is_active' in row && !row.is_active);
  if (body.password) {
    validatePassword(body.password, row.username || cur.username);
    row.password = await bcrypt.hash(String(body.password), 10);
    revoke = true;
  }
  const q = updateSql('users', row, id);
  if (!q.empty) await conn.query(q.sql, q.params);
  if (revoke && id !== actor.id) await conn.query('UPDATE users SET token_version = token_version + 1 WHERE id = ?', [id]);
  await syncEmployee(conn, id, row, { create: true });    // salary and probation are never touched here
  bumpUserCache(id);
};

const deleteAccount = async (conn, actor, id) => {
  if (id === actor.id) throw bad('You cannot delete your own account');
  const cur = (await conn.query('SELECT id, role, is_active FROM users WHERE id = ? FOR UPDATE', [id]))[0];
  if (!cur) throw notFound('User not found');
  if (cur.role === 'ADMIN' && !actor.isAdmin) throw forbidden('Only an administrator can delete an administrator account');
  await assertNotLastAdmin(conn, actor, cur);
  await conn.query('DELETE FROM users WHERE id = ?', [id]);
  // History stays, linked to the staff record, which is kept but marked inactive.
  await conn.query('UPDATE employees SET is_active = 0, leaving_date = COALESCE(leaving_date, ?), user_id = NULL WHERE user_id = ?', [orgToday(), id]);
  for (const t of ['attendance', 'leave_requests', 'leave_balances']) await conn.query(`UPDATE \`${t}\` SET user_id = NULL WHERE user_id = ?`, [id]);
  await conn.query('DELETE FROM notifications WHERE recipient_id = ?', [id]);
  for (const t of ['users', 'employees']) {
    for (const c of ['team_lead_id', 'manager_id']) await conn.query(`UPDATE \`${t}\` SET ${c} = NULL WHERE ${c} = ?`, [id]);
  }
  bumpUserCache(id);
};

module.exports = {
  MIN_PASSWORD, validatePassword, assertMayControl, syncEmployee, syncLeavingDate, assertMayEditLinkedStaff, syncAccount,
  createAccount, updateAccount, deleteAccount
};
