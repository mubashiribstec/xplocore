// End-to-end API tests against a real MariaDB (set TEST_DB_* or use the defaults).
// Each block is a regression test for a finding from the audit.
import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import request from 'supertest';
import { createRequire } from 'node:module';

// The suite needs a throw-away MariaDB database. It runs only when TEST_DB_HOST
// is set (CI sets it; locally: TEST_DB_HOST=127.0.0.1 TEST_DB_PORT=3306 npm test).
// WARNING: every table in TEST_DB_NAME is dropped first.
const HAS_DB = !!process.env.TEST_DB_HOST;
const describeDb = HAS_DB ? describe : describe.skip;

process.env.NODE_ENV = 'test';
process.env.DB_HOST = process.env.TEST_DB_HOST || '127.0.0.1';
process.env.DB_PORT = process.env.TEST_DB_PORT || '3306';
process.env.DB_NAME = process.env.TEST_DB_NAME || 'smartstock_test';
process.env.DB_USER = process.env.TEST_DB_USER || 'inventory_user';
process.env.DB_PASSWORD = process.env.TEST_DB_PASSWORD || 'inventory_password';
process.env.UPLOAD_DIR = process.env.TEST_UPLOAD_DIR || '/tmp/smartstock-test-uploads';

const require = createRequire(import.meta.url);
const { pool, query } = require('../../server/db');
const { init } = require('../../server/index');
const { buildApp } = require('../../server/app');
const settings = require('../../server/settings');
const { generateLicense } = require('../../server/license');
const { orgToday, addDays, dayOfWeek } = require('../../server/time');

let app;
const tok = {};
const ids = {};
const api = (method, url, who) => {
  const r = request(app)[method](`/api${url}`);
  return who ? r.set('Authorization', `Bearer ${tok[who]}`) : r;
};
const login = async (name, username, password) => {
  const r = await api('post', '/login').send({ username, password, token: true });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  tok[name] = r.body.token;
  return r.body;
};
// The first Monday of next March: always in the future and clear of New Year and test holidays.
const nextMonday = () => { let d = `${Number(orgToday().slice(0, 4)) + 1}-03-01`; while (dayOfWeek(d) !== 1) d = addDays(d, 1); return d; };

beforeAll(async () => {
  if (!HAS_DB) return;
  const tables = await query("SELECT TABLE_NAME AS t FROM information_schema.tables WHERE table_schema = DATABASE()");
  for (const { t } of tables) await query(`DROP TABLE \`${t}\``);
  await init();
  app = buildApp();
}, 120000);

afterAll(async () => { await pool.end().catch(() => {}); });

describeDb('public surface', () => {
  it('health reports ready', async () => {
    const r = await request(app).get('/health');
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ status: 'ok', db: true });
  });
  it('S1: settings cannot be changed without a login', async () => {
    const r = await api('post', '/settings').send({ public_url: 'https://evil.example', smtp_host: 'evil' });
    expect(r.status).toBe(401);
    expect(settings.get().public_url).toBeNull();
  });
  it('S7: public settings expose branding only', async () => {
    const r = await api('get', '/settings');
    expect(r.status).toBe(200);
    for (const k of ['license_key', 'smtp_host', 'smtp_user', 'system_id', 'public_url']) expect(r.body).not.toHaveProperty(k);
    expect(r.body.software_name).toBeTruthy();
    expect(r.body.license_valid).toBe(false);
  });
  it('S7: /init-db is gone', async () => {
    expect((await api('post', '/init-db')).status).toBe(401);
  });
  it('unknown login gives the same error as a wrong password', async () => {
    const a = await api('post', '/login').send({ username: 'nobody', password: 'x' });
    const b = await api('post', '/login').send({ username: 'admin', password: 'wrong' });
    expect([a.status, b.status]).toEqual([401, 401]);
    expect(a.body.error).toBe(b.body.error);
  });
});

