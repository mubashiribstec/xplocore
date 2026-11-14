'use strict';
const express = require('express');
const bcrypt = require('bcrypt');
const { query, withTx } = require('../db');
const settings = require('../settings');
const { cleanRow, rowsOut, insertSql, updateSql } = require('../schema');
const { nextId } = require('../ids');
const { orgToday } = require('../time');
const { sendMail, isConfigured } = require('../mailer');
const { logAudit } = require('../audit');
const { h, bad, forbidden, notFound, conflict, writeLimiter, escapeHtml } = require('../http');
const { can, requirePerm } = require('../authz/permissions');
const { newResetToken } = require('../auth/tokens');
const { bumpUserCache, fetchRole } = require('../auth/middleware');
const { SAFE_USER_COLUMNS, validatePassword, publicBaseUrl } = require('./auth');

const router = express.Router();

const USER_FIELDS = ['username', 'role', 'full_name', 'department', 'email', 'is_active', 'force_password_change',
  'shift_id', 'shift_start_time', 'team_lead_id', 'manager_id', 'joining_date', 'designation'];
const pickFields = (body, fields) => Object.fromEntries(fields.filter(k => k in body).map(k => [k, body[k]]));

/** A non-admin may only hand out roles that carry no more access than their own. */
const assertMayAssignRole = async (actor, roleId) => {
  const rows = await query('SELECT id FROM roles WHERE id = ?', [roleId]);
  if (!rows.length) throw bad(`Role "${roleId}" does not exist`);
  if (actor.isAdmin) return;
  if (roleId === 'ADMIN') throw forbidden('Only an administrator can grant the administrator role');
  const target = await fetchRole(roleId);
  for (const p of target.perms) if (!actor.perms.has(p)) throw forbidden(`You cannot grant a role that includes "${p}"`);
};

const activeAdminCount = async (conn, excludeId) => {
  const r = await conn.query("SELECT COUNT(*) AS c FROM users WHERE role = 'ADMIN' AND is_active = TRUE AND id <> ?", [excludeId]);
  return Number(r[0].c);
};

/** Copy the identity fields of an account onto its linked staff record. */
const syncEmployee = async (conn, userId, u, { create = false, salary } = {}) => {
  const emp = {};
  if ('full_name' in u) emp.name = u.full_name;
  if ('email' in u) emp.email = u.email;
  if ('department' in u) emp.department = u.department;
  if ('designation' in u) emp.role = u.designation;
  if ('joining_date' in u) emp.joining_date = u.joining_date;
  if ('is_active' in u) emp.is_active = u.is_active;
  if ('team_lead_id' in u) emp.team_lead_id = u.team_lead_id;
  if ('manager_id' in u) emp.manager_id = u.manager_id;
  const existing = await conn.query('SELECT id FROM employees WHERE user_id = ? LIMIT 1', [userId]);
  if (existing.length) {
    const row = cleanRow('employees', emp);
    const q = updateSql('employees', row, existing[0].id);
    if (!q.empty) await conn.query(q.sql, q.params);
    return existing[0].id;
  }
  if (!create) return null;
  const id = await nextId(conn, 'employees');
  const row = cleanRow('employees', {
    ...emp, id, user_id: userId,
    base_salary: salary?.base_salary ?? 0,
    probation_months: salary?.probation_months ?? settings.get().default_probation_months ?? 3
  });
  const q = insertSql('employees', row);
  await conn.query(q.sql, q.params);
  return id;
};

router.get('/users', requirePerm('hr.users'), h(async (_req, res) => {
  res.json(rowsOut('users', await query(`SELECT ${SAFE_USER_COLUMNS} FROM users ORDER BY full_name`)));
}));

// Names and reporting lines for pickers, the org chart and "logged by" labels.
router.get('/directory', h(async (_req, res) => {
  res.json(rowsOut('users', await query(
    `SELECT id, username, full_name, department, designation, role, team_lead_id, manager_id,
            is_active, shift_id, shift_start_time, joining_date FROM users ORDER BY full_name`
  )));
}));

