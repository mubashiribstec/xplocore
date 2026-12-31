'use strict';
const express = require('express');
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcrypt');
const multer = require('multer');
const ExcelJS = require('exceljs');
const config = require('../config');
const { query, withTx } = require('../db');
const settings = require('../settings');
const { cleanRow, rowsOut, insertSql, hasTable } = require('../schema');
const { audit } = require('../audit');
const { toCsv } = require('../csv');
const { h, bad, forbidden, notFound, HttpError, writeLimiter } = require('../http');
const { MODULES, can, requirePerm } = require('../authz/permissions');
const { bumpUserCache, bumpRoleCache } = require('../auth/middleware');
const sessions = require('../auth/sessions');
const { unseal } = require('../secret');
const { words } = require('../search');
const custom = require('../services/custom');
const { listQuery, shapeRows, createRecord, updateRecord, mayUse, SALARY_FIELDS, PRIVATE_FIELDS } = require('./crud');
const accounts = require('../services/accounts');
const importer = require('../services/importer');
const { orgToday } = require('../time');
const { backfillAfter } = require('../migrate');
const { SAFE_USER_COLUMNS } = require('./auth');

const router = express.Router();

// ------------------------------------------------------------------ audit log
const PAY_TABLES = new Set(['salary_history', 'loans', 'loan_payments', 'payroll_adjustments', 'employee_components']);
/** Amounts and private details stay hidden from readers who may not see them elsewhere. */
const maskDetails = (row, user) => {
  let d = row.details;
  try { d = JSON.parse(d); } catch (_) { /* a plain note */ }
  const pay = can(user, 'hr.salaries.view');
  if (!pay && (PAY_TABLES.has(row.table_name) || ['PAY', 'INCREMENT'].includes(row.action))) return { ...row, details: null };
  if (d && typeof d === 'object' && row.table_name === 'employees') {
    const hide = [...(pay ? [] : SALARY_FIELDS), ...(can(user, 'hr.private') ? [] : [...PRIVATE_FIELDS, 'custom'])];
    for (const part of ['changes', 'created', 'deleted']) for (const k of hide) if (d[part] && k in d[part]) d[part][k] = part === 'changes' ? ['•••', '•••'] : '•••';
  }
  return { ...row, details: d };
};
const auditWhere = (q) => {
  const where = [], params = [], add = (sql, ...v) => { where.push(sql); params.push(...v); };
  if (q.table) add('a.table_name = ?', String(q.table));
  if (q.user) add('a.user_id = ?', String(q.user));
  if (q.action) add('a.action = ?', String(q.action));
  if (q.record) add('a.record_id = ?', String(q.record));
  if (q.from) add('a.timestamp >= ?', String(q.from));
  if (q.to) add('a.timestamp <= ?', String(q.to).length === 10 ? `${q.to} 23:59:59` : String(q.to));
  for (const w of words(q.search)) {
    const l = `%${w.replace(/[\\%_]/g, c => `\\${c}`)}%`;
    add('(u.full_name LIKE ? OR a.action LIKE ? OR a.table_name LIKE ? OR a.record_id LIKE ? OR a.details LIKE ? OR a.ip LIKE ?)', l, l, l, l, l, l);
  }
  return { sql: where.length ? `WHERE ${where.join(' AND ')}` : '', params };
};
router.get('/audit-logs', requirePerm('system.audit'), h(async (req, res) => {
  const limit = Math.min(1000, Math.max(1, parseInt(req.query.limit, 10) || 200)), page = parseInt(req.query.page, 10) || 0;
  const offset = page ? (page - 1) * limit : Math.max(0, parseInt(req.query.offset, 10) || 0);
  const w = auditWhere(req.query);
  const [found, count] = await Promise.all([
    query(`SELECT a.*, u.full_name AS user_name FROM audit_logs a LEFT JOIN users u ON u.id = a.user_id ${w.sql} ORDER BY a.timestamp DESC, a.id DESC LIMIT ? OFFSET ?`, [...w.params, limit, offset]),
    page ? query(`SELECT COUNT(*) AS c FROM audit_logs a LEFT JOIN users u ON u.id = a.user_id ${w.sql}`, w.params) : null
  ]);
  const rows = rowsOut('audit_logs', found).map(r => maskDetails(r, req.user));
  res.json(page ? { data: rows, total: Number(count[0].c), page, limit } : rows);
}));

