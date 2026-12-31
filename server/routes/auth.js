'use strict';
const express = require('express');
const bcrypt = require('bcrypt');
const { query, withTx, pool } = require('../db');
const config = require('../config');
const settings = require('../settings');
const { seal, unseal } = require('../secret');
const { sendMail, isConfigured } = require('../mailer');
const { audit, logAudit } = require('../audit');
const { h, bad, notFound, HttpError, loginLimiter, loginIpLimiter, forgotLimiter, writeLimiter, escapeHtml } = require('../http');
const { newResetToken, hashResetToken } = require('../auth/reset');
const totp = require('../auth/totp');
const sessions = require('../auth/sessions');
const { bumpUserCache, fetchAuthUser, describeUser } = require('../auth/middleware');
const { allOn } = require('../authz/features');
const { can } = require('../authz/permissions');
const { orgToday } = require('../time');
const { rowsOut } = require('../schema');
const accounts = require('../services/accounts');

// Never select `password` or reset columns for anything sent to a client.
const SAFE_USER_COLUMNS = `id, username, role, full_name, department, email, is_active, force_password_change,
  shift_id, team_lead_id, manager_id, joining_date, designation, remote_checkin, last_login_at, totp_enabled`;
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);
const BOOLS = ['is_active', 'force_password_change', 'remote_checkin', 'totp_enabled'];
const shapeUser = (u) => { for (const k of BOOLS) if (k in u) u[k] = !!u[k]; return u; };

const sessionPayload = async (me) => {
  const rows = await query(`SELECT ${SAFE_USER_COLUMNS} FROM users WHERE id = ?`, [me.id]);
  if (!rows.length) throw notFound('User not found');
  return {
    user: { ...shapeUser(rows[0]), employee_id: me.employee_id },
    permissions: Array.from(me.perms), features: allOn(), is_admin: me.isAdmin, scope: me.scope, asset_scope: me.assetScope, departments: me.departments,
    role: { id: me.role, label: me.roleLabel, color: me.roleColor },
    must_change_password: me.mustChangePassword, password_expired: me.passwordExpired, two_factor: me.twoFactor, must_set_up_two_factor: me.mustSetUpTwoFactor
  };
};
const passwordMatches = async (stored, typed) => {
  const s = stored || '';
  return s.startsWith('$2') ? bcrypt.compare(String(typed || ''), s) : (!!s && s === String(typed || ''));
};
/** For changes that would let someone at an unlocked computer take over the account. */
const assertPassword = async (userId, typed) => {
  const row = (await query('SELECT password FROM users WHERE id = ?', [userId]))[0];
  // 400, not 401: the session is fine, only the typed password is wrong.
  if (!row || !(await passwordMatches(row.password, typed))) throw bad('Your current password is not correct');
};

/** Base URL for links in e-mails. Never derived from the request's Host header. */
const publicBaseUrl = () => (settings.get().public_url || config.PUBLIC_URL || '').replace(/\/$/, '');

// ---------------------------------------------------------------- wrong passwords
const attemptKey = (username) => String(username).trim().toLowerCase().slice(0, 80);
/** Counted for unknown names too, so the answer never tells whether an account exists. */
const assertNotLocked = async (key) => {
  const r = (await query('SELECT TIMESTAMPDIFF(SECOND, UTC_TIMESTAMP(), locked_until) AS s FROM login_attempts WHERE username = ? AND locked_until > UTC_TIMESTAMP()', [key]))[0];
  if (r) throw new HttpError(429, `Too many wrong passwords. Try again in ${Math.max(1, Math.ceil(Number(r.s) / 60))} minute(s), or ask your administrator to unlock the account.`);
};
const recordFailure = async (key) => {
  const max = Number(settings.get().lockout_attempts) || 0, minutes = Number(settings.get().lockout_minutes) || 15;
  // Older failures are forgotten once the blocking time has passed.
  await query(
    `INSERT INTO login_attempts (username, failures, last_at) VALUES (?, 1, UTC_TIMESTAMP())
     ON DUPLICATE KEY UPDATE failures = IF(last_at < DATE_SUB(UTC_TIMESTAMP(), INTERVAL ? MINUTE), 1, failures + 1), last_at = UTC_TIMESTAMP()`, [key, minutes]);
  if (max > 0) await query('UPDATE login_attempts SET locked_until = DATE_ADD(UTC_TIMESTAMP(), INTERVAL ? MINUTE), failures = 0 WHERE username = ? AND failures >= ?', [minutes, key, max]);
};
const clearFailures = (key) => query('DELETE FROM login_attempts WHERE username = ?', [key]);

