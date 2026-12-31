'use strict';
const fs = require('fs');
const path = require('path');
const config = require('../config');
const settings = require('../settings');
const { query } = require('../db');
const { nextId } = require('../ids');
const { bad, forbidden, notFound, conflict } = require('../http');
const { can } = require('../authz/permissions');
const { isOn } = require('../authz/features');
const { assertItemInScope } = require('../authz/scope');
const custom = require('./custom');
const { notify } = require('./notify');
const { utcNow, orgToday, addDays, addMonths, monthRange, monthsBetween } = require('../time');

/**
 * The life of an asset. Its status only changes through the functions here, so
 * the register, the movements, repairs and gate passes always tell the same story.
 */
const ITEM_IMG_DIR = path.join(config.UPLOAD_DIR, 'item-images');
const STATUS = ['IN-USE', 'ASSIGNED', 'AVAILABLE', 'BACKUP', 'FAULTY', 'PURCHASED', 'SCRAPPED', 'SOLD', 'LOST'];
const IN_STOCK = ['AVAILABLE', 'BACKUP'];
const WITH_PERSON = ['ASSIGNED', 'IN-USE'];
const GONE = ['SOLD', 'SCRAPPED', 'LOST'];
const SAYS = { 'IN-USE': 'in use', ASSIGNED: 'with someone', AVAILABLE: 'in stock', BACKUP: 'in stock', FAULTY: 'out of order', PURCHASED: 'still on order', SCRAPPED: 'scrapped', SOLD: 'sold', LOST: 'lost' };
const CLEAR_ASSIGNMENT = { assignedTo: null, assigned_employee_id: null, assignmentDate: null, confirmed_at: null };
const CLEAR_SALE = { salePrice: null, buyerName: null, buyerContact: null, saleDate: null };

const YMD = /^\d{4}-\d{2}-\d{2}$/;
const dayOr = (v, other) => (YMD.test(String(v || '')) ? String(v) : other);
const text = (v, max) => String(v ?? '').trim().slice(0, max) || null;
const amount = (v, label) => {
  if (v === undefined || v === null || v === '') return v;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) throw bad(`${label} must be zero or more`);
  return n;
};
const show = (n) => `${settings.get().currency_symbol || ''} ${Number(n || 0).toLocaleString('en-US')}`.trim();

// ------------------------------------------------------------------ budgets
/** The days a budget counts for: this month, this budget year, or its whole life. */
const budgetPeriod = (frequency, day = orgToday()) => {
  if (frequency === 'MONTHLY') return monthRange(day.slice(0, 7));
  if (frequency !== 'ANNUAL') return { from: null, to: null };
  const start = Number(settings.get().budget_year_start) || 1, mm = String(start).padStart(2, '0');
  const year = Number(day.slice(0, 4)) - (Number(day.slice(5, 7)) < start ? 1 : 0);
  return { from: `${year}-${mm}-01`, to: addDays(`${year + 1}-${mm}-01`, -1) };
};
/** Add what was charged to each budget: in its present period, and altogether. */
const shapeBudgets = async (rows) => {
  if (!rows.length) return rows;
  const m = budgetPeriod('MONTHLY'), y = budgetPeriod('ANNUAL');
  const sums = new Map(Array.from(await query(
    `SELECT budget_id, SUM(cost) AS total, SUM(IF(purchaseDate BETWEEN ? AND ?, cost, 0)) AS month, SUM(IF(purchaseDate BETWEEN ? AND ?, cost, 0)) AS year
       FROM items WHERE budget_id IS NOT NULL AND COALESCE(is_kit, 0) = 0 GROUP BY budget_id`, [m.from, m.to, y.from, y.to]), r => [r.budget_id, r]));
  for (const b of rows) {
    const s = sums.get(b.id) || {}, p = budgetPeriod(b.frequency);
    const now = b.frequency === 'MONTHLY' ? s.month : b.frequency === 'ANNUAL' ? s.year : s.total;
    Object.assign(b, { spent_amount: Number(now || 0), spent_total: Number(s.total || 0), period_from: p.from, period_to: p.to });
  }
  return rows;
};
/** Over the limit: a warning, or a refusal when the settings say so. */
const checkBudget = async (conn, item) => {
  const b = item.budget_id && (await conn.query('SELECT person_name, total_limit, frequency FROM budgets WHERE id = ?', [item.budget_id]))[0];
  if (!b || !(Number(b.total_limit) > 0)) return null;
  const { from, to } = budgetPeriod(b.frequency, dayOr(item.purchaseDate, orgToday()));
  const spent = Number((await conn.query(`SELECT COALESCE(SUM(cost), 0) AS s FROM items WHERE budget_id = ? AND COALESCE(is_kit, 0) = 0${from ? ' AND purchaseDate BETWEEN ? AND ?' : ''}`, [item.budget_id, ...(from ? [from, to] : [])]))[0].s);
  if (spent <= Number(b.total_limit)) return null;
  if (settings.get().budget_over === 'BLOCK') throw conflict(`This would take the budget "${b.person_name}" over its limit: ${show(spent)} of ${show(b.total_limit)}.`);
  return `Budget "${b.person_name}" is now over its limit (${show(spent)} of ${show(b.total_limit)}).`;
};