// ------------------------------------------------------------------ CSV export
const EXPORTABLE = {
  ...Object.fromEntries(Object.keys(MODULES).filter(m => !['roles', 'lookup_options', 'shifts', 'announcements', 'custom_fields', 'letter_templates', 'salary_components'].includes(m)).map(m => [m, MODULES[m].read])),
  audit_logs: 'system.audit'
};
const HIDDEN_COLUMNS = new Set(['password', 'password_reset_hash', 'password_reset_expires', 'token_version', 'image', 'custom', 'breakdown', 'permission_overrides', 'scope_departments']);

router.get('/:module/export', h(async (req, res, next) => {
  const m = req.params.module;
  if (!Object.hasOwn(EXPORTABLE, m)) return next();
  if (!can(req.user, 'data.export')) throw forbidden('You do not have permission to download data');
  if (MODULES[m] ? !mayUse(m, req.user, EXPORTABLE[m]) : !can(req.user, EXPORTABLE[m])) throw forbidden();
  let rows, extra = [];
  if (m === 'users') rows = rowsOut('users', await query(`SELECT ${SAFE_USER_COLUMNS} FROM users ORDER BY full_name`));
  else if (m === 'audit_logs') {
    const w = auditWhere(req.query);
    rows = rowsOut(m, await query(`SELECT a.*, u.full_name AS user_name FROM audit_logs a LEFT JOIN users u ON u.id = a.user_id ${w.sql} ORDER BY a.timestamp DESC LIMIT 50000`, w.params))
      .map(r => maskDetails(r, req.user)).map(r => ({ ...r, details: r.details && typeof r.details === 'object' ? JSON.stringify(r.details) : r.details }));
  } else {
    const { whereSql, orderSql, params } = listQuery(m, req);
    rows = await shapeRows(m, await query(`SELECT * FROM \`${m}\` ${whereSql} ${orderSql} LIMIT 50000`, params), req.user);
    // Own fields become columns of their own.
    if (custom.ENTITIES.includes(m)) {
      extra = (await custom.fieldsOf(m)).filter(f => !custom.hidden(f, req.user)).map(f => ({ key: f.id, label: f.label }));
      for (const r of rows) Object.assign(r, r.custom);
    }
  }
  await audit(req, 'EXPORT', m, rows.length);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${m}_export.csv"`);
  const own = new Set(extra.map(c => c.key));
  res.send(toCsv(rows, [...Object.keys(rows[0] || {}).filter(k => !HIDDEN_COLUMNS.has(k) && !own.has(k)).map(k => ({ key: k, label: k })), ...extra]));
}));

// ------------------------------------------------------------------ CSV / Excel import
const IMPORTABLE = new Set(['employees', 'users', 'departments', 'items', 'budgets', 'suppliers', 'licenses', 'holidays']);
const IMPORT_DENY = { employees: ['user_id'], items: ['image'], budgets: ['spent_amount'], users: ['permission_overrides', 'scope_departments'] };
const MAX_IMPORT_ROWS = 5000;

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

// Whoever may edit a list and holds "Import" may load a sheet into it.
const mayImport = (req, _res, next) => {
  const m = req.params.module;
  if (!IMPORTABLE.has(m)) return next(notFound('This list cannot be imported'));
  next(can(req.user, 'data.import') && can(req.user, m === 'users' ? 'hr.users' : MODULES[m].write) ? undefined : forbidden());
};

const ownFields = async (m, user) => (custom.ENTITIES.includes(m) ? (await custom.fieldsOf(m)).filter(f => !custom.hidden(f, user)) : []);

router.get('/:module/template', mayImport, h(async (req, res) => {
  const file = await importer.template(req.params.module, await ownFields(req.params.module, req.user));
  if (!file) throw notFound('There is no template for this list');
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${req.params.module}_template.xlsx"`);
  res.send(Buffer.from(file));
}));

