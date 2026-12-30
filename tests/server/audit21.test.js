// Regression tests for the 2.1 audit. A = security, B = logic.
import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import { HAS_DB, api, ids, boot, shutdown, mkUser, login, require, PW } from './helpers.js';

const d = HAS_DB ? describe : describe.skip;
let query, settings, time;
const send = async (method, url, who, body, status) => {
  const r = await api(method, url, who).send(body);
  if (status) expect(r.status, `${method} ${url}: ${JSON.stringify(r.body)}`).toBe(status);
  return r.body;
};
const one = async (sql, p) => (await query(sql, p))[0];

beforeAll(async () => {
  if (!HAS_DB) return;
  ({ query, settings } = await boot());
  time = require('../../server/time');
  await send('post', '/departments', 'admin', { name: 'IT' }, 201);
  await send('post', '/departments', 'admin', { name: 'Sales' }, 201);
  await send('post', '/roles', 'admin', { id: 'STAFFMGR', label: 'Staff manager', permissions: 'hr.view,hr.employees.manage', scope: 'ALL' }, 201);
  await send('post', '/roles', 'admin', { id: 'ACCMGR', label: 'Account manager', permissions: 'hr.view,hr.users', scope: 'ALL' }, 201);
  await send('post', '/roles', 'admin', { id: 'SYSOP', label: 'System operator', permissions: 'system.settings,hr.users,data.import', scope: 'SELF' }, 201);
  await send('post', '/roles', 'admin', { id: 'DEPTPAY', label: 'Dept payroll', permissions: 'hr.view,hr.salaries', scope: 'DEPARTMENT' }, 201);
  await send('post', '/roles', 'admin', { id: 'STORE', label: 'Store keeper', permissions: 'inv.view,inv.costs,inv.manage,inv.move,inv.maintenance', scope: 'SELF' }, 201);
  await send('post', '/roles', 'admin', { id: 'BUYER', label: 'Buyer', permissions: 'inv.view,inv.procure', scope: 'SELF' }, 201);
  await mkUser('hr', { username: 'hira', full_name: 'Hira HR', role: 'HR', department: 'IT', base_salary: 60000 });
  await mkUser('mgr', { username: 'mona', full_name: 'Mona Manager', role: 'MANAGER', department: 'IT' });
  await mkUser('sara', { username: 'sara', full_name: 'Sara Staff', role: 'STAFF', department: 'IT', base_salary: 80000 });
  await mkUser('bob', { username: 'bob', full_name: 'Bob Sales', role: 'STAFF', department: 'Sales', base_salary: 50000 });
  await mkUser('smgr', { username: 'stan', full_name: 'Stan Staffmgr', role: 'STAFFMGR', department: 'IT' });
  await mkUser('acc', { username: 'anna', full_name: 'Anna Accounts', role: 'ACCMGR', department: 'IT' });
  await mkUser('sys', { username: 'sysop', full_name: 'Sys Op', role: 'SYSOP', department: 'IT' });
  await mkUser('dpay', { username: 'dina', full_name: 'Dina Pay', role: 'DEPTPAY', department: 'IT', base_salary: 40000 });
  await mkUser('store', { username: 'stor', full_name: 'Stor Keeper', role: 'STORE', department: 'IT' });
  await mkUser('buyer', { username: 'buyer', full_name: 'Buy Er', role: 'BUYER', department: 'IT' });
  ids.adminEmp = (await one("SELECT id FROM employees WHERE user_id = 'U-001'")).id;
}, 120000);
afterAll(shutdown);

