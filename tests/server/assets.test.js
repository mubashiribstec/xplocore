// The life of an asset, staff requests, stock checks, budgets and licences since 3.0.
import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import { HAS_DB, api, ids, boot, shutdown, mkUser, require } from './helpers.js';

const d = HAS_DB ? describe : describe.skip;
let query, time, today;
const send = async (method, url, who, body, status) => {
  const r = await api(method, url, who).send(body);
  if (status) expect(r.status, `${method} ${url}: ${JSON.stringify(r.body)}`).toBe(status);
  return r.body;
};
const get = async (url, who = 'admin') => { const r = await api('get', url, who); expect(r.status, `${url}: ${JSON.stringify(r.body)}`).toBe(200); return r.body; };
const one = async (sql, p) => (await query(sql, p))[0];
const set = (patch) => send('post', '/settings', 'admin', patch, 200);
const mk = async (extra = {}, who = 'admin') => (await send('post', '/items', who, { name: 'Laptop', category: 'Computers', status: 'AVAILABLE', ...extra }, 201)).id;
const item = (id) => one('SELECT * FROM items WHERE id = ?', [id]);
const act = (id, name, body = {}, status = 200, who = 'admin') => send('post', `/items/${id}/${name}`, who, body, status);
const moves = async (id) => (await query('SELECT status FROM movements WHERE item_id = ? ORDER BY id', [id])).map(r => r.status);
const lastAlert = async (who) => (await one('SELECT message, type, link FROM notifications WHERE recipient_id = ? ORDER BY id DESC LIMIT 1', [ids[who]])) || null;
const ticket = (body, status = 201, who = 'admin') => send('post', '/maintenance_logs', who, { issueType: 'Hardware Failure', ...body }, status);
const fix = (id, body, status = 200) => send('put', `/maintenance_logs/${id}`, 'admin', body, status);

beforeAll(async () => {
  if (!HAS_DB) return;
  ({ query } = await boot());
  time = require('../../server/time');
  today = time.orgToday();
  for (const name of ['IT', 'Sales']) await send('post', '/departments', 'admin', { name }, 201);
  await send('post', '/roles', 'admin', { id: 'STORE', label: 'Store', permissions: 'inv.view,inv.manage,inv.move,inv.maintenance,inv.requests,inv.stockcheck,inv.dispose', scope: 'SELF' }, 201);
  await send('post', '/roles', 'admin', { id: 'DESK', label: 'Desk', permissions: 'inv.view,inv.requests,inv.stockcheck', scope: 'SELF', asset_scope: 'DEPARTMENT' }, 201);
  await mkUser('store', { username: 'store', full_name: 'Stefan Store', role: 'STORE', department: 'IT' });
  await mkUser('desk', { username: 'desk', full_name: 'Dana Desk', role: 'DESK', department: 'Sales' });
  await mkUser('sara', { username: 'sara', full_name: 'Sara Staff', role: 'STAFF', department: 'IT' });
  await mkUser('omar', { username: 'omar', full_name: 'Omar Sales', role: 'STAFF', department: 'Sales' });
}, 60000);
afterAll(shutdown);

