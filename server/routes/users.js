'use strict';
const express = require('express');
const { query, withTx, pool } = require('../db');
const settings = require('../settings');
const { rowsOut } = require('../schema');
const accounts = require('../services/accounts');
const sessions = require('../auth/sessions');
const { sendMail, isConfigured } = require('../mailer');
const { audit, changesOf } = require('../audit');
const { h, notFound, writeLimiter, escapeHtml } = require('../http');
const { CATALOG, IMPLIES, can, requirePerm } = require('../authz/permissions');
const { FEATURES, switchedOff } = require('../authz/features');
const { newResetToken } = require('../auth/reset');
const { bumpUserCache, overridesOf, jsonList } = require('../auth/middleware');
const { attemptKey, clearFailures } = require('../auth/passwords');
const { SAFE_USER_COLUMNS, publicBaseUrl } = require('./auth');

const router = express.Router();

/** What the role editor and the account form need to draw every permission. */
router.get('/permissions', requirePerm(['system.roles', 'hr.users']), h(async (req, res) => {
  const off = switchedOff(), roles = (await query('SELECT id FROM roles')).map(r => r.id);
  const beyond = await Promise.all(roles.map(role => accounts.accessBeyond(req.user, { role })));
  res.json({
    may_give: roles.filter((_, i) => !beyond[i]),
    groups: CATALOG.map(g => ({ group: g.group, items: g.items.map(([key, label, hint]) => ({ key, label, hint, off: off.has(key), mine: req.user.perms.has(key) })) })),
    implies: IMPLIES, features: Object.entries(FEATURES).map(([key, f]) => ({ key, label: f.label }))
  });
}));

router.get('/users', requirePerm('hr.users'), h(async (req, res) => {
  const [rows, blocked] = await Promise.all([
    query(`SELECT ${SAFE_USER_COLUMNS}, permission_overrides, scope_departments, (SELECT MAX(last_seen_at) FROM sessions s WHERE s.user_id = users.id AND s.expires_at > UTC_TIMESTAMP()) AS online_at FROM users ORDER BY full_name`),
    query('SELECT username FROM login_attempts WHERE locked_until > UTC_TIMESTAMP()')
  ]);
  const locked = new Set(blocked.map(b => b.username));
  const iso = (v) => (v ? `${String(v).slice(0, 19).replace(' ', 'T')}Z` : null);
  // `beyond`: what this account has and the reader has not. Its sign-in is then out of the reader's hands.
  const beyond = await Promise.all(rows.map(u => (u.id === req.user.id ? null : accounts.accessBeyond(req.user, u))));
  res.json(rowsOut('users', rows).map((u, i) => ({
    ...u, permission_overrides: overridesOf(u), scope_departments: jsonList(u.scope_departments), locked: locked.has(attemptKey(u.username)),
    last_login_at: iso(u.last_login_at), online_at: iso(u.online_at), ...(beyond[i] ? { beyond: beyond[i] } : {})
  })));
}));

// Names and reporting lines for pickers, the org chart and "logged by" labels.
// Sign-in names and roles are only for those who manage accounts.
router.get('/directory', h(async (req, res) => {
  res.json(rowsOut('users', await query(
    `SELECT id, full_name, department, designation, team_lead_id, manager_id, is_active, shift_id${can(req.user, 'hr.users') ? ', username, role' : ''} FROM users ORDER BY full_name`
  )));
}));

router.post('/users', writeLimiter, requirePerm('hr.users'), h(async (req, res) => {
  const body = req.body || {};
  const salary = can(req.user, 'hr.salaries.edit') ? { base_salary: body.base_salary, probation_months: body.probation_months } : undefined;
  const out = await withTx(conn => accounts.createAccount(conn, req.user, body, { salary }));
  await audit(req, 'CREATE', 'users', out.id, { changes: { username: [null, body.username], role: [null, body.role || 'STAFF'] } });
  res.status(201).json({ success: true, ...out });
}));

router.put('/users/:id', writeLimiter, requirePerm('hr.users'), h(async (req, res) => {
  const { before, after } = await withTx(conn => accounts.updateAccount(conn, req.user, req.params.id, req.body || {}));
  await audit(req, 'UPDATE', 'users', req.params.id, { changes: changesOf(before, after) });
  res.json({ success: true });
}));

router.delete('/users/:id', writeLimiter, requirePerm('hr.users'), h(async (req, res) => {
  const cur = (await query('SELECT username, full_name, role FROM users WHERE id = ?', [req.params.id]))[0];
  await withTx(conn => accounts.deleteAccount(conn, req.user, req.params.id));
  await audit(req, 'DELETE', 'users', req.params.id, { deleted: cur });
  res.json({ success: true });
}));

/** The account, once we know the caller may decide about its sign-in. */
const controlled = async (req) => {
  const target = (await query('SELECT id, username, email, role, is_active, permission_overrides, scope_departments FROM users WHERE id = ?', [req.params.id]))[0];
  if (!target) throw notFound('User not found');
  await accounts.assertMayControl(req.user, target);
  return target;
};

// One-time reset link an administrator can hand over (works without SMTP).
router.post('/users/:id/reset-link', writeLimiter, requirePerm('hr.users'), h(async (req, res) => {
  const target = await controlled(req);
  if (!target.is_active) throw notFound('User not found');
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
        subject: `${settings.get().software_name || 'XploCore'} password reset`,
        text: `An administrator has reset your password. Open this link to choose a new one (valid for 1 hour): ${link}`,
        html: `<p>An administrator has reset your password. Open this link to choose a new one (valid for 1 hour):</p><p><a href="${escapeHtml(link)}">${escapeHtml(link)}</a></p>`
      });
      emailed = true;
    } catch (_) { /* the admin still has the copyable link */ }
  }
  await audit(req, 'PASSWORD', 'users', target.id, 'reset link issued');
  res.json({ success: true, username: target.username, link, emailed, email: target.email || null });
}));

router.post('/users/:id/sign-out', writeLimiter, requirePerm('hr.users'), h(async (req, res) => {
  const target = await controlled(req);
  await sessions.endAll(pool, target.id, target.id === req.user.id ? req.user.sessionId : '');
  await audit(req, 'LOGOUT', 'users', target.id, 'signed out everywhere');
  res.json({ success: true });
}));
router.post('/users/:id/unlock', writeLimiter, requirePerm('hr.users'), h(async (req, res) => {
  const target = await controlled(req);
  await clearFailures(attemptKey(target.username));
  await audit(req, 'UPDATE', 'users', target.id, 'unlocked');
  res.json({ success: true });
}));
router.post('/users/:id/reset-two-factor', writeLimiter, requirePerm('hr.users'), h(async (req, res) => {
  const target = await controlled(req);
  await query('UPDATE users SET totp_enabled = 0, totp_secret = NULL, totp_last_step = NULL, recovery_codes = NULL WHERE id = ?', [target.id]);
  await sessions.endAll(pool, target.id, target.id === req.user.id ? req.user.sessionId : '');
  bumpUserCache(target.id);
  await audit(req, 'UPDATE', 'users', target.id, 'two-step sign-in reset');
  res.json({ success: true });
}));

module.exports = { router };