router.post('/users', writeLimiter, requirePerm('hr.users'), h(async (req, res) => {
  const body = req.body || {};
  const username = String(body.username || '').trim();
  if (!/^[A-Za-z0-9._-]{3,50}$/.test(username)) throw bad('Username must be 3-50 letters, digits, dot, dash or underscore');
  if (!String(body.full_name || '').trim()) throw bad('Full name is required');
  validatePassword(body.password, username);
  const role = String(body.role || 'STAFF');
  await assertMayAssignRole(req.user, role);

  const out = await withTx(async (conn) => {
    const dupe = await conn.query('SELECT 1 FROM users WHERE username = ?', [username]);
    if (dupe.length) throw conflict('That username is already taken');
    const id = await nextId(conn, 'users');
    const row = cleanRow('users', {
      ...pickFields(body, USER_FIELDS), id, username, role,
      password: await bcrypt.hash(String(body.password), 10),
      is_active: 'is_active' in body ? body.is_active : true,
      joining_date: body.joining_date || orgToday(),
      force_password_change: 'force_password_change' in body ? body.force_password_change : true
    });
    const q = insertSql('users', row);
    await conn.query(q.sql, q.params);

    let employeeId;
    if (body.employee_id) {
      // Give an existing staff record (someone who had no account) this login.
      const emp = await conn.query('SELECT id, user_id FROM employees WHERE id = ?', [body.employee_id]);
      if (!emp.length) throw bad('Staff record not found');
      if (emp[0].user_id) throw conflict('That staff record already has an account');
      await conn.query('UPDATE employees SET user_id = ? WHERE id = ?', [id, emp[0].id]);
      employeeId = emp[0].id;
    } else {
      const salary = can(req.user, 'hr.salaries')
        ? { base_salary: body.base_salary, probation_months: body.probation_months } : undefined;
      employeeId = await syncEmployee(conn, id, row, { create: true, salary });
    }
    return { id, employee_id: employeeId };
  });
  await logAudit(req.user.id, 'CREATE', 'users', out.id);
  res.status(201).json({ success: true, ...out });
}));

router.put('/users/:id', writeLimiter, requirePerm('hr.users'), h(async (req, res) => {
  const id = req.params.id;
  const body = req.body || {};
  await withTx(async (conn) => {
    const cur = (await conn.query('SELECT id, username, role, is_active FROM users WHERE id = ? FOR UPDATE', [id]))[0];
    if (!cur) throw notFound('User not found');
    if (cur.role === 'ADMIN' && !req.user.isAdmin) throw forbidden('Only an administrator can edit an administrator account');
    const patch = pickFields(body, USER_FIELDS);
    if ('username' in patch) {
      patch.username = String(patch.username).trim();
      if (!/^[A-Za-z0-9._-]{3,50}$/.test(patch.username)) throw bad('Username must be 3-50 letters, digits, dot, dash or underscore');
      const dupe = await conn.query('SELECT 1 FROM users WHERE username = ? AND id <> ?', [patch.username, id]);
      if (dupe.length) throw conflict('That username is already taken');
    }
    if ('role' in patch && patch.role !== cur.role) await assertMayAssignRole(req.user, String(patch.role));
    const row = cleanRow('users', patch);
    const losingAdmin = cur.role === 'ADMIN' && cur.is_active
      && (('role' in row && row.role !== 'ADMIN') || ('is_active' in row && !row.is_active));
    if (losingAdmin) {
      if (id === req.user.id) throw bad('You cannot remove your own administrator access');
      if (await activeAdminCount(conn, id) === 0) throw bad('At least one active administrator is required');
    }
    let revoke = ('role' in row && row.role !== cur.role) || ('is_active' in row && !row.is_active);
    if (body.password) {
      validatePassword(body.password, row.username || cur.username);
      row.password = await bcrypt.hash(String(body.password), 10);
      revoke = true;
    }
    const q = updateSql('users', row, id);
    if (!q.empty) await conn.query(q.sql, q.params);
    if (revoke && id !== req.user.id) await conn.query('UPDATE users SET token_version = token_version + 1 WHERE id = ?', [id]);
    // Salary and probation live on the staff record and are never touched here.
    await syncEmployee(conn, id, row, { create: true });
  });
  bumpUserCache(id);
  await logAudit(req.user.id, 'UPDATE', 'users', id, Object.keys(body).filter(k => k !== 'password').join(','));
  res.json({ success: true });
}));

