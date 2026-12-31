'use strict';
const express = require('express');
const { query, withTx, pool } = require('../db');
const { audit } = require('../audit');
const { h, bad, forbidden, writeLimiter } = require('../http');
const { can, requirePerm } = require('../authz/permissions');
const { isSelf, personInScope } = require('../authz/scope');
const { resolvePerson, personWhere } = require('../services/people');
const { createRecord, updateRecord } = require('./crud');
const { snapshot } = require('../audit');
const leave = require('../services/leave');
const attendance = require('../services/attendance');
const timesheet = require('../services/timesheet');
const { orgToday, orgNow, addDays } = require('../time');
const settings = require('../settings');

/** Attendance and leave. The rules are in services/attendance.js, timesheet.js and leave.js. */
const router = express.Router();
/** Run a read that needs several queries on one connection. */
const withConn = async (fn) => { const conn = await pool.getConnection(); try { return await fn(conn); } finally { conn.release(); } };
const yearFrom = (req) => parseInt(req.query.year, 10) || Number(orgToday().slice(0, 4));

// ------------------------------------------------------------------ leave
router.post('/leave_requests', writeLimiter, requirePerm('hr.leaves'), h(async (req, res) => {
  const b = req.body || {}, out = await withTx(conn => leave.create(conn, req.user, b));
  await audit(req, 'CREATE', 'leave_requests', out.id, { created: { leave_type: b.leave_type, start_date: b.start_date, end_date: b.end_date, days: out.days, status: out.status } });
  res.status(201).json({ success: true, ...out });
}));
router.put('/leave_requests/:id', writeLimiter, requirePerm('hr.leaves'), h(async (req, res) => {
  const out = await withTx(conn => leave.update(conn, req.user, req.params.id, req.body || {}));
  await audit(req, 'UPDATE', 'leave_requests', req.params.id, { created: { ...snapshot(req.body), days: out.days } });
  res.json({ success: true, ...out });
}));
router.post('/leave_requests/:id/decision', writeLimiter, requirePerm('hr.leaves'), h(async (req, res) => {
  const status = String(req.body?.status || '').toUpperCase();
  const out = await withTx(conn => leave.decide(conn, req.user, req.params.id, status, req.body?.note));
  if (!out.unchanged) await audit(req, out.first_approved ? 'APPROVED-1' : status, 'leave_requests', req.params.id, req.body?.note);
  res.json({ success: true, ...out });
}));
router.delete('/leave_requests/:id', writeLimiter, requirePerm('hr.leaves'), h(async (req, res) => {
  const row = await withTx(conn => leave.remove(conn, req.user, req.params.id));
  await audit(req, 'DELETE', 'leave_requests', req.params.id, { deleted: snapshot(row) });
  res.json({ success: true });
}));
router.get('/leave-days', requirePerm('hr.leaves'), h(async (req, res) => {
  res.json(await withConn(conn => leave.quote(conn, req.user, req.query)));
}));
router.get('/leave-calendar', requirePerm('hr.leaves'), h(async (req, res) => {
  res.json(await withConn(conn => leave.calendar(conn, req.user, String(req.query.month || orgToday().slice(0, 7)))));
}));

// Everyone's days left, for those who approve leave.
router.get('/leave-balances', requirePerm('hr.leaves.approve'), h(async (req, res) => {
  res.json(await withConn(conn => leave.balancesOfAll(conn, req.user, yearFrom(req))));
}));
// Balances for one person (own, or anyone in scope for approvers).
router.get('/leave-balances/:identityId', requirePerm('hr.leaves'), h(async (req, res) => {
  res.json(await withConn(async (conn) => {
    const person = await resolvePerson(conn, req.query.kind === 'employee' ? { employee_id: req.params.identityId } : { user_id: req.params.identityId });
    if (!isSelf(req.user, person) && (!can(req.user, 'hr.leaves.approve') || !(await personInScope(conn, req.user, person)))) throw forbidden();
    return leave.balancesFor(conn, person, yearFrom(req));
  }));
}));
router.post('/leave-balances', writeLimiter, requirePerm('hr.leaves.balance'), h(async (req, res) => {
  const b = req.body || {}, out = await withTx(conn => leave.allocate(conn, req.user, b));
  await audit(req, 'UPDATE', 'leave_balances', out.id, `${b.leave_type} ${b.year}: ${b.total_days ?? 'by the rules'} days${b.carried_days !== undefined ? `, carried over ${b.carried_days ?? 'by the rules'}` : ''}`);
  res.json({ success: true, ...out });
}));

// ------------------------------------------------------------------ attendance
router.post('/attendance/check-in', writeLimiter, requirePerm('hr.attendance'), h(async (req, res) => {
  const out = await withTx(conn => attendance.checkIn(conn, req.user, req.body || {}, req.ip));
  await audit(req, 'CHECK-IN', 'attendance', out.id);
  res.status(201).json({ success: true, ...out });
}));
router.post('/attendance/check-out', writeLimiter, requirePerm('hr.attendance'), h(async (req, res) => {
  const out = await withTx(conn => attendance.checkOut(conn, req.user, req.body || {}));
  await audit(req, 'CHECK-OUT', 'attendance', out.id);
  res.json({ success: true, ...out });
}));
// Own entry of today, a session that is still open, and one that was forgotten.
router.get('/attendance/me', requirePerm('hr.attendance'), h(async (req, res) => {
  res.json(await withConn(async conn => attendance.ownDay(conn, await resolvePerson(conn, { user_id: req.user.id }))));
}));
router.get('/attendance/day', requirePerm('hr.attendance.manage'), h(async (req, res) => {
  res.json(await withConn(conn => timesheet.daySheet(conn, req.user, String(req.query.date || orgToday()))));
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
      await withTx(async (conn) => {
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
  const month = String(req.query.month || orgToday().slice(0, 7));
  res.json({
    month, today: orgToday(), now: orgNow(), server_stamped: !!settings.get().timezone_confirmed,
    rows: await withConn(conn => timesheet.monthlySummary(conn, month, { scopeUser: req.user }))
  });
}));
router.post('/attendance_delete_requests', writeLimiter, requirePerm('hr.attendance'), h(async (req, res) => {
  const out = await withTx(conn => attendance.requestChange(conn, req.user, req.body || {}));
  await audit(req, 'CREATE', 'attendance_delete_requests', out.id, { created: snapshot(req.body) });
  res.status(201).json({ success: true, ...out });
}));
router.post('/attendance_delete_requests/:id/decision', writeLimiter, requirePerm('hr.attendance.manage'), h(async (req, res) => {
  const status = String(req.body?.status || '').toUpperCase();
  const out = await withTx(conn => attendance.decideChange(conn, req.user, req.params.id, status, req.body?.note));
  if (!out.unchanged) await audit(req, status, 'attendance_delete_requests', req.params.id, req.body?.note);
  res.json({ success: true, ...out });
}));
// Withdraw an own request that nobody has decided yet.
router.delete('/attendance_delete_requests/:id', writeLimiter, requirePerm('hr.attendance'), h(async (req, res) => {
  const r = await query("DELETE FROM attendance_delete_requests WHERE id = ? AND user_id = ? AND status = 'PENDING'", [req.params.id, req.user.id]);
  if (!r.affectedRows) throw bad('Only an own request that is still waiting can be withdrawn');
  await audit(req, 'DELETE', 'attendance_delete_requests', req.params.id);
  res.json({ success: true });
}));

module.exports = { router };
