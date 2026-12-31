// Rules of attendance, leave and payroll as they are since 3.0.
import { beforeAll, afterAll, beforeEach, describe, it, expect } from 'vitest';
import { HAS_DB, api, ids, boot, shutdown, mkUser, require } from './helpers.js';

const d = HAS_DB ? describe : describe.skip;
let query, settings, time;
const send = async (method, url, who, body, status) => {
  const r = await api(method, url, who).send(body);
  if (status) expect(r.status, `${method} ${url}: ${JSON.stringify(r.body)}`).toBe(status);
  return r.body;
};
const get = async (url, who = 'admin') => { const r = await api('get', url, who); expect(r.status, `${url}: ${JSON.stringify(r.body)}`).toBe(200); return r.body; };
const one = async (sql, p) => (await query(sql, p))[0];
const set = (patch) => send('post', '/settings', 'admin', patch, 200);
const lastAlert = async (who) => (await one('SELECT message, type FROM notifications WHERE recipient_id = ? ORDER BY id DESC LIMIT 1', [ids[who]])) || null;
const alerts = async (who) => Number((await one('SELECT COUNT(*) AS c FROM notifications WHERE recipient_id = ?', [ids[who]])).c);
const record = (key, date, from, to, extra = {}, status = 201) => send('post', '/attendance', 'admin', { employee_id: ids[`${key}Emp`], date, status: 'PRESENT', check_in: from && `${date} ${from}:00`, check_out: to && `${date} ${to}:00`, ...extra }, status);
const row = async (month, key) => (await get(`/attendance/summary?month=${month}`)).rows.find(r => r.employee_id === ids[`${key}Emp`]);
const pay = async (month, key) => (await get(`/payroll/preview?month=${month}`)).rows.find(r => r.employee_id === ids[`${key}Emp`]);
let today;
const nextMonday = (from) => { let x = time.addDays(from, 1); while (time.dayOfWeek(x) !== 1) x = time.addDays(x, 1); return x; };
const ago = (hours) => { const t = new Date(Date.now() - hours * 3600000); return time.orgNow(t); };

beforeAll(async () => {
  if (!HAS_DB) return;
  ({ query, settings } = await boot());
  time = require('../../server/time');
  today = time.orgToday();
  for (const name of ['IT', 'Sales']) await send('post', '/departments', 'admin', { name }, 201);
  await set({ timezone: 'UTC', timezone_confirmed: true, working_hours_start: '09:00', working_hours_end: '17:00', working_days: '1,2,3,4,5' });
  await mkUser('hr', { username: 'hana', full_name: 'Hana HR', role: 'HR', department: 'IT', base_salary: 100000 });
  await mkUser('boss', { username: 'boss', full_name: 'Bilal Boss', role: 'MANAGER', department: 'IT', base_salary: 100000 });
  await mkUser('sara', { username: 'sara', full_name: 'Sara Staff', role: 'STAFF', department: 'IT', base_salary: 60000, manager_id: ids.boss });
  await mkUser('omar', { username: 'omar', full_name: 'Omar Sales', role: 'STAFF', department: 'Sales', base_salary: 44000 });
}, 60000);
afterAll(shutdown);