describeDb('first run: forced password change and licence', () => {
  it('login never returns hashes or tokens', async () => {
    const body = await login('admin', 'admin', 'admin');
    expect(body.user.force_password_change).toBe(true);
    for (const k of ['password', 'password_reset_hash', 'token_version']) expect(body.user).not.toHaveProperty(k);
  });
  it('S7: forced password change is enforced by the server', async () => {
    const r = await api('get', '/employees', 'admin');
    expect(r.status).toBe(403);
    expect(r.body.code).toBe('PASSWORD_CHANGE_REQUIRED');
  });
  it('rejects weak passwords and accepts a strong one', async () => {
    const weak = await api('post', '/users/change-password', 'admin').send({ currentPassword: 'admin', newPassword: 'short' });
    expect(weak.status).toBe(400);
    const other = (await api('post', '/login').send({ username: 'admin', password: 'admin', token: true })).body.token;
    const ok = await api('post', '/users/change-password', 'admin').send({ currentPassword: 'admin', newPassword: 'Correct#12345' });
    expect(ok.status).toBe(200);
    expect((await api('get', '/me', 'admin')).status).toBe(200);          // this device stays signed in, every other one does not
    expect((await api('get', '/me').set('Authorization', `Bearer ${other}`)).status).toBe(401);
  });
  it('everything is locked until the licence is activated', async () => {
    const r = await api('get', '/items', 'admin');
    expect(r.status).toBe(403);
    expect(r.body.code).toBe('LICENSE_REQUIRED');
    const bad = await api('post', '/license/activate', 'admin').send({ license_key: 'abc.def' });
    expect(bad.status).toBe(400);
    const key = generateLicense(settings.get().system_id, '2099-12-31');
    const ok = await api('post', '/license/activate', 'admin').send({ license_key: key });
    expect(ok.status).toBe(200);
    expect((await api('get', '/items', 'admin')).status).toBe(200);
  });
  it('settings are validated', async () => {
    expect((await api('post', '/settings', 'admin').send({ timezone: 'Mars/Phobos' })).status).toBe(400);
    expect((await api('post', '/settings', 'admin').send({ primary_color: 'javascript' })).status).toBe(400);
    const ok = await api('post', '/settings', 'admin').send({ timezone: 'Asia/Karachi', min_checkout_hours: 0, software_name: 'Test Co' });
    expect(ok.status).toBe(200);
    expect(settings.get().timezone_confirmed).toBe(true);
  });
});

describeDb('users, roles and scope', () => {
  it('creates departments, a custom role and accounts', async () => {
    for (const name of ['IT', 'Sales']) {
      const r = await api('post', '/departments', 'admin').send({ name });
      expect(r.status).toBe(201);
      ids[`dep${name}`] = r.body.id;
    }
    const role = await api('post', '/roles', 'admin').send({ id: 'AUDITOR', label: 'Auditor', permissions: 'inv.view,inv.manage', scope: 'SELF', color: 'teal' });
    expect(role.status).toBe(201);
    const mk = async (key, body) => {
      const r = await api('post', '/users', 'admin').send({ password: 'Password#1', force_password_change: false, ...body });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      ids[key] = r.body.id; ids[`${key}Emp`] = r.body.employee_id;
      await login(key, body.username, 'Password#1');
    };
    await mk('hr', { username: 'hira', full_name: 'Hira HR', role: 'HR', department: 'IT' });
    await mk('mgr', { username: 'mona', full_name: 'Mona Manager', role: 'MANAGER', department: 'IT' });
    await mk('sara', { username: 'sara', full_name: 'Sara Staff', role: 'STAFF', department: 'IT', joining_date: '2024-01-15', base_salary: 80000 });
    await mk('bob', { username: 'bob', full_name: 'Bob Sales', role: 'STAFF', department: 'Sales', joining_date: '2024-01-15', base_salary: 50000 });
    await mk('aud', { username: 'audi', full_name: 'Audi Tor', role: 'AUDITOR', department: 'IT' });   // custom role is assignable
  });
  it('S2/S4: staff cannot read accounts, payroll, audit log or exports', async () => {
    for (const url of ['/users', '/users/export', '/salary_history', '/salary_history/export', '/audit-logs', '/audit_logs/export', '/backup', '/budgets', '/items']) {
      expect((await api('get', url, 'sara')).status, url).toBe(403);
    }
  });
  it('S2: account lists never contain credentials', async () => {
    const r = await api('get', '/users', 'admin');
    expect(r.status).toBe(200);
    expect(r.body.length).toBeGreaterThanOrEqual(6);
    for (const u of r.body) for (const k of ['password', 'password_reset_hash', 'token_version']) expect(u).not.toHaveProperty(k);
    const csv = await api('get', '/users/export', 'admin');
    expect(csv.text).not.toMatch(/\$2[aby]\$/);
  });
  it('scope: staff see only themselves, managers their department', async () => {
    const mine = await api('get', '/employees', 'sara');
    expect(mine.body.map(e => e.id)).toEqual([ids.saraEmp]);
    const dept = await api('get', '/employees', 'mgr');
    expect(dept.body.every(e => e.department === 'IT')).toBe(true);
    expect(dept.body.some(e => e.id === ids.bobEmp)).toBe(false);
    const all = await api('get', '/employees', 'hr');
    expect(all.body.some(e => e.id === ids.bobEmp)).toBe(true);
  });
  it('privilege escalation is blocked', async () => {
    const r = await api('post', '/users', 'hr').send({ username: 'evil', full_name: 'Evil', role: 'ADMIN', password: 'Password#1' });
    expect(r.status).toBe(403);
    expect((await api('put', `/users/${ids.sara}`, 'sara').send({ role: 'ADMIN' })).status).toBe(403);
    expect((await api('put', '/roles/STAFF', 'sara').send({ permissions: 'system.settings' })).status).toBe(403);
  });
  it('H3: editing an account does not touch salary; cleared fields are saved', async () => {
    await api('put', `/users/${ids.sara}`, 'admin').send({ designation: 'Developer', team_lead_id: ids.mgr });
    let emp = (await api('get', '/employees', 'admin')).body.find(e => e.id === ids.saraEmp);
    expect(emp.base_salary).toBe(80000);
    expect(emp.role).toBe('Developer');
    expect(emp.team_lead_id).toBe(ids.mgr);
    await api('put', `/users/${ids.sara}`, 'admin').send({ team_lead_id: null });
    emp = (await api('get', '/employees', 'admin')).body.find(e => e.id === ids.saraEmp);
    expect(emp.team_lead_id).toBeNull();
    expect(emp.base_salary).toBe(80000);
  });
  it('the last administrator and roles in use are protected', async () => {
    const admins = (await api('get', '/users', 'admin')).body.filter(u => u.role === 'ADMIN');
    expect((await api('put', `/users/${admins[0].id}`, 'admin').send({ role: 'STAFF' })).status).toBe(400);
    expect((await api('delete', `/users/${admins[0].id}`, 'admin')).status).toBe(400);
    expect((await api('delete', '/roles/AUDITOR', 'admin')).status).toBe(409);
    expect((await api('delete', '/roles/ADMIN', 'admin')).status).toBe(400);
  });
});