// ------------------------------------------------------------------ small helpers
const addMovement = async (conn, user, item, { from, to, status, employee = null, department = null, note = null }) => {
  const id = await nextId(conn, 'movements');
  await conn.query(
    'INSERT INTO movements (id, date, item, item_id, `from`, `to`, employee, department, status, note, logged_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [id, utcNow(), item.name, item.id, text(from, 255) || '', text(to, 255) || '', employee, department ?? item.department ?? null, status, text(note, 255), user.id]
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
const where = (item) => (item.assignedTo ? `${item.assignedTo}${item.department ? ` (${item.department})` : ''}` : (item.location || 'Stock'));
const sameHolder = (a, b) => (a.assigned_employee_id || b.assigned_employee_id ? a.assigned_employee_id === b.assigned_employee_id : !!a.assignedTo && a.assignedTo === b.assignedTo);

const assertSerialFree = async (conn, serial, exceptId = '') => {
  if (!serial) return;
  const dupe = await conn.query('SELECT id, name FROM items WHERE serial = ? AND id <> ? LIMIT 1', [serial, exceptId]);
  if (dupe.length) throw conflict(`Serial number ${serial} is already registered (${dupe[0].name}, ${dupe[0].id})`);
};
/** Tell the holder of an asset, unless they did it themselves. */
const tellHolder = async (conn, user, employeeId, message) => {
  if (!employeeId) return;
  const e = (await conn.query('SELECT user_id FROM employees WHERE id = ?', [employeeId]))[0];
  if (e?.user_id && e.user_id !== user.id) await notify(conn, e.user_id, { sender: user.full_name, type: 'ASSET', event: 'asset', link: 'my-assets', message });
};
const called = (item) => `${item.name} (${item.id})`;

// ------------------------------------------------------------------ creating, editing and deleting
const validateItem = (data) => {
  if ('name' in data && !String(data.name || '').trim()) throw bad('Asset name is required');
  if ('cost' in data) data.cost = amount(data.cost, 'Cost');
  if ('salePrice' in data) data.salePrice = amount(data.salePrice, 'Sale price');
  if ('depreciation_rate_yearly' in data && Number(amount(data.depreciation_rate_yearly, 'Loss of value')) > 100) throw bad('Loss of value cannot be more than 100 % a year');
  if ('service_months' in data) { const n = amount(data.service_months, 'Months between services'); data.service_months = n ? Math.min(120, Math.round(n)) : null; }
  if ('status' in data && data.status && !STATUS.includes(data.status)) throw bad(`Unknown asset status "${data.status}"`);
};
/** Procurement alone covers orders that have not arrived; stock needs "Add and edit assets". */
const assertMayTouchStock = (req, status) => {
  if (status !== 'PURCHASED' && !can(req.user, 'inv.manage')) throw forbidden('Changing assets in stock needs the "Add and edit assets" permission');
};
/** What an asset is still worth: the price less the yearly loss, counted in whole months. */
const valueToday = ({ status, cost, rate, purchaseDate }, today = orgToday()) => (GONE.includes(status) ? 0
  : Math.round(Number(cost) * Math.max(0, 1 - (rate / 100) * ((purchaseDate ? Math.max(0, monthsBetween(purchaseDate, today)) : 0) / 12)) * 100) / 100);
const PRICES = ['cost', 'salePrice', 'depreciation_rate_yearly', 'budget_id'];
const stripPrices = (req, data) => { if (!can(req.user, 'inv.costs')) for (const k of PRICES) delete data[k]; };
// These only change through the asset actions (assign, return, sell…), which also write the movements.
const ACTION_ONLY = ['assignedTo', 'assigned_employee_id', 'assignmentDate', 'salePrice', 'buyerName', 'buyerContact', 'saleDate'];
const MANUAL_STATUS = ['AVAILABLE', 'BACKUP', 'FAULTY'];

/** Loss of value: the rate of the category, else the one from the settings. */
const usualDepreciation = async (conn, category) => {
  const o = (await conn.query("SELECT depreciation FROM lookup_options WHERE category = 'ASSET_CATEGORY' AND value = ?", [category || '']))[0];
  return Number(o?.depreciation ?? settings.get().default_depreciation ?? 0);
};
const kitOf = async (conn, kitId) => {
  const k = (await conn.query('SELECT * FROM items WHERE id = ? FOR UPDATE', [kitId]))[0];
  if (!k || !k.is_kit || GONE.includes(k.status)) throw bad('The selected kit does not exist');
  return k;
};
/** An asset put into a kit goes where the kit is; one that somebody else has must come back first. */
const assertFitsKit = (kit, item) => {
  if (WITH_PERSON.includes(item.status) && !sameHolder(item, kit)) throw bad(`${item.assignedTo || 'Someone'} has ${item.name}. Take it back before putting it into the kit.`);
  if (GONE.includes(item.status) || item.status === 'PURCHASED') throw bad(`${item.name} is ${SAYS[item.status]} and cannot be put into a kit`);
};

const itemHooks = {
  deny: ['image', 'confirmed_at'],
  idKind: (data) => (data.is_kit ? 'KIT' : data.status === 'PURCHASED' ? 'PUR' : 'AST'),
  async beforeCreate(conn, req, data) {
    if (!String(data.name || '').trim()) throw bad('Asset name is required');
    validateItem(data);
    stripPrices(req, data);
    assertItemInScope(req.user, { department: data.department });
    if (!data.status) data.status = can(req.user, 'inv.manage') ? 'AVAILABLE' : 'PURCHASED';
    if (!req.importing) {
      if (![...MANUAL_STATUS, 'PURCHASED'].includes(data.status)) throw bad('New assets start in stock or on order');
      for (const k of ACTION_ONLY) delete data[k];
    }
    assertMayTouchStock(req, data.status);
    await assertSerialFree(conn, data.serial);
    if (!data.is_kit && (data.depreciation_rate_yearly ?? '') === '') data.depreciation_rate_yearly = await usualDepreciation(conn, data.category);
    if (data.service_months && !data.next_maintenance) data.next_maintenance = addMonths(dayOr(data.purchaseDate, orgToday()), data.service_months);
    if (data.kit_parent_id) assertFitsKit(await kitOf(conn, data.kit_parent_id), { name: data.name, status: data.status });
    await custom.apply('items', data, null, req.user, { importing: req.importing });
  },
  async afterCreate(conn, req, row) {
    await addMovement(conn, req.user, row, { from: row.supplier || 'Supplier', to: row.assignedTo || row.location || 'Stock', employee: row.assignedTo, status: row.status === 'PURCHASED' ? 'ORDERED' : 'ADDED' });
    if (row.kit_parent_id) await followKit(conn, req.user, row);
    return { warning: await checkBudget(conn, row) };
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
        throw bad('The state changes when the asset is received, assigned, taken back, repaired or sold. It cannot be typed in.');
      }
    }
    if (data.serial && data.serial !== cur.serial) await assertSerialFree(conn, data.serial, cur.id);
    if (data.kit_parent_id && data.kit_parent_id !== cur.kit_parent_id) {
      if (cur.is_kit) throw bad(data.kit_parent_id === cur.id ? 'A kit cannot contain itself' : 'A kit cannot be placed inside another kit');
      assertFitsKit(await kitOf(conn, data.kit_parent_id), cur);
    }
    if (data.service_months && data.service_months !== cur.service_months && !('next_maintenance' in data) && !cur.next_maintenance) data.next_maintenance = addMonths(orgToday(), data.service_months);
    // Putting an item back in stock by hand also clears who had it.
    if (data.status && data.status !== cur.status && !WITH_PERSON.includes(data.status)) Object.assign(data, CLEAR_ASSIGNMENT);
    await custom.apply('items', data, cur, req.user, { importing: req.importing });
  },
  async afterUpdate(conn, req, row, cur) {
    if (row.status !== cur.status) await addMovement(conn, req.user, row, { from: where(cur), to: where(row), status: row.status === 'FAULTY' ? 'FAULTY' : 'STATUS-CHANGE', employee: row.assignedTo });
    else if ((row.location || '') !== (cur.location || '') && !row.assignedTo) await addMovement(conn, req.user, row, { from: cur.location || 'Stock', to: row.location || 'Stock', status: 'MOVED' });
    if (row.kit_parent_id && row.kit_parent_id !== cur.kit_parent_id) await followKit(conn, req.user, row);
    const charged = ['cost', 'budget_id', 'purchaseDate'].some(k => String(row[k] ?? '') !== String(cur[k] ?? ''));
    return { warning: charged ? await checkBudget(conn, row) : null };
  },
  // Deleting is for records made by mistake. Assets with a history are sold, scrapped or written off instead.
  async beforeDelete(conn, req, cur) {
    assertItemInScope(req.user, cur);
    if (!can(req.user, 'inv.delete') && cur.status !== 'PURCHASED') throw forbidden('Deleting assets needs the "Delete assets" permission');
    if (WITH_PERSON.includes(cur.status)) throw conflict(`${cur.assignedTo || 'Someone'} has ${cur.name}. Take it back first.`);
    const n = (await conn.query('SELECT (SELECT COUNT(*) FROM maintenance_logs WHERE itemId = ?) AS repairs, (SELECT COUNT(*) FROM gate_passes WHERE itemId = ?) AS passes', [cur.id, cur.id]))[0];
    const has = [Number(n.repairs) && `${n.repairs} maintenance ticket${Number(n.repairs) === 1 ? '' : 's'}`, Number(n.passes) && `${n.passes} gate pass${Number(n.passes) === 1 ? '' : 'es'}`].filter(Boolean);
    if (has.length) throw conflict(`${cur.name} has ${has.join(' and ')}. Sell or scrap it instead, so nothing is lost.`);
  },
  async afterDelete(conn, req, cur) {
    await conn.query('UPDATE items SET kit_parent_id = NULL WHERE kit_parent_id = ?', [cur.id]);
    await conn.query('DELETE FROM item_documents WHERE item_id = ?', [cur.id]);
    conn.afterCommit.push(() => {
      if (cur.image) fs.unlink(path.join(ITEM_IMG_DIR, path.basename(cur.image)), () => {});
      fs.rm(docDir(cur.id), { recursive: true, force: true }, () => {});
    });
  }
};
const docDir = (id) => path.join(config.UPLOAD_DIR, 'item-docs', String(id).replace(/[^A-Za-z0-9_-]/g, '_'));