d('attendance', () => {
  beforeEach(async () => { await query('DELETE FROM attendance'); await query('DELETE FROM attendance_delete_requests'); });

  it('staff check in only when that is allowed, and from the office network unless they work remotely', async () => {
    await set({ self_checkin: false });
    expect((await send('post', '/attendance/check-in', 'sara', {}, 403)).error).toMatch(/recorded by your manager/);
    await set({ self_checkin: true, checkin_networks: '203.0.113.0/24' });
    expect((await send('post', '/attendance/check-in', 'sara', {}, 403)).error).toMatch(/office network/);
    await send('put', `/users/${ids.sara}`, 'admin', { remote_checkin: true }, 200);
    await send('post', '/attendance/check-in', 'sara', {}, 201);
    await set({ checkin_networks: '203.0.113.0/24\n127.0.0.0/8' });
    await send('post', '/attendance/check-in', 'omar', {}, 201);
    expect((await send('post', '/settings', 'admin', { checkin_networks: '300.1.1.1' }, 400)).field).toBe('checkin_networks');
    expect((await send('post', '/settings', 'admin', { checkin_networks: '10.0.0.0/64' }, 400)).field).toBe('checkin_networks');
    await set({ checkin_networks: '' });
  });
  it('the general shift uses the late limit from the settings', () => {
    const { classify } = require('../../server/services/attendance'), { defaultShift } = require('../../server/services/people');
    expect(classify('2026-03-02 09:10:00', defaultShift()).status).toBe('PRESENT');
    expect(classify('2026-03-02 09:10:00', { ...defaultShift(), grace: 5 }).status).toBe('LATE');
    expect(defaultShift().grace).toBe(15);
  });
  it('too few hours are half a day; a break is taken off long days', async () => {
    await set({ half_day_hours: 5, min_checkout_hours: 0 });
    let day = today; while ([0, 6].includes(time.dayOfWeek(day))) day = time.addDays(day, -1);
    const put = (hours) => query('INSERT INTO attendance (id, user_id, employee_id, username, date, check_in, status) VALUES (?, ?, ?, ?, ?, ?, ?)', ['A1', ids.sara, ids.saraEmp, 'Sara', day, ago(hours), 'PRESENT']);
    if (day === today) {
      await put(3);
      expect(await send('post', '/attendance/check-out', 'sara', {}, 200)).toMatchObject({ half_day: true, minutes: 180 });
      expect((await one("SELECT status FROM attendance WHERE id = 'A1'")).status).toBe('HALF-DAY');
    }
    await set({ half_day_hours: 0, break_minutes: 60 });
    await record('omar', '2026-03-02', '09:00', '18:00'); await record('omar', '2026-03-03', '09:00', '13:00');
    expect(await row('2026-03', 'omar')).toMatchObject({ hours: 12, day_hours: 7, overtime: 1 });
    await set({ break_minutes: 0 });
  });
  it('someone who forgot to check out yesterday does not close it with a night of work', async () => {
    await query('INSERT INTO attendance (id, user_id, employee_id, username, date, check_in, status) VALUES (?, ?, ?, ?, ?, ?, ?)', ['OLD', ids.sara, ids.saraEmp, 'Sara', time.addDays(today, -1), ago(23), 'PRESENT']);
    expect((await send('post', '/attendance/check-out', 'sara', {}, 400)).error).toMatch(/correction/);
    expect((await get('/home', 'sara')).me.attendance).toMatchObject({ open: null, forgotten: { id: 'OLD' } });
    // Reminded once, or closed at the end of the shift.
    const { closeForgotten } = require('../../server/services/attendance'), { remindOnce } = require('../../server/services/reminders'), { withTx } = require('../../server/db');
    await query('UPDATE attendance SET date = ?, check_in = ? WHERE id = ?', [time.addDays(today, -2), `${time.addDays(today, -2)} 09:00:00`, 'OLD']);
    const before = await alerts('sara');
    await withTx(c => closeForgotten(c, remindOnce)); await withTx(c => closeForgotten(c, remindOnce));
    expect(await alerts('sara')).toBe(before + 1);
    expect((await one("SELECT check_out FROM attendance WHERE id = 'OLD'")).check_out).toBe(null);
    await set({ forgotten_checkout: 'SHIFT_END' });
    await withTx(c => closeForgotten(c, remindOnce));
    expect(String((await one("SELECT check_out FROM attendance WHERE id = 'OLD'")).check_out)).toBe(`${time.addDays(today, -2)} 17:00:00`);
    await set({ forgotten_checkout: 'ASK' });
  });
  it('the own card knows today and a check-out that was forgotten', async () => {
    expect(await get('/attendance/me', 'sara')).toMatchObject({ today: null, open: null, forgotten: null });
    const before = time.addDays(today, -2);
    await record('sara', before, '09:00', null);
    expect((await get('/attendance/me', 'sara')).forgotten).toMatchObject({ date: before });
    await send('post', '/attendance/check-in', 'sara', {}, 201);
    const mine = await get('/attendance/me', 'sara');
    expect(mine.today.check_in).toBeTruthy();
    expect((await get('/attendance/me', 'omar')).today).toBe(null);
  });
  it('being late often costs half a day when the administrator set that', async () => {
    for (const day of ['2026-03-02', '2026-03-03', '2026-03-04']) await record('omar', day, '09:40', '17:00', { status: 'LATE' });
    expect(await row('2026-03', 'omar')).toMatchObject({ late: 3, late_days: 0 });
    await set({ lates_per_half_day: 3, attendance_start_date: '2030-01-01' });
    expect(await row('2026-03', 'omar')).toMatchObject({ late: 3, late_days: 0.5, unpaid_days: 0.5 });
    await set({ lates_per_half_day: 0, attendance_start_date: '' });
  });
  it('entries must fit the day and the employment', async () => {
    await record('omar', '2023-05-02', '09:00', '17:00', {}, 400);                                          // before joining
    await send('post', '/attendance', 'admin', { employee_id: ids.omarEmp, date: '2026-03-02', check_in: '2026-03-09 09:00:00' }, 400);
    await send('post', '/attendance', 'admin', { employee_id: ids.omarEmp, date: '2026-03-02', check_in: '2026-03-02 09:00:00', check_out: '2026-03-04 09:00:00' }, 400);
    await send('post', '/attendance', 'admin', { employee_id: ids.omarEmp, date: '2026-03-02', check_out: '2026-03-02 17:00:00' }, 400);
  });
  it('staff ask for corrections; the decision applies them', async () => {
    let day = time.addDays(today, -1); while ([0, 6].includes(time.dayOfWeek(day))) day = time.addDays(day, -1);
    const id = (await record('sara', day, '11:00', null, { status: 'LATE' })).id;
    await send('post', '/attendance_delete_requests', 'omar', { kind: 'CHANGE', attendance_id: id, check_in: `${day} 09:00:00`, reason: 'mine' }, 403);
    const r = await send('post', '/attendance_delete_requests', 'sara', { kind: 'CHANGE', attendance_id: id, check_in: `${day} 09:00:00`, check_out: `${day} 17:30:00`, reason: 'Forgot my phone' }, 201);
    expect((await lastAlert('boss')).message).toMatch(/Sara Staff asks to correct.*09:00 to 17:30.*Forgot my phone/);
    await send('post', '/attendance_delete_requests', 'sara', { kind: 'REMOVE', attendance_id: id, reason: 'again' }, 409);
    await send('post', `/attendance_delete_requests/${r.id}/decision`, 'sara', { status: 'APPROVED' }, 403);
    expect((await get('/home', 'boss')).approvals.corrections).toHaveLength(1);
    await send('post', `/attendance_delete_requests/${r.id}/decision`, 'boss', { status: 'APPROVED', note: 'Fine' }, 200);
    expect(await one('SELECT status, check_in, check_out FROM attendance WHERE id = ?', [id])).toMatchObject({ status: 'PRESENT', check_in: `${day} 09:00:00`, check_out: `${day} 17:30:00` });
    expect((await lastAlert('sara')).message).toMatch(/approved. Fine/);
    // a day without an entry
    let other = time.addDays(day, -1); while ([0, 6].includes(time.dayOfWeek(other))) other = time.addDays(other, -1);
    const a = await send('post', '/attendance_delete_requests', 'sara', { kind: 'ADD', date: other, check_in: `${other} 09:50:00`, check_out: `${other} 17:00:00`, reason: 'Card did not work' }, 201);
    await send('post', `/attendance_delete_requests/${a.id}/decision`, 'boss', { status: 'APPROVED' }, 200);
    expect((await one('SELECT status FROM attendance WHERE employee_id = ? AND date = ?', [ids.saraEmp, other])).status).toBe('LATE');
    await send('post', '/attendance_delete_requests', 'sara', { kind: 'ADD', date: '2026-01-05', check_in: '2026-01-05 09:00:00', reason: 'long ago' }, time.addDays(today, -31) > '2026-01-05' ? 400 : 201);
    // withdrawing
    const w = await send('post', '/attendance_delete_requests', 'sara', { kind: 'REMOVE', attendance_id: id, reason: 'mistake' }, 201);
    await send('delete', `/attendance_delete_requests/${w.id}`, 'omar', undefined, 400);
    await send('delete', `/attendance_delete_requests/${w.id}`, 'sara', undefined, 200);
  });
});

