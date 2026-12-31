'use strict';
const express = require('express');
const { query, withTx } = require('../db');
const { rowsOut } = require('../schema');
const { audit } = require('../audit');
const { h, writeLimiter } = require('../http');
const { requirePerm } = require('../authz/permissions');
const { requireFeature } = require('../authz/features');
const requests = require('../services/requests');
const stockcheck = require('../services/stockcheck');
const inv = require('../services/inventory');

const router = express.Router();

// ------------------------------------------------------------------ what belongs to the signed-in person
const OWN_FIELDS = 'id, name, model, serial, category, location, assignmentDate, confirmed_at, image, is_kit, kit_parent_id';
router.get('/my/assets', requireFeature('assets'), h(async (req, res) => {
  const [assets, asked] = await Promise.all([
    req.user.employee_id ? query(`SELECT ${OWN_FIELDS} FROM items WHERE assigned_employee_id = ? AND status IN ('ASSIGNED', 'IN-USE') ORDER BY is_kit DESC, name`, [req.user.employee_id]) : [],
    query('SELECT id, kind, category, item_id, item_name, details, urgency, status, created_at, decided_at, decision_note FROM requests WHERE user_id = ? ORDER BY created_at DESC LIMIT 100', [req.user.id])
  ]);
  res.json({ assets: rowsOut('items', assets), requests: rowsOut('requests', asked) });
}));
router.post('/my/assets/:id/confirm', writeLimiter, requireFeature('assets'), h(async (req, res) => {
  await withTx(conn => inv.confirmReceipt(conn, req.user, req.params.id));
  await audit(req, 'CONFIRM', 'items', req.params.id);
  res.json({ success: true });
}));

// ------------------------------------------------------------------ requests from staff
router.use('/requests', requireFeature('requests'));
router.post('/requests', writeLimiter, h(async (req, res) => {
  const r = await withTx(conn => requests.create(conn, req.user, req.body || {}));
  await audit(req, 'CREATE', 'requests', r.id, `${r.kind} ${r.item_name || r.category || ''}`.trim());
  res.status(201).json({ success: true, id: r.id });
}));
router.post('/requests/:id/decision', writeLimiter, requirePerm('inv.requests'), h(async (req, res) => {
  await withTx(conn => requests.decide(conn, req.user, req.params.id, req.body || {}));
  await audit(req, 'DECIDE', 'requests', req.params.id, `${req.body?.action || ''} ${req.body?.note || ''}`.trim());
  res.json({ success: true });
}));
router.post('/requests/:id/cancel', writeLimiter, h(async (req, res) => {
  await withTx(conn => requests.cancel(conn, req.user, req.params.id));
  await audit(req, 'CANCEL', 'requests', req.params.id);
  res.json({ success: true });
}));

// ------------------------------------------------------------------ stock checks
const mayCheck = [requireFeature('stockcheck'), requirePerm('inv.stockcheck')];
router.post('/stock_checks', writeLimiter, mayCheck, h(async (req, res) => {
  const out = await withTx(conn => stockcheck.start(conn, req.user, req.body || {}));
  await audit(req, 'CREATE', 'stock_checks', out.id, `${out.lines} assets`);
  res.status(201).json({ success: true, ...out });
}));
router.get('/stock_checks/:id/lines', mayCheck, h(async (req, res) => {
  const s = stockcheck.checkScope(req.user);
  res.json(rowsOut('stock_check_lines', await query(
    `SELECT l.id, l.item_id, l.item_name, l.serial, l.expected, l.result, l.note, l.checked_at, u.full_name AS checked_by, i.status, i.category, i.location FROM stock_check_lines l
       LEFT JOIN items i ON i.id = l.item_id LEFT JOIN users u ON u.id = l.checked_by WHERE l.check_id IN (SELECT id FROM stock_checks WHERE id = ?${s ? ` AND ${s.sql}` : ''}) ORDER BY l.item_id`,
    [req.params.id, ...(s ? s.params : [])])));
}));
router.post('/stock_checks/:id/scan', mayCheck, h(async (req, res) => res.json(await withTx(conn => stockcheck.scan(conn, req.user, req.params.id, req.body || {})))));
router.put('/stock_checks/:id/lines/:itemId', mayCheck, h(async (req, res) => {
  await withTx(conn => stockcheck.mark(conn, req.user, req.params.id, req.params.itemId, req.body || {}));
  res.json({ success: true });
}));
router.post('/stock_checks/:id/close', writeLimiter, mayCheck, h(async (req, res) => {
  const out = await withTx(conn => stockcheck.close(conn, req.user, req.params.id, req.body || {}));
  await audit(req, 'CLOSE', 'stock_checks', req.params.id, out);
  res.json({ success: true, ...out });
}));
router.delete('/stock_checks/:id', writeLimiter, mayCheck, h(async (req, res) => {
  await withTx(conn => stockcheck.remove(conn, req.user, req.params.id));
  await audit(req, 'DELETE', 'stock_checks', req.params.id);
  res.json({ success: true });
}));

module.exports = { router };