d('from order to person and back', () => {
  it('goods are received with their own serial numbers, never one that exists', async () => {
    const a = await mk({ serial: 'DUP-1' }), b = await mk({ status: 'PURCHASED', serial: '' });
    await act(b, 'assign', { employee_id: ids.saraEmp }, 400);
    await act(b, 'dispose', { mode: 'SCRAPPED' }, 400);
    await act(b, 'receive', { serial: 'DUP-1' }, 409);
    expect((await item(b)).status).toBe('PURCHASED');
    await act(b, 'receive', { serial: 'DUP-2', location: 'Store room', warranty: '2030-01-01' });
    expect(await item(b)).toMatchObject({ status: 'AVAILABLE', serial: 'DUP-2', location: 'Store room', warranty: '2030-01-01' });
    expect((await item(a)).serial).toBe('DUP-1');
  });
  it('an asset can go straight from one person to the next, and both hear about it', async () => {
    const a = await mk();
    await act(a, 'assign', { employee_id: ids.saraEmp });
    expect(await lastAlert('sara')).toMatchObject({ type: 'ASSET', link: 'my-assets' });
    await act(a, 'assign', { employee_id: ids.saraEmp }, 400);
    await act(a, 'assign', { employee_id: ids.omarEmp, note: 'new project' });
    expect(await item(a)).toMatchObject({ assignedTo: 'Omar Sales', department: 'Sales', assigned_employee_id: ids.omarEmp });
    expect((await lastAlert('sara')).message).toContain('no longer yours');
    expect((await lastAlert('omar')).message).toContain('handed to you');
    expect(await moves(a)).toEqual(['ADDED', 'ASSIGNED', 'HANDED-OVER']);
  });
  it('people who left cannot receive anything', async () => {
    const e = await send('post', '/employees', 'admin', { name: 'Gone Guy', department: 'IT', joining_date: '2024-01-01', leaving_date: time.addDays(today, -3) }, 201);
    await query('UPDATE employees SET is_active = 0 WHERE id = ?', [e.id]);
    expect((await act(await mk(), 'assign', { employee_id: e.id }, 400)).error).toContain('no longer works here');
  });
  it('a damaged return opens a maintenance ticket by itself', async () => {
    const a = await mk();
    await act(a, 'assign', { employee_id: ids.saraEmp });
    await act(a, 'return', { status: 'FAULTY', note: 'screen is cracked', location: 'Repair shelf' });
    expect(await item(a)).toMatchObject({ status: 'FAULTY', assignedTo: null, location: 'Repair shelf' });
    const t = await one('SELECT * FROM maintenance_logs WHERE itemId = ?', [a]);
    expect(t).toMatchObject({ status: 'OPEN', description: 'screen is cracked', holder_name: null });
    await fix(t.id, { status: 'FIXED' });
    expect((await item(a)).status).toBe('AVAILABLE');
  });
  it('staff confirm what they received, when the settings ask for it', async () => {
    await set({ confirm_receipt: true });
    const a = await mk();
    await act(a, 'assign', { employee_id: ids.saraEmp });
    expect((await lastAlert('sara')).message).toContain('confirm');
    await send('post', `/my/assets/${a}/confirm`, 'omar', {}, 403);
    await send('post', `/my/assets/${a}/confirm`, 'sara', {}, 200);
    expect((await get('/my/assets', 'sara')).assets.find(x => x.id === a).confirmed_at).toMatch(/Z$/);
    await act(a, 'assign', { employee_id: ids.omarEmp });
    expect((await item(a)).confirmed_at).toBeNull();
    await set({ confirm_receipt: false });
  });
  it('whoever had an asset hears that it was sold or written off', async () => {
    const a = await mk();
    await act(a, 'assign', { employee_id: ids.saraEmp });
    await act(a, 'dispose', { mode: 'SCRAPPED' });
    expect((await lastAlert('sara')).message).toBe(`Laptop (${a}) was marked as scrapped. It is no longer on your list.`);
  });
  it('sold and lost assets close what was open about them, and can come back', async () => {
    const a = await mk();
    const t = await ticket({ itemId: a, still_used: true }), g = await send('post', '/gate_passes', 'admin', { type: 'OUT', itemId: a, personName: 'Courier' }, 201);
    await act(a, 'dispose', { mode: 'LOST', note: 'taxi' });
    expect(await item(a)).toMatchObject({ status: 'LOST', saleDate: today });
    expect(await one('SELECT status, resolution FROM maintenance_logs WHERE id = ?', [t.id])).toEqual({ status: 'CLOSED', resolution: 'Asset lost' });
    expect(await one('SELECT status, returned_at FROM gate_passes WHERE id = ?', [g.id])).toEqual({ status: 'CLOSED', returned_at: null });
    await act(a, 'dispose', { mode: 'SCRAPPED' }, 400);
    await act(a, 'assign', { employee_id: ids.saraEmp }, 400);
    await act(a, 'restore', {});
    expect(await item(a)).toMatchObject({ status: 'AVAILABLE', saleDate: null });
    await act(a, 'dispose', { salePrice: 10, buyerName: 'Bea' });
    await act(a, 'restore', { location: 'Shelf 4' });
    expect(await item(a)).toMatchObject({ status: 'AVAILABLE', buyerName: null, salePrice: null, location: 'Shelf 4' });
    expect((await moves(a)).filter(s => ['LOST', 'FOUND', 'SOLD', 'RESTORED'].includes(s))).toEqual(['LOST', 'FOUND', 'SOLD', 'RESTORED']);
  });
  it('only mistakes are deleted: assets with a holder or a history are not', async () => {
    const a = await mk();
    await act(a, 'assign', { employee_id: ids.saraEmp });
    await send('delete', `/items/${a}`, 'admin', undefined, 409);
    await act(a, 'return');
    const t = await ticket({ itemId: a });
    await fix(t.id, { status: 'FIXED' });
    expect((await send('delete', `/items/${a}`, 'admin', undefined, 409)).error).toContain('1 maintenance ticket');
    await send('delete', `/items/${await mk()}`, 'admin', undefined, 200);
  });
  it('many assets at once: all or nothing', async () => {
    const list = [await mk(), await mk(), await mk()];
    await send('post', '/items/bulk', 'sara', { action: 'assign', ids: list, data: { employee_id: ids.saraEmp } }, 403);
    await send('post', '/items/bulk', 'admin', { action: 'edit', ids: list, data: { location: 'Room 9', department: 'Sales', cost: 1 } }, 200);
    expect(await query('SELECT DISTINCT location, department, cost FROM items WHERE id IN (?, ?, ?)', list)).toEqual([expect.objectContaining({ location: 'Room 9', department: 'Sales' })]);
    expect(Number((await item(list[0])).cost || 0)).toBe(0);                       // prices are not part of the bulk form
    await act(list[2], 'dispose', { mode: 'SCRAPPED' });
    const r = await send('post', '/items/bulk', 'admin', { action: 'assign', ids: list, data: { employee_id: ids.saraEmp } }, 400);
    expect(r.error).toContain(list[2]);
    expect((await item(list[0])).status).toBe('AVAILABLE');
    await send('post', '/items/bulk', 'admin', { action: 'assign', ids: list.slice(0, 2), data: { employee_id: ids.saraEmp } }, 200);
    expect((await item(list[1])).assignedTo).toBe('Sara Staff');
    const orders = (await send('post', '/items/batch', 'admin', { quantity: 2, item: { name: 'Chair', category: 'Furniture', status: 'PURCHASED' } }, 201)).ids;
    await send('post', '/items/bulk', 'admin', { action: 'receive', ids: orders, data: { location: 'Hall', serials: { [orders[0]]: 'CH-1', [orders[1]]: 'CH-1' } } }, 409);
    await send('post', '/items/bulk', 'admin', { action: 'receive', ids: orders, data: { location: 'Hall', serials: { [orders[0]]: 'CH-1', [orders[1]]: 'CH-2' } } }, 200);
    expect((await query('SELECT serial, status, location FROM items WHERE id IN (?, ?) ORDER BY serial', orders)).map(r => [r.serial, r.status, r.location])).toEqual([['CH-1', 'AVAILABLE', 'Hall'], ['CH-2', 'AVAILABLE', 'Hall']]);
  });
});