d('leave', () => {
  const ask = (who, body, status = 201) => send('post', '/leave_requests', who, { leave_type: 'VACATION', reason: 'x', ...body }, status);
  const bal = async (key, year, type = 'VACATION') => (await get(`/leave-balances/${ids[`${key}Emp`]}?kind=employee&year=${year}`)).find(b => b.leave_type === type);
  const clear = async () => { await query('DELETE FROM leave_requests'); await query('DELETE FROM leave_balances'); };
  beforeEach(clear);

  it('own requests follow the time limits; managers may record anything', async () => {
    const old = time.addDays(today, -60), far = time.addDays(today, 500);
    expect((await ask('sara', { start_date: old, end_date: old }, 400)).error).toMatch(/at most 31 days back/);
    expect((await ask('sara', { start_date: far, end_date: far }, 400)).error).toMatch(/days ahead/);
    const mon = nextMonday(today), type = await one("SELECT id FROM lookup_options WHERE category = 'LEAVE_TYPE' AND value = 'VACATION'");
    await send('put', `/lookup_options/${type.id}`, 'admin', { notice_days: 30 }, 200);
    expect((await ask('sara', { start_date: mon, end_date: mon }, 400)).error).toMatch(/at least 30 days ahead/);
    let past = old; while ([0, 6].includes(time.dayOfWeek(past))) past = time.addDays(past, 1);
    expect(await ask('boss', { user_id: ids.sara, start_date: past, end_date: past, approve: true })).toMatchObject({ status: 'APPROVED', days: 1 });
    expect((await lastAlert('sara')).message).toMatch(/approved/);
    await send('put', `/lookup_options/${type.id}`, 'admin', { notice_days: null }, 200);
    await ask('sara', { start_date: mon, end_date: mon });
    expect((await lastAlert('boss')).message).toMatch(/Sara Staff asks for .* \(1 day\)/);
    expect((await get('/notifications', 'boss'))[0]).toMatchObject({ link: 'leaves', is_read: false });
  });
  it('nobody takes leave before joining or after the last day', async () => {
    const mon = nextMonday(today);
    await send('put', `/employees/${ids.omarEmp}`, 'admin', { leaving_date: time.addDays(mon, 1) }, 200);
    expect((await ask('omar', { start_date: mon, end_date: time.addDays(mon, 3) }, 400)).error).toMatch(/leaves on/);
    await send('put', `/employees/${ids.omarEmp}`, 'admin', { leaving_date: null }, 200);
  });
  it('two approvals: the manager first, then someone who sees everyone', async () => {
    await set({ leave_approval: 'TWO' });
    const mon = nextMonday(today), { id } = await ask('sara', { start_date: mon, end_date: mon });
    expect(await send('post', `/leave_requests/${id}/decision`, 'boss', { status: 'APPROVED' }, 200)).toMatchObject({ first_approved: true, status: 'PENDING' });
    expect((await lastAlert('hr')).message).toMatch(/Your approval is needed as well/);
    expect((await get('/home', 'boss')).approvals.leave).toHaveLength(0);
    await send('post', `/leave_requests/${id}/decision`, 'boss', { status: 'APPROVED' }, 400);
    expect(await send('post', `/leave_requests/${id}/decision`, 'hr', { status: 'APPROVED' }, 200)).toMatchObject({ status: 'APPROVED' });
    expect(await bal('sara', time.dayOfWeek(mon) && Number(mon.slice(0, 4)))).toMatchObject({ used_days: 1 });
    await set({ leave_approval: 'ONE' });
  });
  it('people give back approved leave that has not started', async () => {
    const mon = nextMonday(today), { id } = await ask('sara', { start_date: mon, end_date: mon });
    await send('post', `/leave_requests/${id}/decision`, 'boss', { status: 'APPROVED' }, 200);
    await set({ leave_self_cancel: false });
    await send('post', `/leave_requests/${id}/decision`, 'sara', { status: 'CANCELLED' }, 403);
    await set({ leave_self_cancel: true });
    await send('post', `/leave_requests/${id}/decision`, 'sara', { status: 'CANCELLED' }, 200);
    expect((await lastAlert('boss')).message).toMatch(/Sara Staff cancelled/);
    expect((await bal('sara', Number(mon.slice(0, 4)))).used_days).toBe(0);
    await send('post', `/leave_requests/${id}/decision`, 'sara', { status: 'APPROVED' }, 400);
  });
  it('days can be counted by the calendar', async () => {
    const mon = nextMonday(today), week = { start_date: mon, end_date: time.addDays(mon, 7) };
    expect((await ask('sara', week)).days).toBe(6);
    await clear(); await set({ leave_counting: 'CALENDAR' });
    expect((await ask('sara', week)).days).toBe(8);
    await set({ leave_counting: 'WORKING' });
  });
  it('the form can say what a request takes before it is sent', async () => {
    const mon = nextMonday(today), q = (extra = '') => `/leave-days?leave_type=VACATION&start_date=${mon}&end_date=${time.addDays(mon, 7)}${extra}`;
    expect(await get(q(), 'sara')).toMatchObject({ days: 6 });
    expect(await get(`/leave-days?leave_type=VACATION&start_date=${mon}&end_date=${mon}&half_day=true`, 'sara')).toMatchObject({ days: 0.5 });
    expect((await send('get', `/leave-days?leave_type=VACATION&start_date=${time.addDays(mon, 3)}&end_date=${mon}`, 'sara', undefined, 400)).error).toBeTruthy();
    await send('get', q(`&employee_id=${ids.omarEmp}`), 'sara', undefined, 403);
    await send('get', q(`&employee_id=${ids.omarEmp}`), 'boss', undefined, 403);                       // another department
    expect(await get(q(`&employee_id=${ids.saraEmp}`), 'boss')).toMatchObject({ days: 6 });
    const { id } = await ask('sara', { start_date: mon, end_date: mon });
    await send('get', `/leave-days?leave_type=VACATION&start_date=${mon}&end_date=${mon}`, 'sara', undefined, 409);
    expect(await get(`/leave-days?id=${id}&leave_type=VACATION&start_date=${mon}&end_date=${mon}`, 'sara')).toMatchObject({ days: 1 });
  });
  it('allowances follow the rules until someone sets them: share for new staff, days carried over', async () => {
    const y = Number(today.slice(0, 4)), type = await one("SELECT id, default_days FROM lookup_options WHERE category = 'LEAVE_TYPE' AND value = 'VACATION'");
    await send('put', `/lookup_options/${type.id}`, 'admin', { default_days: 24, carry_forward_max: 5 }, 200);
    // the first leave kept here was last year: 24 - 4 = 20 left, 5 of them move on
    const d1 = `${y - 1}-03-02`;
    await ask('hr', { user_id: ids.sara, start_date: d1, end_date: time.addDays(d1, 6), approve: true });
    const last = await bal('sara', y - 1);
    expect(last).toMatchObject({ total_days: 24, set_by_hand: false });
    expect(await bal('sara', y)).toMatchObject({ total_days: 24, carried_days: 5, remaining_days: 29 });
    expect(await bal('sara', y - 1)).toMatchObject({ carried_days: 0 });
    // by hand, and back to the rules
    await send('post', '/leave-balances', 'hr', { user_id: ids.sara, leave_type: 'VACATION', year: y, total_days: 30, carried_days: 2 }, 200);
    expect(await bal('sara', y)).toMatchObject({ total_days: 30, carried_days: 2, set_by_hand: true, carried_by_hand: true, rule_days: 24, rule_carried: 5 });
    await send('post', '/leave-balances', 'hr', { user_id: ids.sara, leave_type: 'VACATION', year: y, total_days: '', carried_days: '' }, 200);
    expect(await bal('sara', y)).toMatchObject({ total_days: 24, carried_days: 5, set_by_hand: false });
    // joined in October: 3 of 12 months
    await set({ leave_prorate: true });
    const e = await send('post', '/employees', 'admin', { name: 'New Person', department: 'IT', joining_date: `${y}-10-10` }, 201);
    ids.newEmp = e.id;
    expect(await bal('new', y)).toMatchObject({ total_days: 6, carried_days: 0 });
    await set({ leave_prorate: false });
    expect((await get('/leave-balances?year=' + y, 'boss')).map(p => p.name)).toEqual(expect.arrayContaining(['Sara Staff']));
    expect((await get('/leave-balances?year=' + y, 'boss')).map(p => p.name)).not.toContain('Omar Sales');
    await send('put', `/lookup_options/${type.id}`, 'admin', { default_days: type.default_days, carry_forward_max: null }, 200);
  });
  it('a holiday added later gives the day back, and takes it again when removed', async () => {
    const mon = nextMonday(today), y = Number(mon.slice(0, 4));
    await ask('hr', { user_id: ids.sara, start_date: mon, end_date: time.addDays(mon, 4), approve: true });
    expect((await bal('sara', y)).used_days).toBe(5);
    const hol = await send('post', '/holidays', 'admin', { date: time.addDays(mon, 1), label: 'Extra day', type: 'PUBLIC' }, 201);
    expect(hol.leave_changed).toBe(1);
    expect((await bal('sara', y)).used_days).toBe(4);
    await send('delete', `/holidays/${hol.id}`, 'admin', undefined, 200);
    expect((await bal('sara', y)).used_days).toBe(5);
  });
  it('the calendar shows colleagues only when the administrator allows it, never the kind of leave', async () => {
    const mon = nextMonday(today), month = mon.slice(0, 7);
    await ask('hr', { user_id: ids.boss, start_date: mon, end_date: mon, leave_type: 'SICK', approve: true });
    expect((await get(`/leave-calendar?month=${month}`, 'sara')).rows).toHaveLength(0);
    await set({ leave_visible: 'DEPARTMENT' });
    const rows = (await get(`/leave-calendar?month=${month}`, 'sara')).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ username: 'Bilal Boss', leave_type: null, self: false });
    expect((await get(`/leave-calendar?month=${month}`, 'omar')).rows).toHaveLength(0);
    expect((await get(`/leave-calendar?month=${month}`, 'hr')).rows[0].leave_type).toBe('SICK');
    // Somebody who decides about the leave of a few people sees at least what their staff see.
    await ask('hr', { user_id: ids.omar, start_date: mon, end_date: mon, leave_type: 'SICK', approve: true });
    const seen = async () => (await get(`/leave-calendar?month=${month}`, 'boss')).rows.map(r => [r.username, r.leave_type]).sort();
    expect(await seen()).toEqual([['Bilal Boss', 'SICK']]);
    await set({ leave_visible: 'ALL' });
    expect(await seen()).toEqual([['Bilal Boss', 'SICK'], ['Omar Sales', null]]);
    await set({ leave_visible: 'NONE' });
  });
});