describeDb('generic data rules', () => {
  it('S3: unknown / malicious column names never reach SQL', async () => {
    const r = await api('post', '/suppliers', 'admin').send({ name: 'Acme', 'id`) VALUES (1); DROP TABLE users; -- ': 'x', 'evil`col': 1 });
    expect(r.status).toBe(201);
    ids.supplier = r.body.id;
    expect((await api('get', '/users', 'admin')).status).toBe(200);
  });
  it('D1: a partial update keeps every other column', async () => {
    await api('put', `/suppliers/${ids.supplier}`, 'admin').send({ phone: '123', address: 'Street 1', category: 'Hardware' });
    await api('put', `/suppliers/${ids.supplier}`, 'admin').send({ contact_person: 'Zed' });
    const s = (await api('get', '/suppliers', 'admin')).body.find(x => x.id === ids.supplier);
    expect(s).toMatchObject({ name: 'Acme', phone: '123', address: 'Street 1', category: 'Hardware', contact_person: 'Zed' });
  });
  it('D2: ids come from the server and never collide', async () => {
    const a = await api('post', '/suppliers', 'admin').send({ id: ids.supplier, name: 'Other' });
    expect(a.status).toBe(201);
    expect(a.body.id).not.toBe(ids.supplier);
    const still = (await api('get', '/suppliers', 'admin')).body.find(x => x.id === ids.supplier);
    expect(still.name).toBe('Acme');
  });
  it('D4: dates round-trip unchanged and decimals are numbers', async () => {
    const b = await api('post', '/budgets', 'admin').send({ person_name: 'IT Budget', total_limit: 200000, category: 'Operational Expense' });
    ids.budget = b.body.id;
    const r = await api('post', '/items', 'admin').send({ name: 'Laptop', serial: 'SN-1', category: 'Computers', status: 'PURCHASED', cost: 150000.5, purchaseDate: '2025-02-10', warranty: '2027-02-10', budget_id: ids.budget });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    ids.item = r.body.id;
    const item = (await api('get', '/items', 'admin')).body.find(i => i.id === ids.item);
    expect(item.purchaseDate).toBe('2025-02-10');
    expect(item.warranty).toBe('2027-02-10');
    expect(item.cost).toBe(150000.5);
    expect(item.is_kit).toBe(false);
  });
  it('empty strings for dates and numbers become NULL instead of errors', async () => {
    const r = await api('put', `/items/${ids.item}`, 'admin').send({ next_maintenance: '', service_months: '' });
    expect(r.status).toBe(200);
  });
  it('natural-key tables reject silent overwrites', async () => {
    const day = '2031-01-01';
    expect((await api('post', '/holidays', 'admin').send({ id: `HOL-${day}`, date: day, label: 'New Year', recurring: true })).status).toBe(201);
    expect((await api('post', '/holidays', 'admin').send({ id: `HOL-${day}`, date: day, label: 'Other' })).status).toBe(409);
  });
});

