'use strict';
const express = require('express');
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcrypt');
const multer = require('multer');
const ExcelJS = require('exceljs');
const config = require('../config');
const { query, withTx, pool } = require('../db');
const settings = require('../settings');
const { cleanRow, rowsOut, insertSql, columnsOf, hasTable } = require('../schema');
const { nextId } = require('../ids');
const { logAudit } = require('../audit');
const { h, bad, forbidden, notFound, HttpError, writeLimiter } = require('../http');
const { MODULES, can, requirePerm } = require('../authz/permissions');
const { bumpUserCache, bumpRoleCache } = require('../auth/middleware');
const { readFilter, shapeRows } = require('./crud');
const { syncEmployee } = require('./users');
const { SAFE_USER_COLUMNS, validatePassword } = require('./auth');
const { recomputeBudget } = require('../services/inventory');

const router = express.Router();
const admin = requirePerm('system.settings');

// ------------------------------------------------------------------ audit log
router.get('/audit-logs', admin, h(async (req, res) => {
  const { table, user, action, from, to } = req.query;
  const limit = Math.min(1000, Math.max(1, parseInt(req.query.limit, 10) || 200));
  const offset = Math.max(0, parseInt(req.query.offset, 10) || 0);
  const where = [], params = [];
  if (table) { where.push('a.table_name = ?'); params.push(String(table)); }
  if (user) { where.push('a.user_id = ?'); params.push(String(user)); }
  if (action) { where.push('a.action = ?'); params.push(String(action)); }
  if (from) { where.push('a.timestamp >= ?'); params.push(String(from)); }
  if (to) { where.push('a.timestamp <= ?'); params.push(String(to).length === 10 ? `${to} 23:59:59` : String(to)); }
  const rows = await query(
    `SELECT a.*, u.full_name AS user_name FROM audit_logs a LEFT JOIN users u ON u.id = a.user_id
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY a.timestamp DESC, a.id DESC LIMIT ? OFFSET ?`,
    [...params, limit, offset]
  );
  res.json(rowsOut('audit_logs', rows));
}));

// ------------------------------------------------------------------ CSV export
const EXPORTABLE = {
  ...Object.fromEntries(Object.keys(MODULES).filter(m => !['roles', 'lookup_options', 'shifts', 'announcements'].includes(m)).map(m => [m, MODULES[m].read])),
  audit_logs: 'system.settings'
};
const HIDDEN_COLUMNS = new Set(['password', 'password_reset_hash', 'password_reset_expires', 'token_version', 'image']);

/** Quote a CSV cell and neutralise spreadsheet formulas (=, +, -, @ at the start). */
const csvCell = (v) => {
  let s = v === null || v === undefined ? '' : (typeof v === 'boolean' ? (v ? 'Yes' : 'No') : String(v));
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
};
const toCsv = (rows) => {
  if (!rows.length) return '';
  const keys = Object.keys(rows[0]).filter(k => !HIDDEN_COLUMNS.has(k));
  return [keys.join(','), ...rows.map(r => keys.map(k => csvCell(r[k])).join(','))].join('\r\n');
};

router.get('/:module/export', h(async (req, res, next) => {
  const m = req.params.module;
  if (!(m in EXPORTABLE)) return next();
  if (!can(req.user, EXPORTABLE[m])) throw forbidden();
  let rows;
  if (m === 'users') rows = rowsOut('users', await query(`SELECT ${SAFE_USER_COLUMNS} FROM users ORDER BY full_name`));
  else if (m === 'audit_logs') rows = rowsOut(m, await query('SELECT * FROM audit_logs ORDER BY timestamp DESC LIMIT 50000'));
  else {
    const { where, params } = readFilter(m, MODULES[m], req.user);
    rows = shapeRows(m, await query(`SELECT * FROM \`${m}\` ${where.length ? `WHERE ${where.join(' AND ')}` : ''} LIMIT 50000`, params), req.user);
  }
  await logAudit(req.user.id, 'EXPORT', m, rows.length);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${m}_export.csv"`);
  res.send(`\uFEFF${toCsv(rows)}`);
}));

