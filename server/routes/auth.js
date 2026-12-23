'use strict';
const express = require('express');
const bcrypt = require('bcrypt');
const { query } = require('../db');
const config = require('../config');
const settings = require('../settings');
const { sendMail, isConfigured } = require('../mailer');
const { logAudit } = require('../audit');
const { h, bad, HttpError, loginLimiter, loginIpLimiter, forgotLimiter, writeLimiter, escapeHtml } = require('../http');
const { signToken, newResetToken, hashResetToken } = require('../auth/tokens');
const { bumpUserCache, fetchAuthUser } = require('../auth/middleware');
const { orgToday } = require('../time');
const { validatePassword } = require('../services/accounts');

// Never select `password` or reset columns for anything sent to a client.
const SAFE_USER_COLUMNS = `id, username, role, full_name, department, email, is_active, force_password_change,
  shift_start_time, shift_id, team_lead_id, manager_id, joining_date, designation`;
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);

const shapeUser = (u) => ({ ...u, is_active: !!u.is_active, force_password_change: !!u.force_password_change });

const sessionPayload = async (userId, authUser) => {
  const rows = await query(`SELECT ${SAFE_USER_COLUMNS} FROM users WHERE id = ?`, [userId]);
  if (!rows.length) throw new HttpError(404, 'User not found');
  return {
    user: { ...shapeUser(rows[0]), employee_id: authUser.employee_id || null },
    permissions: authUser.isAdmin ? ['*'] : Array.from(authUser.perms),
    scope: authUser.scope,
    role: { id: authUser.role, label: authUser.roleLabel, color: authUser.roleColor }
  };
};

/** Base URL for links in e-mails. Never derived from the request's Host header. */
const publicBaseUrl = () => (settings.get().public_url || config.PUBLIC_URL || '').replace(/\/$/, '');

// ---------------------------------------------------------------- public routes
const publicRouter = express.Router();

publicRouter.post('/login', loginIpLimiter, loginLimiter, h(async (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password) throw bad('Username and password required');
  const rows = await query(`SELECT id, username, password, role, token_version FROM users u WHERE username = ? AND is_active = TRUE
        AND (role = 'ADMIN' OR NOT EXISTS (SELECT 1 FROM employees e WHERE e.user_id = u.id AND e.leaving_date < ?))`, [String(username), orgToday()]);
  const user = rows[0];
  let ok = false;
  if (!user) {
    await bcrypt.compare(String(password), DUMMY_HASH);        // same timing for unknown users
  } else if (user.password && user.password.startsWith('$2')) {
    ok = await bcrypt.compare(String(password), user.password);
  } else if (user.password && user.password === String(password)) {
    // Legacy plain-text password from very old installs: upgrade it on first use.
    ok = true;
    await query('UPDATE users SET password = ? WHERE id = ?', [await bcrypt.hash(String(password), 10), user.id]);
  }
  if (!ok) throw new HttpError(401, 'Invalid credentials');
  bumpUserCache(user.id);
  const safe = await query(`SELECT ${SAFE_USER_COLUMNS} FROM users WHERE id = ?`, [user.id]);
  await logAudit(user.id, 'LOGIN', 'users', user.id);
  res.json({ token: signToken(user), user: shapeUser(safe[0]) });
}));

publicRouter.post('/forgot-password', forgotLimiter, h(async (req, res) => {
  const { username, email } = req.body || {};
  // Same answer whether or not the account exists.
  const generic = { success: true, message: 'If the account exists, a reset link has been sent.' };
  if (!username && !email) return res.json(generic);
  const base = publicBaseUrl();
  if (!base || !isConfigured()) {
    console.warn('[forgot-password] ignored: set the public URL and SMTP in Settings to enable e-mail resets');
    return res.json(generic);
  }
  const rows = await query(
    'SELECT id, email FROM users WHERE (username = ? OR email = ?) AND is_active = TRUE LIMIT 1',
    [String(username || ''), String(email || '')]
  );
  if (!rows.length || !rows[0].email) return res.json(generic);
  const { raw, hash } = newResetToken();
  await query('UPDATE users SET password_reset_hash = ?, password_reset_expires = DATE_ADD(UTC_TIMESTAMP(), INTERVAL 1 HOUR) WHERE id = ?', [hash, rows[0].id]);
  const link = `${base}/reset?token=${raw}`;
  const name = settings.get().software_name || 'XploCore';
  sendMail({
    to: rows[0].email,
    subject: `${name} password reset`,
    text: `Open this link to choose a new password (valid for 1 hour): ${link}`,
    html: `<p>Open this link to choose a new password (valid for 1 hour):</p><p><a href="${escapeHtml(link)}">${escapeHtml(link)}</a></p>`
  }).catch(e => console.warn('[forgot-password] sendMail failed:', e.message));
  res.json(generic);
}));