describeDb('inventory life cycle (H1)', () => {
  const status = async () => (await api('get', '/items', 'admin')).body.find(i => i.id === ids.item);
  const budget = async () => (await api('get', '/budgets', 'admin')).body.find(b => b.id === ids.budget);
  it('purchases charge the budget', async () => {
    expect((await budget()).spent_amount).toBe(150000.5);
  });
  it('rejects negative costs and duplicate serials', async () => {
    expect((await api('put', `/items/${ids.item}`, 'admin').send({ cost: -5 })).status).toBe(400);
    expect((await api('post', '/items', 'admin').send({ name: 'Dup', serial: 'SN-1' })).status).toBe(409);
  });
  it('receive -> assign -> return', async () => {
    expect((await api('post', `/items/${ids.item}/assign`, 'admin').send({ employee_id: ids.saraEmp })).status).toBe(400);   // not received yet
    expect((await api('post', `/items/${ids.item}/receive`, 'admin').send({})).status).toBe(200);
    expect((await status()).status).toBe('AVAILABLE');
    expect((await api('post', `/items/${ids.item}/assign`, 'admin').send({ employee_id: ids.saraEmp })).status).toBe(200);
    let it = await status();
    expect(it).toMatchObject({ status: 'ASSIGNED', assignedTo: 'Sara Staff', assigned_employee_id: ids.saraEmp, department: 'IT' });
    expect((await api('post', `/items/${ids.item}/assign`, 'admin').send({ employee_id: ids.saraEmp })).status).toBe(400);   // has it already
    expect((await api('post', `/items/${ids.item}/assign`, 'admin').send({ employee_id: ids.bobEmp })).status).toBe(200);    // handed over directly
    expect(await status()).toMatchObject({ assignedTo: 'Bob Sales', assigned_employee_id: ids.bobEmp });
    expect((await api('post', `/items/${ids.item}/return`, 'admin').send({})).status).toBe(200);
    it = await status();
    expect(it).toMatchObject({ status: 'AVAILABLE', assignedTo: null, assigned_employee_id: null });
  });
  it('maintenance marks the asset faulty and restores it when fixed', async () => {
    const m = await api('post', '/maintenance_logs', 'admin').send({ itemId: ids.item, issueType: 'Screen Damage', status: 'OPEN', cost: 500 });
    expect(m.status).toBe(201);
    expect((await status()).status).toBe('FAULTY');
    await api('put', `/maintenance_logs/${m.body.id}`, 'admin').send({ status: 'FIXED' });
    expect((await status()).status).toBe('AVAILABLE');
  });
  it('gate passes open and close', async () => {
    const g = await api('post', '/gate_passes', 'admin').send({ type: 'OUT', itemId: ids.item, personName: 'Courier', reason: 'Repair', expectedReturn: '2031-01-05' });
    expect(g.status).toBe(201);
    expect((await api('post', '/gate_passes', 'admin').send({ type: 'OUT', itemId: ids.item, personName: 'X' })).status).toBe(409);
    await api('put', `/gate_passes/${g.body.id}`, 'admin').send({ contact: '0300' });
    let pass = (await api('get', '/gate_passes', 'admin')).body.find(p => p.id === g.body.id);
    expect(pass).toMatchObject({ status: 'OPEN', expectedReturn: '2031-01-05', contact: '0300' });
    expect((await api('post', `/gate_passes/${g.body.id}/close`, 'admin')).status).toBe(200);
    pass = (await api('get', '/gate_passes', 'admin')).body.find(p => p.id === g.body.id);
    expect(pass.status).toBe('CLOSED');
    expect(pass.returned_at).toMatch(/Z$/);
  });
  it('selling clears the assignment and every step is in the ledger', async () => {
    expect((await api('post', `/items/${ids.item}/dispose`, 'admin').send({ salePrice: 90000, buyerName: 'Buyer Ltd' })).status).toBe(200);
    expect(await status()).toMatchObject({ status: 'SOLD', salePrice: 90000, assignedTo: null, kit_parent_id: null });
    const moves = (await api('get', `/movements?itemId=x`, 'admin')).body.filter(m => m.item_id === ids.item).map(m => m.status);
    for (const s of ['ORDERED', 'RECEIVED', 'ASSIGNED', 'RETURNED', 'FAULTY', 'REPAIRED', 'GATE-OUT', 'GATE-IN', 'SOLD']) expect(moves, s).toContain(s);
  });
  it('custom roles are enforced by permission, not by role name', async () => {
    const ok = await api('post', '/items', 'aud').send({ name: 'Mouse', category: 'Peripherals' });
    expect(ok.status).toBe(201);
    expect((await api('post', '/suppliers', 'aud').send({ name: 'Nope' })).status).toBe(403);
    expect((await api('get', '/attendance', 'aud')).status).toBe(403);
  });
  it('S7: item images need inv.manage', async () => {
    const r = await api('post', `/items/${ids.item}/image`, 'sara').attach('file', Buffer.from('x'), 'a.png');
    expect(r.status).toBe(403);
  });
});