// ------------------------------------------------------------------ CSV / Excel import
const IMPORTABLE = new Set(['employees', 'users', 'departments', 'items', 'budgets', 'suppliers', 'licenses', 'holidays']);
const IMPORT_DENY = { employees: ['user_id'], items: ['image'], budgets: ['spent_amount'], users: ['password_reset_hash', 'password_reset_expires', 'token_version'] };
const MAX_IMPORT_ROWS = 5000;
const REQUIRED = { employees: 'name', items: 'name', departments: 'name', suppliers: 'name', users: 'username', budgets: 'person_name', licenses: 'softwareName', holidays: 'date' };

const parseCsv = (text) => {
  const rows = []; let row = [], cur = '', inQ = false;
  const s = String(text).replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (inQ) {
      if (ch === '"' && s[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') inQ = false;
      else cur += ch;
    } else if (ch === '"') inQ = true;
    else if (ch === ',') { row.push(cur); cur = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      row.push(cur); cur = '';
      if (row.some(c => c !== '')) rows.push(row);
      row = [];
    } else cur += ch;
  }
  row.push(cur);
  if (row.some(c => c !== '')) rows.push(row);
  if (!rows.length) return { headers: [], rows: [] };
  const headers = rows[0].map(x => x.trim());
  return { headers, rows: rows.slice(1).map(arr => Object.fromEntries(headers.map((k, i) => [k, arr[i] ?? '']))) };
};

const pad = (n) => String(n).padStart(2, '0');
const parseXlsx = async (buf) => {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf);
  const ws = wb.worksheets[0];
  if (!ws) return { headers: [], rows: [] };
  const headers = [];
  ws.getRow(1).eachCell({ includeEmpty: false }, (cell, col) => { headers[col - 1] = String(cell.text ?? '').trim(); });
  const rows = [];
  ws.eachRow({ includeEmpty: false }, (r, idx) => {
    if (idx === 1) return;
    const obj = {};
    headers.forEach((k, i) => {
      if (!k) return;
      let v = r.getCell(i + 1).value;
      // Excel dates are day-precise values with no zone: read them as UTC parts.
      if (v instanceof Date) v = `${v.getUTCFullYear()}-${pad(v.getUTCMonth() + 1)}-${pad(v.getUTCDate())}`;
      else if (v && typeof v === 'object') v = 'text' in v ? v.text : ('result' in v ? v.result : ('richText' in v ? v.richText.map(t => t.text).join('') : String(v)));
      obj[k] = v ?? '';
    });
    if (Object.values(obj).some(x => x !== '' && x !== null)) rows.push(obj);
  });
  return { headers: headers.filter(Boolean), rows };
};

const uploadSheet = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } });

