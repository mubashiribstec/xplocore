'use strict';
const express = require('express');
const fs = require('fs');
const path = require('path');
const config = require('../config');
const { query, pool } = require('../db');
const { rowsOut } = require('../schema');
const { audit, changesOf } = require('../audit');
const { safeName, fileUpload, keepUpload, sendFile, newFileId, inFolder } = require('../uploads');
const { h, bad, forbidden, notFound, writeLimiter } = require('../http');
const { can, requirePerm } = require('../authz/permissions');
const { isSelf, assertPersonInScope } = require('../authz/scope');
const letters = require('../services/letters');

/** Papers of a staff member: uploaded files, printed letters, and the assets to hand back. */
const router = express.Router();

// ------------------------------------------------------------------ letters
router.get('/employees/:empId/letters/:templateId', requirePerm('hr.letters'), h(async (req, res) => {
  const { id } = await personFor(req, req.params.empId, 'hr.letters');
  const emp = (await query('SELECT * FROM employees WHERE id = ?', [id]))[0];
  const template = (await query('SELECT * FROM letter_templates WHERE id = ? AND active = TRUE', [req.params.templateId]))[0];
  if (!template) throw notFound('Letter not found');
  const out = await letters.render(template, emp, req.user);
  await audit(req, 'PRINT', 'employees', emp.id, template.name);
  res.json(out);
}));

// ------------------------------------------------------------------ files
const docDir = (empId) => path.join(config.UPLOAD_DIR, 'employee-docs', safeName(empId));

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
  fileUpload(req => docDir(req.params.empId)),
  h(async (req, res) => {
    const id = newFileId('DOC');
    await keepUpload(req.file, () => query(
      `INSERT INTO employee_documents (id, employee_id, type, title, expires_on, original_filename, stored_filename, size, mime_type, uploaded_by, uploaded_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())`,
      [id, req.params.empId, String(req.body.type || 'OTHER').slice(0, 50), String(req.body.title || '').trim().slice(0, 150) || null, dateOrNull(req.body.expires_on, 'The expiry date'),
        req.file.originalname.slice(0, 255), req.file.filename, req.file.size, req.file.mimetype, req.user.id]));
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
  sendFile(res, inFolder(docDir(d.employee_id), d.stored_filename), d);
}));

router.delete('/employee-documents/:docId', writeLimiter, h(async (req, res) => {
  const d = (await query('SELECT employee_id, title, original_filename, stored_filename FROM employee_documents WHERE id = ?', [req.params.docId]))[0];
  if (!d) throw notFound();
  await personFor(req, d.employee_id, 'hr.documents');
  await query('DELETE FROM employee_documents WHERE id = ?', [req.params.docId]);
  fs.unlink(inFolder(docDir(d.employee_id), d.stored_filename), () => {});
  await audit(req, 'DELETE', 'employee_documents', req.params.docId, `${d.employee_id}: ${d.title || d.original_filename}`);
  res.json({ success: true });
}));

module.exports = { router };
