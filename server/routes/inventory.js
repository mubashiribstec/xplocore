'use strict';
const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const { query, withTx } = require('../db');
const { audit } = require('../audit');
const { h, bad, notFound, writeLimiter } = require('../http');
const { can, requirePerm, MODULES } = require('../authz/permissions');
const { requireFeature } = require('../authz/features');
const { assertItemInScope, employeeScope } = require('../authz/scope');
const { matches } = require('../filetype');
const inv = require('../services/inventory');
const { createRecord } = require('./crud');

const router = express.Router();
const IMAGE_TYPES = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif' };

const action = (name, fn, perm, label = name.toUpperCase()) =>
  router.post(`/items/:id/${name}`, writeLimiter, requirePerm(perm), h(async (req, res) => {
    await withTx(conn => fn(conn, req.user, req.params.id, req.body || {}));
    await audit(req, label, 'items', req.params.id);
    res.json({ success: true });
  }));
// Names for the "assign to" and loan pickers: everyone, but no HR data.
router.get('/people', requirePerm(['inv.move', 'inv.requests', 'hr.loans']), h(async (req, res) => {
  const scope = can(req.user, ['inv.move', 'inv.requests']) ? null : employeeScope(req.user, 'e');
  res.json(Array.from(await query(`SELECT e.id, e.name, e.department FROM employees e WHERE e.is_active = TRUE ${scope ? `AND ${scope.sql}` : ''} ORDER BY e.name`, scope ? scope.params : [])));
}));

// Ten chairs are ten assets, but one form: create them together or not at all.
router.post('/items/batch', writeLimiter, requirePerm(['inv.manage', 'inv.procure']), h(async (req, res) => {
  const { item = {}, serials = [] } = req.body || {};
  const quantity = Number(req.body?.quantity);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 200) throw bad('Quantity must be between 1 and 200');
  const list = (Array.isArray(serials) ? serials : []).map(s => String(s).trim()).filter(Boolean);
  if (list.length > quantity) throw bad(`There are ${list.length} serial numbers for ${quantity} item(s)`);
  const out = await withTx(async (conn) => {
    const done = [];
    for (let i = 0; i < quantity; i++) done.push(await createRecord(conn, req, 'items', { ...item, serial: list[i] || null }));
    return done;
  });
  await audit(req, 'CREATE', 'items', out[0].id, `${quantity} items, up to ${out[quantity - 1].id}`);
  res.status(201).json({ success: true, ids: out.map(o => o.id), warning: out[quantity - 1].warning });
}));

action('receive', inv.receive, ['inv.manage', 'inv.procure']);
action('assign', inv.assign, 'inv.move');
action('return', inv.giveBack, 'inv.move');
action('dispose', inv.dispose, 'inv.dispose');

router.post('/gate_passes/:id/close', writeLimiter, requirePerm('inv.move'), requireFeature('gatepass'), h(async (req, res) => {
  await withTx(conn => inv.closeGatePass(conn, req.user, req.params.id));
  await audit(req, 'CLOSE', 'gate_passes', req.params.id);
  res.json({ success: true });
}));

// ------------------------------------------------------------------ item images
fs.mkdirSync(inv.ITEM_IMG_DIR, { recursive: true });
const uploadImage = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, inv.ITEM_IMG_DIR),
    filename: (req, file, cb) => cb(null, `${String(req.params.itemId).replace(/[^A-Za-z0-9_-]/g, '_')}-${Date.now()}-${crypto.randomBytes(3).toString('hex')}${IMAGE_TYPES[file.mimetype]}`)
  }),
  limits: { fileSize: 4 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => cb(IMAGE_TYPES[file.mimetype] ? null : bad('Only PNG, JPEG, WebP or GIF images are allowed'), !!IMAGE_TYPES[file.mimetype])
});

router.get('/items/:itemId/image', h(async (req, res) => {
  if (!can(req.user, MODULES.items.read)) return res.status(403).end();
  const rows = await query('SELECT image, department, assigned_employee_id FROM items WHERE id = ?', [req.params.itemId]);
  if (!rows.length || !rows[0].image) return res.status(404).end();
  assertItemInScope(req.user, rows[0]);
  const filePath = path.join(inv.ITEM_IMG_DIR, path.basename(rows[0].image));
  if (!fs.existsSync(filePath)) return res.status(410).end();
  const ext = path.extname(filePath).toLowerCase();
  res.setHeader('Content-Type', Object.keys(IMAGE_TYPES).find(k => IMAGE_TYPES[k] === ext) || 'image/jpeg');
  res.setHeader('Cache-Control', 'private, max-age=300');
  fs.createReadStream(filePath).pipe(res);
}));

router.post('/items/:itemId/image', writeLimiter, requirePerm('inv.manage'),
  h(async (req, _res, next) => {
    const item = (await query('SELECT department, assigned_employee_id FROM items WHERE id = ?', [req.params.itemId]))[0];
    if (!item) throw notFound('Asset not found');
    assertItemInScope(req.user, item);
    next();
  }),
  uploadImage.single('file'),
  h(async (req, res) => {
    if (!req.file) throw bad('No file uploaded');
    if (!matches(req.file.mimetype, req.file.path)) { fs.unlink(req.file.path, () => {}); throw bad('This file is not a real picture'); }
    const prev = (await query('SELECT image FROM items WHERE id = ?', [req.params.itemId]))[0]?.image;
    await query('UPDATE items SET image = ? WHERE id = ?', [req.file.filename, req.params.itemId]);
    if (prev && prev !== req.file.filename) fs.unlink(path.join(inv.ITEM_IMG_DIR, path.basename(prev)), () => {});
    await audit(req, 'UPDATE', 'items', req.params.itemId, 'image');
    res.json({ success: true, image: req.file.filename });
  }));

router.delete('/items/:itemId/image', writeLimiter, requirePerm('inv.manage'), h(async (req, res) => {
  const item = (await query('SELECT image, department, assigned_employee_id FROM items WHERE id = ?', [req.params.itemId]))[0];
  if (!item) throw notFound('Asset not found');
  assertItemInScope(req.user, item);
  const prev = item.image;
  if (prev) {
    await query('UPDATE items SET image = NULL WHERE id = ?', [req.params.itemId]);
    fs.unlink(path.join(inv.ITEM_IMG_DIR, path.basename(prev)), () => {});
    await audit(req, 'UPDATE', 'items', req.params.itemId, 'image removed');
  }
  res.json({ success: true });
}));

module.exports = { router };