describeDb('leave (H2, S5)', () => {
  const balance = async (who, id) => (await api('get', `/leave-balances/${id}?year=${nextMonday().slice(0, 4)}`, who)).body.find(b => b.leave_type === 'VACATION');
  let mon;
  it('counts working days only', async () => {
    mon = nextMonday();
    const r = await api('post', '/leave_requests', 'sara').send({ start_date: mon, end_date: addDays(mon, 6), leave_type: 'VACATION', reason: 'trip', status: 'APPROVED', days: 1 });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    ids.leave = r.body.id;
    expect(r.body.days).toBe(5);                                  // Mon–Sun = 5 working days
    const row = (await api('get', '/leave_requests', 'sara')).body.find(l => l.id === ids.leave);
    expect(row.status).toBe('PENDING');                            // a client cannot approve itself
    expect((await balance('sara', ids.sara)).pending_days).toBe(5);
  });
  it('rejects overlaps, unknown types and over-booking', async () => {
    expect((await api('post', '/leave_requests', 'sara').send({ start_date: addDays(mon, 2), end_date: addDays(mon, 3), leave_type: 'VACATION' })).status).toBe(409);
    expect((await api('post', '/leave_requests', 'sara').send({ start_date: addDays(mon, 14), end_date: addDays(mon, 15), leave_type: 'NOPE' })).status).toBe(400);
    expect((await api('post', '/leave_requests', 'sara').send({ start_date: addDays(mon, 14), end_date: addDays(mon, 60), leave_type: 'VACATION' })).status).toBe(400);
  });
  it('S5: staff cannot decide, edit others or set allowances', async () => {
    expect((await api('post', `/leave_requests/${ids.leave}/decision`, 'sara').send({ status: 'APPROVED' })).status).toBe(403);
    expect((await api('post', '/leave-balances', 'sara').send({ user_id: ids.sara, leave_type: 'VACATION', year: Number(mon.slice(0, 4)), total_days: 300 })).status).toBe(403);
    expect((await api('put', `/leave_requests/${ids.leave}`, 'bob').send({ reason: 'hijack' })).status).toBe(403);
    expect((await api('get', `/leave-balances/${ids.sara}`, 'bob')).status).toBe(403);
    expect((await api('get', '/leave_requests', 'bob')).body.length).toBe(0);
  });
  it('a manager can only decide inside their department', async () => {
    const other = await api('post', '/leave_requests', 'bob').send({ start_date: mon, end_date: mon, leave_type: 'SICK' });
    expect(other.status).toBe(201);
    expect((await api('post', `/leave_requests/${other.body.id}/decision`, 'mgr').send({ status: 'APPROVED' })).status).toBe(403);
    expect((await api('delete', `/leave_requests/${other.body.id}`, 'bob')).status).toBe(200);   // owner withdraws
  });
  it('H2: approval by a manager moves the balance exactly once', async () => {
    const a = await api('post', `/leave_requests/${ids.leave}/decision`, 'mgr').send({ status: 'APPROVED' });
    expect(a.status, JSON.stringify(a.body)).toBe(200);
    const again = await api('post', `/leave_requests/${ids.leave}/decision`, 'mgr').send({ status: 'APPROVED' });   // double click
    expect(again.body.unchanged).toBe(true);
    const b = await balance('hr', ids.sara);
    expect(b).toMatchObject({ used_days: 5, pending_days: 0, remaining_days: 15 });
    expect((await api('get', '/notifications', 'sara')).body.some(n => /approved/.test(n.message))).toBe(true);
  });
  it('H2: changing the allowance keeps used days; cancelling gives them back', async () => {
    const year = Number(mon.slice(0, 4));
    expect((await api('post', '/leave-balances', 'hr').send({ user_id: ids.sara, leave_type: 'VACATION', year, total_days: 25, used_days: 0 })).status).toBe(200);
    expect(await balance('hr', ids.sara)).toMatchObject({ total_days: 25, used_days: 5 });
    expect((await api('post', '/leave-balances', 'hr').send({ user_id: ids.sara, leave_type: 'VACATION', year, total_days: 2 })).status).toBe(400);
    expect((await api('post', `/leave_requests/${ids.leave}/decision`, 'hr').send({ status: 'CANCELLED' })).status).toBe(200);
    expect(await balance('hr', ids.sara)).toMatchObject({ total_days: 25, used_days: 0 });
    expect((await api('post', `/leave_requests/${ids.leave}/decision`, 'hr').send({ status: 'APPROVED' })).status).toBe(400);
  });
  it('nobody approves their own leave except an administrator', async () => {
    const r = await api('post', '/leave_requests', 'mgr').send({ start_date: mon, end_date: mon, leave_type: 'CASUAL' });
    expect((await api('post', `/leave_requests/${r.body.id}/decision`, 'mgr').send({ status: 'APPROVED' })).status).toBe(403);
    expect((await api('post', `/leave_requests/${r.body.id}/decision`, 'hr').send({ status: 'REJECTED' })).status).toBe(200);
  });
});

