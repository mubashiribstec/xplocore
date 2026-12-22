'use strict';
const express = require('express');
const { query, withTx } = require('../db');
const settings = require('../settings');
const { rowsOut } = require('../schema');
const accounts = require('../services/accounts');
const { sendMail, isConfigured } = require('../mailer');
const { logAudit } = require('../audit');
const { h, notFound, writeLimiter, escapeHtml } = require('../http');
const { can, requirePerm } = require('../authz/permissions');
const { newResetToken } = require('../auth/tokens');
const { SAFE_USER_COLUMNS, publicBaseUrl } = require('./auth');

const router = express.Router();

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
  const salary = can(req.user, 'hr.salaries') ? { base_salary: body.base_salary, probation_months: body.probation_months } : undefined;
  const out = await withTx(conn => accounts.createAccount(conn, req.user, body, { salary }));
  await logAudit(req.user.id, 'CREATE', 'users', out.id);
  res.status(201).json({ success: true, ...out });
}));

router.put('/users/:id', writeLimiter, requirePerm('hr.users'), h(async (req, res) => {
  const body = req.body || {};
  await withTx(conn => accounts.updateAccount(conn, req.user, req.params.id, body));
  await logAudit(req.user.id, 'UPDATE', 'users', req.params.id, Object.keys(body).map(k => (k === 'password' ? 'password reset' : k)).join(','));
  res.json({ success: true });
}));

router.delete('/users/:id', writeLimiter, requirePerm('hr.users'), h(async (req, res) => {
  await withTx(conn => accounts.deleteAccount(conn, req.user, req.params.id));
  await logAudit(req.user.id, 'DELETE', 'users', req.params.id);
  res.json({ success: true });
}));

// One-time reset link an administrator can hand over (works without SMTP).
router.post('/users/:id/reset-link', writeLimiter, requirePerm('hr.users'), h(async (req, res) => {
  const rows = await query('SELECT id, username, email, role FROM users WHERE id = ? AND is_active = TRUE', [req.params.id]);
  if (!rows.length) throw notFound('User not found');
  const target = rows[0];
  await accounts.assertMayControl(req.user, target);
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
  await logAudit(req.user.id, 'PASSWORD', 'users', target.id, 'reset link issued');
  res.json({ success: true, username: target.username, link, emailed, email: target.email || null });
}));

module.exports = { router };