d('payroll', () => {
  beforeEach(async () => { for (const t of ['salary_history', 'attendance', 'leave_requests', 'payroll_adjustments', 'loans', 'loan_payments', 'employee_components', 'salary_components']) await query(`DELETE FROM \`${t}\``); await set({ pf_amount: 0 }); });
  const month = '2026-03';                                                              // 22 working days, 31 days

  it('allowances and deductions follow the general rule and the personal amounts', async () => {
    const part = async (body) => (await send('post', '/salary_components', 'admin', body, 201)).id;
    const house = await part({ label: 'House rent', kind: 'EARNING', method: 'PERCENT', amount: 10, applies_to: 'ALL' });
    const car = await part({ label: 'Car', kind: 'EARNING', method: 'FIXED', amount: 5000, applies_to: 'SELECTED' });
    await part({ label: 'Income tax', kind: 'DEDUCTION', method: 'FIXED', amount: 1000, applies_to: 'ALL' });
    expect(await pay(month, 'sara')).toMatchObject({ allowances: [{ label: 'House rent', amount: 6000 }], other_deductions: [{ label: 'Income tax', amount: 1000 }], net: 65000 });
    await send('put', `/employees/${ids.saraEmp}/salary`, 'sara', { parts: [] }, 403);
    await send('put', `/employees/${ids.saraEmp}/salary`, 'admin', { parts: [{ id: house, applies: false }, { id: car, applies: true, amount: 7000 }] }, 200);
    expect((await pay(month, 'sara')).allowances).toEqual([{ id: car, label: 'Car', amount: 7000 }]);
    const o = await get(`/employees/${ids.saraEmp}/salary`);
    expect(o.parts.map(p => [p.label, p.applies, p.amount])).toEqual(expect.arrayContaining([['House rent', false, 0], ['Car', true, 7000], ['Income tax', true, 1000]]));
    await send('put', `/employees/${ids.saraEmp}/salary`, 'admin', { parts: [{ id: house, applies: true, amount: '' }, { id: car, applies: false }] }, 200);
    expect((await pay(month, 'sara')).net).toBe(65000);
  });
  it('a raise counts from its month on; older months keep the old salary', async () => {
    await send('put', `/employees/${ids.saraEmp}/salary`, 'admin', { base_salary: 70000, from_month: '2026-04', reason: 'Promotion' }, 200);
    expect([(await pay('2026-03', 'sara')).base, (await pay('2026-04', 'sara')).base]).toEqual([60000, 70000]);
    expect((await get(`/employees/${ids.saraEmp}/salary`)).rates.map(r => [r.from_month, r.base_salary])).toEqual([['2026-04', 70000], [null, 60000]]);
    // from the staff form, and one that starts next month
    await send('put', `/employees/${ids.saraEmp}`, 'admin', { base_salary: 72000, salary_from: '2026-05' }, 200);
    const later = time.addDays(`${today.slice(0, 7)}-28`, 10).slice(0, 7);
    await send('put', `/employees/${ids.saraEmp}/salary`, 'admin', { base_salary: 99000, from_month: later }, 200);
    expect((await one('SELECT base_salary FROM employees WHERE id = ?', [ids.saraEmp])).base_salary).toBe(72000);
    await query('UPDATE salary_rates SET from_month = ?, id = ? WHERE employee_id = ? AND from_month = ?', [today.slice(0, 7), `${ids.saraEmp}:${today.slice(0, 7)}`, ids.saraEmp, later]);
    await require('../../server/jobs').runDaily();
    expect((await one('SELECT base_salary FROM employees WHERE id = ?', [ids.saraEmp])).base_salary).toBe(99000);
    await query('DELETE FROM salary_rates'); await query('UPDATE employees SET base_salary = 60000 WHERE id = ?', [ids.saraEmp]);
  });
  it('overtime is suggested from attendance, with its own rate on days off', async () => {
    await set({ overtime: 'SUGGEST', overtime_rate: 1.5, overtime_rate_off: 2, overtime_after: 30, break_minutes: 0 });
    await record('omar', '2026-03-02', '09:00', '19:00'); await record('omar', '2026-03-03', '09:00', '17:20'); await record('omar', '2026-03-07', '10:00', '14:00');
    await query("UPDATE settings SET attendance_start_date = '2030-01-01'"); await settings.load();
    // 44000 / 22 days / 8 hours = 250 an hour: 2 h x 1.5 + 4 h x 2
    expect(await pay(month, 'omar')).toMatchObject({ overtime_info: { hours: 2, hours_off: 4, amount: 2750 }, suggested: { overtime: 2750 }, overtime: 2750, net: 46750 });
    await set({ overtime: 'OFF' });
    expect((await pay(month, 'omar')).net).toBe(44000);
    await query('UPDATE settings SET attendance_start_date = NULL'); await settings.load();
  });
  it('nothing is taken off for a day off, whatever was entered for it', async () => {
    await query("UPDATE settings SET attendance_start_date = '2030-01-01'"); await settings.load();
    await record('omar', '2026-03-07', '10:00', '13:00', { status: 'HALF-DAY' }); await record('omar', '2026-03-08', '09:00', '17:00');
    for (const [date, status] of [['2026-03-14', 'ABSENT'], ['2026-03-15', 'ON-LEAVE']]) await send('post', '/attendance', 'admin', { employee_id: ids.omarEmp, date, status }, 201);
    const row = await pay(month, 'omar');
    expect(row.attendance).toMatchObject({ present: 0, half_day: 0, absent: 0, on_leave: 0, days_off_worked: 1.5, working_days: 22 });
    expect(row).toMatchObject({ unpaid_days: 0, net: 44000 });
    await query('UPDATE settings SET attendance_start_date = NULL'); await settings.load();
  });
  it('drafts are kept, everybody is paid in one step, and the amount is rounded', async () => {
    await set({ salary_rounding: '100' });
    expect(await send('put', `/payroll/${month}/${ids.saraEmp}`, 'hr', { bonus: 1230, notes: 'Eid' }, 200)).toMatchObject({ net: 61200, rounding: -30 });
    expect(await pay(month, 'sara')).toMatchObject({ bonus: 1230, notes: 'Eid', changed: ['bonus'], net: 61200 });
    await send('put', `/payroll/${month}/${ids.hrEmp}`, 'hr', { bonus: 5 }, 403);
    const r = await send('post', `/payroll/${month}/pay`, 'hr', { employee_ids: [ids.saraEmp, ids.omarEmp, 'nobody'], payment_date: '2026-03-31', payment_method: 'CASH', payment_ref: 'March run' }, 200);
    expect(r).toMatchObject({ paid: 2, total: 105200 });
    expect(r.errors).toHaveLength(1);
    expect(await one('SELECT amount_paid, bonus, rounding, payment_method, payment_ref, payment_date, counted_to FROM salary_history WHERE employee_id = ?', [ids.saraEmp]))
      .toMatchObject({ amount_paid: 61200, bonus: 1230, rounding: -30, payment_method: 'CASH', payment_ref: 'March run', payment_date: '2026-03-31', counted_to: '2026-03-31' });
    expect(Number((await one('SELECT COUNT(*) AS c FROM payroll_adjustments')).c)).toBe(0);
    await send('put', `/payroll/${month}/${ids.saraEmp}`, 'hr', { bonus: 9 }, 409);
    expect((await lastAlert('sara')).message).toMatch(/payslip for March 2026/);
    const mine = await get('/my/payslips', 'sara');
    expect(mine[0]).toMatchObject({ amount_paid: 61200, breakdown: { attendance: { working_days: 22 } } });
    expect(mine[0]).not.toHaveProperty('paid_by');
    await set({ salary_rounding: '0' });
  });
  it('the bank gets a list of who is paid how much into which account', async () => {
    await send('put', `/employees/${ids.saraEmp}`, 'admin', { bank_account: 'PK36 0001' }, 200);
    await send('post', `/payroll/${month}/pay`, 'hr', { employee_ids: [ids.saraEmp], payment_date: '2026-03-31', payment_method: 'BANK', payment_ref: 'R-7' }, 200);
    await send('post', `/payroll/${month}/pay`, 'hr', { employee_ids: [ids.omarEmp], payment_date: '2026-03-31', payment_method: 'CASH' }, 200);
    const r = await api('get', `/payroll/${month}/bank-list`, 'hr');
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toMatch(/csv/);
    expect(r.text).toMatch(/Sara Staff.*PK36 0001.*60000.*Paid.*2026-03-31.*R-7/);
    expect(r.text).not.toContain('Omar Sales');                                          // paid in cash
    for (const who of ['sara', 'boss']) await send('get', `/payroll/${month}/bank-list`, who, undefined, 403);
  });
  it('a paid month is locked for attendance until the payslip is undone', async () => {
    const e = await record('sara', '2026-03-10', '09:00', '17:00');
    const slip = await send('post', '/salary_history', 'admin', { employee_id: ids.saraEmp, month, payment_date: '2026-03-31' }, 201);
    expect((await record('sara', '2026-03-11', '09:00', '17:00', {}, 409)).error).toMatch(/already paid for March 2026/);
    await send('put', `/attendance/${e.id}`, 'admin', { status: 'ABSENT' }, 409);
    await send('delete', `/attendance/${e.id}`, 'admin', undefined, 409);
    expect((await get('/attendance/day?date=2026-03-10')).rows.find(r => r.employee_id === ids.saraEmp).locked).toBe(true);
    await set({ lock_paid_months: false });
    await send('put', `/attendance/${e.id}`, 'admin', { status: 'LATE' }, 200);
    await set({ lock_paid_months: true });
    await send('delete', `/salary_history/${slip.id}`, 'admin', undefined, 200);
    await send('put', `/attendance/${e.id}`, 'admin', { status: 'PRESENT' }, 200);
    const log = await one("SELECT details FROM audit_logs WHERE module = 'salary_history' AND action = 'DELETE' ORDER BY id DESC LIMIT 1").catch(() => null);
    if (log) expect(String(log.details)).toMatch(/amount_paid/);
  });
  it('days that turn out unpaid after the payslip are taken from the next one', async () => {
    await set({ attendance_start_date: '2026-03-01' });
    const days = time.eachDay('2026-03-01', '2026-03-31').filter(x => ![0, 6].includes(time.dayOfWeek(x)));
    for (const x of days) await query('INSERT INTO attendance (id, user_id, employee_id, username, date, status) VALUES (?, ?, ?, ?, ?, ?)', [`M-${x}`, ids.omar, ids.omarEmp, 'Omar', x, 'PRESENT']);
    await send('post', '/salary_history', 'admin', { employee_id: ids.omarEmp, month, payment_date: '2026-03-25' }, 201);
    await query("UPDATE attendance SET status = 'ABSENT' WHERE id IN ('M-2026-03-30', 'M-2026-03-31')");
    for (const x of time.eachDay('2026-04-01', '2026-04-30').filter(y => ![0, 6].includes(time.dayOfWeek(y)))) await query('INSERT INTO attendance (id, user_id, employee_id, username, date, status) VALUES (?, ?, ?, ?, ?, ?)', [`M-${x}`, ids.omar, ids.omarEmp, 'Omar', x, 'PRESENT']);
    expect(await pay('2026-04', 'omar')).toMatchObject({ carry: { month: '2026-03', days: 2, amount: 4000 }, suggested: { deduction: 4000 }, net: 40000 });
    await query("UPDATE attendance SET status = 'PRESENT' WHERE id LIKE 'M-2026-03%'");
    expect((await pay('2026-04', 'omar')).carry).toBe(null);
    await set({ attendance_start_date: '' });
  });
  it('one day can be worth a thirtieth of the salary', async () => {
    await set({ attendance_start_date: '2026-03-01' });
    for (const x of time.eachDay('2026-03-02', '2026-03-31').filter(y => ![0, 6].includes(time.dayOfWeek(y)))) await query('INSERT INTO attendance (id, user_id, employee_id, username, date, status) VALUES (?, ?, ?, ?, ?, ?)', [`T-${x}`, ids.sara, ids.saraEmp, 'Sara', x, x === '2026-03-03' ? 'ABSENT' : 'PRESENT']);
    await set({ day_rate: 'THIRTY' });
    expect((await pay(month, 'sara')).suggested.deduction).toBe(2000);
    await set({ day_rate: 'CALENDAR' });
    expect((await pay(month, 'sara')).suggested.deduction).toBe(1935.48);
    await set({ day_rate: 'WORKING', attendance_start_date: '' });
  });
  it('nobody improves their own payslip', async () => {
    await send('post', '/salary_history', 'hr', { employee_id: ids.hrEmp, month, bonus: 1 }, 403);
    await send('post', '/salary_history', 'hr', { employee_id: ids.hrEmp, month }, 201);
    const id = (await one('SELECT id FROM salary_history WHERE employee_id = ?', [ids.hrEmp])).id;
    await send('delete', `/salary_history/${id}`, 'hr', undefined, 403);
  });
  it('advances are asked for, approved, and paid back from the salary', async () => {
    await set({ loan_max_salaries: 1 });
    await send('post', '/loans', 'sara', { amount: 70000, reason: 'Wedding' }, 400);
    const { id } = await send('post', '/loans', 'sara', { amount: 30000, instalment: 12000, start_month: '2026-02', reason: 'Wedding' }, 201);
    await send('post', '/loans', 'sara', { amount: 10, reason: 'More' }, 409);
    expect((await lastAlert('hr')).message).toMatch(/asks for an advance of .* 30,000. Reason: Wedding/);
    await send('post', `/loans/${id}/decision`, 'sara', { status: 'APPROVED' }, 403);
    expect((await get('/home', 'hr')).approvals.loans).toHaveLength(1);
    await send('post', `/loans/${id}/decision`, 'hr', { status: 'APPROVED' }, 200);
    expect((await get('/home', 'sara')).me.loans[0]).toMatchObject({ balance: 30000, status: 'ACTIVE' });
    expect(await pay('2026-02', 'sara')).toMatchObject({ suggested: { loan: 12000 }, net: 48000 });
    const slip = await send('post', '/salary_history', 'hr', { employee_id: ids.saraEmp, month: '2026-02' }, 201);
    expect((await one('SELECT balance FROM loans WHERE id = ?', [id])).balance).toBe(18000);
    await send('delete', `/salary_history/${slip.id}`, 'hr', undefined, 200);
    expect((await one('SELECT balance FROM loans WHERE id = ?', [id])).balance).toBe(30000);
    await send('post', '/salary_history', 'hr', { employee_id: ids.saraEmp, month: '2026-02' }, 201);
    await send('post', `/loans/${id}/payments`, 'hr', { amount: 20000 }, 400);
    await send('post', `/loans/${id}/payments`, 'hr', { amount: 8000, note: 'Cash' }, 201);
    await send('post', '/salary_history', 'hr', { employee_id: ids.saraEmp, month: '2026-03' }, 201);
    expect(await one('SELECT balance, status FROM loans WHERE id = ?', [id])).toEqual({ balance: 0, status: 'PAID' });
    expect((await get('/my/loans', 'sara'))[0].payments.map(p => p.amount)).toEqual([12000, 8000, 10000]);
    await send('delete', `/loans/${id}`, 'hr', undefined, 409);
    await send('post', '/loans', 'boss', { employee_id: ids.saraEmp, amount: 5 }, 403);
    await set({ loan_max_salaries: 0, loan_requests: false });
    await send('post', '/loans', 'sara', { amount: 10, reason: 'x' }, 403);
    await set({ loan_requests: true });
  });
  it('the last payslip takes everything that is still open', async () => {
    const l = await send('post', '/loans', 'hr', { employee_id: ids.omarEmp, kind: 'LOAN', amount: 20000, instalment: 1000, start_month: '2026-03' }, 201);
    expect((await pay(month, 'omar')).suggested.loan).toBe(1000);
    await query("UPDATE employees SET leaving_date = '2026-03-31' WHERE id = ?", [ids.omarEmp]);
    expect((await pay(month, 'omar')).suggested.loan).toBe(20000);
    await query('UPDATE employees SET leaving_date = NULL WHERE id = ?', [ids.omarEmp]);
    await send('post', `/loans/${l.id}/write-off`, 'hr', { note: '' }, 400);
    await send('post', `/loans/${l.id}/write-off`, 'hr', { note: 'Agreed with the owner' }, 200);
  });
});