describeDb('attendance (H5, S5)', () => {
  it('check-in is stamped by the server, once per day', async () => {
    const r = await api('post', '/attendance/check-in', 'sara').send({ client_time: '1999-01-01 03:00:00', status: 'PRESENT' });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    ids.att = r.body.id;
    expect(r.body.date).toBe(orgToday());                          // forged device time ignored
    expect((await api('post', '/attendance/check-in', 'sara').send({})).status).toBe(409);
    const out = await api('post', '/attendance/check-out', 'sara').send({});
    expect(out.status).toBe(200);
    expect((await api('post', '/attendance/check-out', 'sara').send({})).status).toBe(400);
  });
  it('S5: staff cannot write attendance rows directly or see other people', async () => {
    expect((await api('post', '/attendance', 'sara').send({ user_id: ids.sara, date: orgToday(), status: 'PRESENT' })).status).toBe(403);
    expect((await api('put', `/attendance/${ids.att}`, 'sara').send({ check_in: `${orgToday()} 08:00:00` })).status).toBe(403);
    expect((await api('get', '/attendance', 'bob')).body.length).toBe(0);
    expect((await api('get', '/attendance', 'sara')).body.length).toBe(1);
  });
  it('managers record attendance inside their scope only, one row per day', async () => {
    const day = addDays(orgToday(), -1);
    expect((await api('post', '/attendance', 'mgr').send({ employee_id: ids.bobEmp, date: day, status: 'PRESENT' })).status).toBe(403);
    const ok = await api('post', '/attendance', 'hr').send({ employee_id: ids.bobEmp, date: day, status: 'HALF-DAY', check_in: `${day} 09:00:00` });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect((await api('post', '/attendance', 'hr').send({ employee_id: ids.bobEmp, date: day, status: 'PRESENT' })).status).toBe(409);
    expect((await api('post', '/attendance', 'hr').send({ employee_id: ids.bobEmp, date: addDays(orgToday(), 5), status: 'PRESENT' })).status).toBe(400);
  });
  it('removal requests reach a reviewer and delete the row when approved', async () => {
    const r = await api('post', '/attendance_delete_requests', 'sara').send({ attendance_id: ids.att, reason: 'Checked in by mistake' });
    expect(r.status).toBe(201);
    expect((await api('post', `/attendance_delete_requests/${r.body.id}/decision`, 'sara').send({ status: 'APPROVED' })).status).toBe(403);
    expect((await api('get', '/attendance_delete_requests', 'mgr')).body.some(x => x.id === r.body.id)).toBe(true);
    expect((await api('post', `/attendance_delete_requests/${r.body.id}/decision`, 'mgr').send({ status: 'APPROVED' })).status).toBe(200);
    expect((await api('get', '/attendance', 'sara')).body.length).toBe(0);
  });
  it('monthly summary is scoped and computed on the server', async () => {
    const r = await api('get', `/attendance/summary?month=${orgToday().slice(0, 7)}`, 'mgr');
    expect(r.status).toBe(200);
    expect(r.body.rows.every(x => x.department === 'IT')).toBe(true);
    const mine = await api('get', `/attendance/summary?month=${orgToday().slice(0, 7)}`, 'sara');
    expect(mine.body.rows.map(x => x.employee_id)).toEqual([ids.saraEmp]);
  });
});