router.delete('/users/:id', writeLimiter, requirePerm('hr.users'), h(async (req, res) => {
  const id = req.params.id;
  if (id === req.user.id) throw bad('You cannot delete your own account');
  await withTx(async (conn) => {
    const cur = (await conn.query('SELECT role, is_active FROM users WHERE id = ? FOR UPDATE', [id]))[0];
    if (!cur) throw notFound('User not found');
    if (cur.role === 'ADMIN') {
      if (!req.user.isAdmin) throw forbidden('Only an administrator can delete an administrator account');
      if (cur.is_active && await activeAdminCount(conn, id) === 0) throw bad('At least one active administrator is required');
    }
    await conn.query('DELETE FROM users WHERE id = ?', [id]);
    // History stays, linked to the staff record, which is kept but marked inactive
    // so the person drops out of payroll and absence counts.
    await conn.query('UPDATE employees SET is_active = 0, user_id = NULL WHERE user_id = ?', [id]);
    await conn.query('UPDATE attendance SET user_id = NULL WHERE user_id = ?', [id]);
    await conn.query('UPDATE leave_requests SET user_id = NULL WHERE user_id = ?', [id]);
    await conn.query('UPDATE leave_balances SET user_id = NULL WHERE user_id = ?', [id]);
    await conn.query('DELETE FROM notifications WHERE recipient_id = ?', [id]);
    await conn.query('UPDATE users SET team_lead_id = NULL WHERE team_lead_id = ?', [id]);
    await conn.query('UPDATE users SET manager_id = NULL WHERE manager_id = ?', [id]);
    await conn.query('UPDATE employees SET team_lead_id = NULL WHERE team_lead_id = ?', [id]);
    await conn.query('UPDATE employees SET manager_id = NULL WHERE manager_id = ?', [id]);
  });
  bumpUserCache(id);
  await logAudit(req.user.id, 'DELETE', 'users', id);
  res.json({ success: true });
}));

// One-time reset link an administrator can hand over (works without SMTP).
router.post('/users/:id/reset-link', writeLimiter, requirePerm('hr.users'), h(async (req, res) => {
  const rows = await query('SELECT id, username, email, role FROM users WHERE id = ? AND is_active = TRUE', [req.params.id]);
  if (!rows.length) throw notFound('User not found');
  const target = rows[0];
  if (target.role === 'ADMIN' && !req.user.isAdmin) throw forbidden('Only an administrator can reset an administrator password');
  const { raw, hash } = newResetToken();
  await query('UPDATE users SET password_reset_hash = ?, password_reset_expires = DATE_ADD(UTC_TIMESTAMP(), INTERVAL 1 HOUR) WHERE id = ?', [hash, target.id]);
  // The admin is signed in, so their own origin is a safe fallback for the link.
  const origin = /^https?:\/\/[^/]+$/.test(String(req.headers.origin || '')) ? req.headers.origin : '';
  const base = publicBaseUrl() || origin || `${req.protocol}://${req.get('host')}`;
  const link = `${base}/reset?token=${raw}`;
  let emailed = false;
  if (target.email && isConfigured() && publicBaseUrl()) {
    try {
      await sendMail({
        to: target.email,
        subject: `${settings.get().software_name || 'SmartStock'} password reset`,
        text: `An administrator has reset your password. Open this link to choose a new one (valid for 1 hour): ${link}`,
        html: `<p>An administrator has reset your password. Open this link to choose a new one (valid for 1 hour):</p><p><a href="${escapeHtml(link)}">${escapeHtml(link)}</a></p>`
      });
      emailed = true;
    } catch (_) { /* the admin still has the copyable link */ }
  }
  await logAudit(req.user.id, 'PASSWORD', 'users', target.id, 'reset link issued');
  res.json({ success: true, username: target.username, link, emailed, email: target.email || null });
}));

module.exports = { router, syncEmployee };
