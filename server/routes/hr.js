'use strict';
const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const config = require('../config');
const { query, withTx, pool } = require('../db');
const { rowsOut } = require('../schema');
const { logAudit } = require('../audit');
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
  await logAudit(req.user.id, 'CREATE', 'leave_requests', out.id);
  res.status(201).json({ success: true, ...out });
}));
router.put('/leave_requests/:id', writeLimiter, requirePerm('hr.leaves'), h(async (req, res) => {
  const out = await tx(conn => leave.update(conn, req.user, req.params.id, req.body || {}));
  await logAudit(req.user.id, 'UPDATE', 'leave_requests', req.params.id);
  res.json({ success: true, ...out });
}));
router.post('/leave_requests/:id/decision', writeLimiter, requirePerm('hr.leaves.approve'), h(async (req, res) => {
  const status = String(req.body?.status || '').toUpperCase();
  const out = await tx(conn => leave.decide(conn, req.user, req.params.id, status, req.body?.note));
  if (!out.unchanged) await logAudit(req.user.id, status, 'leave_requests', req.params.id);
  res.json({ success: true, ...out });
}));
router.delete('/leave_requests/:id', writeLimiter, requirePerm('hr.leaves'), h(async (req, res) => {
  await tx(conn => leave.remove(conn, req.user, req.params.id));
  await logAudit(req.user.id, 'DELETE', 'leave_requests', req.params.id);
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
router.post('/leave-balances', writeLimiter, requirePerm('hr.leaves.approve'), h(async (req, res) => {
  const out = await tx(conn => leave.allocate(conn, req.user, req.body || {}));
  await logAudit(req.user.id, 'UPDATE', 'leave_balances', out.id, `total ${req.body?.total_days}`);
  res.json({ success: true, ...out });
}));

// ------------------------------------------------------------------ attendance
router.post('/attendance/check-in', writeLimiter, requirePerm('hr.attendance'), h(async (req, res) => {
  const out = await tx(conn => attendance.checkIn(conn, req.user, req.body || {}));
  await logAudit(req.user.id, 'CHECK-IN', 'attendance', out.id);
  res.status(201).json({ success: true, ...out });
}));
router.post('/attendance/check-out', writeLimiter, requirePerm('hr.attendance'), h(async (req, res) => {
  const out = await tx(conn => attendance.checkOut(conn, req.user, req.body || {}));
  await logAudit(req.user.id, 'CHECK-OUT', 'attendance', out.id);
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
  await logAudit(req.user.id, 'UPDATE', 'attendance', String(date), `day sheet: ${saved} saved, ${errors.length} refused`);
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
  await logAudit(req.user.id, 'CREATE', 'attendance_delete_requests', out.id);
  res.status(201).json({ success: true, ...out });
}));
router.post('/attendance_delete_requests/:id/decision', writeLimiter, requirePerm('hr.attendance.manage'), h(async (req, res) => {
  const status = String(req.body?.status || '').toUpperCase();
  const out = await tx(conn => attendance.decideDelete(conn, req.user, req.params.id, status));
  if (!out.unchanged) await logAudit(req.user.id, status, 'attendance_delete_requests', req.params.id);
  res.json({ success: true, ...out });
}));

// ------------------------------------------------------------------ payroll
router.get('/payroll/preview', requirePerm('hr.salaries'), h(async (req, res) => {
  const conn = await pool.getConnection();
  try { res.json(await payroll.preview(conn, req.user, String(req.query.month || orgToday().slice(0, 7)))); }
  finally { conn.release(); }
}));
router.post('/salary_history', writeLimiter, requirePerm('hr.salaries'), h(async (req, res) => {
  const out = await tx(conn => payroll.pay(conn, req.user, req.body || {}));
  await logAudit(req.user.id, 'PAY', 'salary_history', out.id, `${req.body?.employee_id} ${out.month_year} ${out.amount_paid}`);
  res.status(201).json({ success: true, ...out });
}));
router.delete('/salary_history/:id', writeLimiter, requirePerm('hr.salaries'), h(async (req, res) => {
  await tx(conn => payroll.removePayslip(conn, req.user, req.params.id));
  await logAudit(req.user.id, 'DELETE', 'salary_history', req.params.id);
  res.json({ success: true });
}));
router.post('/employees/:id/increment', writeLimiter, requirePerm('hr.salaries'), h(async (req, res) => {
  const out = await tx(conn => payroll.increment(conn, req.user, req.params.id, req.body?.percent));
  await logAudit(req.user.id, 'INCREMENT', 'employees', req.params.id, `${out.previous} -> ${out.base_salary}`);
  res.json({ success: true, ...out });
}));

// ------------------------------------------------------------------ employee documents
const EMP_DOC_DIR = path.join(config.UPLOAD_DIR, 'employee-docs');
const safeDir = (empId) => path.join(EMP_DOC_DIR, String(empId).replace(/[^A-Za-z0-9_-]/g, '_'));
const DOC_MIME_OK = (mime) => mime === 'application/pdf' || mime === 'application/msword'
  || mime.startsWith('application/vnd.openxmlformats-officedocument.') || mime.startsWith('application/vnd.ms-')
  || ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'text/plain', 'text/csv'].includes(mime);

const uploadDoc = multer({
  storage: multer.diskStorage({
    destination: (req, _file, cb) => { const dir = safeDir(req.params.empId); fs.mkdirSync(dir, { recursive: true }); cb(null, dir); },
    filename: (_req, file, cb) => cb(null, `${Date.now()}-${crypto.randomBytes(4).toString('hex')}-${file.originalname.replace(/[^A-Za-z0-9._-]/g, '_').slice(-100)}`)
  }),
  limits: { fileSize: 10 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    const mime = String(file.mimetype || '').toLowerCase();
    cb(DOC_MIME_OK(mime) ? null : bad(`Unsupported file type: ${mime || 'unknown'}`), DOC_MIME_OK(mime));
  }
});

/** View: own documents, or anyone in scope with hr.view. Manage: hr.employees.manage in scope. */
const docAccess = async (req, empId, manage) => {
  const emp = (await query('SELECT id, user_id FROM employees WHERE id = ?', [empId]))[0];
  if (!emp) throw notFound('Staff record not found');
  const person = { employee_id: emp.id, user_id: emp.user_id };
  if (!manage && isSelf(req.user, person)) return emp;
  if (!can(req.user, manage ? 'hr.employees.manage' : 'hr.view')) throw forbidden();
  const conn = await pool.getConnection();
  try { await assertPersonInScope(conn, req.user, person); } finally { conn.release(); }
  if (!manage && req.user.scope === 'SELF') throw forbidden();
  return emp;
};

// What the person still has to hand back (HR does not need inventory access for this).
router.get('/employees/:empId/assets', h(async (req, res) => {
  await docAccess(req, req.params.empId, false);
  res.json(rowsOut('items', await query(
    `SELECT id, name, serial, category, status, assignmentDate, is_kit FROM items
      WHERE (assigned_employee_id = ? OR (assigned_employee_id IS NULL AND assignedTo = (SELECT name FROM employees WHERE id = ?)))
        AND status IN ('ASSIGNED', 'IN-USE') ORDER BY assignmentDate`, [req.params.empId, req.params.empId]
  )));
}));

router.get('/employees/:empId/documents', h(async (req, res) => {
  await docAccess(req, req.params.empId, false);
  res.json(rowsOut('employee_documents', await query(
    'SELECT id, employee_id, type, original_filename, size, mime_type, uploaded_by, uploaded_at FROM employee_documents WHERE employee_id = ? ORDER BY uploaded_at DESC',
    [req.params.empId]
  )));
}));

router.post('/employees/:empId/documents', writeLimiter,
  h(async (req, _res, next) => { await docAccess(req, req.params.empId, true); next(); }),   // permission BEFORE the file is stored
  uploadDoc.single('file'),
  h(async (req, res) => {
    if (!req.file) throw bad('No file uploaded');
    const id = `DOC-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
    try {
      await query(
        `INSERT INTO employee_documents (id, employee_id, type, original_filename, stored_filename, size, mime_type, uploaded_by, uploaded_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())`,
        [id, req.params.empId, String(req.body.type || 'OTHER').slice(0, 50), req.file.originalname.slice(0, 255), req.file.filename, req.file.size, req.file.mimetype, req.user.id]
      );
    } catch (e) { fs.unlink(req.file.path, () => {}); throw e; }
    await logAudit(req.user.id, 'CREATE', 'employee_documents', id);
    res.status(201).json({ success: true, id });
  }));

router.get('/employee-documents/:docId', h(async (req, res) => {
  const d = (await query('SELECT employee_id, original_filename, stored_filename, mime_type FROM employee_documents WHERE id = ?', [req.params.docId]))[0];
  if (!d) throw notFound();
  await docAccess(req, d.employee_id, false);
  const filePath = path.join(safeDir(d.employee_id), path.basename(d.stored_filename));
  if (!fs.existsSync(filePath)) return res.status(410).json({ error: 'File missing on disk' });
  res.setHeader('Content-Type', d.mime_type || 'application/octet-stream');
  res.setHeader('Content-Disposition', `attachment; filename="${String(d.original_filename || 'document').replace(/[^A-Za-z0-9._ -]/g, '_')}"`);
  fs.createReadStream(filePath).pipe(res);
}));

router.delete('/employee-documents/:docId', writeLimiter, h(async (req, res) => {
  const d = (await query('SELECT employee_id, stored_filename FROM employee_documents WHERE id = ?', [req.params.docId]))[0];
  if (!d) throw notFound();
  await docAccess(req, d.employee_id, true);
  await query('DELETE FROM employee_documents WHERE id = ?', [req.params.docId]);
  fs.unlink(path.join(safeDir(d.employee_id), path.basename(d.stored_filename)), () => {});
  await logAudit(req.user.id, 'DELETE', 'employee_documents', req.params.docId);
  res.json({ success: true });
}));

module.exports = { router };