router.post('/:module/import', writeLimiter, mayImport, (req, res, next) => {
  if (String(req.headers['content-type'] || '').startsWith('multipart/form-data')) return uploadSheet.single('file')(req, res, next);
  next();
}, h(async (req, res) => {
  const m = req.params.module;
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
  const sheet = importer.normalise(m, headers, rows, await ownFields(m, req.user));
  if (!sheet.used.length) throw bad(`None of the headings (${headers.slice(0, 6).join(', ')}…) is known. Download the template to see which ones are.`);

  let inserted = 0, updated = 0, skipped = 0, failed = 0;
  const errors = [], notes = new Set();
  const departments = await query('SELECT name FROM departments');
  req.importing = true;                        // an import may describe assets that are already assigned
  // A test run does everything for real inside one transaction and then takes it all back.
  const dry = req.query.dry === '1';
  const importRows = async (perRow) => {
    inserted = updated = skipped = failed = 0; errors.length = 0; notes.clear();
    for (const [i, row] of sheet.rows.entries()) await importRow(i, row, perRow);
  };
  const importRow = async (i, row, perRow) => {
    try {
      if (row.error) throw bad(row.error);
      const data = Object.fromEntries(Object.entries(row.data).filter(([k]) => !(IMPORT_DENY[m] || []).includes(k)));
      // "it" and "IT" are the same department; anything else new is reported.
      if (data.department && m !== 'departments') {
        const hit = departments.find(d => d.name.toLowerCase() === String(data.department).toLowerCase());
        if (hit) data.department = hit.name; else notes.add(`Department "${data.department}" is not in the department list yet`);
      }
      // Every row goes through the same rules as the screens, in its own transaction.
      const exists = await perRow(async (conn) => {
        const id = data.id ? String(data.id) : null;
        if (m === 'users') {
          const cur = (await conn.query('SELECT id FROM users WHERE id = ? OR username = ?', [id || '', String(data.username || '')]));
          if (cur.length > 1) throw bad('id and username belong to different accounts');
          if (cur.length) { await accounts.updateAccount(conn, req.user, cur[0].id, data); return true; }
          await accounts.createAccount(conn, req.user, { ...data, force_password_change: true });
          return false;
        }
        const found = id && (await conn.query(`SELECT 1 FROM \`${m}\` WHERE id = ?`, [id])).length > 0;
        if (found) { await updateRecord(conn, req, m, id, data); return true; }
        // The same file sent twice must not create everybody twice.
        if (m === 'employees' && data.name) {
          const same = await conn.query('SELECT id FROM employees WHERE name = ? AND (joining_date <=> ? OR (national_id IS NOT NULL AND national_id = ?)) LIMIT 1', [data.name, data.joining_date || orgToday(), data.national_id || '']);
          if (same.length) return 'same';
        }
        if (m === 'items' && data.assignedTo && !data.assigned_employee_id) {
          const who = await conn.query('SELECT id FROM employees WHERE name = ? AND is_active = TRUE', [data.assignedTo]);
          if (who.length === 1) data.assigned_employee_id = who[0].id;
          if (!data.status) data.status = 'ASSIGNED';
        }
        await createRecord(conn, req, m, data, id);
        return false;
      });
      if (exists === 'same') skipped++; else if (exists) updated++; else inserted++;
    } catch (e) {
      failed++;
      if (dry && [1213, 1205].includes(e.errno)) throw e;                     // let the whole test run start again
      if (errors.length < 100) errors.push(`Row ${i + 2}: ${e.expose || !e.errno ? e.message : (e.errno === 1062 ? 'duplicate value' : 'invalid value')}`);
    }
  };
  if (dry) {
    const TAKE_BACK = new Error('test run');
    await withTx(async (conn) => {
      await importRows(async (fn) => {
        await conn.query('SAVEPOINT import_row');
        try { return await fn(conn); } catch (e) { await conn.query('ROLLBACK TO SAVEPOINT import_row').catch(() => {}); throw e; }
      });
      throw TAKE_BACK;
    }).catch(e => { if (e !== TAKE_BACK) throw e; });
  } else {
    await importRows(withTx);
    await audit(req, 'IMPORT', m, `+${inserted} ~${updated} !${failed}`);
  }
  bumpUserCache();
  res.json({ success: true, dry_run: dry, inserted: inserted + updated, created: inserted, updated, skipped, failed, errors, notes: Array.from(notes).slice(0, 20), used_columns: sheet.used, ignored_columns: sheet.ignored });
}));

// ------------------------------------------------------------------ backup / restore
const SKIP_BACKUP = new Set(['schema_migrations', 'sessions', 'login_attempts']);
const backupTables = async () => (await query(
  "SELECT TABLE_NAME AS t FROM information_schema.tables WHERE table_schema = DATABASE() AND TABLE_TYPE = 'BASE TABLE' ORDER BY TABLE_NAME"
)).map(r => r.t).filter(t => !SKIP_BACKUP.has(t));

