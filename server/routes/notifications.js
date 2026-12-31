'use strict';
const express = require('express');
const { query, withTx } = require('../db');
const { rowsOut } = require('../schema');
const { h, bad, forbidden, writeLimiter } = require('../http');
const { can } = require('../authz/permissions');
const { assertPersonInScope } = require('../authz/scope');
const { audit } = require('../audit');
const { notify } = require('../services/notify');

const router = express.Router();

router.get('/notifications', h(async (req, res) => {
  res.json(rowsOut('notifications', await query(
    'SELECT * FROM notifications WHERE recipient_id = ? ORDER BY timestamp DESC, id DESC LIMIT 500', [req.user.id]
  )));
}));
router.get('/notifications/unread-count', h(async (req, res) => {
  const r = await query('SELECT COUNT(*) AS c FROM notifications WHERE recipient_id = ? AND is_read = 0', [req.user.id]);
  res.json({ count: Number(r[0].c) });
}));

// A message to one person, for those who manage others. The sender is always the caller.
router.post('/notifications', writeLimiter, h(async (req, res) => {
  if (!can(req.user, ['hr.leaves.approve', 'hr.attendance.manage', 'hr.employees.manage', 'hr.announce'])) throw forbidden();
  const message = String(req.body?.message || '').trim().slice(0, 2000), id = String(req.body?.recipient_id || '');
  if (!message) throw bad('Write a message first');
  await withTx(async (conn) => {
    if (!(await conn.query('SELECT 1 FROM users WHERE id = ? AND is_active = TRUE', [id])).length) throw bad('This person has no active login, so a message cannot reach them');
    await assertPersonInScope(conn, req.user, { user_id: id });
    await notify(conn, id, { sender: req.user.full_name, message });
  });
  await audit(req, 'CREATE', 'notifications', id);
  res.status(201).json({ success: true });
}));

router.post('/notifications/read', h(async (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(Number).filter(Number.isInteger).slice(0, 1000) : [];
  if (ids.length) {
    await query(`UPDATE notifications SET is_read = 1 WHERE recipient_id = ? AND id IN (${ids.map(() => '?').join(',')})`, [req.user.id, ...ids]);
  }
  res.json({ success: true });
}));

router.post('/notifications/clear-read', writeLimiter, h(async (req, res) => {
  await query('DELETE FROM notifications WHERE recipient_id = ? AND is_read = 1', [req.user.id]);
  res.json({ success: true });
}));

module.exports = { router };
