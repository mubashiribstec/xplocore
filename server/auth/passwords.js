'use strict';
const bcrypt = require('bcrypt');
const { query } = require('../db');
const settings = require('../settings');
const { logAudit } = require('../audit');
const { bad, HttpError } = require('../http');

/** Checking a password, and blocking a name for a while after too many wrong ones. */
const passwordMatches = async (stored, typed) => {
  const s = stored || '';
  return s.startsWith('$2') ? bcrypt.compare(String(typed || ''), s) : (!!s && s === String(typed || ''));
};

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

/**
 * For steps that would let someone at an unlocked computer take over the account
 * or destroy data: the signed-in person types their password again. Wrong ones
 * count like a wrong sign-in, so it cannot be guessed here either.
 */
const confirmPassword = async (req, typed, message = 'Your current password is not correct') => {
  const me = (await query('SELECT username, password FROM users WHERE id = ?', [req.user.id]))[0], key = attemptKey(me?.username || '');
  await assertNotLocked(key);
  if (me && typed && await passwordMatches(me.password, typed)) return;
  if (typed) {
    await recordFailure(key);
    await logAudit(req.user.id, 'LOGIN-FAILED', 'users', req.user.id, 'wrong password when asked again', req.ip);
  }
  throw bad(message);               // 400, not 401: the session is fine, only the typed password is wrong
};

module.exports = { passwordMatches, attemptKey, assertNotLocked, recordFailure, clearFailures, confirmPassword };