router.get('/backup', requirePerm('system.backup'), h(async (req, res) => {
  const data = {};
  for (const t of await backupTables()) {
    const rows = Array.from(await query(`SELECT * FROM \`${t}\``));
    data[t] = t === 'users' ? rows.map(({ password_reset_hash: _h, password_reset_expires: _e, ...rest }) => rest) : rows;
  }
  const s = settings.get();
  const schemaVersion = (await query('SELECT MAX(version) AS v FROM schema_migrations'))[0].v;
  await audit(req, 'EXPORT', 'backup', Object.keys(data).length);
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Content-Disposition', `attachment; filename="xplocore-backup-${new Date().toISOString().slice(0, 10)}.json"`);
  res.send(JSON.stringify({
    meta: { exported_at: new Date().toISOString(), software_name: s.software_name, system_id: s.system_id, version: 2, schema_version: schemaVersion },
    data
  }));
}));

// The large body is only read once we know an administrator is sending it.
const onlyAdmin = (msg) => (req, _res, next) => next(req.user.isAdmin ? undefined : forbidden(msg));
router.post('/restore', writeLimiter, onlyAdmin('Only an administrator can restore a backup'), express.json({ limit: '200mb' }), h(async (req, res) => {
  const backup = req.body?.backup;
  if (!backup || typeof backup.data !== 'object' || !backup.data) throw bad('This is not a XploCore backup file');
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
    // An older backup lacks what later versions derived from it (staff links,
    // data scopes, newer permissions…): derive it the same way the upgrade does.
    await backfillAfter(conn, Number(backup.meta?.schema_version) || 1);
    // The licence belongs to this installation, not to the backup.
    await conn.query("UPDATE settings SET system_id = ?, license_key = ?, license_expiry = ? WHERE id = 'GLOBAL'", [keep.system_id, keep.license_key, keep.license_expiry]);
    // Two-step codes of another installation cannot be read here; without this nobody using them could sign in.
    for (const u of await conn.query('SELECT id, totp_secret FROM users WHERE totp_enabled = TRUE')) {
      if (!unseal(u.totp_secret)) await conn.query('UPDATE users SET totp_enabled = 0, totp_secret = NULL, recovery_codes = NULL WHERE id = ?', [u.id]);
    }
    // The accounts may be different ones now: everybody signs in again.
    await conn.query('DELETE FROM sessions');
  });
  await settings.load();
  sessions.forget(); custom.bump(); bumpUserCache(); bumpRoleCache();
  await audit(req, 'IMPORT', 'restore', Object.values(restored).reduce((a, b) => a + b, 0), restored);
  res.json({ success: true, restored });
}));

// ------------------------------------------------------------------ factory reset
const WIPE = ['attendance', 'attendance_delete_requests', 'leave_requests', 'leave_balances', 'salary_history',
  'employee_documents', 'employees', 'notifications', 'announcements', 'movements', 'maintenance_logs',
  'gate_passes', 'items', 'budgets', 'suppliers', 'licenses', 'departments', 'audit_logs', 'id_sequences', 'loans', 'loan_payments',
  'payroll_adjustments', 'employee_components', 'salary_rates', 'requests', 'stock_checks', 'stock_check_lines', 'item_documents', 'license_seats', 'announcement_acks', 'login_attempts', 'reminders'];

router.post('/admin/factory-reset', writeLimiter, h(async (req, res) => {
  if (!req.user.isAdmin) throw forbidden('Only an administrator can reset the system');
  if (req.body?.confirm !== 'RESET') throw bad('Type RESET to confirm');
  const me = (await query('SELECT password FROM users WHERE id = ?', [req.user.id]))[0];
  if (!me || !(await bcrypt.compare(String(req.body?.password || ''), me.password || ''))) throw bad('Password is incorrect');
  await withTx(async (conn) => {
    for (const t of WIPE) await conn.query(`DELETE FROM \`${t}\``);
    await conn.query('DELETE FROM users WHERE id <> ?', [req.user.id]);
    await conn.query('DELETE FROM sessions WHERE user_id <> ?', [req.user.id]);
    await conn.query('UPDATE users SET team_lead_id = NULL, manager_id = NULL, department = NULL, scope_departments = NULL, shift_id = NULL WHERE id = ?', [req.user.id]);
    const u = (await conn.query('SELECT full_name, email, joining_date, is_active FROM users WHERE id = ?', [req.user.id]))[0];
    await accounts.syncEmployee(conn, req.user.id, u, { create: true });
  });
  for (const d of ['employee-docs', 'item-images', 'item-docs']) {
    const dir = path.join(config.UPLOAD_DIR, d);
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
  }
  sessions.forget(); bumpUserCache();
  await audit(req, 'RESET', 'system', 'factory-reset');
  res.json({ success: true });
}));

module.exports = { router, parseCsv };
