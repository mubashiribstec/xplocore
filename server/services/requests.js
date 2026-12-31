'use strict';
const settings = require('../settings');
const { nextId } = require('../ids');
const { bad, forbidden, notFound, conflict } = require('../http');
const { can } = require('../authz/permissions');
const { isOn } = require('../authz/features');
const { utcNow } = require('../time');
const { resolvePerson } = require('./people');
const { notify, notifyAll, holders } = require('./notify');
const inv = require('./inventory');

/**
 * What staff ask the asset team: something they need, a problem, or an asset
 * they give back or cannot find. Handling a request runs the normal asset
 * actions, so the register is always right without typing anything twice.
 *
 *   PENDING -> ACCEPTED (being worked on) -> DONE;  or REJECTED / CANCELLED
 */
const KINDS = { ITEM: 'asks for', PROBLEM: 'reports a problem with', RETURN: 'wants to give back', LOST: 'cannot find' };
const OPEN = ['PENDING', 'ACCEPTED'];
const text = (v, max) => String(v ?? '').trim().slice(0, max) || null;

/** WHERE fragment: the requests an asset manager may see, by the assets their role may see. */
const requestScope = (user) => {
  if (user.isAdmin || user.assetScope === 'ALL') return null;
  const deps = user.assetScope === 'DEPARTMENT' ? user.departments || [] : [];
  return { sql: `(user_id = ?${deps.length ? ` OR department IN (${deps.map(() => '?').join(',')})` : ''})`, params: [user.id, ...deps] };
};
const inScope = (user, r) => user.isAdmin || user.assetScope === 'ALL' || r.user_id === user.id || (user.assetScope === 'DEPARTMENT' && (user.departments || []).includes(r.department));
const about = (r) => r.item_name || r.category || 'something';

const create = async (conn, user, body) => {
  const kind = String(body.kind || '');
  if (!Object.hasOwn(KINDS, kind)) throw bad('Choose what this is about');
  const person = await resolvePerson(conn, { user_id: user.id }), details = text(body.details, 2000), urgent = body.urgency === 'HIGH';
  let item = null;
  if (body.item_id) {
    item = (await conn.query('SELECT * FROM items WHERE id = ?', [body.item_id]))[0];
    if (!item || (kind !== 'PROBLEM' && item.assigned_employee_id !== person.employee_id)) throw bad('Choose one of your own assets');
    // Something in the building that is broken may be reported by anyone who can read its tag.
    if (inv.GONE.includes(item.status) || item.status === 'PURCHASED') throw bad('This asset is no longer in use');
    if ((await conn.query("SELECT 1 FROM requests WHERE item_id = ? AND kind = ? AND status IN ('PENDING', 'ACCEPTED') LIMIT 1", [item.id, kind])).length) throw conflict('This was already reported and is being worked on');
  } else if (['RETURN', 'LOST'].includes(kind)) throw bad('Choose one of your own assets');
  if (kind === 'ITEM' && !text(body.category, 100) && !details) throw bad('Write what you need');
  if (kind === 'PROBLEM' && !details) throw bad('Write what is wrong');
  const row = {
    id: await nextId(conn, 'requests'), user_id: user.id, employee_id: person.employee_id, person_name: person.name, department: person.department, kind,
    category: kind === 'ITEM' ? text(body.category, 100) : item?.category || null, item_id: item?.id || null, item_name: item?.name || (kind === 'PROBLEM' ? text(body.item_name, 255) : null),
    details, urgency: urgent ? 'HIGH' : 'NORMAL', status: 'PENDING', created_at: utcNow()
  };
  await conn.query(`INSERT INTO requests (${Object.keys(row).join(', ')}) VALUES (${Object.keys(row).map(() => '?').join(', ')})`, Object.values(row));
  const team = (await holders(conn, 'inv.requests')).filter(u => u.id !== user.id && inScope(u, row)), staff = team.filter(u => !u.isAdmin);
  await notifyAll(conn, (staff.length ? staff : team).map(u => u.id), {
    sender: person.name, type: 'REQUEST', event: 'request', link: `requests/${row.id}`,
    message: `${person.name} ${KINDS[kind]} ${about(row)}${urgent ? ' (urgent)' : ''}.${details ? `\n${details.slice(0, 300)}` : ''}`
  });
  return row;
};

const lock = async (conn, id) => {
  const r = (await conn.query('SELECT * FROM requests WHERE id = ? FOR UPDATE', [id]))[0];
  if (!r) throw notFound('Request not found');
  return r;
};
const finish = async (conn, user, r, { status, note = null, result = r.result_id }) => {
  await conn.query('UPDATE requests SET status = ?, decision_note = ?, result_id = ?, decided_by = ?, decided_at = ? WHERE id = ?', [status, text(note, 255) ?? r.decision_note, result, user.id, utcNow(), r.id]);
  const said = { ACCEPTED: 'was accepted and is being worked on', REJECTED: 'was declined', DONE: 'is done' }[status];
  if (said && r.user_id !== user.id) {
    await notify(conn, r.user_id, { sender: user.full_name, type: 'REQUEST', event: 'request', link: 'my-assets', message: `Your request about ${about(r)} ${said}.${text(note, 255) ? `\n${text(note, 255)}` : ''}` });
  }
};