d('A: security', () => {
  it('A1: the administrator login cannot be changed through the staff record', async () => {
    await send('put', `/employees/${ids.adminEmp}`, 'smgr', { email: 'attacker@evil.example' }, 403);
    await send('put', `/employees/${ids.adminEmp}`, 'smgr', { is_active: false }, 403);
    expect(await one("SELECT email, is_active FROM users WHERE id = 'U-001'")).toMatchObject({ email: null, is_active: 1 });
    // not even an administrator can disable the last one this way
    await send('put', `/employees/${ids.adminEmp}`, 'admin', { is_active: false }, 400);
  });
  it('A1: changing the e-mail of any login needs the accounts permission', async () => {
    await send('put', `/employees/${ids.saraEmp}`, 'smgr', { email: 'x@evil.example' }, 403);
    await send('put', `/employees/${ids.saraEmp}`, 'smgr', { role: 'Senior Developer' }, 200);
    await send('put', `/employees/${ids.saraEmp}`, 'hr', { email: 'sara@example.com' }, 200);
    expect((await one('SELECT email, designation FROM users WHERE id = ?', [ids.sara]))).toEqual({ email: 'sara@example.com', designation: 'Senior Developer' });
  });
  it('A2: import cannot take over an existing account', async () => {
    const before = await one("SELECT password FROM users WHERE id = 'U-001'");
    for (const csv of ['username,password\nadmin,Hacked#123', 'id,username,password\nU-001,admin,Hacked#123', 'id,username,password\nU-777,admin,Hacked#123']) {
      const r = await send('post', '/users/import', 'sys', { csv }, 200);
      expect(r.failed, csv).toBe(1);
    }
    expect(await one("SELECT password FROM users WHERE id = 'U-001'")).toEqual(before);
    const orphans = await one('SELECT COUNT(*) AS c FROM employees e WHERE e.user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM users u WHERE u.id = e.user_id)');
    expect(orphans.c).toBe(0);
  });
  it('A2: an administrator can update accounts by username', async () => {
    const r = await send('post', '/users/import', 'admin', { csv: 'username,designation\nbob,Sales Lead' }, 200);
    expect(r).toMatchObject({ created: 0, updated: 1, failed: 0 });
    expect((await one('SELECT designation FROM users WHERE id = ?', [ids.bob])).designation).toBe('Sales Lead');
  });
  it('import accepts what export writes (Yes/No, guarded cells)', async () => {
    await send('post', '/employees/import', 'admin', { csv: `id,name,is_active,email\n${ids.bobEmp},Bob Sales,Yes,"'+bob@example.com"` }, 200);
    expect(await one('SELECT is_active, email FROM employees WHERE id = ?', [ids.bobEmp])).toEqual({ is_active: 1, email: '+bob@example.com' });
  });
  it('A3: account managers cannot take over accounts with more access', async () => {
    await send('put', `/users/${ids.hr}`, 'acc', { password: 'Hacked#123' }, 403);
    await send('put', `/users/${ids.hr}`, 'acc', { email: 'x@evil.example' }, 403);
    await send('post', `/users/${ids.hr}/reset-link`, 'acc', {}, 403);
    await send('put', `/users/${ids.hr}`, 'acc', { designation: 'HR Lead' }, 200);         // harmless fields still work
  });
  it('A4: payroll respects the data scope', async () => {
    const month = time.orgToday().slice(0, 7);
    const own = await send('post', '/salary_history', 'dpay', { employee_id: ids.saraEmp, month }, 201);
    await send('post', '/salary_history', 'dpay', { employee_id: ids.bobEmp, month }, 403);
    await send('post', `/employees/${ids.bobEmp}/increment`, 'dpay', {}, 403);
    const bobs = await send('post', '/salary_history', 'admin', { employee_id: ids.bobEmp, month }, 201);
    const seen = (await api('get', '/salary_history', 'dpay')).body.map(r => r.id);
    expect(seen).toContain(own.id);
    expect(seen).not.toContain(bobs.id);
    await send('delete', `/salary_history/${bobs.id}`, 'dpay', undefined, 403);
    await query('DELETE FROM salary_history');
  });
  it('A5: nobody edits their own attendance or salary, except an administrator', async () => {
    const day = time.addDays(time.orgToday(), -1);
    await send('post', '/attendance', 'mgr', { user_id: ids.mgr, date: day, status: 'PRESENT', check_in: `${day} 09:00:00` }, 403);
    await send('put', `/employees/${ids.hrEmp}`, 'hr', { base_salary: 999999 }, 403);
    await send('post', `/employees/${ids.hrEmp}/increment`, 'hr', {}, 403);
    await send('post', '/salary_history', 'hr', { employee_id: ids.hrEmp, month: time.orgToday().slice(0, 7), bonus: 5000 }, 403);
    expect((await one('SELECT base_salary FROM employees WHERE id = ?', [ids.hrEmp])).base_salary).toBe(60000);
  });
  it('A6: salaries are only visible with the payroll permission', async () => {
    const rows = (await api('get', '/employees', 'smgr')).body;
    expect(rows.length).toBeGreaterThan(3);
    for (const r of rows.filter(x => x.user_id !== ids.smgr)) expect(r).not.toHaveProperty('base_salary');
  });
  it('A7: a huge body is refused before it is read when not signed in', async () => {
    const r = await api('post', '/restore').set('Content-Type', 'application/json').send(`{"x":"${'a'.repeat(3 * 1024 * 1024)}"}`);
    expect(r.status).toBe(401);
  });
  it('B10: procurement alone cannot change or delete stock', async () => {
    const item = await send('post', '/items', 'admin', { name: 'Printer', category: 'Peripherals', status: 'AVAILABLE' }, 201);
    await send('put', `/items/${item.id}`, 'buyer', { cost: 1 }, 403);
    await send('delete', `/items/${item.id}`, 'buyer', undefined, 403);
    const order = await send('post', '/items', 'buyer', { name: 'Cable', category: 'Accessories' }, 201);
    expect((await one('SELECT status FROM items WHERE id = ?', [order.id])).status).toBe('PURCHASED');
    await send('put', `/items/${order.id}`, 'buyer', { cost: 5 }, 200);
  });
  it('asset status and holder only change through the asset actions', async () => {
    const item = await send('post', '/items', 'admin', { name: 'Phone', category: 'Computers' }, 201);
    await send('put', `/items/${item.id}`, 'store', { status: 'SOLD' }, 400);
    await send('put', `/items/${item.id}`, 'store', { assignedTo: 'Nobody', name: 'Phone 2' }, 200);
    expect(await one('SELECT name, assignedTo FROM items WHERE id = ?', [item.id])).toEqual({ name: 'Phone 2', assignedTo: null });
  });
});