d('kits', () => {
  it('a kit and what is in it always have the same holder', async () => {
    const kit = await mk({ name: 'Starter kit', category: 'Kit', is_kit: true }), a = await mk({ name: 'Laptop' }), b = await mk({ name: 'Mouse' }), c = await mk({ name: 'Bag' });
    for (const id of [a, b]) await send('put', `/items/${id}`, 'admin', { kit_parent_id: kit }, 200);
    await act(a, 'assign', { employee_id: ids.saraEmp }, 400);                      // the kit is in stock
    await act(kit, 'assign', { employee_id: ids.saraEmp });
    expect((await item(b)).assignedTo).toBe('Sara Staff');
    await send('put', `/items/${c}`, 'admin', { kit_parent_id: kit }, 200);         // added later: goes where the kit is
    expect(await item(c)).toMatchObject({ status: 'ASSIGNED', assigned_employee_id: ids.saraEmp });
    const other = await mk({ name: 'Omars phone' });
    await act(other, 'assign', { employee_id: ids.omarEmp });
    expect((await send('put', `/items/${other}`, 'admin', { kit_parent_id: kit }, 400)).error).toContain('Omar Sales has');
    await act(kit, 'assign', { employee_id: ids.omarEmp });                         // handed over as a whole
    expect((await item(a)).assignedTo).toBe('Omar Sales');
    await ticket({ itemId: kit }, 400);
    await act(kit, 'return', { status: 'FAULTY' }, 400);
    await act(kit, 'return', { location: 'Shelf' });
    expect((await query('SELECT DISTINCT status, assignedTo, location FROM items WHERE kit_parent_id = ?', [kit])).map(r => ({ ...r }))).toEqual([{ status: 'AVAILABLE', assignedTo: null, location: 'Shelf' }]);
    await act(kit, 'dispose', { mode: 'SCRAPPED' }, 400);
  });
});