describeDb('payroll (H4)', () => {
  const ym = () => orgToday().slice(0, 7);
  it('preview is computed on the server', async () => {
    const r = await api('get', `/payroll/preview?month=${ym()}`, 'hr');
    expect(r.status).toBe(200);
    const sara = r.body.rows.find(x => x.employee_id === ids.saraEmp);
    expect(sara).toMatchObject({ base_salary: 80000, pf_deduction: 2000, on_probation: false, salary_missing: false });
    expect(r.body.rows.find(x => x.employee_id === ids.hrEmp).salary_missing).toBe(true);     // never defaulted to 30000
  });
  it('pays once per month and stores the deduction', async () => {
    const r = await api('post', '/salary_history', 'hr').send({ employee_id: ids.saraEmp, month: ym(), bonus: 1000, deduction: 500, amount_paid: 9999999 });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.amount_paid).toBe(80000 - 2000 + 1000 - 500);    // computed server-side
    expect((await api('post', '/salary_history', 'hr').send({ employee_id: ids.saraEmp, month: ym() })).status).toBe(409);
    const row = (await api('get', '/salary_history', 'hr')).body.find(x => x.id === r.body.id);
    expect(row).toMatchObject({ deduction: 500, bonus: 1000, base_salary: 80000, paid_by: ids.hr });
  });
  it('refuses staff without a salary, future months and early increments', async () => {
    expect((await api('post', '/salary_history', 'hr').send({ employee_id: ids.hrEmp, month: ym() })).status).toBe(400);
    expect((await api('post', '/salary_history', 'hr').send({ employee_id: ids.bobEmp, month: '2099-01' })).status).toBe(400);
    const first = await api('post', `/employees/${ids.bobEmp}/increment`, 'hr').send({});
    expect(first.status).toBe(200);
    expect(first.body.base_salary).toBe(55000);
    expect((await api('post', `/employees/${ids.bobEmp}/increment`, 'hr').send({})).status).toBe(400);   // not again this year
  });
});

