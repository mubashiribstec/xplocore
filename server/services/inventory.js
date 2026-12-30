'use strict';
const fs = require('fs');
const path = require('path');
const config = require('../config');
const { nextId } = require('../ids');
const { bad, forbidden, notFound, conflict } = require('../http');
const { can } = require('../authz/permissions');
const { assertItemInScope } = require('../authz/scope');
const custom = require('./custom');
const { utcNow, orgToday } = require('../time');

const ITEM_IMG_DIR = path.join(config.UPLOAD_DIR, 'item-images');
const STATUS = ['IN-USE', 'ASSIGNED', 'AVAILABLE', 'BACKUP', 'FAULTY', 'PURCHASED', 'SCRAPPED', 'SOLD'];
const IN_STOCK = ['AVAILABLE', 'BACKUP'];
const WITH_PERSON = ['ASSIGNED', 'IN-USE'];
const GONE = ['SOLD', 'SCRAPPED'];
const CLEAR_ASSIGNMENT = { assignedTo: null, assigned_employee_id: null, assignmentDate: null };

const money = (v, label) => {
  if (v === undefined || v === null || v === '') return v;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) throw bad(`${label} must be zero or more`);
  return n;
};

/** budgets.spent_amount = sum of everything charged to that budget. */
const recomputeBudget = async (conn, budgetId) => {
  if (!budgetId) return;
  await conn.query(
    `UPDATE budgets SET spent_amount = (SELECT COALESCE(SUM(cost), 0) FROM items WHERE budget_id = ? AND COALESCE(is_kit, 0) = 0) WHERE id = ?`,
    [budgetId, budgetId]
  );
};

const budgetWarning = async (conn, budgetId) => {
  if (!budgetId) return null;
  const b = (await conn.query('SELECT person_name, total_limit, spent_amount FROM budgets WHERE id = ?', [budgetId]))[0];
  if (b && Number(b.total_limit) > 0 && Number(b.spent_amount) > Number(b.total_limit)) {
    return `Budget "${b.person_name}" is now over its limit (${Number(b.spent_amount)} of ${Number(b.total_limit)}).`;
  }
  return null;
};

const addMovement = async (conn, user, item, { from, to, status, employee = null, department = null, note = null }) => {
  const id = await nextId(conn, 'movements');
  await conn.query(
    'INSERT INTO movements (id, date, item, item_id, `from`, `to`, employee, department, status, note, logged_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [id, utcNow(), item.name, item.id, from || '', to || '', employee, department ?? item.department ?? null, status, note ? String(note).slice(0, 255) : null, user.id]
  );
};

/** Load an asset for a change. With `user`, also check that their role may touch it. */
const lockItem = async (conn, id, user = null) => {
  const item = (await conn.query('SELECT * FROM items WHERE id = ? FOR UPDATE', [id]))[0];
  if (!item) throw notFound('Asset not found');
  if (user) assertItemInScope(user, item);
  return item;
};