d('maintenance', () => {
  it('after the repair the asset goes back to the person who had it', async () => {
    const a = await mk();
    await act(a, 'assign', { employee_id: ids.saraEmp, assignmentDate: '2026-01-05' });
    const t = await ticket({ itemId: a, vendor: 'Fix Ltd', due_on: '2026-02-01' });
    expect(await item(a)).toMatchObject({ status: 'FAULTY', assignedTo: null });
    expect(await one('SELECT holder_name, holder_employee_id, vendor FROM maintenance_logs WHERE id = ?', [t.id])).toEqual({ holder_name: 'Sara Staff', holder_employee_id: ids.saraEmp, vendor: 'Fix Ltd' });
    await fix(t.id, { status: 'FIXED', resolution: 'New battery' });
    expect(await item(a)).toMatchObject({ status: 'ASSIGNED', assignedTo: 'Sara Staff', assignmentDate: '2026-01-05', department: 'IT' });
    expect((await lastAlert('sara')).message).toContain('back from maintenance');
    const again = await ticket({ itemId: a });
    await fix(again.id, { status: 'FIXED', return_to: 'STOCK' });
    expect(await item(a)).toMatchObject({ status: 'AVAILABLE', assignedTo: null });
  });
  it('it goes to stock when the settings say so', async () => {
    await set({ repair_to_holder: false });
    const a = await mk();
    await act(a, 'assign', { employee_id: ids.saraEmp });
    const t = await ticket({ itemId: a });
    await fix(t.id, { status: 'CLOSED' });
    expect((await item(a)).status).toBe('AVAILABLE');
    await set({ repair_to_holder: true });
  });
  it('an asset can stay in use while a ticket is open', async () => {
    const a = await mk();
    await act(a, 'assign', { employee_id: ids.saraEmp });
    const t = await ticket({ itemId: a, still_used: true });
    expect(await item(a)).toMatchObject({ status: 'ASSIGNED', assignedTo: 'Sara Staff' });
    await fix(t.id, { still_used: false });
    expect((await item(a)).status).toBe('FAULTY');
    await fix(t.id, { still_used: true });
    expect(await item(a)).toMatchObject({ status: 'ASSIGNED', assignedTo: 'Sara Staff' });
    await fix(t.id, { status: 'FIXED' });
    expect((await item(a)).assignedTo).toBe('Sara Staff');
  });
  it('two faults: back only when both are done, and still to the right person', async () => {
    const a = await mk();
    await act(a, 'assign', { employee_id: ids.saraEmp });
    const x = await ticket({ itemId: a }), y = await ticket({ itemId: a });
    await fix(x.id, { status: 'FIXED' });
    expect((await item(a)).status).toBe('FAULTY');
    await fix(y.id, { status: 'FIXED' });
    expect((await item(a)).assignedTo).toBe('Sara Staff');
  });
  it('what cannot be repaired is scrapped with its tickets', async () => {
    const a = await mk(), x = await ticket({ itemId: a }), y = await ticket({ itemId: a });
    await fix(x.id, { status: 'SCRAPPED', resolution: 'Board is dead' });
    expect((await item(a)).status).toBe('SCRAPPED');
    expect((await one('SELECT status FROM maintenance_logs WHERE id = ?', [y.id])).status).toBe('SCRAPPED');
    await fix(x.id, { status: 'OPEN' }, 400);
    await ticket({ itemId: a }, 400);
  });
  it('regular services are planned ahead', async () => {
    const a = await mk({ service_months: 6, purchaseDate: '2026-08-31' });
    expect((await item(a)).next_maintenance).toBe('2027-02-28');
    await send('post', `/items/${a}/serviced`, 'admin', { date: '2027-02-20', vendor: 'Cool Air', cost: 40 }, 200);
    expect((await item(a)).next_maintenance).toBe('2027-08-20');
    expect(await one('SELECT issueType, status, vendor FROM maintenance_logs WHERE itemId = ?', [a])).toEqual({ issueType: 'Service', status: 'FIXED', vendor: 'Cool Air' });
  });
});

d('gate passes', () => {
  it('a closed pass stays closed, and dates must make sense', async () => {
    const a = await mk();
    await send('post', '/gate_passes', 'admin', { type: 'OUT', itemId: a, personName: 'Ali', date: '2026-05-10', expectedReturn: '2026-05-01' }, 400);
    const g = await send('post', '/gate_passes', 'admin', { type: 'OUT', itemId: a, personName: 'Ali', date: '2026-05-10' }, 201);
    await send('post', `/gate_passes/${g.id}/close`, 'admin', {}, 200);
    await send('put', `/gate_passes/${g.id}`, 'admin', { status: 'OPEN' }, 400);
    await send('post', '/gate_passes', 'admin', { type: 'OUT', itemId: await mk({ status: 'PURCHASED' }), personName: 'Ali' }, 400);
  });
});