publicRouter.post('/reset-password', forgotLimiter, h(async (req, res) => {
  const { token, newPassword } = req.body || {};
  if (!token || !newPassword) throw bad('Token and new password required');
  const rows = await query(
    'SELECT id, username FROM users WHERE password_reset_hash = ? AND password_reset_expires > UTC_TIMESTAMP() AND is_active = TRUE',
    [hashResetToken(token)]
  );
  if (!rows.length) throw bad('Invalid or expired token');
  validatePassword(newPassword, rows[0].username);
  await query(
    `UPDATE users SET password = ?, password_reset_hash = NULL, password_reset_expires = NULL,
            force_password_change = 0, token_version = token_version + 1 WHERE id = ?`,
    [await bcrypt.hash(String(newPassword), 10), rows[0].id]
  );
  bumpUserCache(rows[0].id);
  await logAudit(rows[0].id, 'PASSWORD', 'users', rows[0].id, 'reset via link');
  res.json({ success: true });
}));

// ------------------------------------------- signed-in routes (allowed before licence / password change)
const sessionRouter = express.Router();

sessionRouter.get('/me', h(async (req, res) => res.json(await sessionPayload(req.user.id, req.user))));

sessionRouter.post('/me', writeLimiter, h(async (req, res) => {
  const patch = {};
  if (typeof req.body?.full_name === 'string' && req.body.full_name.trim()) patch.full_name = req.body.full_name.trim().slice(0, 100);
  if (typeof req.body?.email === 'string') {
    const email = req.body.email.trim();
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw bad('Enter a valid e-mail address');
    patch.email = email || null;
  }
  // Contact details live on the staff record; people keep their own up to date.
  const contact = {};
  for (const [k, max] of [['phone', 50], ['address', 255], ['emergency_contact', 255]]) if (typeof req.body?.[k] === 'string') contact[k] = req.body[k].trim().slice(0, max) || null;
  const ck = Object.keys(contact);
  if (ck.length) {
    await query(`UPDATE employees SET ${ck.map(k => `\`${k}\` = ?`).join(', ')} WHERE user_id = ?`, [...ck.map(k => contact[k]), req.user.id]);
    await logAudit(req.user.id, 'UPDATE', 'employees', req.user.employee_id, 'own contact details');
  }
  const keys = Object.keys(patch);
  if (keys.length) {
    await query(`UPDATE users SET ${keys.map(k => `\`${k}\` = ?`).join(', ')} WHERE id = ?`, [...keys.map(k => patch[k]), req.user.id]);
    // Keep the linked staff record's name / e-mail in step with the account.
    const emp = {};
    if (patch.full_name) emp.name = patch.full_name;
    if ('email' in patch) emp.email = patch.email;
    const ek = Object.keys(emp);
    if (ek.length) await query(`UPDATE employees SET ${ek.map(k => `\`${k}\` = ?`).join(', ')} WHERE user_id = ?`, [...ek.map(k => emp[k]), req.user.id]);
    bumpUserCache(req.user.id);
    await logAudit(req.user.id, 'UPDATE', 'users', req.user.id, 'self profile');
  }
  const fresh = await fetchAuthUser(req.user.id);
  res.json({ success: true, ...(await sessionPayload(req.user.id, { ...req.user, employee_id: fresh?.employee_id })) });
}));

sessionRouter.post('/refresh', writeLimiter, (req, res) => res.json({ token: signToken(req.user) }));

sessionRouter.post('/logout', writeLimiter, h(async (req, res) => {
  await query('UPDATE users SET token_version = token_version + 1 WHERE id = ?', [req.user.id]);
  bumpUserCache(req.user.id);
  res.json({ success: true });
}));

sessionRouter.post('/users/change-password', writeLimiter, h(async (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  const rows = await query('SELECT id, username, password FROM users WHERE id = ?', [req.user.id]);
  const user = rows[0];
  const stored = user.password || '';
  const match = stored.startsWith('$2')
    ? await bcrypt.compare(String(currentPassword || ''), stored)
    : stored === String(currentPassword || '');
  // 400, not 401: the session is fine, only the typed password is wrong.
  if (!match) throw bad('Current password is incorrect');
  validatePassword(newPassword, user.username);
  if (String(newPassword) === String(currentPassword)) throw bad('New password must be different from the current one');
  await query(
    'UPDATE users SET password = ?, force_password_change = 0, token_version = token_version + 1 WHERE id = ?',
    [await bcrypt.hash(String(newPassword), 10), req.user.id]
  );
  bumpUserCache(req.user.id);
  await logAudit(req.user.id, 'PASSWORD', 'users', req.user.id, 'changed');
  // The old token was just revoked; hand back a fresh one so this tab stays signed in.
  const live = await fetchAuthUser(req.user.id);
  res.json({ success: true, token: signToken(live) });
}));

module.exports = { publicRouter, sessionRouter, SAFE_USER_COLUMNS, shapeUser, publicBaseUrl };
