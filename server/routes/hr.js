'use strict';
const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const config = require('../config');
const { query, withTx, pool } = require('../db');
const { rowsOut } = require('../schema');
const { audit, changesOf } = require('../audit');
const filetype = require('../filetype');
const { h, bad, forbidden, notFound, writeLimiter } = require('../http');
const { can, requirePerm } = require('../authz/permissions');
const { isSelf, personInScope, assertPersonInScope } = require('../authz/scope');
const { resolvePerson, personWhere } = require('../services/people');
const { createRecord, updateRecord } = require('./crud');
const leave = require('../services/leave');
const attendance = require('../services/attendance');
const payroll = require('../services/payroll');
const { orgToday, orgNow, addDays } = require('../time');
const settings = require('../settings');

const router = express.Router();
const tx = (fn) => withTx(fn);

// ------------------------------------------------------------------ leave
router.post('/leave_requests', writeLimiter, requirePerm('hr.leaves'), h(async (req, res) => {
  const out = await tx(conn => leave.create(conn, req.user, req.body || {}));
  await audit(req, 'CREATE', 'leave_requests', out.id);
  res.status(201).json({ success: true, ...out });
}));
router.put('/leave_requests/:id', writeLimiter, requirePerm('hr.leaves'), h(async (req, res) => {
  const out = await tx(conn => leave.update(conn, req.user, req.params.id, req.body || {}));
  await audit(req, 'UPDATE', 'leave_requests', req.params.id);
  res.json({ success: true, ...out });
}));
router.post('/leave_requests/:id/decision', writeLimiter, requirePerm('hr.leaves.approve'), h(async (req, res) => {
  const status = String(req.body?.status || '').toUpperCase();
  const out = await tx(conn => leave.decide(conn, req.user, req.params.id, status, req.body?.note));
  if (!out.unchanged) await audit(req, status, 'leave_requests', req.params.id);
  res.json({ success: true, ...out });
}));
router.delete('/leave_requests/:id', writeLimiter, requirePerm('hr.leaves'), h(async (req, res) => {
  await tx(conn => leave.remove(conn, req.user, req.params.id));
  await audit(req, 'DELETE', 'leave_requests', req.params.id);
  res.json({ success: true });
}));

// Balances for one person (own, or anyone in scope for approvers).
router.get('/leave-balances/:identityId', requirePerm('hr.leaves'), h(async (req, res) => {
  const year = parseInt(req.query.year, 10) || Number(orgToday().slice(0, 4));
  const conn = await pool.getConnection();
  try {
    const person = await resolvePerson(conn, req.query.kind === 'employee'
      ? { employee_id: req.params.identityId } : { user_id: req.params.identityId });
    if (!isSelf(req.user, person)) {
      if (!can(req.user, 'hr.leaves.approve') || !(await personInScope(conn, req.user, person))) throw forbidden();
    }
    res.json(await leave.balancesFor(conn, person, year));
  } finally { conn.release(); }
}));
router.post('/leave-balances', writeLimiter, requirePerm('hr.leaves.balance'), h(async (req, res) => {
  const out = await tx(conn => leave.allocate(conn, req.user, req.body || {}));
  await audit(req, 'UPDATE', 'leave_balances', out.id, `total ${req.body?.total_days}`);
  res.json({ success: true, ...out });
}));