/** A code from the app, or one of the recovery codes (which then is used up). */
const checkSecondStep = async (user, code) => {
  const step = totp.verifyCode(unseal(user.totp_secret), code, user.totp_last_step);
  if (step) {
    const r = await query('UPDATE users SET totp_last_step = ? WHERE id = ? AND COALESCE(totp_last_step, 0) < ?', [step, user.id, step]);
    return r.affectedRows === 1;
  }
  if (totp.normalCode(code).length !== 10) return false;
  return withTx(async (conn) => {
    const row = (await conn.query('SELECT recovery_codes FROM users WHERE id = ? FOR UPDATE', [user.id]))[0];
    const list = JSON.parse(row?.recovery_codes || '[]'), hash = totp.hashRecovery(code);
    if (!list.includes(hash)) return false;
    await conn.query('UPDATE users SET recovery_codes = ? WHERE id = ?', [JSON.stringify(list.filter(x => x !== hash)), user.id]);
    return true;
  });
};

// ---------------------------------------------------------------- public routes
const publicRouter = express.Router();

publicRouter.post('/login', loginIpLimiter, loginLimiter, h(async (req, res) => {
  const { username, password, code, remember } = req.body || {};
  if (!username || !password) throw bad('Enter your username and password');
  const key = attemptKey(username);
  await assertNotLocked(key);
  const user = (await query(`SELECT id, username, password, role, totp_enabled, totp_secret, totp_last_step FROM users u WHERE username = ? AND is_active = TRUE
        AND (role = 'ADMIN' OR NOT EXISTS (SELECT 1 FROM employees e WHERE e.user_id = u.id AND e.leaving_date < ?))`, [String(username).trim(), orgToday()]))[0];
  const fail = async (message, why) => {
    await recordFailure(key);
    if (user) await logAudit(user.id, 'LOGIN-FAILED', 'users', user.id, why, req.ip);
    throw new HttpError(401, message);
  };
  let ok = false;
  if (!user) await bcrypt.compare(String(password), DUMMY_HASH);        // same timing for unknown users
  else {
    ok = await passwordMatches(user.password, password);
    // Plain-text password from a very old installation: upgrade it on first use.
    if (ok && !user.password.startsWith('$2')) await query('UPDATE users SET password = ? WHERE id = ?', [await bcrypt.hash(String(password), 10), user.id]);
  }
  if (!ok) await fail('Wrong username or password', 'wrong password');
  if (user.totp_enabled) {
    if (!code) return res.json({ two_factor_required: true });
    if (!(await checkSecondStep(user, code))) await fail('That code is not right. Wait for the next one and try again.', 'wrong second step');
  }
  await clearFailures(key);
  // A password from before the present rules (or the "admin" of an old installation) has to be changed.
  let weak = 0;
  try { accounts.validatePassword(password, user.username); } catch (_) { weak = 1; }
  await query('UPDATE users SET last_login_at = UTC_TIMESTAMP(), force_password_change = IF(?, 1, force_password_change) WHERE id = ?', [weak, user.id]);
  bumpUserCache(user.id);
  const session = await sessions.create(req, user.id, remember === true);
  sessions.setCookie(req, res, session);
  await logAudit(user.id, 'LOGIN', 'users', user.id, String(req.headers['user-agent'] || '').slice(0, 255), req.ip);
  const me = await describeUser(await fetchAuthUser(user.id));
  // Programs that call the API ask for the token; the browser only ever gets the cookie.
  res.json({ ...(await sessionPayload(me)), ...(req.body.token === true ? { token: session.token } : {}) });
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
  // A username names one account. An e-mail address can belong to several: each gets its own link.
  const rows = username
    ? await query('SELECT id, username, email FROM users WHERE username = ? AND is_active = TRUE', [String(username).trim()])
    : await query('SELECT id, username, email FROM users WHERE email = ? AND is_active = TRUE LIMIT 5', [String(email).trim()]);
  const name = settings.get().software_name || 'XploCore';
  for (const u of rows.filter(r => r.email)) {
    const { raw, hash } = newResetToken();
    await query('UPDATE users SET password_reset_hash = ?, password_reset_expires = DATE_ADD(UTC_TIMESTAMP(), INTERVAL 1 HOUR) WHERE id = ?', [hash, u.id]);
    const link = `${base}/reset?token=${raw}`;
    sendMail({
      to: u.email, subject: `${name} password reset`,
      text: `Open this link to choose a new password for the user name "${u.username}" (valid for 1 hour): ${link}`,
      html: `<p>Open this link to choose a new password for the user name <b>${escapeHtml(u.username)}</b> (valid for 1 hour):</p><p><a href="${escapeHtml(link)}">${escapeHtml(link)}</a></p>`
    }).catch(e => console.warn('[forgot-password] sendMail failed:', e.message));
  }
  res.json(generic);
}));

