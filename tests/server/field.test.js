// What a real office ran into in its first month (field test, 2.2).
import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import { HAS_DB, api, ids, boot, shutdown, mkUser, require, PW } from './helpers.js';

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
  for (const name of ['IT', 'Production']) await send('post', '/departments', 'admin', { name }, 201);
  await mkUser('hr', { username: 'ayesha', full_name: 'Ayesha HR', role: 'HR', department: 'IT', base_salary: 100000 });
  await mkUser('sana', { username: 'sana', full_name: 'Sana Dev', role: 'STAFF', department: 'IT', base_salary: 110000 });
}, 60000);
afterAll(shutdown);

d('field test', () => {
  it('imports a staff list with the office\'s own headings and formats', async () => {
    const csv = ['Sr#,Employee Name,Dept,Designation,Salary,Date of Joining,Mobile,CNIC,Status',
      '1,Imran Shah,production,Machine Operator,"42,000",17/06/2023,0300-1234567,42101-1234567-1,Active',
      '2,Hina Malik,Sales,Executive,Rs. 85000/-,5-Jan-2025,,,Active',
      '3,Bad Date,IT,Clerk,"30,000",31/02/2025,,,Active'].join('\n');
    const r = await send('post', '/employees/import', 'hr', { csv }, 200);
    expect(r).toMatchObject({ created: 2, failed: 1, ignored_columns: ['Sr#'] });
    expect(r.errors[0]).toMatch(/Row 4.*31\/02\/2025/);
    expect(r.notes[0]).toContain('Sales');
    expect(await one("SELECT department, role, base_salary, joining_date, phone, national_id, is_active FROM employees WHERE name = 'Imran Shah'")).toEqual({
      department: 'Production', role: 'Machine Operator', base_salary: 42000, joining_date: '2023-06-17', phone: '0300-1234567', national_id: '42101-1234567-1', is_active: 1
    });
    expect((await one("SELECT base_salary, joining_date FROM employees WHERE name = 'Hina Malik'"))).toEqual({ base_salary: 85000, joining_date: '2025-01-05' });
    // sending the same file again adds nobody
    expect(await send('post', '/employees/import', 'hr', { csv }, 200)).toMatchObject({ created: 0, skipped: 2 });
    ids.imran = (await one("SELECT id FROM employees WHERE name = 'Imran Shah'")).id;
  });
  it('people import only lists they manage; a template is offered', async () => {
    await send('post', '/users/import', 'sana', { csv: 'username\nx' }, 403);
    await send('post', '/items/import', 'hr', { csv: 'name\nx' }, 403);
    expect((await api('get', '/employees/template', 'hr')).status).toBe(200);
    expect((await api('get', '/employees/template', 'sana')).status).toBe(403);
  });
  it('private staff details are hidden from colleagues', async () => {
    await send('put', `/employees/${ids.sanaEmp}`, 'hr', { bank_account: 'PK00', national_id: '1', phone: '0301' }, 200);
    await mkUser('boss', { username: 'boss', full_name: 'Boss', role: 'MANAGER', department: 'IT' });
    const row = (await api('get', '/employees', 'boss')).body.find(e => e.id === ids.sanaEmp);
    expect(row.phone).toBe('0301');
    expect(row).not.toHaveProperty('bank_account');
    expect(row).not.toHaveProperty('national_id');
    await send('post', '/me', 'sana', { phone: '0345', emergency_contact: 'Father 0333', bank_account: 'HACK' }, 200);
    expect(await one('SELECT phone, emergency_contact, bank_account FROM employees WHERE id = ?', [ids.sanaEmp])).toEqual({ phone: '0345', emergency_contact: 'Father 0333', bank_account: 'PK00' });
  });
  it('an administrator can let HR hand out a role; HR cannot promote themselves', async () => {
    const boss = { username: 'mgr2', full_name: 'New Manager', password: PW, role: 'MANAGER', department: 'IT' };
    await send('post', '/users', 'hr', boss, 403);
    await send('put', '/roles/MANAGER', 'admin', { delegable: true }, 200);
    await send('post', '/users', 'hr', boss, 201);
    await send('put', `/users/${ids.hr}`, 'hr', { role: 'MANAGER' }, 403);
  });
  it('days before the company started keeping attendance are not absences', async () => {
    const today = time.orgToday(), y = time.addDays(today, -1);
    const row = async () => (await api('get', `/reports/attendance?from=${time.addDays(today, -10)}&to=${today}`, 'admin')).body.rows.find(r => r.name === 'Imran Shah');
    expect((await row()).absent).toBe(0);                        // never recorded
    await send('post', '/attendance', 'hr', { employee_id: ids.sanaEmp, date: y, status: 'PRESENT' }, 201);
    expect((await row()).absent).toBe(0);                        // recording a colleague changes nothing for him
    await send('post', '/settings', 'admin', { attendance_start_date: time.addDays(today, -10) }, 200);
    expect((await row()).absent).toBeGreaterThan(4);
    await send('post', '/settings', 'admin', { attendance_start_date: '' }, 200);
  });
  it('the whole team\'s day is saved in one go', async () => {
    const date = time.addDays(time.orgToday(), -1);
    const sheet = await send('get', `/attendance/day?date=${date}`, 'hr', undefined, 200);
    expect(sheet.rows.find(r => r.employee_id === ids.sanaEmp).record.status).toBe('PRESENT');
    expect(sheet.rows.find(r => r.employee_id === ids.hrEmp).self).toBe(true);
    const r = await send('post', '/attendance/day', 'hr', { date, entries: [
      { employee_id: ids.imran, status: 'PRESENT', check_in: '22:00', check_out: '06:00' },
      { employee_id: ids.sanaEmp, status: 'HALF-DAY', check_in: '09:00', check_out: '13:00' },
      { employee_id: ids.hrEmp, status: 'PRESENT' }] }, 200);
    expect(r).toMatchObject({ saved: 2, errors: [{ employee_id: ids.hrEmp }] });
    expect((await one('SELECT check_out FROM attendance WHERE employee_id = ?', [ids.imran])).check_out).toBe(`${time.orgToday()} 06:00:00`);
    expect((await one('SELECT COUNT(*) AS c, MAX(status) AS s FROM attendance WHERE employee_id = ?', [ids.sanaEmp]))).toEqual({ c: 1, s: 'HALF-DAY' });
    await send('get', '/attendance/day', 'sana', undefined, 403);
  });
  it('half a day of leave costs half a day', async () => {
    let mon = `${Number(time.orgToday().slice(0, 4)) + 1}-03-01`; while (time.dayOfWeek(mon) !== 1) mon = time.addDays(mon, 1);
    await send('post', '/leave_requests', 'sana', { start_date: mon, end_date: time.addDays(mon, 1), leave_type: 'CASUAL', half_day: true, reason: 'x' }, 400);
    const r = await send('post', '/leave_requests', 'sana', { start_date: mon, end_date: mon, leave_type: 'CASUAL', half_day: true, reason: 'bank' }, 201);
    expect(r.days).toBe(0.5);
    await send('post', `/leave_requests/${r.id}/decision`, 'hr', { status: 'APPROVED' }, 200);
    const b = (await api('get', `/leave-balances/${ids.sana}?year=${mon.slice(0, 4)}`, 'hr')).body.find(x => x.leave_type === 'CASUAL');
    expect(b.used_days).toBe(0.5);
  });
  it('the employee learns why leave was rejected', async () => {
    let mon = `${Number(time.orgToday().slice(0, 4)) + 1}-04-01`; while (time.dayOfWeek(mon) !== 1) mon = time.addDays(mon, 1);
    const r = await send('post', '/leave_requests', 'sana', { start_date: mon, end_date: mon, leave_type: 'CASUAL', reason: 'x' }, 201);
    await send('post', `/leave_requests/${r.id}/decision`, 'hr', { status: 'REJECTED', note: 'Audit week' }, 200);
    expect((await api('get', '/leave_requests', 'sana')).body.find(l => l.id === r.id).decision_note).toBe('Audit week');
    expect((await api('get', '/notifications', 'sana')).body[0].message).toContain('Audit week');
  });
  it('each leave type has its own allowance', async () => {
    const o = await one("SELECT id FROM lookup_options WHERE category = 'LEAVE_TYPE' AND value = 'SICK'");
    await send('put', `/lookup_options/${o.id}`, 'admin', { default_days: 8 }, 200);
    const b = (await api('get', `/leave-balances/${ids.sana}?year=2031`, 'hr')).body;
    expect(b.find(x => x.leave_type === 'SICK').total_days).toBe(8);
    expect(b.find(x => x.leave_type === 'VACATION').total_days).toBe(20);
  });
  it('a six-day week is a setting', async () => {
    await send('post', '/settings', 'admin', { working_days: '1,2,3,4,5,6' }, 200);
    const row = (await api('get', '/attendance/summary?month=2026-06', 'admin')).body.rows.find(r => r.employee_id === ids.imran);
    expect(row.month_working_days).toBe(26);
    await send('post', '/settings', 'admin', { working_days: '' }, 400);
    expect(settings.get().working_days).toBe('1,2,3,4,5,6');
  });
  it('ten chairs are one form, all or nothing', async () => {
    const r = await send('post', '/items/batch', 'admin', { quantity: 3, serials: ['A1', 'A2'], item: { name: 'Chair', category: 'Furniture', cost: 5 } }, 201);
    expect(r.ids).toHaveLength(3);
    await send('post', '/items/batch', 'admin', { quantity: 3, serials: ['B1', 'A2', 'B3'], item: { name: 'Chair 2' } }, 409);
    expect((await one("SELECT COUNT(*) AS c FROM items WHERE name = 'Chair 2'")).c).toBe(0);
    await send('post', '/items/batch', 'sana', { quantity: 1, item: { name: 'x' } }, 403);
  });
});