// ------------------------------------------------------------------ attendance
router.post('/attendance/check-in', writeLimiter, requirePerm('hr.attendance'), h(async (req, res) => {
  const out = await tx(conn => attendance.checkIn(conn, req.user, req.body || {}));
  await audit(req, 'CHECK-IN', 'attendance', out.id);
  res.status(201).json({ success: true, ...out });
}));
router.post('/attendance/check-out', writeLimiter, requirePerm('hr.attendance'), h(async (req, res) => {
  const out = await tx(conn => attendance.checkOut(conn, req.user, req.body || {}));
  await audit(req, 'CHECK-OUT', 'attendance', out.id);
  res.json({ success: true, ...out });
}));
router.get('/attendance/day', requirePerm('hr.attendance.manage'), h(async (req, res) => {
  const conn = await pool.getConnection();
  try { res.json(await attendance.daySheet(conn, req.user, String(req.query.date || orgToday()))); }
  finally { conn.release(); }
}));
// Save a whole day at once. Every line follows the same rules as a single entry;
// a line that fails does not stop the others.
router.post('/attendance/day', writeLimiter, requirePerm('hr.attendance.manage'), h(async (req, res) => {
  const { date, entries } = req.body || {};
  if (!Array.isArray(entries) || !entries.length) throw bad('Nothing to save');
  if (entries.length > 1000) throw bad('Too many entries');
  let saved = 0;
  const errors = [];
  for (const e of entries) {
    const timed = ['PRESENT', 'LATE', 'HALF-DAY'].includes(e.status);
    const at = (t, next) => (timed && /^\d{2}:\d{2}$/.test(String(t || '')) ? `${next ? addDays(String(date), 1) : date} ${t}:00` : null);
    const body = { date, status: e.status, check_in: at(e.check_in), check_out: at(e.check_out, e.check_in && e.check_out < e.check_in) };
    try {
      await tx(async (conn) => {
        const p = await resolvePerson(conn, { employee_id: String(e.employee_id || '') });
        const w = personWhere(p);
        const cur = (await conn.query(`SELECT id FROM attendance WHERE ${w.sql} AND date = ?`, [...w.params, date]))[0];
        if (cur) await updateRecord(conn, req, 'attendance', cur.id, body);
        else await createRecord(conn, req, 'attendance', { ...body, employee_id: p.employee_id });
      });
      saved++;
    } catch (err) { if (!err.expose) throw err; errors.push({ employee_id: e.employee_id, error: err.message }); }
  }
  await audit(req, 'UPDATE', 'attendance', String(date), `day sheet: ${saved} saved, ${errors.length} refused`);
  res.json({ success: true, saved, errors });
}));
router.get('/attendance/summary', requirePerm('hr.attendance'), h(async (req, res) => {
  const conn = await pool.getConnection();
  try {
    res.json({
      month: req.query.month, today: orgToday(), now: orgNow(), server_stamped: !!settings.get().timezone_confirmed,
      rows: await attendance.monthlySummary(conn, String(req.query.month || orgToday().slice(0, 7)), { scopeUser: req.user })
    });
  } finally { conn.release(); }
}));
router.post('/attendance_delete_requests', writeLimiter, requirePerm('hr.attendance'), h(async (req, res) => {
  const out = await tx(conn => attendance.requestDelete(conn, req.user, req.body || {}));
  await audit(req, 'CREATE', 'attendance_delete_requests', out.id);
  res.status(201).json({ success: true, ...out });
}));
router.post('/attendance_delete_requests/:id/decision', writeLimiter, requirePerm('hr.attendance.manage'), h(async (req, res) => {
  const status = String(req.body?.status || '').toUpperCase();
  const out = await tx(conn => attendance.decideDelete(conn, req.user, req.params.id, status));
  if (!out.unchanged) await audit(req, status, 'attendance_delete_requests', req.params.id);
  res.json({ success: true, ...out });
}));

// ------------------------------------------------------------------ payroll
router.get('/payroll/preview', requirePerm('hr.salaries.view'), h(async (req, res) => {
  const conn = await pool.getConnection();
  try { res.json(await payroll.preview(conn, req.user, String(req.query.month || orgToday().slice(0, 7)))); }
  finally { conn.release(); }
}));
router.post('/salary_history', writeLimiter, requirePerm('hr.salaries'), h(async (req, res) => {
  const out = await tx(conn => payroll.pay(conn, req.user, req.body || {}));
  await audit(req, 'PAY', 'salary_history', out.id, `${req.body?.employee_id} ${out.month_year} ${out.amount_paid}`);
  res.status(201).json({ success: true, ...out });
}));
router.delete('/salary_history/:id', writeLimiter, requirePerm('hr.salaries'), h(async (req, res) => {
  await tx(conn => payroll.removePayslip(conn, req.user, req.params.id));
  await audit(req, 'DELETE', 'salary_history', req.params.id);
  res.json({ success: true });
}));
router.post('/employees/:id/increment', writeLimiter, requirePerm('hr.salaries.edit'), h(async (req, res) => {
  const out = await tx(conn => payroll.increment(conn, req.user, req.params.id, req.body?.percent));
  await audit(req, 'INCREMENT', 'employees', req.params.id, `${out.previous} -> ${out.base_salary}`);
  res.json({ success: true, ...out });
}));

// ------------------------------------------------------------------ employee documents
const EMP_DOC_DIR = path.join(config.UPLOAD_DIR, 'employee-docs');
const safeDir = (empId) => path.join(EMP_DOC_DIR, String(empId).replace(/[^A-Za-z0-9_-]/g, '_'));

const uploadDoc = multer({
  storage: multer.diskStorage({
    destination: (req, _file, cb) => { const dir = safeDir(req.params.empId); fs.mkdirSync(dir, { recursive: true }); cb(null, dir); },
    filename: (_req, file, cb) => cb(null, `${Date.now()}-${crypto.randomBytes(4).toString('hex')}-${file.originalname.replace(/[^A-Za-z0-9._-]/g, '_').slice(-100)}`)
  }),
  limits: { fileSize: 10 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    const mime = String(file.mimetype || '').toLowerCase();
    const ok = filetype.isAllowed(mime);
    cb(ok ? null : bad('This kind of file is not accepted. Use PDF, Word, Excel, text or a picture.'), ok);
  }
});

/** The staff record in the address, when the caller holds the permission for that person (or it is their own, where that is enough). */
const personFor = async (req, empId, perm, { own = false } = {}) => {
  const emp = (await query('SELECT id, name, user_id FROM employees WHERE id = ?', [empId]))[0];
  if (!emp) throw notFound('Staff record not found');
  const person = { employee_id: emp.id, user_id: emp.user_id };
  if (own && isSelf(req.user, person)) return emp;
  if (!can(req.user, perm) || (req.user.scope === 'SELF' && !req.user.isAdmin)) throw forbidden();
  const conn = await pool.getConnection();
  try { await assertPersonInScope(conn, req.user, person); } finally { conn.release(); }
  return emp;
};
const dateOrNull = (v, label) => {
  if (!v) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v))) throw bad(`${label} is not a valid date`);
  return String(v);
};