const setItem = async (conn, id, patch) => {
  const keys = Object.keys(patch);
  await conn.query(`UPDATE items SET ${keys.map(k => `\`${k}\` = ?`).join(', ')} WHERE id = ?`, [...keys.map(k => patch[k]), id]);
};

const where = (item) => item.assignedTo ? `${item.assignedTo}${item.department ? ` (${item.department})` : ''}` : (item.location || 'Stock');

// ------------------------------------------------------------------ generic hooks
const validateItem = (data) => {
  if ('name' in data && !String(data.name || '').trim()) throw bad('Asset name is required');
  if ('cost' in data) data.cost = money(data.cost, 'Cost');
  if ('salePrice' in data) data.salePrice = money(data.salePrice, 'Sale price');
  if ('low_stock_threshold' in data) data.low_stock_threshold = money(data.low_stock_threshold, 'Low-stock threshold');
  if ('status' in data && data.status && !STATUS.includes(data.status)) throw bad(`Unknown asset status "${data.status}"`);
};

/** Procurement alone covers orders that have not arrived; stock needs "Manage assets". */
const assertMayTouchStock = (req, status) => {
  if (status !== 'PURCHASED' && !can(req.user, 'inv.manage')) throw forbidden('Changing assets in stock needs the "Manage assets" permission');
};
// These only change through the asset actions (assign, return, sell…), which also write the ledger.
const PRICES = ['cost', 'salePrice', 'depreciation_rate_yearly', 'budget_id'];
const stripPrices = (req, data) => { if (!can(req.user, 'inv.costs')) for (const k of PRICES) delete data[k]; };
const ACTION_ONLY = ['assignedTo', 'assigned_employee_id', 'assignmentDate', 'salePrice', 'buyerName', 'buyerContact', 'saleDate'];
const MANUAL_STATUS = ['AVAILABLE', 'BACKUP', 'FAULTY'];

const itemHooks = {
  deny: ['image'],
  idKind: (data) => (data.is_kit ? 'KIT' : data.status === 'PURCHASED' ? 'PUR' : 'AST'),
  async beforeCreate(conn, req, data) {
    if (!String(data.name || '').trim()) throw bad('Asset name is required');
    validateItem(data);
    stripPrices(req, data);
    assertItemInScope(req.user, { department: data.department });
    const buyerOnly = !can(req.user, 'inv.manage');
    if (!data.status) data.status = buyerOnly ? 'PURCHASED' : 'AVAILABLE';
    if (!req.importing) {
      if (![...MANUAL_STATUS, 'PURCHASED'].includes(data.status)) throw bad('New assets start in stock or on order');
      for (const k of ACTION_ONLY) delete data[k];
    }
    assertMayTouchStock(req, data.status);
    if (data.serial) {
      const dupe = await conn.query('SELECT id FROM items WHERE serial = ? LIMIT 1', [data.serial]);
      if (dupe.length) throw conflict(`Serial number ${data.serial} is already registered (${dupe[0].id})`);
    }
    if (data.kit_parent_id) await assertKit(conn, data.kit_parent_id);
    await custom.apply('items', data, null, req.user, { importing: req.importing });
  },
  async afterCreate(conn, req, row) {
    await recomputeBudget(conn, row.budget_id);
    await addMovement(conn, req.user, row, {
      from: row.supplier || 'Supplier', to: row.location || 'Stock',
      status: row.status === 'PURCHASED' ? 'ORDERED' : 'ADDED'
    });
    return { warning: await budgetWarning(conn, row.budget_id) };
  },
  async beforeUpdate(conn, req, data, cur) {
    assertItemInScope(req.user, cur);
    if ('department' in data && data.department !== cur.department) assertItemInScope(req.user, { ...cur, department: data.department });
    validateItem(data);
    stripPrices(req, data);
    assertMayTouchStock(req, cur.status);
    if (!req.importing) {
      for (const k of ACTION_ONLY) delete data[k];
      if (data.status && data.status !== cur.status && !(MANUAL_STATUS.includes(data.status) && MANUAL_STATUS.includes(cur.status))) {
        throw bad('Use Receive, Assign, Return or Sell / Scrap to change this status');
      }
    }
    if (data.serial && data.serial !== cur.serial) {
      const dupe = await conn.query('SELECT id FROM items WHERE serial = ? AND id <> ? LIMIT 1', [data.serial, cur.id]);
      if (dupe.length) throw conflict(`Serial number ${data.serial} is already registered (${dupe[0].id})`);
    }
    if (data.kit_parent_id) {
      if (data.kit_parent_id === cur.id) throw bad('A kit cannot contain itself');
      if (cur.is_kit) throw bad('A kit cannot be placed inside another kit');
      await assertKit(conn, data.kit_parent_id);
    }
    // Putting an item back in stock by hand also clears who had it.
    if (data.status && data.status !== cur.status && !WITH_PERSON.includes(data.status)) Object.assign(data, CLEAR_ASSIGNMENT);
    await custom.apply('items', data, cur, req.user, { importing: req.importing });
  },
  async afterUpdate(conn, req, row, cur) {
    await recomputeBudget(conn, row.budget_id);
    if (cur.budget_id && cur.budget_id !== row.budget_id) await recomputeBudget(conn, cur.budget_id);
    if (row.status !== cur.status) {
      await addMovement(conn, req.user, row, { from: cur.status, to: row.status, status: 'STATUS-CHANGE', employee: row.assignedTo });
    }
    return { warning: await budgetWarning(conn, row.budget_id) };
  },
  async beforeDelete(conn, req, cur) {
    assertItemInScope(req.user, cur);
    if (!can(req.user, 'inv.delete') && cur.status !== 'PURCHASED') throw forbidden('Deleting assets needs the "Delete assets" permission');
  },
  async afterDelete(conn, req, cur) {
    await conn.query('UPDATE items SET kit_parent_id = NULL WHERE kit_parent_id = ?', [cur.id]);
    await recomputeBudget(conn, cur.budget_id);
    if (cur.image) { try { fs.unlinkSync(path.join(ITEM_IMG_DIR, path.basename(cur.image))); } catch (_) { /* already gone */ } }
  }
};

const assertKit = async (conn, kitId) => {
  const k = await conn.query('SELECT is_kit FROM items WHERE id = ?', [kitId]);
  if (!k.length || !k[0].is_kit) throw bad('The selected kit does not exist');
};

// ------------------------------------------------------------------ life cycle
/** Goods arrived: PURCHASED -> AVAILABLE. */
const receive = async (conn, user, id, body = {}) => {
  const item = await lockItem(conn, id, user);
  if (item.status !== 'PURCHASED') throw bad('Only items on order can be received');
  const patch = { status: 'AVAILABLE' };
  if (body.location) patch.location = String(body.location).slice(0, 255);
  if (body.serial) patch.serial = String(body.serial).slice(0, 100);
  await setItem(conn, id, patch);
  await addMovement(conn, user, item, { from: item.supplier || 'Supplier', to: patch.location || item.location || 'Stock', status: 'RECEIVED' });
};

const assign = async (conn, user, id, body) => {
  const item = await lockItem(conn, id, user);
  if (!IN_STOCK.includes(item.status)) throw bad(`This asset is ${item.status.toLowerCase()} and cannot be assigned`);
  let name = String(body.assignedTo || '').trim();
  let department = body.department ? String(body.department) : null;
  let employeeId = body.employee_id || null;
  if (employeeId) {
    const e = (await conn.query('SELECT id, name, department FROM employees WHERE id = ?', [employeeId]))[0];
    if (!e) throw bad('Staff record not found');
    name = e.name;
    department = department || e.department;
  }
  if (!name) throw bad('Choose who the asset is assigned to');
  const patch = {
    status: 'ASSIGNED', assignedTo: name.slice(0, 100), assigned_employee_id: employeeId,
    department, assignmentDate: /^\d{4}-\d{2}-\d{2}$/.test(String(body.assignmentDate || '')) ? body.assignmentDate : orgToday()
  };
  if (body.location) patch.location = String(body.location).slice(0, 255);
  await setItem(conn, id, patch);
  // A kit travels with its contents.
  if (item.is_kit) {
    const { location: _l, ...memberPatch } = patch;
    const keys = Object.keys(memberPatch);
    await conn.query(
      `UPDATE items SET ${keys.map(k => `\`${k}\` = ?`).join(', ')} WHERE kit_parent_id = ? AND status IN ('AVAILABLE', 'BACKUP')`,
      [...keys.map(k => memberPatch[k]), id]
    );
  }
  await addMovement(conn, user, item, { from: item.location || 'Stock', to: name, employee: name, department, status: 'ASSIGNED', note: body.note });
};

/** Hand an assigned asset back to stock (optionally flagged faulty). */
const giveBack = async (conn, user, id, body = {}) => {
  const item = await lockItem(conn, id, user);
  if (!WITH_PERSON.includes(item.status)) throw bad('This asset is not assigned to anyone');
  const status = ['AVAILABLE', 'BACKUP', 'FAULTY'].includes(body.status) ? body.status : 'AVAILABLE';
  await setItem(conn, id, { status, ...CLEAR_ASSIGNMENT });
  if (item.is_kit) {
    await conn.query(
      `UPDATE items SET status = 'AVAILABLE', assignedTo = NULL, assigned_employee_id = NULL, assignmentDate = NULL
        WHERE kit_parent_id = ? AND status IN ('ASSIGNED', 'IN-USE')`, [id]
    );
  }
  await addMovement(conn, user, item, { from: where(item), to: 'Stock', employee: item.assignedTo, status: status === 'FAULTY' ? 'RETURNED-FAULTY' : 'RETURNED', note: body.note });
};

/** Sell or scrap. The asset leaves the active register and any kit it was in. */
const dispose = async (conn, user, id, body = {}) => {
  const item = await lockItem(conn, id, user);
  if (GONE.includes(item.status)) throw bad(`This asset is already ${item.status.toLowerCase()}`);
  if (item.is_kit) {
    const members = await conn.query('SELECT COUNT(*) AS c FROM items WHERE kit_parent_id = ?', [id]);
    if (Number(members[0].c) > 0) throw bad('Remove the items from this kit before disposing of it');
  }
  const scrap = body.mode === 'SCRAPPED';
  const patch = { status: scrap ? 'SCRAPPED' : 'SOLD', kit_parent_id: null, ...CLEAR_ASSIGNMENT };
  if (!scrap) {
    patch.salePrice = money(body.salePrice, 'Sale price') ?? 0;
    patch.buyerName = String(body.buyerName || '').slice(0, 255) || null;
    patch.buyerContact = String(body.buyerContact || '').slice(0, 255) || null;
    patch.saleDate = /^\d{4}-\d{2}-\d{2}$/.test(String(body.saleDate || '')) ? body.saleDate : orgToday();
    if (!patch.buyerName) throw bad('Buyer name is required');
  }
  await setItem(conn, id, patch);
  await addMovement(conn, user, item, { from: where(item), to: scrap ? 'Scrap' : (patch.buyerName || 'Buyer'), employee: item.assignedTo, status: patch.status, note: body.note });
};

// ------------------------------------------------------------------ maintenance
const MAINT_STATUS = ['OPEN', 'PENDING', 'FIXED', 'SCRAPPED'];

const hasOpenTicket = async (conn, itemId, exceptId) =>
  (await conn.query("SELECT 1 FROM maintenance_logs WHERE itemId = ? AND status IN ('OPEN', 'PENDING') AND id <> ? LIMIT 1", [itemId, exceptId])).length > 0;

/** Keep the asset's status in step with its maintenance ticket. */
const applyMaintenance = async (conn, user, log, previousStatus) => {
  if (log.status === previousStatus) return;
  const item = await lockItem(conn, log.itemId);
  if (GONE.includes(item.status) && log.status !== 'SCRAPPED') return;
  if (log.status === 'OPEN' || log.status === 'PENDING') {
    if (item.status === 'FAULTY') return;
    await setItem(conn, item.id, { status: 'FAULTY', ...CLEAR_ASSIGNMENT });
    await addMovement(conn, user, item, { from: where(item), to: 'Maintenance', employee: item.assignedTo, status: 'FAULTY', note: log.issueType });
  } else if (log.status === 'FIXED') {
    if (item.status !== 'FAULTY' || await hasOpenTicket(conn, item.id, log.id)) return;
    await setItem(conn, item.id, { status: 'AVAILABLE' });
    await addMovement(conn, user, item, { from: 'Maintenance', to: 'Stock', status: 'REPAIRED', note: log.issueType });
  } else if (log.status === 'SCRAPPED') {
    if (item.status === 'SCRAPPED') return;
    await setItem(conn, item.id, { status: 'SCRAPPED', kit_parent_id: null, ...CLEAR_ASSIGNMENT });
    await addMovement(conn, user, item, { from: 'Maintenance', to: 'Scrap', status: 'SCRAPPED', note: log.issueType });
  }
};

const maintenanceHooks = {
  async beforeCreate(conn, req, data) {
    if (!data.itemId) throw bad('Choose the asset');
    await lockItem(conn, data.itemId, req.user);
    data.status = data.status || 'OPEN';
    if (!MAINT_STATUS.includes(data.status)) throw bad(`Status must be one of ${MAINT_STATUS.join(', ')}`);
    if ('cost' in data) data.cost = money(data.cost, 'Cost');
    if (!data.startDate) data.startDate = orgToday();
    if (data.status === 'FIXED' || data.status === 'SCRAPPED') data.resolved_at = utcNow();
  },
  async afterCreate(conn, req, row) { await applyMaintenance(conn, req.user, row, null); },
  async beforeUpdate(conn, req, data, cur) {
    if ('status' in data && !MAINT_STATUS.includes(data.status)) throw bad(`Status must be one of ${MAINT_STATUS.join(', ')}`);
    if ('cost' in data) data.cost = money(data.cost, 'Cost');
    await lockItem(conn, cur.itemId, req.user).catch((e) => { if (e.status !== 404) throw e; });     // the asset may be gone
    if ('itemId' in data && data.itemId !== cur.itemId) throw bad('The asset of a maintenance ticket cannot be changed');
    if (data.status && data.status !== cur.status) {
      data.resolved_at = (data.status === 'FIXED' || data.status === 'SCRAPPED') ? utcNow() : null;
    }
  },
  async afterUpdate(conn, req, row, cur) { await applyMaintenance(conn, req.user, row, cur.status); },
  // Removing the last open ticket must not leave the asset marked faulty for good.
  async afterDelete(conn, req, cur) {
    if (cur.status !== 'OPEN' && cur.status !== 'PENDING') return;
    const item = (await conn.query('SELECT * FROM items WHERE id = ? FOR UPDATE', [cur.itemId]))[0];
    if (!item || item.status !== 'FAULTY' || await hasOpenTicket(conn, item.id, cur.id)) return;
    await setItem(conn, item.id, { status: 'AVAILABLE' });
    await addMovement(conn, req.user, item, { from: 'Maintenance', to: 'Stock', status: 'TICKET-REMOVED', note: cur.issueType });
  }
};

// ------------------------------------------------------------------ gate passes
const gatePassHooks = {
  deny: ['returned_at', 'logged_by'],
  async beforeCreate(conn, req, data) {
    if (!['OUT', 'IN'].includes(data.type)) throw bad('Gate pass type must be OUT or IN');
    if (!data.itemId) throw bad('Choose the asset');
    const item = await lockItem(conn, data.itemId, req.user);
    if (GONE.includes(item.status)) throw bad(`This asset is ${item.status.toLowerCase()}`);
    if (!String(data.personName || '').trim()) throw bad('Person name is required');
    if (data.type === 'OUT') {
      const open = await conn.query("SELECT id FROM gate_passes WHERE itemId = ? AND type = 'OUT' AND status = 'OPEN' LIMIT 1", [item.id]);
      if (open.length) throw conflict(`This asset already has an open gate pass (${open[0].id})`);
    }
    data.itemName = item.name;
    data.status = data.type === 'IN' ? 'CLOSED' : 'OPEN';
    data.date = data.date || orgToday();
    data._logged_by = req.user.id;
  },
  async afterCreate(conn, req, row) {
    await conn.query('UPDATE gate_passes SET logged_by = ? WHERE id = ?', [req.user.id, row.id]);
    const item = await lockItem(conn, row.itemId);
    await addMovement(conn, req.user, item, {
      from: row.type === 'OUT' ? where(item) : row.personName, to: row.type === 'OUT' ? row.personName : where(item),
      employee: row.personName, status: row.type === 'OUT' ? 'GATE-OUT' : 'GATE-IN', note: row.reason
    });
    // An item coming back in closes its open outward pass.
    if (row.type === 'IN') {
      await conn.query("UPDATE gate_passes SET status = 'CLOSED', returned_at = ? WHERE itemId = ? AND type = 'OUT' AND status = 'OPEN'", [utcNow(), row.itemId]);
    }
  },
  async beforeUpdate(conn, req, data, cur) {
    delete data.type; delete data.itemId; delete data.itemName;
    if ('status' in data && !['OPEN', 'CLOSED'].includes(data.status)) throw bad('Status must be OPEN or CLOSED');
    if (data.status === 'CLOSED' && cur.status !== 'CLOSED') data._closing = true;
  },
  async afterUpdate(conn, req, row, cur) {
    if (row.status === 'CLOSED' && cur.status !== 'CLOSED') await markReturned(conn, req.user, row);
  }
};

const markReturned = async (conn, user, pass) => {
  await conn.query("UPDATE gate_passes SET status = 'CLOSED', returned_at = ? WHERE id = ?", [utcNow(), pass.id]);
  const item = (await conn.query('SELECT * FROM items WHERE id = ?', [pass.itemId]))[0];
  if (item && pass.type === 'OUT') {
    await addMovement(conn, user, item, { from: pass.personName, to: where(item), employee: pass.personName, status: 'GATE-IN', note: `Gate pass ${pass.id} closed` });
  }
};

const closeGatePass = async (conn, user, id) => {
  const pass = (await conn.query('SELECT * FROM gate_passes WHERE id = ? FOR UPDATE', [id]))[0];
  if (!pass) throw notFound('Gate pass not found');
  if (pass.status === 'CLOSED') return;
  await markReturned(conn, user, pass);
};

module.exports = {
  ITEM_IMG_DIR, STATUS, recomputeBudget, addMovement, itemHooks, maintenanceHooks, gatePassHooks,
  receive, assign, giveBack, dispose, closeGatePass
};