d('money', () => {
  it('monthly and yearly budgets start again from zero', async () => {
    const mkBudget = (extra) => send('post', '/budgets', 'admin', { person_name: 'B', total_limit: 100, category: 'Petty Cash Fund', ...extra }, 201).then(r => r.id);
    const month = await mkBudget({ frequency: 'MONTHLY' }), year = await mkBudget({ frequency: 'ANNUAL' }), once = await mkBudget({ frequency: 'ONE-TIME' });
    const lastMonth = time.addDays(`${today.slice(0, 7)}-01`, -1), old = `${Number(today.slice(0, 4)) - 2}-06-01`;
    for (const b of [month, year, once]) for (const day of [old, lastMonth, today]) await mk({ budget_id: b, cost: 30, purchaseDate: day });
    const spent = Object.fromEntries((await get('/budgets')).map(b => [b.id, [b.spent_amount, b.spent_total]]));
    expect(spent[month]).toEqual([30, 90]);
    expect(spent[year]).toEqual([lastMonth.slice(0, 4) === today.slice(0, 4) ? 60 : 30, 90]);
    expect(spent[once]).toEqual([90, 90]);
    expect((await send('post', '/items', 'admin', { name: 'x', cost: 80, budget_id: month, purchaseDate: today, status: 'PURCHASED' }, 201)).warning).toContain('over its limit');
    await set({ budget_over: 'BLOCK' });
    await send('post', '/items', 'admin', { name: 'y', cost: 1, budget_id: month, purchaseDate: today, status: 'PURCHASED' }, 409);
    await set({ budget_over: 'WARN' });
  });
  it('the budget year can start in any month', async () => {
    const { budgetPeriod } = require('../../server/services/inventory');
    await set({ budget_year_start: '7' });
    expect([budgetPeriod('ANNUAL', '2026-06-30'), budgetPeriod('ANNUAL', '2026-07-01')]).toEqual([{ from: '2025-07-01', to: '2026-06-30' }, { from: '2026-07-01', to: '2027-06-30' }]);
    await set({ budget_year_start: '1' });
    expect(budgetPeriod('ANNUAL', '2026-06-30')).toEqual({ from: '2026-01-01', to: '2026-12-31' });
  });
  it('new assets lose value at the rate of their category, else the usual one', async () => {
    await set({ default_depreciation: 10 });
    const cat = await one("SELECT id FROM lookup_options WHERE category = 'ASSET_CATEGORY' AND value = 'Furniture'");
    await send('put', `/lookup_options/${cat.id}`, 'admin', { depreciation: 25 }, 200);
    expect(Number((await item(await mk())).depreciation_rate_yearly)).toBe(10);
    expect(Number((await item(await mk({ category: 'Furniture' }))).depreciation_rate_yearly)).toBe(25);
    expect(Number((await item(await mk({ depreciation_rate_yearly: 0 }))).depreciation_rate_yearly)).toBe(0);
    await set({ default_depreciation: 0 });
  });
  it('low stock is a number per category, also when nothing is left', async () => {
    await send('post', '/lookup_options', 'admin', { category: 'ASSET_CATEGORY', label: 'Projectors', min_stock: 1 }, 201);
    const low = async () => (await get('/home')).inventory.low_stock.find(c => c.category === 'Projectors');
    expect(await low()).toEqual({ category: 'Projectors', label: 'Projectors', available: 0, threshold: 1 });
    await mk({ category: 'Projectors' }); await mk({ category: 'Projectors' });
    expect(await low()).toBeUndefined();
  });
});