// What the person still has to hand back (HR does not need inventory access for this).
router.get('/employees/:empId/assets', h(async (req, res) => {
  await personFor(req, req.params.empId, 'hr.view', { own: true });
  res.json(rowsOut('items', await query(
    `SELECT id, name, serial, category, status, assignmentDate, is_kit FROM items
      WHERE (assigned_employee_id = ? OR (assigned_employee_id IS NULL AND assignedTo = (SELECT name FROM employees WHERE id = ?)))
        AND status IN ('ASSIGNED', 'IN-USE') ORDER BY assignmentDate`, [req.params.empId, req.params.empId]
  )));
}));

router.get('/employees/:empId/documents', h(async (req, res) => {
  await personFor(req, req.params.empId, 'hr.documents', { own: true });
  res.json(rowsOut('employee_documents', await query(
    'SELECT id, employee_id, type, title, expires_on, original_filename, size, mime_type, uploaded_by, uploaded_at FROM employee_documents WHERE employee_id = ? ORDER BY uploaded_at DESC',
    [req.params.empId]
  )));
}));

router.post('/employees/:empId/documents', writeLimiter,
  h(async (req, _res, next) => { await personFor(req, req.params.empId, 'hr.documents'); next(); }),   // permission BEFORE the file is stored
  uploadDoc.single('file'),
  h(async (req, res) => {
    if (!req.file) throw bad('No file uploaded');
    const id = `DOC-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
    try {
      if (!filetype.matches(req.file.mimetype, req.file.path)) throw bad('The content of this file does not fit its type. Please check the file.');
      const expires = dateOrNull(req.body.expires_on, 'The expiry date');
      await query(
        `INSERT INTO employee_documents (id, employee_id, type, title, expires_on, original_filename, stored_filename, size, mime_type, uploaded_by, uploaded_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())`,
        [id, req.params.empId, String(req.body.type || 'OTHER').slice(0, 50), String(req.body.title || '').trim().slice(0, 150) || null, expires, req.file.originalname.slice(0, 255), req.file.filename, req.file.size, req.file.mimetype, req.user.id]
      );
    } catch (e) { fs.unlink(req.file.path, () => {}); throw e; }
    await audit(req, 'CREATE', 'employee_documents', id, `${req.params.empId}: ${req.body.title || req.file.originalname}`);
    res.status(201).json({ success: true, id });
  }));
// Correct the name, kind or expiry date without uploading the file again.
router.put('/employee-documents/:docId', writeLimiter, h(async (req, res) => {
  const d = (await query('SELECT * FROM employee_documents WHERE id = ?', [req.params.docId]))[0];
  if (!d) throw notFound('Document not found');
  await personFor(req, d.employee_id, 'hr.documents');
  const next = {
    type: 'type' in req.body ? String(req.body.type || 'OTHER').slice(0, 50) : d.type,
    title: 'title' in req.body ? String(req.body.title || '').trim().slice(0, 150) || null : d.title,
    expires_on: 'expires_on' in req.body ? dateOrNull(req.body.expires_on, 'The expiry date') : d.expires_on
  };
  await query('UPDATE employee_documents SET type = ?, title = ?, expires_on = ? WHERE id = ?', [next.type, next.title, next.expires_on, d.id]);
  await audit(req, 'UPDATE', 'employee_documents', d.id, { changes: changesOf(rowsOut('employee_documents', [d])[0], next) });
  res.json({ success: true });
}));

router.get('/employee-documents/:docId', h(async (req, res) => {
  const d = (await query('SELECT employee_id, original_filename, stored_filename, mime_type FROM employee_documents WHERE id = ?', [req.params.docId]))[0];
  if (!d) throw notFound();
  await personFor(req, d.employee_id, 'hr.documents', { own: true });
  const filePath = path.join(safeDir(d.employee_id), path.basename(d.stored_filename));
  if (!fs.existsSync(filePath)) return res.status(410).json({ error: 'File missing on disk' });
  res.setHeader('Content-Type', d.mime_type || 'application/octet-stream');
  res.setHeader('Content-Disposition', `attachment; filename="${String(d.original_filename || 'document').replace(/[^A-Za-z0-9._ -]/g, '_')}"`);
  fs.createReadStream(filePath).pipe(res);
}));

router.delete('/employee-documents/:docId', writeLimiter, h(async (req, res) => {
  const d = (await query('SELECT employee_id, title, original_filename, stored_filename FROM employee_documents WHERE id = ?', [req.params.docId]))[0];
  if (!d) throw notFound();
  await personFor(req, d.employee_id, 'hr.documents');
  await query('DELETE FROM employee_documents WHERE id = ?', [req.params.docId]);
  fs.unlink(path.join(safeDir(d.employee_id), path.basename(d.stored_filename)), () => {});
  await audit(req, 'DELETE', 'employee_documents', req.params.docId, `${d.employee_id}: ${d.title || d.original_filename}`);
  res.json({ success: true });
}));

module.exports = { router };