/** What an asset manager can do with a request. Each needs the permission of the action it runs. */
const ACTIONS = {
  async reject(conn, user, r, b) {
    if (!text(b.note, 255)) throw bad('Write why, so the person knows');
    await finish(conn, user, r, { status: 'REJECTED', note: b.note });
  },
  async accept(conn, user, r, b) { await finish(conn, user, r, { status: 'ACCEPTED', note: b.note }); },
  async done(conn, user, r, b) { await finish(conn, user, r, { status: 'DONE', note: b.note }); },
  /** Hand something out of the stock to the person who asked. */
  async assign(conn, user, r, b) {
    if (!can(user, 'inv.move')) throw forbidden('Handing out assets needs the "Assign and take back" permission');
    if (!r.employee_id) throw bad('This person has no staff record, so nothing can be assigned to them');
    if (!b.item_id) throw bad('Choose the asset to hand out');
    await inv.assign(conn, user, b.item_id, { employee_id: r.employee_id, note: text(b.note, 255) || `Request ${r.id}` });
    await finish(conn, user, r, { status: 'DONE', note: b.note, result: b.item_id });
  },
  /** Open a maintenance ticket; the request is done when the ticket is closed. */
  async repair(conn, user, r, b) {
    if (!can(user, 'inv.maintenance')) throw forbidden('Opening a ticket needs the "Maintenance" permission');
    if (!isOn('maintenance')) throw bad('Maintenance is switched off in Settings');
    const itemId = r.item_id || b.item_id;
    if (!itemId) throw bad('Choose the asset that needs a repair');
    const t = await inv.openTicket(conn, user, { itemId, issueType: text(b.issueType, 100), description: r.details, still_used: !!b.still_used, vendor: text(b.vendor, 255), due_on: b.due_on || null, request_id: r.id });
    await finish(conn, user, r, { status: 'ACCEPTED', note: b.note, result: t.id });
  },
  async return(conn, user, r, b) {
    if (!can(user, 'inv.move')) throw forbidden('Taking back assets needs the "Assign and take back" permission');
    if (!r.item_id) throw bad('This request is not about an asset in the register');
    await inv.giveBack(conn, user, r.item_id, { status: b.status, location: b.location, note: text(b.note, 255) || r.details });
    await finish(conn, user, r, { status: 'DONE', note: b.note });
  },
  async lost(conn, user, r, b) {
    if (!can(user, 'inv.dispose')) throw forbidden('Writing off assets needs the "Sell and scrap" permission');
    if (!r.item_id) throw bad('This request is not about an asset in the register');
    await inv.dispose(conn, user, r.item_id, { mode: 'LOST', note: text(b.note, 255) || r.details });
    await finish(conn, user, r, { status: 'DONE', note: b.note });
  }
};
const decide = async (conn, user, id, body) => {
  const r = await lock(conn, id);
  if (!inScope(user, r)) throw forbidden('This request belongs to another department');
  if (!Object.hasOwn(ACTIONS, body.action)) throw bad('Unknown action');
  if (!OPEN.includes(r.status)) throw conflict('This request was already closed');
  if (r.status === 'ACCEPTED' && body.action === 'accept') throw conflict('This request was already accepted');
  await ACTIONS[body.action](conn, user, r, body);
};
/** The person changed their mind, before anybody started with it. */
const cancel = async (conn, user, id) => {
  const r = await lock(conn, id);
  if (r.user_id !== user.id) throw forbidden('You can only withdraw your own requests');
  if (r.status !== 'PENDING') throw conflict('Somebody is already working on this. Please talk to them.');
  await conn.query("UPDATE requests SET status = 'CANCELLED', decided_by = ?, decided_at = ? WHERE id = ?", [user.id, utcNow(), id]);
};
/** Called by the maintenance rules when the ticket of a request is finished. */
const ticketClosed = async (conn, user, ticket) => {
  const r = (await conn.query("SELECT * FROM requests WHERE id = ? AND status = 'ACCEPTED' FOR UPDATE", [ticket.request_id]))[0];
  if (!r) return;
  const said = { FIXED: 'Repaired', CLOSED: 'Closed without a repair', SCRAPPED: 'Could not be repaired' }[ticket.status];
  await finish(conn, user, r, { status: 'DONE', note: [said, text(ticket.resolution, 200)].filter(Boolean).join(': ') });
};

module.exports = { create, decide, cancel, ticketClosed, requestScope, needsConfirm: () => !!settings.get().confirm_receipt };