publicRouter.post('/reset-password', forgotLimiter, h(async (req, res) => {
  const { token, newPassword } = req.body || {};
  if (!token || !newPassword) throw bad('Token and new password required');
  const user = (await query('SELECT id, username FROM users WHERE password_reset_hash = ? AND password_reset_expires > UTC_TIMESTAMP() AND is_active = TRUE', [hashResetToken(token)]))[0];
  if (!user) throw bad('This link has expired or was already used. Ask for a new one.');
  accounts.validatePassword(newPassword, user.username);
  await query(
    `UPDATE users SET password = ?, password_reset_hash = NULL, password_reset_expires = NULL, force_password_change = 0, password_changed_at = UTC_TIMESTAMP() WHERE id = ?`,
    [await bcrypt.hash(String(newPassword), 10), user.id]
  );
  await sessions.endAll(pool, user.id);
  await clearFailures(attemptKey(user.username));
  bumpUserCache(user.id);
  await logAudit(user.id, 'PASSWORD', 'users', user.id, 'reset via link', req.ip);
  res.json({ success: true });
}));

// ------------------------------------------- signed-in routes (allowed before licence / password change)
const sessionRouter = express.Router();

sessionRouter.get('/me', h(async (req, res) => res.json(await sessionPayload(req.user))));

/**
 * Everything the page needs to start, in one answer: the settings this caller
 * may see and, when the browser is signed in, the session and the small lists
 * that forms use everywhere.
 */
const start = h(async (req, res) => {
  if (!req.user) return res.json({ settings: settings.brandingView(), session: null });
  const [session, lookups, customFields] = await Promise.all([
    sessionPayload(req.user), query('SELECT * FROM lookup_options ORDER BY category, sort_order, label'), query('SELECT * FROM custom_fields WHERE active = 1 ORDER BY sort_order, label')
  ]);
  res.json({ settings: can(req.user, 'system.settings') ? settings.adminView() : settings.memberView(), session, lookups: rowsOut('lookup_options', lookups), custom_fields: rowsOut('custom_fields', customFields) });
});

