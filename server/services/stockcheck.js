'use strict';
const { nextId } = require('../ids');
const { bad, forbidden, notFound, conflict } = require('../http');
const { can, LABELS } = require('../authz/permissions');
const { itemScope, assertItemInScope } = require('../authz/scope');
const { utcNow, orgToday, longDate } = require('../time');
const inv = require('./inventory');

/**
 * Stock check: a list of what should be there, ticked off while walking around.
 * One line per asset; `result` is empty until somebody looked:
 * FOUND, MISSING, or EXTRA (found here although it was not on the list).
 */
const RESULTS = ['FOUND', 'MISSING'];
const text = (v, max) => String(v ?? '').trim().slice(0, max) || null;
const lineId = (check, item) => `${check}:${item}`.slice(0, 110);

const checkScope = (user) => {
  if (user.isAdmin || user.assetScope === 'ALL') return null;
  const deps = user.assetScope === 'DEPARTMENT' ? user.departments || [] : [];
  return { sql: `(started_by = ?${deps.length ? ` OR department IN (${deps.map(() => '?').join(',')})` : ''})`, params: [user.id, ...deps] };
};
const lock = async (conn, user, id, { open = true } = {}) => {
  const c = (await conn.query('SELECT * FROM stock_checks WHERE id = ? FOR UPDATE', [id]))[0];
  if (!c) throw notFound('Stock check not found');
  if (checkScope(user) && c.started_by !== user.id && !(user.assetScope === 'DEPARTMENT' && (user.departments || []).includes(c.department))) throw forbidden('This stock check belongs to another department');
  if (open && c.status !== 'OPEN') throw conflict('This stock check is already finished');
  return c;
};

const start = async (conn, user, body) => {
  const department = text(body.department, 100), location = text(body.location, 255), category = text(body.category, 100);
  const s = itemScope(user), where = ["COALESCE(is_kit, 0) = 0 AND status NOT IN ('SOLD', 'SCRAPPED', 'LOST', 'PURCHASED')"], params = [];
  for (const [k, v] of [['department', department], ['location', location], ['category', category]]) if (v) { where.push(`\`${k}\` = ?`); params.push(v); }
  if (s) { where.push(s.sql); params.push(...s.params); }
  const items = await conn.query(`SELECT id, name, serial, assignedTo, department, location FROM items WHERE ${where.join(' AND ')} ORDER BY id`, params);
  if (!items.length) throw bad('No assets match this choice');
  const id = await nextId(conn, 'stock_checks');
  await conn.query("INSERT INTO stock_checks (id, title, department, location, category, status, started_by, started_at, note) VALUES (?, ?, ?, ?, ?, 'OPEN', ?, ?, ?)",
    [id, text(body.title, 150) || `Stock check ${longDate(orgToday())}`, department, location, category, user.id, utcNow(), text(body.note, 2000)]);
  await conn.batch('INSERT INTO stock_check_lines (id, check_id, item_id, item_name, serial, expected) VALUES (?, ?, ?, ?, ?, ?)',
    Array.from(items, i => [lineId(id, i.id), id, i.id, i.name, i.serial, text(inv.where(i), 255)]));
  return { id, lines: items.length };
};