d('B: logic', () => {
  it('B1: shifts can include Sunday', async () => {
    await send('post', '/shifts', 'admin', { id: 'SHIFT-SUN', label: 'Sunday team', working_days: '7,1,2,3,4' }, 201);
    expect((await one("SELECT working_days FROM shifts WHERE id = 'SHIFT-SUN'")).working_days).toBe('0,1,2,3,4');
  });
  it('B2: a wrong current password is not reported as an ended session', async () => {
    await send('post', '/users/change-password', 'sara', { currentPassword: 'wrong', newPassword: 'Another#12' }, 400);
    await send('post', '/admin/factory-reset', 'admin', { confirm: 'RESET', password: 'wrong' }, 400);
  });
  it('B3: saving other settings does not confirm the time zone', async () => {
    await send('post', '/settings', 'admin', { software_name: 'Test Co', timezone: 'UTC' }, 200);
    expect(settings.get().timezone_confirmed).toBe(false);
    await send('post', '/settings', 'admin', { timezone: 'UTC', timezone_confirmed: true }, 200);
    expect(settings.get().timezone_confirmed).toBe(true);
  });
  it('B4: giving a login to existing staff keeps leave balances and history', async () => {
    const year = Number(time.orgToday().slice(0, 4));
    const e = await send('post', '/employees', 'admin', { name: 'Gul Driver', department: 'IT', joining_date: '2024-01-01' }, 201);
    await send('post', '/leave-balances', 'admin', { employee_id: e.id, leave_type: 'VACATION', year, total_days: 33 }, 200);
    const u = await send('post', '/users', 'admin', { username: 'gul', full_name: 'Gul Driver', password: PW, role: 'STAFF', employee_id: e.id, force_password_change: false }, 201);
    const b = (await api('get', `/leave-balances/${u.id}?year=${year}`, 'admin')).body.find(x => x.leave_type === 'VACATION');
    expect(b.total_days).toBe(33);
  });
  it('B5: payroll pays only the time employed and never assumes absence without records', async () => {
    const e = await send('post', '/employees', 'admin', { name: 'Late Joiner', department: 'IT', base_salary: 44000, joining_date: '2026-06-16' }, 201);
    await send('post', '/salary_history', 'admin', { employee_id: e.id, month: '2026-05' }, 400);
    const may = (await api('get', '/payroll/preview?month=2026-05', 'admin')).body.rows;
    expect(may.some(r => r.employee_id === e.id)).toBe(false);
    const row = (await api('get', '/payroll/preview?month=2026-06', 'admin')).body.rows.find(r => r.employee_id === e.id);
    // June 2026: 22 working days (Mon-Fri), 11 of them from the 16th.
    expect(row).toMatchObject({ base_salary: 44000, earned_base: 22000, employed_days: 11, no_attendance: true, suggested_deduction: 0 });
    const paid = await send('post', '/salary_history', 'admin', { employee_id: e.id, month: '2026-06' }, 201);
    expect(paid.amount_paid).toBe(22000);
  });
  it('B6: an asset stays faulty until its last ticket is closed or removed', async () => {
    const item = await send('post', '/items', 'admin', { name: 'Scanner', category: 'Peripherals' }, 201);
    const st = async () => (await one('SELECT status FROM items WHERE id = ?', [item.id])).status;
    const a = await send('post', '/maintenance_logs', 'store', { itemId: item.id, issueType: 'Physical Damage' }, 201);
    const b = await send('post', '/maintenance_logs', 'store', { itemId: item.id, issueType: 'Battery Issue' }, 201);
    await send('put', `/maintenance_logs/${a.id}`, 'store', { status: 'FIXED' }, 200);
    expect(await st()).toBe('FAULTY');
    await send('delete', `/maintenance_logs/${b.id}`, 'store', undefined, 200);
    expect(await st()).toBe('AVAILABLE');
  });
  it('B8: simultaneous check-ins and leave requests create exactly one record', async () => {
    const res = await Promise.all(Array.from({ length: 6 }, () => api('post', '/attendance/check-in', 'bob').send({})));
    expect(res.map(r => r.status).sort()).toEqual([201, 409, 409, 409, 409, 409]);
    let mon = time.addDays(time.orgToday(), 1); while (time.dayOfWeek(mon) !== 1) mon = time.addDays(mon, 1);
    const lv = await Promise.all(Array.from({ length: 5 }, () => api('post', '/leave_requests', 'bob').send({ start_date: mon, end_date: mon, leave_type: 'SICK', reason: 'x' })));
    expect(lv.map(r => r.status).sort()).toEqual([201, 409, 409, 409, 409]);
  });
  it('B9: asset roles can pick any staff member, without seeing HR data', async () => {
    const people = (await api('get', '/people', 'store')).body;
    expect(people.map(p => p.id)).toEqual(expect.arrayContaining([ids.saraEmp, ids.bobEmp]));
    expect(Object.keys(people[0]).sort()).toEqual(['department', 'id', 'name']);
    expect((await api('get', '/people', 'sara')).status).toBe(403);
  });
  it('B11: leave across New Year is charged to both years', async () => {
    // 2030-12-30 (Mon) .. 2031-01-03 (Fri): 2 working days in 2030, 3 in 2031
    const r = await send('post', '/leave_requests', 'hr', { user_id: ids.sara, start_date: '2030-12-30', end_date: '2031-01-03', leave_type: 'VACATION', reason: 'trip' }, 201);
    expect(r.days).toBe(5);
    const bal = async y => (await api('get', `/leave-balances/${ids.sara}?year=${y}`, 'hr')).body.find(b => b.leave_type === 'VACATION');
    expect([(await bal(2030)).pending_days, (await bal(2031)).pending_days]).toEqual([2, 3]);
    await send('post', `/leave_requests/${r.id}/decision`, 'hr', { status: 'APPROVED' }, 200);
    expect([(await bal(2030)).used_days, (await bal(2031)).used_days]).toEqual([2, 3]);
    await send('post', `/leave_requests/${r.id}/decision`, 'hr', { status: 'CANCELLED' }, 200);
    expect([(await bal(2030)).used_days, (await bal(2031)).used_days]).toEqual([0, 0]);
  });
  it('B12: staff without a login can have a shift', async () => {
    const e = await send('post', '/employees', 'admin', { name: 'Night Guard', department: 'IT', shift_id: 'SHIFT-SUN', joining_date: '2024-01-01' }, 201);
    const row = (await api('get', '/attendance/summary?month=2026-02', 'admin')).body.rows.find(r => r.employee_id === e.id);
    expect(row.month_working_days).toBe(20);                 // Feb 2026: Sun-Thu
    expect(row.days[1]).not.toBe('O');                        // Sunday 1 Feb is a working day
    expect(row.days[6]).toBe('O');                            // Friday is not
  });
  it('B13: a status filter on a list without a status is ignored', async () => {
    expect((await api('get', '/suppliers?status=OPEN', 'admin')).status).toBe(200);
  });
  it('work queued for after the commit runs once, and never for a rolled-back change', async () => {
    const { withTx } = require('../../server/db');
    const done = [];
    let runs = 0;
    await withTx(async (conn) => {
      conn.afterCommit.push(() => done.push('sent'));
      if (++runs === 1) throw Object.assign(new Error('deadlock'), { errno: 1213 });
    });
    expect([runs, done]).toEqual([2, ['sent']]);
    await withTx(async (conn) => { conn.afterCommit.push(() => done.push('lost')); throw new Error('no'); }).catch(() => {});
    expect(done).toEqual(['sent']);
  });
  it('F: home shows each role only its own parts', async () => {
    const staff = (await api('get', '/home', 'sara')).body;
    expect(staff.approvals).toBeNull();
    expect(staff.inventory).toBeNull();
    expect(staff.away).toBeNull();
    expect(staff.me.balances.length).toBeGreaterThan(0);
    const mgr = (await api('get', '/home', 'mgr')).body;
    expect(mgr.approvals.leave.every(l => l.username !== 'Bob Sales')).toBe(true);        // other department
    const admin = (await api('get', '/home', 'admin')).body;
    expect(admin.approvals.leave.some(l => l.username === 'Bob Sales')).toBe(true);
    expect(admin.inventory.low_stock).toEqual([]);
  });
  it('F: staff see their own payslips only', async () => {
    const month = time.orgToday().slice(0, 7);
    await send('post', '/salary_history', 'admin', { employee_id: ids.saraEmp, month }, 201);
    expect((await api('get', '/my/payslips', 'sara')).body).toMatchObject([{ employee_name: 'Sara Staff' }]);
    expect((await api('get', '/my/payslips', 'bob')).body).toEqual([]);
  });
  it('F: reports respect permission, scope and period', async () => {
    const q = `from=${time.addDays(time.orgToday(), -30)}&to=${time.orgToday()}`;
    expect((await api('get', '/reports', 'sara')).status).toBe(403);
    expect((await api('get', '/reports', 'smgr')).status).toBe(403);
    await send('get', `/reports/payroll?${q}`, 'sara', undefined, 403);
    await send('get', '/reports/attendance?from=2026-01-01&to=2020-01-01', 'admin', undefined, 400);
    await send('get', '/reports/attendance?from=2000-01-01&to=2026-01-01', 'admin', undefined, 400);
    await send('get', '/reports/constructor?' + q, 'admin', undefined, 404);
    await send('get', `/reports/attendance?${q}`, 'sara', undefined, 403);
    const team = await send('get', `/reports/attendance?${q}`, 'mgr', undefined, 200);
    expect(team.rows.map(r => r.name)).toContain('Sara Staff');
    expect(team.rows.every(r => r.department === 'IT')).toBe(true);
    const pay = await send('get', `/reports/payroll?${q}`, 'admin', undefined, 200);
    expect(pay.totals.amount_paid).toBeCloseTo(pay.rows.reduce((a, r) => a + r.amount_paid, 0), 2);
    for (const id of ['leave', 'assets', 'movements']) await send('get', `/reports/${id}?${q}`, 'admin', undefined, 200);
    const csv = await api('get', `/reports/payroll?${q}&format=csv`, 'admin');
    expect(csv.text).toContain('"Net paid"');
  });
  it('F: leaving pays the last month for the days worked and closes the login afterwards', async () => {
    await mkUser('leo', { username: 'leo', full_name: 'Leo Leaver', role: 'STAFF', department: 'IT', base_salary: 44000 });
    await send('put', `/employees/${ids.leoEmp}`, 'hr', { leaving_date: '2020-01-01' }, 400);           // before joining
    await send('put', `/employees/${ids.leoEmp}`, 'hr', { leaving_date: '2026-06-15' }, 200);            // 11 of 22 working days
    expect(await one('SELECT e.is_active AS e, u.is_active AS u FROM employees e JOIN users u ON u.id = e.user_id WHERE e.id = ?', [ids.leoEmp])).toEqual({ e: 0, u: 0 });
    expect((await api('get', '/me', 'leo')).status).toBe(401);
    const row = (await api('get', '/payroll/preview?month=2026-06', 'admin')).body.rows.find(r => r.employee_id === ids.leoEmp);
    expect(row).toMatchObject({ earned_base: 22000, employed_days: 11 });
    expect((await api('get', '/payroll/preview?month=2026-07', 'admin')).body.rows.some(r => r.employee_id === ids.leoEmp)).toBe(false);
    // coming back clears the date; a future date keeps the login until it passes
    await send('put', `/users/${ids.leo}`, 'admin', { is_active: true }, 200);
    expect((await one('SELECT leaving_date FROM employees WHERE id = ?', [ids.leoEmp])).leaving_date).toBeNull();
    await query('UPDATE employees SET leaving_date = ? WHERE id = ?', [time.addDays(time.orgToday(), -1), ids.leoEmp]);
    expect((await api('post', '/login').send({ username: 'leo', password: PW })).status).toBe(401);
    await require('../../server/jobs').runDaily();
    expect((await one('SELECT is_active FROM users WHERE id = ?', [ids.leo])).is_active).toBe(0);
    await send('put', `/employees/${ids.adminEmp}`, 'hr', { leaving_date: '2026-06-15' }, 403);         // not the administrator
  });
  it('F: old audit entries are only removed when a limit is set', async () => {
    await query("INSERT INTO audit_logs (user_id, action, table_name, timestamp) VALUES ('x', 'OLD', 'x', '2020-01-01')");
    const jobs = require('../../server/jobs');
    await jobs.runDaily();
    expect((await one("SELECT COUNT(*) AS c FROM audit_logs WHERE action = 'OLD'")).c).toBe(1);
    await send('post', '/settings', 'admin', { audit_retention_days: 365 }, 200);
    await jobs.runDaily();
    expect((await one("SELECT COUNT(*) AS c FROM audit_logs WHERE action = 'OLD'")).c).toBe(0);
  });
  it('B7: a backup from version 1.x is linked and gets the new permissions', async () => {
    const b = (await api('get', '/backup', 'admin')).body;
    const data = JSON.parse(JSON.stringify(b.data));
    data.employees = [{ id: `EMP-${ids.sara}`, name: 'Sara Staff', department: 'IT', base_salary: 80000, joining_date: '2024-01-14T19:00:00.000Z', is_active: 1 }];
    data.roles = data.roles.map((r) => { const o = { ...r }; delete o.scope; if (o.id === 'HR') o.permissions = 'hr.view,hr.attendance,hr.leaves,hr.salaries,hr.users,hr.departments'; return o; });
    data.attendance = []; data.leave_requests = []; data.leave_balances = []; data.salary_history = [];
    delete data.id_sequences;
    await send('post', '/restore', 'admin', { backup: { meta: { version: 1 }, data } }, 200);
    await login('admin', 'admin');
    const emp = await one('SELECT user_id, joining_date FROM employees WHERE id = ?', [`EMP-${ids.sara}`]);
    expect(emp).toEqual({ user_id: ids.sara, joining_date: '2024-01-15' });
    const role = await one("SELECT scope, permissions FROM roles WHERE id = 'HR'");
    expect(role.scope).toBe('ALL');
    expect(role.permissions).toContain('hr.leaves.approve');
    expect((await one('SELECT COUNT(*) AS c FROM users u WHERE NOT EXISTS (SELECT 1 FROM employees e WHERE e.user_id = u.id)')).c).toBe(0);
  });
});
