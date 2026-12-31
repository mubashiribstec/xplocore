'use strict';
const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const { query, withTx } = require('../db');
const { audit } = require('../audit');
const { h, bad, forbidden, notFound, conflict, HttpError, writeLimiter } = require('../http');
const { nextId } = require('../ids');
const { can, requirePerm, MODULES } = require('../authz/permissions');
const { isOn, requireFeature } = require('../authz/features');
const { assertItemInScope, employeeScope } = require('../authz/scope');
const { matches } = require('../filetype');
const { rowsOut } = require('../schema');
const { fileUpload, keepUpload, sendFile, newFileId, inFolder } = require('../uploads');
const inv = require('../services/inventory');
const { createRecord, updateRecord, shapeRows } = require('./crud');

const router = express.Router();
const IMAGE_TYPES = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif' };

const action = (name, fn, perm, label = name.toUpperCase()) =>
  router.post(`/items/:id/${name}`, writeLimiter, requirePerm(perm), h(async (req, res) => {
    await withTx(conn => fn(conn, req.user, req.params.id, req.body || {}));
    await audit(req, label, 'items', req.params.id);
    res.json({ success: true });
  }));
// Names for the "assign to" and loan pickers: everyone, but no HR data.
router.get('/people', requirePerm(['inv.move', 'inv.requests', 'sys.licenses', 'hr.loans']), h(async (req, res) => {
  const scope = can(req.user, ['inv.move', 'inv.requests', 'sys.licenses']) ? null : employeeScope(req.user, 'e');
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
action('restore', inv.restore, 'inv.dispose');
router.post('/items/:id/serviced', writeLimiter, requirePerm('inv.maintenance'), requireFeature('maintenance'), h(async (req, res) => {
  await withTx(conn => inv.serviced(conn, req.user, req.params.id, req.body || {}));
  await audit(req, 'SERVICE', 'items', req.params.id);
  res.json({ success: true });
}));

// ------------------------------------------------------------------ the same for many assets at once
const EDITABLE = ['category', 'department', 'location', 'supplier', 'warranty', 'status', 'service_months', 'next_maintenance', 'depreciation_rate_yearly', 'budget_id'];
const BULK = {
  edit: { perm: ['inv.manage', 'inv.procure'], run: (conn, req, id, data) => updateRecord(conn, req, 'items', id, Object.fromEntries(Object.entries(data).filter(([k]) => EDITABLE.includes(k)))) },
  receive: { perm: ['inv.manage', 'inv.procure'], run: (conn, req, id, { serials, ...data }) => inv.receive(conn, req.user, id, { ...data, serial: serials?.[id] }) },
  assign: { perm: 'inv.move', run: (conn, req, id, data) => inv.assign(conn, req.user, id, data) },
  return: { perm: 'inv.move', run: (conn, req, id, data) => inv.giveBack(conn, req.user, id, data) },
  dispose: { perm: 'inv.dispose', run: (conn, req, id, data) => inv.dispose(conn, req.user, id, data) }
};
router.post('/items/bulk', writeLimiter, h(async (req, res) => {
  const { action: name, ids = [], data = {} } = req.body || {}, act = Object.hasOwn(BULK, String(name)) ? BULK[name] : null;
  if (!act) throw bad('Unknown action');
  if (!can(req.user, act.perm)) throw forbidden();
  const list = [...new Set((Array.isArray(ids) ? ids : []).map(String))].sort();
  if (!list.length || list.length > 200) throw bad('Choose between 1 and 200 assets');
  // All or nothing, so nobody has to find out which half was done.
  await withTx(async (conn) => {
    for (const id of list) {
      try { await act.run(conn, req, id, data || {}); } catch (e) {
        if (!e.expose) throw e;
        const item = (await conn.query('SELECT name FROM items WHERE id = ?', [id]))[0];
        throw new HttpError(e.status, `${item?.name || 'Asset'} (${id}): ${e.message}. Nothing was changed.`.replace('.. ', '. '));
      }
    }
  });
  await audit(req, name.toUpperCase(), 'items', `${list.length} assets`, `${list.join(', ').slice(0, 2000)} ${JSON.stringify(data).slice(0, 2000)}`);
  res.json({ success: true, count: list.length });
}));

// ------------------------------------------------------------------ everything about one asset
router.get('/items/:id/about', h(async (req, res) => {
  const item = (await query('SELECT * FROM items WHERE id = ?', [req.params.id]))[0];
  if (!item) throw notFound('Asset not found');
  const own = !!req.user.employee_id && item.assigned_employee_id === req.user.employee_id;
  if (!can(req.user, MODULES.items.read) && !own) throw forbidden();
  assertItemInScope(req.user, item);
  const staff = can(req.user, MODULES.items.read), id = item.id;
  const [contents, tickets, passes, files] = await Promise.all([
    item.is_kit ? query('SELECT * FROM items WHERE kit_parent_id = ? ORDER BY name', [id]) : [],
    staff && isOn('maintenance') ? query('SELECT * FROM maintenance_logs WHERE itemId = ? ORDER BY startDate DESC, id DESC', [id]) : [],
    staff && isOn('gatepass') ? query('SELECT * FROM gate_passes WHERE itemId = ? ORDER BY date DESC, id DESC', [id]) : [],
    staff ? query('SELECT id, title, original_filename, size, mime_type, uploaded_at FROM item_documents WHERE item_id = ? ORDER BY uploaded_at DESC', [id]) : []
  ]);
  res.json({
    item: (await shapeRows('items', [item], req.user))[0], contents: await shapeRows('items', contents, req.user),
    tickets: await shapeRows('maintenance_logs', tickets, req.user), passes: rowsOut('gate_passes', passes), files: rowsOut('item_documents', files)
  });
}));

// Invoices, warranty cards, manuals.
const itemFor = async (req, id) => {
  const item = (await query('SELECT id, name, department, assigned_employee_id FROM items WHERE id = ?', [id]))[0];
  if (!item) throw notFound('Asset not found');
  assertItemInScope(req.user, item);
  return item;
};
router.post('/items/:itemId/documents', writeLimiter, requirePerm('inv.manage'),
  h(async (req, _res, next) => { await itemFor(req, req.params.itemId); next(); }),
  fileUpload(req => inv.docDir(req.params.itemId)),
  h(async (req, res) => {
    const id = newFileId('IDOC');
    await keepUpload(req.file, () => query(
      'INSERT INTO item_documents (id, item_id, title, original_filename, stored_filename, size, mime_type, uploaded_by, uploaded_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())',
      [id, req.params.itemId, String(req.body.title || '').trim().slice(0, 150) || null, req.file.originalname.slice(0, 255), req.file.filename, req.file.size, req.file.mimetype, req.user.id]));
    await audit(req, 'CREATE', 'item_documents', id, `${req.params.itemId}: ${req.body.title || req.file.originalname}`);
    res.status(201).json({ success: true, id });
  }));
const itemFile = async (req) => {
  const d = (await query('SELECT * FROM item_documents WHERE id = ?', [req.params.docId]))[0];
  if (!d) throw notFound('File not found');
  await itemFor(req, d.item_id);
  return d;
};
router.get('/item-documents/:docId', requirePerm(MODULES.items.read), h(async (req, res) => {
  const d = await itemFile(req);
  sendFile(res, inFolder(inv.docDir(d.item_id), d.stored_filename), d);
}));
router.delete('/item-documents/:docId', writeLimiter, requirePerm('inv.manage'), h(async (req, res) => {
  const d = await itemFile(req);
  await query('DELETE FROM item_documents WHERE id = ?', [d.id]);
  fs.unlink(inFolder(inv.docDir(d.item_id), d.stored_filename), () => {});
  await audit(req, 'DELETE', 'item_documents', d.id, `${d.item_id}: ${d.title || d.original_filename}`);
  res.json({ success: true });
}));

router.post('/gate_passes/:id/close', writeLimiter, requirePerm('inv.move'), requireFeature('gatepass'), h(async (req, res) => {
  await withTx(conn => inv.closeGatePass(conn, req.user, req.params.id));
  await audit(req, 'CLOSE', 'gate_passes', req.params.id);
  res.json({ success: true });
}));

// ------------------------------------------------------------------ who uses a software licence
router.get('/licenses/:id/seats', requirePerm('sys.licenses'), h(async (req, res) => res.json(rowsOut('license_seats', await query(
  'SELECT s.id, s.employee_id, COALESCE(e.name, s.person_name) AS person_name, e.department, e.is_active, s.note, s.assigned_at FROM license_seats s LEFT JOIN employees e ON e.id = s.employee_id WHERE s.license_id = ? ORDER BY person_name', [req.params.id])))));
const countSeats = (conn, id) => conn.query('UPDATE licenses SET seatsUsed = (SELECT COUNT(*) FROM license_seats WHERE license_id = ?) WHERE id = ?', [id, id]);
router.post('/licenses/:id/seats', writeLimiter, requirePerm('sys.licenses'), h(async (req, res) => {
  const { employee_id = null, note = '' } = req.body || {}, typed = String(req.body?.person_name || '').trim().slice(0, 100);
  const name = await withTx(async (conn) => {
    const l = (await conn.query('SELECT * FROM licenses WHERE id = ? FOR UPDATE', [req.params.id]))[0];
    if (!l) throw notFound('Licence not found');
    const e = employee_id && (await conn.query('SELECT id, name, is_active FROM employees WHERE id = ?', [employee_id]))[0];
    if (employee_id && !e?.is_active) throw bad('Choose somebody who works here');
    if (!e && !typed) throw bad('Choose who uses this seat');
    const seats = await conn.query('SELECT employee_id, person_name FROM license_seats WHERE license_id = ?', [l.id]);
    if (seats.some(s => (e ? s.employee_id === e.id : !s.employee_id && s.person_name === typed))) throw conflict(`${e?.name || typed} already has a seat`);
    if (Number(l.seatsTotal) > 0 && seats.length >= Number(l.seatsTotal)) throw conflict(`All ${l.seatsTotal} seats are in use`);
    await conn.query('INSERT INTO license_seats (id, license_id, employee_id, person_name, note, assigned_by, assigned_at) VALUES (?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())',
      [await nextId(conn, 'license_seats'), l.id, e?.id || null, e?.name || typed, String(note).trim().slice(0, 255) || null, req.user.id]);
    await countSeats(conn, l.id);
    return e?.name || typed;
  });
  await audit(req, 'ASSIGN', 'licenses', req.params.id, `seat for ${name}`);
  res.status(201).json({ success: true });
}));
router.delete('/license-seats/:id', writeLimiter, requirePerm('sys.licenses'), h(async (req, res) => {
  const seat = await withTx(async (conn) => {
    const s = (await conn.query('SELECT * FROM license_seats WHERE id = ? FOR UPDATE', [req.params.id]))[0];
    if (!s) throw notFound('Seat not found');
    await conn.query('DELETE FROM license_seats WHERE id = ?', [s.id]);
    await countSeats(conn, s.license_id);
    return s;
  });
  await audit(req, 'RETURN', 'licenses', seat.license_id, `seat of ${seat.person_name}`);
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
  const rows = await query('SELECT image, department, assigned_employee_id FROM items WHERE id = ?', [req.params.itemId]);
  const own = !!rows[0] && !!req.user.employee_id && rows[0].assigned_employee_id === req.user.employee_id;
  if (!can(req.user, MODULES.items.read) && !own) return res.status(403).end();
  if (!rows.length || !rows[0].image) return res.status(404).end();
  assertItemInScope(req.user, rows[0]);
  const filePath = path.join(inv.ITEM_IMG_DIR, path.basename(rows[0].image));
  if (!fs.existsSync(filePath)) return res.status(410).end();
  const ext = path.extname(filePath).toLowerCase();
  res.setHeader('Content-Type', Object.keys(IMAGE_TYPES).find(k => IMAGE_TYPES[k] === ext) || 'image/jpeg');
  // The page asks with the file name, which changes with the picture.
  res.setHeader('Cache-Control', req.query.v === rows[0].image ? 'private, max-age=604800, immutable' : 'private, no-cache');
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