/** The tag, the serial number, or the web address printed on a label. */
const findItem = async (conn, code) => {
  const c = String(code || '').trim().slice(0, 1000), part = c.match(/\/items\/([^/?#\s]+)/)?.[1];
  if (!c) throw bad('Scan or type an asset tag or serial number');
  let tag = part;
  try { tag = part && decodeURIComponent(part); } catch { /* not one of our labels: look for it as it is */ }
  const rows = await conn.query('SELECT * FROM items WHERE id = ? OR serial = ? ORDER BY id = ? DESC LIMIT 2', [tag || c, c, c]);
  if (!rows.length) throw notFound(`No asset with the tag or serial number "${c.slice(0, 60)}"`);
  return rows[0];
};
const scan = async (conn, user, id, body) => {
  const check = await lock(conn, user, id), item = await findItem(conn, body.code), key = lineId(id, item.id);
  const line = (await conn.query('SELECT * FROM stock_check_lines WHERE id = ?', [key]))[0], again = ['FOUND', 'EXTRA'].includes(line?.result);
  if (item.is_kit) throw bad('This is the tag of a kit. Scan the items in it.');
  if (!line) {
    if (!inv.GONE.includes(item.status)) assertItemInScope(user, item);
    await conn.query("INSERT INTO stock_check_lines (id, check_id, item_id, item_name, serial, expected, result, checked_by, checked_at) VALUES (?, ?, ?, ?, ?, ?, 'EXTRA', ?, ?)",
      [key, check.id, item.id, item.name, item.serial, text(inv.GONE.includes(item.status) ? item.status : inv.where(item), 255), user.id, utcNow()]);
  } else if (!again) await conn.query("UPDATE stock_check_lines SET result = 'FOUND', checked_by = ?, checked_at = ? WHERE id = ?", [user.id, utcNow(), key]);
  return { item_id: item.id, item_name: item.name, result: line?.result === 'EXTRA' || !line ? 'EXTRA' : 'FOUND', again, was: item.status };
};
const mark = async (conn, user, id, itemId, body) => {
  await lock(conn, user, id);
  const line = (await conn.query('SELECT * FROM stock_check_lines WHERE id = ?', [lineId(id, itemId)]))[0];
  if (!line) throw notFound('This asset is not on the list');
  const result = 'result' in body ? body.result || null : line.result, note = 'note' in body ? text(body.note, 255) : line.note;
  if (line.result === 'EXTRA') {
    if (result === 'EXTRA') return conn.query('UPDATE stock_check_lines SET note = ? WHERE id = ?', [note, line.id]);
    return conn.query('DELETE FROM stock_check_lines WHERE id = ?', [line.id]);        // scanned by mistake
  }
  if (result && !RESULTS.includes(result)) throw bad('Choose found or missing');
  if (result === line.result) return conn.query('UPDATE stock_check_lines SET note = ? WHERE id = ?', [note, line.id]);      // who looked stays as it is
  await conn.query('UPDATE stock_check_lines SET result = ?, note = ?, checked_by = ?, checked_at = ? WHERE id = ?', [result, note, result ? user.id : null, result ? utcNow() : null, line.id]);
};

/** Finish: what nobody found is missing. On request the register is corrected as well. */
const close = async (conn, user, id, body = {}) => {
  const check = await lock(conn, user, id), now = utcNow(), done = { missing: 0, lost: 0, found_again: 0, moved: 0 };
  if ((body.write_off || body.restore) && !can(user, 'inv.dispose')) throw forbidden(`Writing off assets needs the "${LABELS['inv.dispose']}" permission`);
  if (body.move && !can(user, 'inv.manage')) throw forbidden(`Changing the location needs the "${LABELS['inv.manage']}" permission`);
  await conn.query("UPDATE stock_check_lines SET result = 'MISSING', checked_by = ?, checked_at = ? WHERE check_id = ? AND result IS NULL", [user.id, now, id]);
  const lines = await conn.query("SELECT l.item_id, l.result, i.status, i.location FROM stock_check_lines l JOIN items i ON i.id = l.item_id WHERE l.check_id = ? AND l.result IN ('MISSING', 'EXTRA') ORDER BY l.item_id", [id]);
  for (const l of lines) {
    if (l.result === 'MISSING') {
      done.missing++;
      if (body.write_off && !inv.GONE.includes(l.status)) { await inv.dispose(conn, user, l.item_id, { mode: 'LOST', note: `Missing at ${check.title}` }); done.lost++; }
    } else if (inv.GONE.includes(l.status)) {
      if (body.restore) { await inv.restore(conn, user, l.item_id, { location: check.location, note: `Found at ${check.title}` }); done.found_again++; }
    } else if (body.move && check.location && l.location !== check.location) {
      await conn.query('UPDATE items SET location = ? WHERE id = ?', [check.location, l.item_id]);
      await inv.addMovement(conn, user, (await conn.query('SELECT * FROM items WHERE id = ?', [l.item_id]))[0], { from: l.location || 'Stock', to: check.location, status: 'MOVED', note: check.title });
      done.moved++;
    }
  }
  await conn.query("UPDATE stock_checks SET status = 'CLOSED', closed_by = ?, closed_at = ?, note = COALESCE(?, note) WHERE id = ?", [user.id, now, text(body.note, 2000), id]);
  return done;
};
/** Started by mistake. A finished check stays as proof. */
const remove = async (conn, user, id) => {
  await lock(conn, user, id);
  await conn.query('DELETE FROM stock_check_lines WHERE check_id = ?', [id]);
  await conn.query('DELETE FROM stock_checks WHERE id = ?', [id]);
};

module.exports = { start, scan, mark, close, remove, checkScope, findItem };
