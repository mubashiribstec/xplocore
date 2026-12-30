'use strict';
const { query } = require('./db');

/** Best-effort audit trail; never blocks or fails the request it describes. */
const logAudit = async (userId, action, tableName, recordId, details, ip = null) => {
  try {
    await query(
      'INSERT INTO audit_logs (user_id, action, table_name, record_id, details, ip) VALUES (?, ?, ?, ?, ?, ?)',
      [userId || 'SYSTEM', String(action).slice(0, 20), String(tableName).slice(0, 50), String(recordId ?? '').slice(0, 100),
        details ? String(typeof details === 'string' ? details : JSON.stringify(details)).slice(0, 60000) : null, ip ? String(ip).slice(0, 64) : null]
    );
  } catch (_) { /* non-fatal */ }
};
/** The same for something the signed-in caller did. */
const audit = (req, action, tableName, recordId, details) => logAudit(req.user?.id, action, tableName, recordId, details, req.ip);

// --- What changed ------------------------------------------------------------------
const SECRET = new Set(['password', 'password_reset_hash', 'totp_secret', 'recovery_codes', 'keyString', 'smtp_password']);
const NOISE = new Set(['password_reset_expires', 'token_version', 'totp_last_step', 'last_login_at', 'password_changed_at']);
const short = (v) => (v === null || v === undefined || v === '' ? null : (typeof v === 'string' && v.length > 300 ? `${v.slice(0, 300)}…` : v));
const same = (a, b) => String(a ?? '') === String(b ?? '');

/** { field: [old, new] } for every field that is different. */
const changesOf = (before, after) => {
  const out = {};
  for (const k of Object.keys(after || {})) {
    if (NOISE.has(k) || same(before?.[k], after[k])) continue;
    out[k] = SECRET.has(k) ? ['•••', '•••'] : [short(before?.[k]), short(after[k])];
  }
  return out;
};
const snapshot = (row) => Object.fromEntries(Object.entries(row || {}).filter(([k, v]) => !NOISE.has(k) && !SECRET.has(k) && v !== null && v !== '').map(([k, v]) => [k, short(v)]));

module.exports = { logAudit, audit, changesOf, snapshot };