router.post('/:module/import', writeLimiter, admin, (req, res, next) => {
  if (String(req.headers['content-type'] || '').startsWith('multipart/form-data')) return uploadSheet.single('file')(req, res, next);
  next();
}, h(async (req, res) => {
  const m = req.params.module;
  if (!IMPORTABLE.has(m)) throw notFound('This list cannot be imported');
  let parsed;
  try {
    if (req.file) {
      const name = String(req.file.originalname || '').toLowerCase();
      if (name.endsWith('.xls')) throw new Error('Old .xls files are not supported — save as .xlsx or .csv');
      parsed = name.endsWith('.xlsx') || name.endsWith('.xlsm') || String(req.file.mimetype).includes('spreadsheetml')
        ? await parseXlsx(req.file.buffer) : parseCsv(req.file.buffer.toString('utf8'));
    } else if (req.body?.csv) parsed = parseCsv(req.body.csv);
    else throw new Error('Upload a file or send CSV text');
  } catch (e) { throw bad(`Could not read the file: ${e.message}`); }
  const { headers, rows } = parsed;
  if (!headers.length || !rows.length) throw bad('No data rows found');
  if (rows.length > MAX_IMPORT_ROWS) throw bad(`Too many rows (${rows.length}); the limit is ${MAX_IMPORT_ROWS} per file`);
  const known = columnsOf(m);
  const ignored = headers.filter(k => !known.includes(k) && !(m === 'users' && k === 'password'));

  let inserted = 0, updated = 0, failed = 0;
  const errors = [];
  const budgets = new Set();
  const conn = await pool.getConnection();
  try {
    for (const [i, raw] of rows.entries()) {
      try {
        await conn.beginTransaction();
        const data = cleanRow(m, raw, { deny: IMPORT_DENY[m] || [] });
        for (const k of Object.keys(data)) if (data[k] === '') data[k] = null;
        const exists = data.id ? (await conn.query(`SELECT 1 FROM \`${m}\` WHERE id = ?`, [data.id])).length > 0 : false;
        if (!data.id) data.id = await nextId(conn, m);
        if (m === 'users') {
          if (raw.password) { validatePassword(raw.password, data.username); data.password = await bcrypt.hash(String(raw.password), 10); }
          else if (!exists) throw new Error('password is required for new users');
          if (!exists) data.force_password_change = 1;
          if (data.role && !(await conn.query('SELECT 1 FROM roles WHERE id = ?', [data.role])).length) throw new Error(`unknown role ${data.role}`);
          if (data.role === 'ADMIN' && !req.user.isAdmin) throw new Error('only an administrator can import administrators');
        }
        const need = REQUIRED[m];
        if (!exists && need && !String(data[need] ?? '').trim()) throw new Error(`${need} is required`);
        if (m === 'items' && !exists && !data.status) data.status = 'AVAILABLE';
        if (m === 'employees' && !exists && !('base_salary' in data)) data.base_salary = 0;
        const keys = Object.keys(data);
        const upd = keys.filter(k => k !== 'id');
        await conn.query(
          `INSERT INTO \`${m}\` (${keys.map(k => `\`${k}\``).join(',')}) VALUES (${keys.map(() => '?').join(',')})
           ${upd.length ? `ON DUPLICATE KEY UPDATE ${upd.map(k => `\`${k}\` = VALUES(\`${k}\`)`).join(', ')}` : ''}`,
          keys.map(k => data[k])
        );
        if (m === 'users') await syncEmployee(conn, data.id, data, { create: true });
        if (m === 'items' && data.budget_id) budgets.add(data.budget_id);
        await conn.commit();
        if (exists) updated++; else inserted++;
      } catch (e) {
        await conn.rollback().catch(() => {});
        failed++;
        if (errors.length < 10) errors.push(`Row ${i + 2}: ${e.expose || !e.errno ? e.message : (e.errno === 1062 ? 'duplicate value' : 'invalid value')}`);
      }
    }
    for (const b of budgets) await recomputeBudget(conn, b);
  } finally { conn.release(); }
  bumpUserCache();
  await logAudit(req.user.id, 'IMPORT', m, `+${inserted} ~${updated} !${failed}`);
  res.json({ success: true, inserted: inserted + updated, created: inserted, updated, failed, errors, ignored_columns: ignored });
}));

// ------------------------------------------------------------------ backup / restore
const SKIP_BACKUP = new Set(['schema_migrations']);
const backupTables = async () => (await query(
  "SELECT TABLE_NAME AS t FROM information_schema.tables WHERE table_schema = DATABASE() AND TABLE_TYPE = 'BASE TABLE' ORDER BY TABLE_NAME"
)).map(r => r.t).filter(t => !SKIP_BACKUP.has(t));

router.get('/backup', admin, h(async (req, res) => {
  const data = {};
  for (const t of await backupTables()) {
    const rows = Array.from(await query(`SELECT * FROM \`${t}\``));
    data[t] = t === 'users' ? rows.map(({ password_reset_hash: _h, password_reset_expires: _e, ...rest }) => rest) : rows;
  }
  const s = settings.get();
  const schemaVersion = (await query('SELECT MAX(version) AS v FROM schema_migrations'))[0].v;
  await logAudit(req.user.id, 'EXPORT', 'backup', Object.keys(data).length);
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Content-Disposition', `attachment; filename="smartstock-backup-${new Date().toISOString().slice(0, 10)}.json"`);
  res.send(JSON.stringify({
    meta: { exported_at: new Date().toISOString(), software_name: s.software_name, system_id: s.system_id, version: 2, schema_version: schemaVersion },
    data
  }));
}));