describeDb('notifications, documents and admin tools', () => {
  it('S7: notifications cannot be forged or read for others', async () => {
    expect((await api('post', '/notifications', 'sara').send({ recipient_id: ids.bob, message: 'hi', sender_name: 'CEO' })).status).toBe(403);
    const sent = await api('post', '/notifications', 'hr').send({ recipient_id: ids.bob, message: '<b>hello</b>', sender_name: 'CEO' });
    expect(sent.status).toBe(201);
    const n = (await api('get', '/notifications', 'bob')).body[0];
    expect(n.sender_name).toBe('Hira HR');
    await api('post', '/notifications/read', 'sara').send({ ids: [n.id] });
    expect((await api('get', '/notifications', 'bob')).body[0].is_read).toBe(false);
  });
  it('S4: employee documents are scoped', async () => {
    expect((await api('get', `/employees/${ids.bobEmp}/documents`, 'sara')).status).toBe(403);
    expect((await api('get', `/employees/${ids.saraEmp}/documents`, 'sara')).status).toBe(200);
    expect((await api('post', `/employees/${ids.saraEmp}/documents`, 'sara').attach('file', Buffer.from('x'), 'a.txt')).status).toBe(403);
    const up = await api('post', `/employees/${ids.saraEmp}/documents`, 'hr').field('type', 'CONTRACT').attach('file', Buffer.from('hello'), { filename: 'c.txt', contentType: 'text/plain' });
    expect(up.status, JSON.stringify(up.body)).toBe(201);
    expect((await api('get', `/employee-documents/${up.body.id}`, 'bob')).status).toBe(403);
    expect((await api('get', `/employee-documents/${up.body.id}`, 'sara')).status).toBe(200);
  });
  it('announcements: author is stamped, audience is filtered', async () => {
    expect((await api('post', '/announcements', 'sara').send({ title: 'x' })).status).toBe(403);
    const a = await api('post', '/announcements', 'hr').send({ title: 'Sales only', audience: 'DEPT', audience_value: 'Sales', posted_by_name: 'CEO' });
    expect(a.status).toBe(201);
    expect((await api('get', '/announcements', 'sara')).body.length).toBe(0);
    const seen = (await api('get', '/announcements', 'bob')).body[0];
    expect(seen.posted_by_name).toBe('Hira HR');
  });
  it('import whitelists columns and reports failures', async () => {
    const csv = 'name,department,base_salary,evil`col\n"Office Boy",IT,25000,x\n,IT,1,x\n';
    const r = await api('post', '/employees/import', 'admin').send({ csv });
    expect(r.status).toBe(200);
    expect(r.body.created).toBe(1);
    expect(r.body.ignored_columns).toContain('evil`col');
    expect((await api('post', '/employees/import', 'sara').send({ csv })).status).toBe(403);
  });
  it('deleting an account keeps the staff record as inactive', async () => {
    expect((await api('delete', `/employees/${ids.bobEmp}`, 'admin')).status).toBe(409);       // has a login
    expect((await api('delete', `/users/${ids.bob}`, 'admin')).status).toBe(200);
    const emp = (await api('get', '/employees', 'admin')).body.find(e => e.id === ids.bobEmp);
    expect(emp).toMatchObject({ is_active: false, user_id: null });
    expect((await api('get', '/me', 'bob')).status).toBe(401);
  });
  it('D5: backup and restore round-trip inside one transaction', async () => {
    const b = await api('get', '/backup', 'admin').buffer(true).parse((res, cb) => { let d = ''; res.on('data', c => { d += c; }); res.on('end', () => cb(null, JSON.parse(d))); });
    expect(b.status).toBe(200);
    const backup = b.body;
    expect(backup.data.users[0]).not.toHaveProperty('password_reset_hash');
    const before = (await api('get', '/employees', 'admin')).body.length;
    await api('post', '/suppliers', 'admin').send({ name: 'Created after backup' });
    // A broken backup changes nothing.
    const broken = JSON.parse(JSON.stringify(backup));
    broken.data.items.push({ id: 'BAD', name: 'x', cost: 'not-a-number' });
    const fail = await api('post', '/restore', 'admin').send({ backup: broken });
    expect(fail.status).toBe(400);
    expect((await api('get', '/suppliers', 'admin')).body.some(s => s.name === 'Created after backup')).toBe(true);
    const ok = await api('post', '/restore', 'admin').send({ backup });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect((await api('get', '/me', 'admin')).status).toBe(401);           // everyone signs in again after a restore
    await login('admin', 'admin', 'Correct#12345');
    await login('hr', 'hira', 'Password#1');
    expect((await api('get', '/suppliers', 'admin')).body.some(s => s.name === 'Created after backup')).toBe(false);
    expect((await api('get', '/employees', 'admin')).body.length).toBe(before);
    expect((await api('post', '/restore', 'hr').send({ backup })).status).toBe(403);
  });
  it('factory reset needs the password and really clears data', async () => {
    expect((await api('post', '/admin/factory-reset', 'admin').send({ confirm: 'RESET', password: 'wrong' })).status).toBe(400);
    expect((await api('post', '/admin/factory-reset', 'hr').send({ confirm: 'RESET', password: 'Password#1' })).status).toBe(403);
    const r = await api('post', '/admin/factory-reset', 'admin').send({ confirm: 'RESET', password: 'Correct#12345' });
    expect(r.status).toBe(200);
    expect((await api('get', '/items', 'admin')).body.length).toBe(0);
    expect((await api('get', '/users', 'admin')).body.length).toBe(1);
    expect((await api('get', '/settings', 'admin')).body.license_valid).toBe(true);
  });
});
