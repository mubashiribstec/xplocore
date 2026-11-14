'use strict';
const { query } = require('./db');

/** Best-effort audit trail; never blocks or fails the request it describes. */
const logAudit = async (userId, action, tableName, recordId, details) => {
  try {
    await query(
      'INSERT INTO audit_logs (user_id, action, table_name, record_id, details) VALUES (?, ?, ?, ?, ?)',
      [userId || 'SYSTEM', String(action).slice(0, 20), String(tableName).slice(0, 50),
        String(recordId ?? '').slice(0, 100), details ? String(typeof details === 'string' ? details : JSON.stringify(details)).slice(0, 2000) : null]
    );
  } catch (_) { /* non-fatal */ }
};

module.exports = { logAudit };