// ------------------------------------------------------------------ from order to person and back
/** Goods arrived. */
const receive = async (conn, user, id, body = {}) => {
  const item = await lockItem(conn, id, user);
  if (item.status !== 'PURCHASED') throw bad('Only items on order can be received');
  const patch = { status: 'AVAILABLE' };
  if (text(body.location, 255)) patch.location = text(body.location, 255);
  if (text(body.serial, 100)) { patch.serial = text(body.serial, 100); await assertSerialFree(conn, patch.serial, id); }
  if (dayOr(body.warranty, null)) patch.warranty = body.warranty;
  if (item.service_months) patch.next_maintenance = addMonths(orgToday(), item.service_months);
  await setItem(conn, id, patch);
  await addMovement(conn, user, item, { from: item.supplier || 'Supplier', to: patch.location || item.location || 'Stock', status: 'RECEIVED', note: body.note });
};

/** The person or place named in a form, as columns of the asset. */
const holderFrom = async (conn, body) => {
  let name = text(body.assignedTo, 100), department = text(body.department, 100);
  const employeeId = body.employee_id || null;
  if (employeeId) {
    const e = (await conn.query('SELECT id, name, department, is_active FROM employees WHERE id = ?', [employeeId]))[0];
    if (!e) throw bad('Staff record not found');
    if (!e.is_active) throw bad(`${e.name} no longer works here`);
    name = e.name; department ||= e.department;
  }
  if (!name) throw bad('Choose who the asset is assigned to');
  return { status: 'ASSIGNED', assignedTo: name, assigned_employee_id: employeeId, department, assignmentDate: dayOr(body.assignmentDate, orgToday()), confirmed_at: null };
};

