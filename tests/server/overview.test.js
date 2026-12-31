// The two overviews and the System health page: right numbers, only for the right people.
import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import { HAS_DB, boot, shutdown, api, mkUser, ids, require } from './helpers.js';

const { orgToday, addMonths, addDays } = require('../../server/time');
const d = HAS_DB ? describe : describe.skip;
let query, today;
const send = async (method, url, who, body, status) => {
  const r = await api(method, url, who).send(body);
  expect(r.status, `${method} ${url} as ${who}: ${JSON.stringify(r.body)}`).toBe(status);
  return r.body;
};
const get = (url, who, status = 200) => send('get', url, who, undefined, status);
const asset = async (body) => (await send('post', '/items', 'admin', { category: 'Computers', status: 'AVAILABLE', ...body }, 201)).id;
const month = (n) => addMonths(`${today.slice(0, 7)}-01`, -n);

beforeAll(async () => {
  if (!HAS_DB) return;
  ({ query } = await boot());
  today = orgToday();
  for (const name of ['IT', 'Store']) await send('post', '/departments', 'admin', { name }, 201);
  await send('post', '/roles', 'admin', { id: 'KEEPER', label: 'Keeper', permissions: 'inv.view', scope: 'SELF', asset_scope: 'DEPARTMENT' }, 201);
  await send('post', '/roles', 'admin', { id: 'LEADS', label: 'Leads', permissions: 'hr.view', scope: 'DEPARTMENT' }, 201);
  await mkUser('hr', { username: 'hira', full_name: 'Hira Office', role: 'HR', department: 'IT' });
  await mkUser('lead', { username: 'lena', full_name: 'Lena Lead', role: 'LEADS', department: 'Store' });
  await mkUser('keeper', { username: 'kim', full_name: 'Kim Keeper', role: 'KEEPER', department: 'Store' });
  await mkUser('sara', { username: 'sara', full_name: 'Sara Staff', role: 'STAFF', department: 'IT' });
}, 120000);
afterAll(shutdown);

d('asset overview', () => {
  beforeAll(async () => {
    await asset({ name: 'New laptop', department: 'IT', purchaseDate: month(0), cost: 1000, depreciation_rate_yearly: 0 });
    await asset({ name: 'Old laptop', department: 'Store', purchaseDate: addMonths(today, -24), cost: 2000, depreciation_rate_yearly: 25, status: 'FAULTY' });
    await asset({ name: 'Chair', department: 'Store', category: 'Furniture', purchaseDate: month(3), cost: 300, depreciation_rate_yearly: 0 });
    await asset({ name: 'Radio', department: '', category: 'Peripherals', purchaseDate: null });
    await asset({ name: 'Coming', department: 'IT', status: 'PURCHASED', purchaseDate: month(0), cost: 500, depreciation_rate_yearly: 0 });
    const sold = await asset({ name: 'Sold desk', category: 'Furniture', purchaseDate: month(3), cost: 700 });
    await send('post', `/items/${sold}/dispose`, 'admin', { mode: 'SOLD', salePrice: 50, saleDate: today, buyerName: 'Buyer', buyerContact: '0300 1' }, 200);
    const chair = (await query("SELECT id FROM items WHERE name = 'Chair'"))[0].id;
    await send('post', `/items/${chair}/assign`, 'admin', { employee_id: ids.saraEmp }, 200);
  });
  it('counts what there is by state, category, place and age', async () => {
    const o = await get('/overview/assets', 'admin');
    expect(o.total).toBe(5);
    expect(o.states).toEqual({ stock: 2, people: 1, broken: 1, order: 1 });
    expect(o.categories.find(c => c.id === 'Computers')).toEqual({ id: 'Computers', stock: 1, people: 0, broken: 1, order: 1, n: 3 });
    expect(o.categories.find(c => c.id === 'Furniture')).toMatchObject({ people: 1, n: 1 });
    expect(o.departments.reduce((a, x) => a + x.n, 0)).toBe(5);
    expect(o.ages.find(a => a.years === 2).n).toBe(1);
    expect(o.ages.find(a => a.years === null).n).toBe(1);
    expect(o.ages.reduce((a, x) => a + x.n, 0)).toBe(4);            // the order is not here yet, so it has no age
  });
  it('shows twelve months, with what was bought and sold again', async () => {
    const { bought } = await get('/overview/assets', 'admin');
    expect(bought.map(m => m.month)).toEqual(Array.from({ length: 12 }, (_, i) => month(11 - i).slice(0, 7)));
    expect(bought[11]).toEqual({ month: today.slice(0, 7), n: 2, cost: 1500 });
    expect(bought[8]).toEqual({ month: month(3).slice(0, 7), n: 2, cost: 1000 });
    expect(bought[5].n).toBe(0);
  });
  it('agrees with the asset report about the value today', async () => {
    const o = await get('/overview/assets', 'admin');
    const recent = await get(`/reports/assets?from=${addDays(addMonths(today, -12), 1)}&to=${today}`, 'admin'), old = await get(`/reports/assets?from=${addMonths(today, -30)}&to=${addMonths(today, -20)}`, 'admin');
    expect(o.value.cost).toBe(3800);
    expect(o.value.today).toBe(Math.round(recent.totals.book_value + old.totals.book_value));
    expect(o.value.today).toBe(1000 + 1000 + 300 + 500);
  });
  it('keeps to the assets a person may see, and hides prices without the permission', async () => {
    const o = await get('/overview/assets', 'keeper');
    expect(o.value).toBe(null);
    expect(o.bought.some(m => 'cost' in m)).toBe(false);
    expect(o.states).toEqual({ stock: 0, people: 0, broken: 1, order: 0 });            // the chair is with somebody of another department
    expect(o.departments).toEqual([{ name: 'Store', n: 1 }]);
    await get('/overview/assets', 'sara', 403);
    await get('/overview/assets', undefined, 401);
  });
  it('is gone when assets are switched off', async () => {
    await send('post', '/settings', 'admin', { module_assets: false }, 200);
    await get('/overview/assets', 'admin', 403);
    await send('post', '/settings', 'admin', { module_assets: true }, 200);
  });
});