router.post('/restore', writeLimiter, admin, h(async (req, res) => {
  if (!req.user.isAdmin) throw forbidden('Only an administrator can restore a backup');
  const backup = req.body?.backup;
  if (!backup || typeof backup.data !== 'object' || !backup.data) throw bad('This is not a SmartStock backup file');
  if (!Array.isArray(backup.data.users) || !backup.data.users.some(u => u.role === 'ADMIN' && u.password)) {
    throw bad('The backup has no administrator account; restoring it would lock everyone out');
  }
  const keep = (({ system_id, license_key, license_expiry }) => ({ system_id, license_key, license_expiry }))(settings.get());
  const restored = {};
  // All or nothing: any bad row aborts the restore and the current data stays untouched.
  await withTx(async (conn) => {
    for (const t of await backupTables()) {
      const rows = backup.data[t];
      if (!Array.isArray(rows) || !hasTable(t)) continue;
      await conn.query(`DELETE FROM \`${t}\``);
      let n = 0;
      for (const raw of rows) {
        let row;
        try {
          row = cleanRow(t, raw);
          if (!Object.keys(row).length) continue;
          const q = insertSql(t, row);
          await conn.query(q.sql, q.params);
        } catch (e) {
          throw new HttpError(400, `Restore stopped at table "${t}", row ${n + 1}: ${e.expose ? e.message : (e.sqlMessage || e.message)}. Nothing was changed.`);
        }
        n++;
      }
      restored[t] = n;
    }
    // The licence belongs to this installation, not to the backup.
    await conn.query("UPDATE settings SET system_id = ?, license_key = ?, license_expiry = ? WHERE id = 'GLOBAL'", [keep.system_id, keep.license_key, keep.license_expiry]);
  });
  await settings.load();
  bumpUserCache(); bumpRoleCache();
  await logAudit(req.user.id, 'IMPORT', 'restore', Object.values(restored).reduce((a, b) => a + b, 0), restored);
  res.json({ success: true, restored });
}));

// ------------------------------------------------------------------ factory reset
const WIPE = ['attendance', 'attendance_delete_requests', 'leave_requests', 'leave_balances', 'salary_history',
  'employee_documents', 'employees', 'notifications', 'announcements', 'movements', 'maintenance_logs',
  'gate_passes', 'items', 'budgets', 'suppliers', 'licenses', 'departments', 'audit_logs', 'id_sequences'];

router.post('/admin/factory-reset', writeLimiter, admin, h(async (req, res) => {
  if (!req.user.isAdmin) throw forbidden('Only an administrator can reset the system');
  if (req.body?.confirm !== 'RESET') throw bad('Type RESET to confirm');
  const me = (await query('SELECT password FROM users WHERE id = ?', [req.user.id]))[0];
  if (!me || !(await bcrypt.compare(String(req.body?.password || ''), me.password || ''))) throw new HttpError(401, 'Password is incorrect');
  await withTx(async (conn) => {
    for (const t of WIPE) await conn.query(`DELETE FROM \`${t}\``);
    await conn.query('DELETE FROM users WHERE id <> ?', [req.user.id]);
    await conn.query('UPDATE users SET team_lead_id = NULL, manager_id = NULL, department = NULL, shift_id = NULL WHERE id = ?', [req.user.id]);
    const u = (await conn.query('SELECT full_name, email, joining_date, is_active FROM users WHERE id = ?', [req.user.id]))[0];
    await syncEmployee(conn, req.user.id, u, { create: true });
  });
  for (const d of ['employee-docs', 'item-images']) {
    const dir = path.join(config.UPLOAD_DIR, d);
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
  }
  bumpUserCache();
  await logAudit(req.user.id, 'RESET', 'system', 'factory-reset');
  res.json({ success: true });
}));

module.exports = { router, csvCell, parseCsv };