/** Hand an asset to a person or place, from stock or directly from whoever has it now. */
const assign = async (conn, user, id, body) => {
  const item = await lockItem(conn, id, user), had = WITH_PERSON.includes(item.status);
  if (!had && !IN_STOCK.includes(item.status)) throw bad(`This asset is ${SAYS[item.status] || 'not in stock'} and cannot be assigned`);
  const holder = await holderFrom(conn, body);
  if (had && sameHolder(item, holder)) throw bad(`${holder.assignedTo} already has this asset`);
  if (item.kit_parent_id) {
    const kit = (await conn.query('SELECT name, assignedTo, assigned_employee_id FROM items WHERE id = ?', [item.kit_parent_id]))[0];
    if (kit && !sameHolder(kit, holder)) throw bad(`This asset belongs to the kit "${kit.name}". Assign the kit, or take the asset out of it first.`);
  }
  if (text(body.location, 255)) holder.location = text(body.location, 255);
  await setItem(conn, id, holder);
  if (item.is_kit) await moveContents(conn, item, holder);
  await addMovement(conn, user, item, { from: where(item), to: holder.assignedTo, employee: holder.assignedTo, department: holder.department, status: had ? 'HANDED-OVER' : 'ASSIGNED', note: body.note });
  if (had) await tellHolder(conn, user, item.assigned_employee_id, `${called(item)} is no longer yours: it was handed to ${holder.assignedTo}.`);
  await tellHolder(conn, user, holder.assigned_employee_id, `${called(item)} was handed to you.${settings.get().confirm_receipt ? ' Please confirm that you received it.' : ''}`);
};
/** A kit travels with its contents: everything in stock, and what its last holder had. */
const moveContents = async (conn, kit, holder) => {
  const { location: _l, ...patch } = holder, keys = Object.keys(patch);
  for (const m of await conn.query('SELECT * FROM items WHERE kit_parent_id = ? FOR UPDATE', [kit.id])) {
    if (!IN_STOCK.includes(m.status) && !(WITH_PERSON.includes(m.status) && sameHolder(m, kit))) continue;
    await conn.query(`UPDATE items SET ${keys.map(k => `\`${k}\` = ?`).join(', ')} WHERE id = ?`, [...keys.map(k => patch[k]), m.id]);
  }
};
/** An asset just put into a kit that somebody has goes to that person. */
const followKit = async (conn, user, item) => {
  const kit = (await conn.query('SELECT * FROM items WHERE id = ?', [item.kit_parent_id]))[0];
  if (!kit || !WITH_PERSON.includes(kit.status) || !IN_STOCK.includes(item.status)) return;
  await setItem(conn, item.id, { status: 'ASSIGNED', assignedTo: kit.assignedTo, assigned_employee_id: kit.assigned_employee_id, department: kit.department, assignmentDate: orgToday(), confirmed_at: null });
  await addMovement(conn, user, item, { from: where(item), to: kit.assignedTo, employee: kit.assignedTo, department: kit.department, status: 'ASSIGNED', note: `Part of the kit ${kit.name}` });
};

/** Take an asset back into stock. When it is damaged, a maintenance ticket is opened as well. */
const giveBack = async (conn, user, id, body = {}) => {
  const item = await lockItem(conn, id, user);
  if (!WITH_PERSON.includes(item.status)) throw bad('This asset is not assigned to anyone');
  const status = MANUAL_STATUS.includes(body.status) ? body.status : 'AVAILABLE', broken = status === 'FAULTY';
  if (broken && item.is_kit) throw bad('Take the kit back first, then report the item in it that is damaged');
  const place = text(body.location, 255);
  await setItem(conn, id, { status, ...CLEAR_ASSIGNMENT, ...(place ? { location: place } : {}) });
  if (item.is_kit) {
    await conn.query(
      `UPDATE items SET status = 'AVAILABLE', assignedTo = NULL, assigned_employee_id = NULL, assignmentDate = NULL, confirmed_at = NULL${place ? ', location = ?' : ''}
        WHERE kit_parent_id = ? AND status IN ('ASSIGNED', 'IN-USE')`, [...(place ? [place] : []), id]);
  }
  await addMovement(conn, user, item, { from: where(item), to: place || item.location || 'Stock', employee: item.assignedTo, status: broken ? 'RETURNED-FAULTY' : 'RETURNED', note: body.note });
  if (broken && isOn('maintenance')) await openTicket(conn, user, { itemId: id, issueType: text(body.issueType, 100), description: text(body.note, 2000) || `Returned damaged by ${item.assignedTo || 'its user'}` });
  await tellHolder(conn, user, item.assigned_employee_id, `${called(item)} was taken back. You no longer have it.`);
};

/** The holder says: yes, I have it. */
const confirmReceipt = async (conn, user, id) => {
  const item = await lockItem(conn, id);
  if (!user.employee_id || item.assigned_employee_id !== user.employee_id || !WITH_PERSON.includes(item.status)) throw forbidden('This asset is not assigned to you');
  if (item.confirmed_at) return;
  await setItem(conn, id, { confirmed_at: utcNow() });
  if (item.is_kit) await conn.query('UPDATE items SET confirmed_at = ? WHERE kit_parent_id = ? AND assigned_employee_id = ?', [utcNow(), id, user.employee_id]);
  await addMovement(conn, user, item, { from: item.location || 'Stock', to: item.assignedTo, employee: item.assignedTo, status: 'CONFIRMED' });
};

/** Sell, scrap or write off as lost. The asset leaves the active register, and what was open about it is closed. */
const dispose = async (conn, user, id, body = {}, { exceptTicket = '' } = {}) => {
  const item = await lockItem(conn, id, user), mode = ['SCRAPPED', 'LOST'].includes(body.mode) ? body.mode : 'SOLD';
  if (GONE.includes(item.status)) throw bad(`This asset is already ${SAYS[item.status]}`);
  if (item.status === 'PURCHASED') throw bad('This asset has not arrived yet. Cancel the order instead.');
  if (item.is_kit && (await conn.query('SELECT 1 FROM items WHERE kit_parent_id = ? LIMIT 1', [id])).length) throw bad('Take the items out of this kit first');
  const patch = { status: mode, kit_parent_id: null, ...CLEAR_ASSIGNMENT };
  if (mode === 'SOLD') {
    Object.assign(patch, { salePrice: amount(body.salePrice, 'Sale price') || 0, buyerName: text(body.buyerName, 255), buyerContact: text(body.buyerContact, 255) });
    if (!patch.buyerName) throw bad('Buyer name is required');
  }
  patch.saleDate = dayOr(body.saleDate, orgToday());
  await setItem(conn, id, patch);
  const said = `Asset ${SAYS[mode]}`;
  for (const t of await conn.query("SELECT * FROM maintenance_logs WHERE itemId = ? AND status IN ('OPEN', 'PENDING') AND id <> ? FOR UPDATE", [id, exceptTicket])) {
    const now = { ...t, status: mode === 'SCRAPPED' ? 'SCRAPPED' : 'CLOSED', resolution: said };
    await conn.query('UPDATE maintenance_logs SET status = ?, resolved_at = ?, resolution = ? WHERE id = ?', [now.status, utcNow(), said, t.id]);
    if (t.request_id) await require('./requests').ticketClosed(conn, user, now);
  }
  await conn.query("UPDATE gate_passes SET status = 'CLOSED' WHERE itemId = ? AND status = 'OPEN'", [id]);
  await addMovement(conn, user, item, { from: where(item), to: mode === 'SOLD' ? patch.buyerName : mode === 'LOST' ? 'Lost' : 'Scrap', employee: item.assignedTo, status: mode, note: body.note });
  await tellHolder(conn, user, item.assigned_employee_id, `${called(item)} was marked as ${SAYS[mode]}. It is no longer on your list.`);
};
/** Undo a sale or write-off made by mistake, or put back what was found again. */
const restore = async (conn, user, id, body = {}) => {
  const item = await lockItem(conn, id, user);
  if (!GONE.includes(item.status)) throw bad('This asset is still in the register');
  const place = text(body.location, 255) || item.location;
  await setItem(conn, id, { status: 'AVAILABLE', location: place, ...CLEAR_SALE });
  await addMovement(conn, user, item, { from: item.status === 'LOST' ? 'Lost' : item.buyerName || 'Scrap', to: place || 'Stock', status: item.status === 'LOST' ? 'FOUND' : 'RESTORED', note: body.note });
};

// ------------------------------------------------------------------ maintenance
const TICKET_STATUS = ['OPEN', 'PENDING', 'FIXED', 'CLOSED', 'SCRAPPED'];
const BEING_REPAIRED = ['OPEN', 'PENDING'];
/** While this ticket is open nobody can use the asset. */
const keepsAway = (log) => !!log && BEING_REPAIRED.includes(log.status) && !log.still_used;
const otherTicket = async (conn, itemId, exceptId) => (await conn.query(
  "SELECT id FROM maintenance_logs WHERE itemId = ? AND status IN ('OPEN', 'PENDING') AND COALESCE(still_used, 0) = 0 AND id <> ? LIMIT 1", [itemId, exceptId || ''])).length > 0;

/** Back from repair: to the person who had it, or into stock. */
const bringBack = async (conn, user, item, log, { to = null, status, note }) => {
  let holder = null;
  if (log.holder_name && to !== 'STOCK' && (to === 'HOLDER' || settings.get().repair_to_holder !== false)) {
    const e = log.holder_employee_id ? (await conn.query('SELECT name, is_active FROM employees WHERE id = ?', [log.holder_employee_id]))[0] : { name: log.holder_name, is_active: 1 };
    if (e?.is_active) holder = { ...log, holder_name: e.name };
  }
  if (!holder) {
    await setItem(conn, item.id, { status: 'AVAILABLE', ...CLEAR_ASSIGNMENT });
    return addMovement(conn, user, item, { from: 'Maintenance', to: item.location || 'Stock', status, note });
  }
  await setItem(conn, item.id, {
    status: 'ASSIGNED', assignedTo: holder.holder_name, assigned_employee_id: holder.holder_employee_id, department: holder.holder_department ?? item.department, assignmentDate: holder.holder_since || orgToday(), confirmed_at: null
  });
  await addMovement(conn, user, item, { from: 'Maintenance', to: holder.holder_name, employee: holder.holder_name, department: holder.holder_department, status, note });
  await tellHolder(conn, user, holder.holder_employee_id, `${called(item)} is back from maintenance and yours again.${note ? ` ${note}` : ''}`);
};

/** Keep the asset in step with a ticket that was opened, changed or removed. */
const applyTicket = async (conn, user, now, before, { to = null } = {}) => {
  const log = now || before, item = (await conn.query('SELECT * FROM items WHERE id = ? FOR UPDATE', [log.itemId]))[0];
  if (!item) return;
  if (now?.status === 'SCRAPPED') {
    if (!GONE.includes(item.status)) await dispose(conn, user, item.id, { mode: 'SCRAPPED', note: now.resolution || now.issueType }, { exceptTicket: now.id });
    return;
  }
  if (GONE.includes(item.status)) return;
  if (keepsAway(now)) {
    if (item.status === 'FAULTY') {
      // A second fault on the same asset: remember who it goes back to on both tickets.
      const first = !now.holder_name && (await conn.query("SELECT holder_name, holder_employee_id, holder_department, holder_since FROM maintenance_logs WHERE itemId = ? AND id <> ? AND status IN ('OPEN', 'PENDING') AND holder_name IS NOT NULL LIMIT 1", [item.id, now.id]))[0];
      if (first) await keepHolder(conn, now.id, first);
      return;
    }
    if (item.assignedTo) await keepHolder(conn, now.id, { holder_name: item.assignedTo, holder_employee_id: item.assigned_employee_id, holder_department: item.department, holder_since: item.assignmentDate });
    await setItem(conn, item.id, { status: 'FAULTY', ...CLEAR_ASSIGNMENT });
    await addMovement(conn, user, item, { from: where(item), to: now.vendor || 'Maintenance', employee: item.assignedTo, status: 'FAULTY', note: now.issueType });
  } else if (item.status === 'FAULTY' && (before ? keepsAway(before) : !BEING_REPAIRED.includes(now.status)) && !(await otherTicket(conn, item.id, log.id))) {
    const status = !now ? 'TICKET-REMOVED' : now.status === 'FIXED' ? 'REPAIRED' : now.status === 'CLOSED' ? 'CHECKED' : 'STATUS-CHANGE';
    await bringBack(conn, user, item, log, { to, status, note: now?.resolution || log.issueType });
  }
};
const keepHolder = (conn, ticketId, h) => conn.query('UPDATE maintenance_logs SET holder_name = ?, holder_employee_id = ?, holder_department = ?, holder_since = ? WHERE id = ?',
  [h.holder_name, h.holder_employee_id, h.holder_department, h.holder_since, ticketId]);

/** Open a ticket from another action (a damaged return, a report from staff, a service). */
const openTicket = (conn, user, data) => require('../routes/crud').createRecord(conn, { user, internal: true }, 'maintenance_logs', data);
const TICKET_OWN = ['holder_name', 'holder_employee_id', 'holder_department', 'holder_since', 'reported_by', 'request_id', 'resolved_at'];
const checkTicket = (req, data) => {
  if (!req.internal) for (const k of TICKET_OWN) delete data[k];
  if ('status' in data && !TICKET_STATUS.includes(data.status)) throw bad(`Status must be one of ${TICKET_STATUS.join(', ')}`);
  if ('cost' in data) data.cost = amount(data.cost, 'Cost');
  if (!can(req.user, 'inv.costs')) delete data.cost;
};
const maintenanceHooks = {
  async beforeCreate(conn, req, data) {
    if (!data.itemId) throw bad('Choose the asset');
    const item = await lockItem(conn, data.itemId, req.user);
    if (item.is_kit) throw bad('Choose the item in the kit that needs work, not the kit itself');
    if (item.status === 'PURCHASED' || GONE.includes(item.status)) throw bad(`This asset is ${SAYS[item.status]}`);
    data.status ||= 'OPEN';
    checkTicket(req, data);
    data.startDate ||= orgToday();
    data.issueType ||= (await conn.query("SELECT value FROM lookup_options WHERE category = 'ISSUE_TYPE' AND active = 1 ORDER BY sort_order LIMIT 1"))[0]?.value || 'Fault';
    data.reported_by = req.user.id;
    if (!BEING_REPAIRED.includes(data.status)) data.resolved_at = utcNow();
  },
  async afterCreate(conn, req, row) { await applyTicket(conn, req.user, row, null, { to: req.body?.return_to }); },
  async beforeUpdate(conn, req, data, cur) {
    checkTicket(req, data);
    await lockItem(conn, cur.itemId, req.user).catch((e) => { if (e.status !== 404) throw e; });     // the asset may be gone
    if ('itemId' in data && data.itemId !== cur.itemId) throw bad('The asset of a maintenance ticket cannot be changed');
    if (cur.status === 'SCRAPPED' && data.status && data.status !== 'SCRAPPED') throw bad('The asset was scrapped with this ticket. Put it back into the register first, then open a new ticket.');
    if (data.status && data.status !== cur.status) data.resolved_at = BEING_REPAIRED.includes(data.status) ? null : utcNow();
  },
  async afterUpdate(conn, req, row, cur) {
    await applyTicket(conn, req.user, row, cur, { to: req.body?.return_to });
    if (row.request_id && BEING_REPAIRED.includes(cur.status) && !BEING_REPAIRED.includes(row.status)) await require('./requests').ticketClosed(conn, req.user, row);
  },
  // Removing the last open ticket must not leave the asset out of order for good.
  async afterDelete(conn, req, cur) { await applyTicket(conn, req.user, null, cur); }
};

/** The regular service was done: note it, and set the next date. */
const serviced = async (conn, user, id, body = {}) => {
  const item = await lockItem(conn, id, user), day = dayOr(body.date, orgToday());
  if (GONE.includes(item.status)) throw bad(`This asset is ${SAYS[item.status]}`);
  await openTicket(conn, user, { itemId: id, issueType: 'Service', status: 'FIXED', description: text(body.note, 2000) || 'Regular service', cost: body.cost, vendor: text(body.vendor, 255), startDate: day });
  await setItem(conn, id, { next_maintenance: 'next' in body ? dayOr(body.next, null) : item.service_months ? addMonths(day, item.service_months) : null });
};

// ------------------------------------------------------------------ gate passes
const gatePassHooks = {
  deny: ['returned_at'],
  async beforeCreate(conn, req, data) {
    if (!['OUT', 'IN'].includes(data.type)) throw bad('Gate pass type must be OUT or IN');
    if (!data.itemId) throw bad('Choose the asset');
    const item = await lockItem(conn, data.itemId, req.user);
    if (GONE.includes(item.status) || item.status === 'PURCHASED') throw bad(`This asset is ${SAYS[item.status]}`);
    if (!text(data.personName, 100)) throw bad('Person name is required');
    data.date = dayOr(data.date, orgToday());
    if (data.expectedReturn && data.expectedReturn < data.date) throw bad('The asset cannot be due back before it leaves');
    if (data.type === 'OUT') {
      const open = await conn.query("SELECT id FROM gate_passes WHERE itemId = ? AND type = 'OUT' AND status = 'OPEN' LIMIT 1", [item.id]);
      if (open.length) throw conflict(`This asset already has an open gate pass (${open[0].id})`);
    }
    data.itemName = item.name;
    data.status = data.type === 'IN' ? 'CLOSED' : 'OPEN';
    data.logged_by = req.user.id;
  },
  async afterCreate(conn, req, row) {
    const item = await lockItem(conn, row.itemId), out = row.type === 'OUT';
    await addMovement(conn, req.user, item, { from: out ? where(item) : row.personName, to: out ? row.personName : where(item), employee: row.personName, status: out ? 'GATE-OUT' : 'GATE-IN', note: row.reason });
    // An item coming back in closes its open outward pass.
    if (!out) await conn.query("UPDATE gate_passes SET status = 'CLOSED', returned_at = ? WHERE itemId = ? AND type = 'OUT' AND status = 'OPEN'", [utcNow(), row.itemId]);
  },
  async beforeUpdate(conn, req, data, cur) {
    for (const k of ['type', 'itemId', 'itemName', 'logged_by']) delete data[k];
    await lockItem(conn, cur.itemId, req.user).catch((e) => { if (e.status !== 404) throw e; });
    if ('status' in data && !['OPEN', 'CLOSED'].includes(data.status)) throw bad('Status must be OPEN or CLOSED');
    if (data.status === 'OPEN' && cur.status === 'CLOSED') throw bad('A closed gate pass cannot be opened again. Write a new one.');
    const due = 'expectedReturn' in data ? data.expectedReturn : cur.expectedReturn;
    if (due && String(due).slice(0, 10) < String(data.date || cur.date || '').slice(0, 10)) throw bad('The asset cannot be due back before it leaves');
  },
  async afterUpdate(conn, req, row, cur) { if (row.status === 'CLOSED' && cur.status !== 'CLOSED') await markReturned(conn, req.user, row); },
  async beforeDelete(conn, req, cur) { await lockItem(conn, cur.itemId, req.user).catch((e) => { if (e.status !== 404) throw e; }); }
};
const markReturned = async (conn, user, pass) => {
  await conn.query("UPDATE gate_passes SET status = 'CLOSED', returned_at = ? WHERE id = ?", [utcNow(), pass.id]);
  const item = (await conn.query('SELECT * FROM items WHERE id = ?', [pass.itemId]))[0];
  if (item && pass.type === 'OUT') await addMovement(conn, user, item, { from: pass.personName, to: where(item), employee: pass.personName, status: 'GATE-IN', note: `Gate pass ${pass.id} closed` });
};
const closeGatePass = async (conn, user, id) => {
  const pass = (await conn.query('SELECT * FROM gate_passes WHERE id = ? FOR UPDATE', [id]))[0];
  if (!pass) throw notFound('Gate pass not found');
  await lockItem(conn, pass.itemId, user).catch((e) => { if (e.status !== 404) throw e; });
  if (pass.status !== 'CLOSED') await markReturned(conn, user, pass);
};

module.exports = {
  ITEM_IMG_DIR, GONE, IN_STOCK, WITH_PERSON, valueToday, docDir, where, shapeBudgets, budgetPeriod, addMovement, openTicket, itemHooks, maintenanceHooks, gatePassHooks,
  receive, assign, giveBack, confirmReceipt, dispose, restore, serviced, closeGatePass
};