d('requests from staff', () => {
  const ask = (who, body, status = 201) => send('post', '/requests', who, body, status).then(r => r.id);
  const state = (id) => one('SELECT status, result_id, decision_note FROM requests WHERE id = ?', [id]);
  const decide = (id, body, status = 200, who = 'store') => send('post', `/requests/${id}/decision`, who, body, status);
  it('something is asked for, and handed out from the request', async () => {
    await ask('sara', { kind: 'ITEM' }, 400);
    const id = await ask('sara', { kind: 'ITEM', category: 'Peripherals', details: 'A second screen', urgency: 'HIGH' });
    expect(await lastAlert('store')).toMatchObject({ type: 'REQUEST', link: `requests/${id}` });
    expect((await get('/home', 'store')).approvals.requests.map(r => r.id)).toContain(id);
    expect((await get('/home', 'sara')).me.asked.map(r => r.id)).toContain(id);
    await send('get', '/requests', 'sara', undefined, 403);
    await decide(id, { action: 'reject' }, 400);
    const a = await mk({ name: 'Screen', category: 'Peripherals' });
    await decide(id, { action: 'assign', item_id: a });
    expect(await item(a)).toMatchObject({ status: 'ASSIGNED', assigned_employee_id: ids.saraEmp });
    expect(await state(id)).toMatchObject({ status: 'DONE', result_id: a });
    expect((await lastAlert('sara')).message).toContain('is done');
    await decide(id, { action: 'accept' }, 409);
  });
  it('a problem becomes a repair, and the person hears when it is done', async () => {
    const a = await mk({ name: 'Notebook' });
    await act(a, 'assign', { employee_id: ids.saraEmp });
    await ask('omar', { kind: 'RETURN', item_id: a }, 400);                       // not theirs
    const id = await ask('sara', { kind: 'PROBLEM', item_id: a, details: 'Battery dies fast' });
    await ask('sara', { kind: 'PROBLEM', item_id: a, details: 'again' }, 409);
    await decide(id, { action: 'repair', still_used: true });
    const { result_id: t } = await state(id);
    expect(await one('SELECT description, request_id FROM maintenance_logs WHERE id = ?', [t])).toEqual({ description: 'Battery dies fast', request_id: id });
    expect((await item(a)).assignedTo).toBe('Sara Staff');
    await send('post', `/requests/${id}/cancel`, 'sara', {}, 409);
    await fix(t, { status: 'FIXED', resolution: 'New battery' });
    expect(await state(id)).toMatchObject({ status: 'DONE', decision_note: 'Repaired: New battery' });
  });
  it('lists can be narrowed to one record or some states', async () => {
    const rows = await get('/requests'), done = rows.filter(r => r.status === 'DONE');
    expect(done.length).toBeGreaterThan(0);
    expect((await get(`/requests?id=${rows[0].id}`)).map(r => r.id)).toEqual([rows[0].id]);
    const closed = await get('/requests?status=DONE,REJECTED');
    expect(closed.map(r => r.id).sort()).toEqual(rows.filter(r => ['DONE', 'REJECTED'].includes(r.status)).map(r => r.id).sort());
    const hidden = await mk({ name: 'Sales laptop', department: 'IT' });
    expect(await get(`/items?id=${hidden}`, 'desk')).toEqual([]);          // the asset scope still applies
  });
  it('giving back and losing an asset', async () => {
    const a = await mk({ name: 'Phone' }), b = await mk({ name: 'Badge' });
    for (const x of [a, b]) await act(x, 'assign', { employee_id: ids.omarEmp });
    await decide(await ask('omar', { kind: 'RETURN', item_id: a }), { action: 'return', location: 'Desk' });
    expect(await item(a)).toMatchObject({ status: 'AVAILABLE', location: 'Desk' });
    await decide(await ask('omar', { kind: 'LOST', item_id: b, details: 'On the train' }), { action: 'lost' });
    expect((await item(b)).status).toBe('LOST');
    const own = await get('/my/assets', 'omar');
    expect(own.assets.some(x => [a, b].includes(x.id))).toBe(false);
    expect(own.requests.map(r => r.status)).toEqual(['DONE', 'DONE']);
  });
  it('each request is seen only by the asset team it concerns', async () => {
    const id = await ask('sara', { kind: 'ITEM', details: 'A chair' }), mine = await ask('omar', { kind: 'ITEM', details: 'A desk' });
    const seen = (await get('/requests', 'desk')).map(r => r.id);
    expect(seen).toContain(mine);
    expect(seen).not.toContain(id);
    await decide(id, { action: 'accept' }, 403, 'desk');
    await decide(mine, { action: 'accept', note: 'Ordered' }, 200, 'desk');
    await decide(mine, { action: 'assign', item_id: 'x' }, 403, 'desk');          // may not hand out assets
    await send('post', `/requests/${id}/cancel`, 'omar', {}, 403);
    await send('post', `/requests/${id}/cancel`, 'sara', {}, 200);
    await set({ module_requests: false });
    await ask('sara', { kind: 'ITEM', details: 'x' }, 403);
    await set({ module_requests: true });
  });
});