d('staff overview', () => {
  beforeAll(async () => {
    const add = (body) => send('post', '/employees', 'admin', { department: 'Store', ...body }, 201);
    await query('UPDATE employees SET joining_date = ? WHERE user_id IS NOT NULL', [addMonths(today, -30)]);
    await add({ name: 'Fresh Face', joining_date: month(0) });
    const gone = await add({ name: 'Gone Guy', joining_date: addMonths(today, -20) }), unknown = await add({ name: 'Lost Track', joining_date: addMonths(today, -20) });
    await query('UPDATE employees SET is_active = 0, leaving_date = ? WHERE id = ?', [addDays(month(1), 9), gone.id]);
    await query('UPDATE employees SET is_active = 0, leaving_date = NULL WHERE id = ?', [unknown.id]);
    await query("INSERT INTO attendance (id, employee_id, username, date, check_in, status) VALUES ('ov1', ?, 'Sara Staff', ?, ?, 'LATE'), ('ov2', ?, 'x', ?, NULL, 'ABSENT')", [ids.saraEmp, today, `${today} 10:00:00`, gone.id, today]);
    await query("INSERT INTO leave_requests (id, employee_id, username, start_date, end_date, leave_type, status, days) VALUES ('ov1', ?, 'Sara Staff', ?, ?, 'SICK', 'APPROVED', 2.5), ('ov2', ?, 'Sara Staff', ?, ?, 'SICK', 'PENDING', 4)", [ids.saraEmp, month(1), month(1), ids.saraEmp, month(1), month(1)]);
    await query("INSERT INTO salary_history (id, employee_id, employee_name, amount_paid, month, month_year, payment_date) VALUES ('ov1', ?, 'Sara Staff', 700, ?, 'x', ?)", [ids.saraEmp, month(1).slice(0, 7), today]);
  });
  it('follows who came and who left', async () => {
    const o = await get('/overview/staff', 'admin'), at = (n) => o.months[11 - n], before = o.months[0].n;
    expect(o.months).toHaveLength(12);
    expect(at(0)).toMatchObject({ month: today.slice(0, 7), joined: 1, left: 0 });
    expect(at(1)).toMatchObject({ joined: 0, left: 1 });
    expect(at(2).n).toBe(before);
    expect(at(1).n).toBe(before - 1);
    expect(at(0).n).toBe(before);                                    // one left, one came
    expect(o.total).toBe(o.months[11].n);
    expect(o.departments.reduce((a, x) => a + x.n, 0)).toBe(o.total);
    expect(o.service.reduce((a, x) => a + x.n, 0)).toBe(o.total);
  });
  it('shows attendance, approved leave and pay', async () => {
    const o = await get('/overview/staff', 'admin');
    expect(o.days).toHaveLength(30);
    expect(o.days[29]).toEqual({ date: today, n: 1, late: 1 });
    expect(o.leave).toEqual([{ type: 'SICK', n: 2.5 }]);
    expect(o.pay[10]).toEqual({ month: month(1).slice(0, 7), n: 1, cost: 700 });
  });
  it('keeps to the own department and to what the role may see', async () => {
    const o = await get('/overview/staff', 'lead');
    expect(o.departments).toEqual([{ name: 'Store', n: o.total }]);
    expect([o.days, o.leave, o.pay]).toEqual([null, null, null]);
    await get('/overview/staff', 'sara', 403);
    await get('/overview/staff', 'keeper', 403);
  });
});

d('system health', () => {
  it('names what needs attention, without giving away a secret', async () => {
    const h = await get('/system-info', 'admin'), state = Object.fromEntries(h.checks.map(c => [c.id, c.state]));
    expect(state).toMatchObject({ database: 'ok', secrets: 'problem', email: 'advice', signIn: 'advice', timeZone: 'advice' });
    expect(h.stored.find(s => s.label === 'Assets').n).toBeGreaterThan(4);
    const { JWT_SECRET, LICENSE_SECRET, DB } = require('../../server/config');
    for (const secret of [JWT_SECRET, LICENSE_SECRET, DB.password]) expect(JSON.stringify(h)).not.toContain(secret);
    await get('/system-info', 'hr', 403);
  });
  it('remembers that a message could not be sent', async () => {
    await send('post', '/settings', 'admin', { smtp_host: '127.0.0.1', smtp_port: 1, smtp_from: 'a@example.com' }, 200);
    await send('post', '/smtp/test', 'admin', { to: 'b@example.com' }, 400);
    expect((await get('/system-info', 'admin')).checks.find(c => c.id === 'email')).toMatchObject({ state: 'problem', to: ['settings', 'email'] });
    await send('post', '/settings', 'admin', { smtp_host: '' }, 200);
  });
});