sessionRouter.post('/me', writeLimiter, h(async (req, res) => {
  const body = req.body || {}, me = req.user;
  const cur = (await query('SELECT full_name, email, username FROM users WHERE id = ?', [me.id]))[0];
  const patch = {};
  const name = typeof body.full_name === 'string' ? body.full_name.trim().slice(0, 100) : '';
  if (name && name !== cur.full_name) {
    // The name is printed on payslips and letters: only those who manage accounts change it.
    if (!can(me, 'hr.users')) throw bad('Please ask HR to change your name');
    patch.full_name = name;
  }
  if (typeof body.email === 'string' && body.email.trim() !== (cur.email || '')) {
    const email = body.email.trim();
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw bad('Enter a valid e-mail address');
    // Password links go to this address, so changing it needs the password.
    await assertPassword(me.id, body.current_password);
    patch.email = email || null;
  }
  // Contact details live on the staff record; people keep their own up to date.
  const contact = {};
  for (const [k, max] of [['phone', 50], ['address', 255], ['emergency_contact', 255]]) if (typeof body[k] === 'string') contact[k] = body[k].trim().slice(0, max) || null;
  await withTx(async (conn) => {
    const emp = { ...contact };
    if (patch.full_name) emp.name = patch.full_name;
    if ('email' in patch) emp.email = patch.email;
    for (const [table, key, row] of [['users', 'id', patch], ['employees', 'user_id', emp]]) {
      const ks = Object.keys(row);
      if (ks.length) await conn.query(`UPDATE ${table} SET ${ks.map(k => `\`${k}\` = ?`).join(', ')} WHERE ${key} = ?`, [...ks.map(k => row[k]), me.id]);
    }
    if (patch.full_name) await accounts.followName(conn, { user_id: me.id, employee_id: me.employee_id }, patch.full_name);
  });
  if (Object.keys(contact).length) await audit(req, 'UPDATE', 'employees', me.employee_id, 'own contact details');
  if (Object.keys(patch).length) await audit(req, 'UPDATE', 'users', me.id, { changes: Object.fromEntries(Object.keys(patch).map(k => [k, [cur[k], patch[k]]])) });
  bumpUserCache(me.id);
  res.json({ success: true, ...(await sessionPayload(await describeUser(await fetchAuthUser(me.id)))) });
}));

sessionRouter.post('/logout', h(async (req, res) => {
  await sessions.end(req.user.sessionId, req.user.id);
  sessions.clearCookie(req, res);
  res.json({ success: true });
}));

sessionRouter.post('/users/change-password', writeLimiter, h(async (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  await assertPassword(req.user.id, currentPassword);
  accounts.validatePassword(newPassword, req.user.username);
  if (String(newPassword) === String(currentPassword)) throw bad('New password must be different from the current one');
  await query('UPDATE users SET password = ?, force_password_change = 0, password_changed_at = UTC_TIMESTAMP() WHERE id = ?', [await bcrypt.hash(String(newPassword), 10), req.user.id]);
  await sessions.endAll(pool, req.user.id, req.user.sessionId);        // every other device has to sign in again
  bumpUserCache(req.user.id);
  await audit(req, 'PASSWORD', 'users', req.user.id, 'changed');
  res.json({ success: true });
}));

// ---------------------------------------------------------------- own devices
sessionRouter.get('/me/sessions', h(async (req, res) => {
  const iso = (v) => (v ? `${String(v).slice(0, 19).replace(' ', 'T')}Z` : null);
  res.json(Array.from(await sessions.listFor(req.user.id), s => ({ ...s, created_at: iso(s.created_at), last_seen_at: iso(s.last_seen_at), remember: !!s.remember, current: s.id === req.user.sessionId })));
}));
sessionRouter.post('/me/sessions/end-others', writeLimiter, h(async (req, res) => {
  await sessions.endAll(pool, req.user.id, req.user.sessionId);
  await audit(req, 'LOGOUT', 'users', req.user.id, 'all other devices');
  res.json({ success: true });
}));
sessionRouter.delete('/me/sessions/:id', writeLimiter, h(async (req, res) => {
  await sessions.end(req.params.id, req.user.id);
  res.json({ success: true });
}));

// ---------------------------------------------------------------- two-step sign-in
const requiredForMe = (me) => settings.get().two_factor === 'ALL' || (settings.get().two_factor === 'ADMINS' && me.isAdmin) || (settings.get().two_factor === 'MANAGERS' && me.scope !== 'SELF');
const saveRecoveryCodes = async (userId) => {
  const codes = totp.newRecoveryCodes();
  await query('UPDATE users SET recovery_codes = ? WHERE id = ?', [JSON.stringify(codes.map(totp.hashRecovery)), userId]);
  return codes;
};
sessionRouter.post('/two-factor/setup', writeLimiter, h(async (req, res) => {
  await assertPassword(req.user.id, req.body?.password);
  if (req.user.twoFactor) throw bad('Two-step sign-in is already on');
  const secret = totp.newSecret();
  await query('UPDATE users SET totp_secret = ?, totp_last_step = NULL WHERE id = ?', [seal(secret), req.user.id]);
  res.json({ secret, uri: totp.otpUri(secret, req.user.username, settings.companyName()) });
}));
sessionRouter.post('/two-factor/enable', writeLimiter, h(async (req, res) => {
  const row = (await query('SELECT totp_secret, totp_enabled FROM users WHERE id = ?', [req.user.id]))[0];
  if (row.totp_enabled) throw bad('Two-step sign-in is already on');
  const step = totp.verifyCode(unseal(row.totp_secret), req.body?.code);
  if (!step) throw bad('That code is not right. Check that the time on your phone is set automatically and try the next code.');
  await query('UPDATE users SET totp_enabled = 1, totp_last_step = ? WHERE id = ?', [step, req.user.id]);
  bumpUserCache(req.user.id);
  await audit(req, 'UPDATE', 'users', req.user.id, 'two-step sign-in switched on');
  res.json({ success: true, recovery_codes: await saveRecoveryCodes(req.user.id) });
}));
sessionRouter.post('/two-factor/recovery-codes', writeLimiter, h(async (req, res) => {
  await assertPassword(req.user.id, req.body?.password);
  if (!req.user.twoFactor) throw bad('Two-step sign-in is off');
  await audit(req, 'UPDATE', 'users', req.user.id, 'new recovery codes');
  res.json({ success: true, recovery_codes: await saveRecoveryCodes(req.user.id) });
}));
sessionRouter.post('/two-factor/disable', writeLimiter, h(async (req, res) => {
  if (requiredForMe(req.user)) throw bad('Your administrator requires two-step sign-in');
  await assertPassword(req.user.id, req.body?.password);
  await query('UPDATE users SET totp_enabled = 0, totp_secret = NULL, totp_last_step = NULL, recovery_codes = NULL WHERE id = ?', [req.user.id]);
  bumpUserCache(req.user.id);
  await audit(req, 'UPDATE', 'users', req.user.id, 'two-step sign-in switched off');
  res.json({ success: true });
}));

module.exports = { publicRouter, sessionRouter, start, SAFE_USER_COLUMNS, shapeUser, publicBaseUrl, attemptKey, clearFailures };