d('stock checks', () => {
  it('counts what is there, and corrects the register when asked', async () => {
    const [a, b, c] = [await mk({ name: 'Drill', location: 'Workshop', serial: 'DR-1' }), await mk({ name: 'Saw', location: 'Workshop' }), await mk({ name: 'Lamp', location: 'Office' })];
    const lost = await mk({ name: 'Ladder', location: 'Workshop' });
    await act(lost, 'dispose', { mode: 'LOST' });
    await send('post', '/stock_checks', 'sara', {}, 403);
    await send('post', '/stock_checks', 'store', { location: 'Nowhere' }, 400);
    const { id, lines } = await send('post', '/stock_checks', 'store', { title: 'Yearly count', location: 'Workshop' }, 201);
    expect(lines).toBe(2);
    const scan = (code, status = 200) => send('post', `/stock_checks/${id}/scan`, 'store', { code }, status);
    expect(await scan('DR-1')).toMatchObject({ item_id: a, result: 'FOUND', again: false });
    expect(await scan(`https://assets.example.org/#/items/${a}`)).toMatchObject({ item_id: a, again: true });
    expect(await scan(c)).toMatchObject({ result: 'EXTRA', again: false });
    expect(await scan(lost)).toMatchObject({ result: 'EXTRA', was: 'LOST' });
    await scan('nothing', 404);
    expect((await get('/stock_checks', 'store')).find(x => x.id === id)).toMatchObject({ expected: 2, found: 1, missing: 0, extra: 2 });
    const out = await send('post', `/stock_checks/${id}/close`, 'store', { write_off: true, restore: true, move: true }, 200);
    expect(out).toMatchObject({ missing: 1, lost: 1, found_again: 1, moved: 1 });
    expect([(await item(b)).status, (await item(c)).location, (await item(lost)).status]).toEqual(['LOST', 'Workshop', 'AVAILABLE']);
    await scan(a, 409);
    await send('delete', `/stock_checks/${id}`, 'store', undefined, 409);
    expect((await get(`/stock_checks/${id}/lines`, 'store')).find(l => l.item_id === b)).toMatchObject({ result: 'MISSING', checked_by: 'Stefan Store' });
  });
  it('a note changes neither the result nor who looked', async () => {
    const [a, b, c] = [await mk({ name: 'Till', location: 'Shop' }), await mk({ name: 'Scale', location: 'Shop' }), await mk({ name: 'Stool', location: 'Bar' })];
    const { id } = await send('post', '/stock_checks', 'store', { location: 'Shop' }, 201);
    const line = async (item) => (await get(`/stock_checks/${id}/lines`, 'store')).find(l => l.item_id === item), mark = (item, body, status = 200, who = 'store') => send('put', `/stock_checks/${id}/lines/${item}`, who, body, status);
    expect((await get('/stock_checks', 'store')).find(x => x.id === id).title).toBe(`Stock check ${time.longDate(today)}`);
    await mark(b, { note: 'ask the shop' });
    expect(await line(b)).toMatchObject({ result: null, note: 'ask the shop', checked_by: null });
    for (const code of [a, c]) await send('post', `/stock_checks/${id}/scan`, 'store', { code }, 200);
    await mark(a, { note: 'scratched' }, 200, 'admin'); await mark(c, { note: 'from the bar' });
    expect(await line(a)).toMatchObject({ result: 'FOUND', note: 'scratched', checked_by: 'Stefan Store' });
    expect(await line(c)).toMatchObject({ result: 'EXTRA', note: 'from the bar' });
    await mark(c, { result: null });
    expect(await line(c)).toBeUndefined();
    await mark(a, { result: 'LOST' }, 400);
    await send('post', `/stock_checks/${id}/scan`, 'store', { code: 'https://x.example/#/items/%E0%A4%A' }, 404);
    await send('delete', `/stock_checks/${id}`, 'store', undefined, 200);
  });
  it('one department counts only its own assets', async () => {
    await mk({ name: 'Sales tablet', department: 'Sales' });
    const { id } = await send('post', '/stock_checks', 'desk', { title: 'Sales' }, 201);
    const rows = await get(`/stock_checks/${id}/lines`, 'desk');
    expect(rows.length).toBeGreaterThan(0);
    expect(Number((await one('SELECT COUNT(*) AS n FROM stock_check_lines l JOIN items i ON i.id = l.item_id WHERE l.check_id = ? AND i.department <> ?', [id, 'Sales'])).n)).toBe(0);
    await send('post', `/stock_checks/${id}/close`, 'desk', { write_off: true }, 403);
    await send('put', `/stock_checks/${id}/lines/${rows[0].item_id}`, 'desk', { result: 'MISSING', note: 'not on the shelf' }, 200);
    await send('delete', `/stock_checks/${id}`, 'desk', undefined, 200);
  });
});