d('letters, reminders, home and reports', () => {
  it('a letter is filled from the staff record; salaries need their own permission', async () => {
    const letters = await get('/letter_templates', 'hr'), l = await get(`/employees/${ids.saraEmp}/letters/LET-SALARY`, 'hr');
    expect(letters.length).toBe(3);
    expect(l.body).toMatch(/Sara Staff has been working at .* since 15 January 2024/);
    expect(l.body).toMatch(/60,000/);
    expect(l.missing).toContain('job title');
    await api('get', `/employees/${ids.saraEmp}/letters/LET-SALARY`, 'sara').expect(403);
    await send('put', `/users/${ids.boss}`, 'admin', { permission_overrides: { add: ['hr.letters'], remove: [] } }, 200);
    expect((await api('get', `/employees/${ids.saraEmp}/letters/LET-SALARY`, 'boss')).body.error).toMatch(/See salaries/);
    await api('get', `/employees/${ids.omarEmp}/letters/LET-EXPERIENCE`, 'boss').expect(403);
    await send('put', `/users/${ids.boss}`, 'admin', { permission_overrides: null }, 200);
  });
  it('reminders are sent once, to the people responsible', async () => {
    const run = () => require('../../server/db').withTx(require('../../server/services/reminders').run);
    await query("INSERT INTO employee_documents (id, employee_id, type, title, expires_on, original_filename, stored_filename, size) VALUES ('D1', ?, 'ID_COPY', 'Passport', ?, 'p.pdf', 'p.pdf', 1)", [ids.saraEmp, time.addDays(today, 10)]);
    await query('UPDATE employees SET joining_date = ?, probation_months = 3 WHERE id = ?', [time.addDays(today, -85), ids.newEmp]);
    await query("INSERT INTO items (id, name, status, warranty) VALUES ('W1', 'Printer', 'AVAILABLE', ?)", [time.addDays(today, 5)]);
    const before = await alerts('hr');
    await run();
    expect(await alerts('hr')).toBeGreaterThan(before);
    const texts = Array.from(await query('SELECT message FROM notifications WHERE recipient_id = ?', [ids.hr]), r => r.message).join('\n');
    expect(texts).toMatch(/Passport of Sara Staff: ends/);
    expect(texts).toMatch(/New Person: /);
    const after = await alerts('hr');
    await run();
    expect(await alerts('hr')).toBe(after);
    const home = await get('/home', 'hr');
    expect(home.people.documents[0]).toMatchObject({ name: 'Sara Staff', what: 'Passport' });
    expect(home.people.probation.map(p => p.name)).toContain('New Person');
    expect((await get('/home', 'sara')).people).toBe(null);
  });
  it('home: first steps for the administrator, birthdays when allowed, announcements to confirm', async () => {
    expect((await get('/home')).setup.find(x => x.id === 'staff').done).toBe(true);
    await set({ setup_hidden: true });
    expect((await get('/home')).setup).toBe(null);
    await query('UPDATE employees SET date_of_birth = ? WHERE id = ?', [`1990${time.addDays(today, 2).slice(4)}`.replace('02-29', '03-01'), ids.omarEmp]);
    expect((await get('/home', 'sara')).people).toBe(null);
    await set({ show_birthdays: true });
    expect((await get('/home', 'sara')).people.birthdays[0]).toMatchObject({ name: 'Omar Sales' });
    expect(JSON.stringify((await get('/home', 'sara')).people)).not.toContain('1990');
    await set({ show_birthdays: false });
    const a = await send('post', '/announcements', 'hr', { title: 'New policy', body: 'Read', audience: 'DEPT', audience_value: 'IT', needs_ack: true }, 201);
    expect((await get('/home', 'sara')).me.to_acknowledge).toHaveLength(1);
    expect((await get('/home', 'omar')).me.to_acknowledge).toHaveLength(0);
    await send('post', `/announcements/${a.id}/ack`, 'sara', {}, 200);
    expect((await get('/home', 'sara')).me.to_acknowledge).toHaveLength(0);
    expect((await get('/home', 'boss')).team).toMatchObject({ total: expect.any(Number) });
  });
  it('department budgets and names for pickers stay with the people who need them', async () => {
    const dep = (await get('/departments')).find(x => x.name === 'IT');
    await send('put', `/departments/${dep.id}`, 'admin', { budget_allocated: 5000 }, 200);
    expect((await get('/departments')).find(x => x.name === 'IT').budget_allocated).toBe(5000);
    expect((await get('/departments', 'sara')).find(x => x.name === 'IT')).not.toHaveProperty('budget_allocated');
    await send('get', '/people', 'sara', undefined, 403);
    await send('put', `/users/${ids.sara}`, 'admin', { permission_overrides: { add: ['hr.loans'], remove: [] } }, 200);
    expect((await get('/people', 'sara')).map(p => p.name)).toEqual(['Sara Staff']);
    await send('put', `/users/${ids.sara}`, 'admin', { permission_overrides: { add: [], remove: [] } }, 200);
    expect((await get('/people')).length).toBeGreaterThan(3);
  });
  it('every report runs, for each role that may see it', async () => {
    for (const who of ['admin', 'hr', 'boss']) for (const r of await get('/reports', who)) await get(`/reports/${r.id}?from=2026-01-01&to=2026-12-31`, who);
    expect((await get('/reports', 'hr')).map(r => r.id)).toEqual(expect.arrayContaining(['bank', 'fund', 'loans', 'staff', 'documents', 'leave_days']));
    const bank = await get('/reports/bank?from=2026-01-01&to=2026-12-31', 'hr');
    expect(bank.columns.map(c => c.key)).toContain('bank_account');
    await set({ pf_label: 'Pension', module_loans: false });
    expect((await get('/reports', 'hr')).find(r => r.id === 'fund').title).toBe('Pension');
    expect((await get('/reports', 'hr')).map(r => r.id)).not.toContain('loans');
    await send('get', '/reports/loans?from=2026-01-01&to=2026-12-31', 'hr', undefined, 404);
    await set({ pf_label: 'Provident fund', module_loans: true });
  });
});