d('licences, files and one asset in detail', () => {
  it('seats have names, and the number in use counts itself', async () => {
    const { id } = await send('post', '/licenses', 'admin', { softwareName: 'Office', seatsTotal: 2, seatsUsed: 1 }, 201);
    const seat = (body, status = 201) => send('post', `/licenses/${id}/seats`, 'admin', body, status);
    await seat({ employee_id: ids.saraEmp }); await seat({ employee_id: ids.saraEmp }, 409); await seat({ person_name: 'Reception PC' }); await seat({ employee_id: ids.omarEmp }, 409);
    await send('put', `/licenses/${id}`, 'admin', { seatsUsed: 0, notes: 'x' }, 200);
    expect((await get('/licenses')).find(l => l.id === id)).toMatchObject({ seatsUsed: 2, seats_named: 2, seats_left: 0 });
    const seats = await get(`/licenses/${id}/seats`);
    await send('delete', `/license-seats/${seats[0].id}`, 'admin', undefined, 200);
    expect((await get('/licenses')).find(l => l.id === id).seatsUsed).toBe(1);
    await send('get', `/licenses/${id}/seats`, 'sara', undefined, 403);
  });
  it('whoever keeps the licences sees names, not staff records', async () => {
    await send('post', '/roles', 'admin', { id: 'LIC', label: 'Licences', permissions: 'sys.licenses', scope: 'SELF' }, 201);
    await mkUser('lic', { username: 'lic', full_name: 'Lina Licence', role: 'LIC', department: 'IT' });
    const people = await get('/people', 'lic');
    expect(people.some(p => p.name === 'Omar Sales')).toBe(true);
    expect(Object.keys(people[0]).some(k => /salary|bank|iban|cnic|phone|address/i.test(k))).toBe(false);
    await send('get', '/people', 'sara', undefined, 403);
  });
  it('invoices and warranty cards are kept with the asset', async () => {
    const id = await mk({ name: 'Beamer', department: 'IT' }), pdf = Buffer.from('%PDF-1.4 test');
    const up = (who, buf, type) => api('post', `/items/${id}/documents`, who).field('title', 'Invoice').attach('file', buf, { filename: 'Rechnung für علی.pdf', contentType: type });
    expect((await up('sara', pdf, 'application/pdf')).status).toBe(403);
    expect((await up('admin', Buffer.from('<script>'), 'application/pdf')).status).toBe(400);
    expect((await up('admin', pdf, 'application/pdf')).status).toBe(201);
    const { files, item: shown } = await get(`/items/${id}/about`);
    expect([shown.id, files.length, files[0].title]).toEqual([id, 1, 'Invoice']);
    expect((await api('get', `/item-documents/${files[0].id}`, 'desk')).status).toBe(403);       // another department
    const file = await api('get', `/item-documents/${files[0].id}`, 'admin');
    expect([file.headers['content-type'], file.body.toString()]).toEqual(['application/pdf', '%PDF-1.4 test']);
    expect(files[0].original_filename).toBe('Rechnung für علی.pdf');
    expect(file.headers['content-disposition']).toContain(`filename*=UTF-8''${encodeURIComponent('Rechnung für علی.pdf')}`);
    await send('delete', `/item-documents/${files[0].id}`, 'admin', undefined, 200);
    expect((await get(`/items/${id}/about`)).files).toEqual([]);
  });
  it('the browser may keep a picture until it is replaced', async () => {
    const id = await mk(), png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const { image } = (await api('post', `/items/${id}/image`, 'admin').attach('file', png, { filename: 'x.png', contentType: 'image/png' })).body;
    const cache = async (v) => (await api('get', `/items/${id}/image?v=${v}`, 'admin')).headers['cache-control'];
    expect([await cache(image), await cache('older.png')]).toEqual(['private, max-age=604800, immutable', 'private, no-cache']);
  });
  it('staff may open only what they have themselves', async () => {
    const a = await mk({ cost: 999 });
    await send('get', `/items/${a}/about`, 'sara', undefined, 403);
    await act(a, 'assign', { employee_id: ids.saraEmp });
    const mine = await get(`/items/${a}/about`, 'sara');
    expect(mine.item.id).toBe(a);
    expect(mine.item).not.toHaveProperty('cost');
    expect(mine.tickets).toEqual([]);
  });
  it('the asset reports run', async () => {
    for (const id of ['assets', 'holders', 'repairs', 'disposed', 'asset_dates', 'movements']) {
      const r = await get(`/reports/${id}?from=2026-01-01&to=2026-12-31&department=IT`);
      expect(r.columns.length, id).toBeGreaterThan(4);
    }
    expect((await get('/reports/holders?from=2026-01-01&to=2026-12-31')).rows.some(r => r.assignedTo === 'Sara Staff')).toBe(true);
  });
  it('old low-stock numbers move to the category', async () => {
    const a = await mk({ category: 'Networking' });
    await query('UPDATE items SET low_stock_threshold = 4 WHERE id = ?', [a]);
    const { withTx } = require('../../server/db');
    await withTx(conn => require('../../server/migrations/006_version_3').backfill(conn));
    expect(Number((await one("SELECT min_stock FROM lookup_options WHERE category = 'ASSET_CATEGORY' AND value = 'Networking'")).min_stock)).toBe(4);
    expect(Number((await item(a)).low_stock_threshold)).toBe(0);
  });
  it('a factory reset leaves nothing behind', async () => {
    await send('post', '/admin/factory-reset', 'admin', { password: 'Password#1', confirm: 'RESET' }, 200);
    for (const t of ['items', 'requests', 'stock_checks', 'stock_check_lines', 'item_documents', 'license_seats', 'salary_rates', 'reminders']) expect(Number((await one(`SELECT COUNT(*) AS n FROM \`${t}\``)).n), t).toBe(0);
  });
});
