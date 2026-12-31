// Version 3: sign-in, devices, two-step codes, access rules, settings and the audit trail.
import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import request from 'supertest';
import { HAS_DB, require, boot, shutdown, api, login, mkUser, ids, PW } from './helpers.js';

const d = HAS_DB ? describe : describe.skip;
let query, settings, app, totp;
const send = async (method, url, who, body, status) => {
  const r = await api(method, url, who).send(body);
  expect(r.status, `${method} ${url} as ${who}: ${JSON.stringify(r.body)}`).toBe(status);
  return r.body;
};
const one = async (sql, p) => (await query(sql, p))[0];
const set = (patch) => send('post', '/settings', 'admin', patch, 200);
const signIn = (body) => api('post', '/login').send({ token: true, password: PW, ...body });

beforeAll(async () => {
  if (!HAS_DB) return;
  ({ query, settings } = await boot());
  app = require('../../server/app').buildApp();
  totp = require('../../server/auth/totp');
  for (const name of ['IT', 'Sales', 'Store']) await send('post', '/departments', 'admin', { name }, 201);
  await send('post', '/roles', 'admin', { id: 'ACCMGR', label: 'Account manager', permissions: ['hr.users', 'hr.view', 'system.roles'], scope: 'ALL' }, 201);
  await send('post', '/roles', 'admin', { id: 'STOREDEPT', label: 'Store', permissions: 'inv.manage,inv.move,inv.dispose,inv.delete,data.export', scope: 'SELF', asset_scope: 'DEPARTMENT' }, 201);
  await mkUser('hr', { username: 'hira', full_name: 'Hira HR', role: 'HR', department: 'IT' });
  await mkUser('mgr', { username: 'mona', full_name: 'Mona Manager', role: 'MANAGER', department: 'IT' });
  await mkUser('sara', { username: 'sara', full_name: 'Sara Staff', role: 'STAFF', department: 'IT', email: 'sara@example.com' });
  await mkUser('omar', { username: 'omar', full_name: 'Omar Sales', role: 'STAFF', department: 'Sales' });
  await mkUser('acc', { username: 'anna', full_name: 'Anna Accounts', role: 'ACCMGR', department: 'IT' });
  await mkUser('store', { username: 'stor', full_name: 'Stor Keeper', role: 'STOREDEPT', department: 'Store' });
}, 120000);
afterAll(shutdown);

d('signing in', () => {
  it('the browser gets a cookie scripts cannot read, never the token', async () => {
    const r = await request(app).post('/api/login').send({ username: 'sara', password: PW });
    expect(r.status).toBe(200);
    expect(r.body).not.toHaveProperty('token');
    const cookie = r.headers['set-cookie'][0];
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Strict/i);
    const jar = cookie.split(';')[0];
    expect((await request(app).get('/api/me').set('Cookie', jar)).status).toBe(200);
    // Another website can make the browser send the cookie, but not the header.
    expect((await request(app).post('/api/logout').set('Cookie', jar)).status).toBe(403);
    expect((await request(app).post('/api/logout').set('Cookie', jar).set('X-Requested-With', 'XploCore')).status).toBe(200);
    expect((await request(app).get('/api/me').set('Cookie', jar)).status).toBe(401);
  });
  it('signing out ends this device only; others can be ended one by one', async () => {
    const phone = (await signIn({ username: 'sara' })).body.token;
    const as = (t, method, url) => request(app)[method](`/api${url}`).set('Authorization', `Bearer ${t}`);
    const list = (await api('get', '/me/sessions', 'sara')).body;
    expect(list.filter(s => s.current)).toHaveLength(1);
    expect(list.length).toBeGreaterThan(1);
    await send('post', '/me/sessions/end-others', 'sara', {}, 200);
    expect((await as(phone, 'get', '/me')).status).toBe(401);
    expect((await api('get', '/me', 'sara')).status).toBe(200);
    // nobody can end somebody else's session
    const other = (await api('get', '/me/sessions', 'omar')).body[0].id;
    await send('delete', `/me/sessions/${other}`, 'sara', undefined, 200);
    expect((await api('get', '/me', 'omar')).status).toBe(200);
  });
  it('blocks an account after too many wrong passwords, known or not', async () => {
    await set({ lockout_attempts: 3, lockout_minutes: 15 });
    for (const username of ['omar', 'ghost']) {
      for (let i = 0; i < 3; i++) expect((await signIn({ username, password: 'wrong' })).status).toBe(401);
      const r = await signIn({ username });
      expect(r.status, username).toBe(429);
      expect(r.body.error).toMatch(/minute/);
    }
    expect((await api('get', '/users', 'admin')).body.find(u => u.id === ids.omar).locked).toBe(true);
    await send('post', `/users/${ids.omar}/unlock`, 'admin', {}, 200);
    expect((await signIn({ username: 'omar' })).status).toBe(200);
    const log = (await api('get', '/audit-logs?action=LOGIN-FAILED', 'admin')).body;
    expect(log.length).toBe(3);
    expect(log[0]).toMatchObject({ user_id: ids.omar });
    expect(log[0].ip).toBeTruthy();
    await set({ lockout_attempts: 10 });
  });
  it('two-step sign-in: set-up, one code once, recovery codes, reset by an administrator', async () => {
    await send('post', '/two-factor/setup', 'sara', { password: 'nope' }, 400);
    const { secret, uri } = await send('post', '/two-factor/setup', 'sara', { password: PW }, 200);
    expect(uri).toMatch(/^otpauth:\/\/totp\//);
    expect((await one('SELECT totp_secret FROM users WHERE id = ?', [ids.sara])).totp_secret).not.toContain(secret);
    await send('post', '/two-factor/enable', 'sara', { code: '000000' }, 400);
    const step = totp.currentStep();
    const { recovery_codes } = await send('post', '/two-factor/enable', 'sara', { code: totp.codeAt(secret, step) }, 200);
    expect(recovery_codes).toHaveLength(10);
    const ask = await signIn({ username: 'sara' });
    expect(ask.body).toEqual({ two_factor_required: true });
    expect(ask.headers['set-cookie']).toBeUndefined();
    expect((await signIn({ username: 'sara', code: totp.codeAt(secret, step) })).status).toBe(401);          // used during set-up
    expect((await signIn({ username: 'sara', code: totp.codeAt(secret, step + 1) })).status).toBe(200);
    expect((await signIn({ username: 'sara', code: totp.codeAt(secret, step + 1) })).status).toBe(401);
    expect((await signIn({ username: 'sara', code: recovery_codes[0] })).status).toBe(200);
    expect((await signIn({ username: 'sara', code: recovery_codes[0] })).status).toBe(401);
    await send('post', `/users/${ids.sara}/reset-two-factor`, 'admin', {}, 200);
    expect((await signIn({ username: 'sara' })).body.token).toBeTruthy();
    await login('sara', 'sara');
  });
  it('two-step sign-in can be required', async () => {
    await set({ two_factor: 'MANAGERS' });
    const r = await api('get', '/employees', 'mgr');
    expect(r.status).toBe(403);
    expect(r.body.code).toBe('TWO_FACTOR_SETUP_REQUIRED');
    expect((await api('get', '/home', 'sara')).status).toBe(200);
    const { secret } = await send('post', '/two-factor/setup', 'admin', { password: PW }, 200);
    await send('post', '/two-factor/enable', 'admin', { code: totp.codeAt(secret, totp.currentStep()) }, 200);
    await send('post', '/two-factor/disable', 'admin', { password: PW }, 400);
    await set({ two_factor: 'OPTIONAL' });
    await send('post', '/two-factor/disable', 'admin', { password: PW }, 200);
  });
  it('whoever still has a password that breaks the rules has to change it at the next sign-in', async () => {
    const saved = (await query('SELECT password FROM users WHERE id = ?', [ids.omar]))[0].password;
    await query("UPDATE users SET password = 'admin', force_password_change = 0 WHERE id = ?", [ids.omar]);      // plain text, as version 1 stored it
    const r = await api('post', '/login').send({ username: 'omar', password: 'admin', token: true });
    expect(r.status).toBe(200);
    const home = await api('get', '/home').set('Authorization', `Bearer ${r.body.token}`);
    expect([home.status, home.body.code]).toEqual([403, 'PASSWORD_CHANGE_REQUIRED']);
    await query('UPDATE users SET password = ?, force_password_change = 0 WHERE id = ?', [saved, ids.omar]);
  });
  it('password rules come from the settings', async () => {
    const change = (newPassword) => api('post', '/users/change-password', 'omar').send({ currentPassword: PW, newPassword });
    await set({ password_rule: 'STRONG', password_min_length: 10 });
    expect((await change('Short#1a')).body.error).toMatch(/10 characters/);
    expect((await change('alllowercase1')).body.error).toMatch(/capital letter and a symbol/);
    expect((await change('My-Omar-2026')).body.error).toMatch(/username/);
    await set({ password_rule: 'MIXED', password_min_length: 8 });
    expect((await change('password123')).body.error).toMatch(/easy to guess/);
    await set({ password_expiry_days: 30 });
    await query('UPDATE users SET password_changed_at = DATE_SUB(UTC_TIMESTAMP(), INTERVAL 31 DAY) WHERE id = ?', [ids.omar]);
    require('../../server/auth/middleware').bumpUserCache();
    expect((await api('get', '/me', 'omar')).body).toMatchObject({ must_change_password: true, password_expired: true });
    expect((await api('get', '/home', 'omar')).body.code).toBe('PASSWORD_CHANGE_REQUIRED');
    expect((await change('Brand-new-77')).status).toBe(200);
    expect((await api('get', '/home', 'omar')).status).toBe(200);
    await set({ password_expiry_days: 0 });
  });
  it('changing the own e-mail needs the password, the own name needs HR', async () => {
    await send('post', '/me', 'sara', { email: 'thief@example.com' }, 400);
    expect((await one('SELECT email FROM users WHERE id = ?', [ids.sara])).email).toBe('sara@example.com');
    await send('post', '/me', 'sara', { email: 'sara2@example.com', current_password: PW }, 200);
    await send('post', '/me', 'sara', { full_name: 'Someone Else' }, 400);
    await send('post', '/me', 'sara', { full_name: 'Sara Staff', phone: '0300' }, 200);
  });
});

d('who may do what', () => {
  it('a person can get more or less than the role', async () => {
    expect((await api('get', '/items', 'sara')).status).toBe(403);
    await send('put', `/users/${ids.sara}`, 'admin', { permission_overrides: { add: ['inv.manage'], remove: ['hr.leaves'] } }, 200);
    const me = (await api('get', '/me', 'sara')).body;
    expect(me.permissions).toEqual(expect.arrayContaining(['inv.manage', 'inv.view', 'hr.attendance']));
    expect(me.permissions).not.toContain('hr.leaves');
    expect((await api('get', '/items', 'sara')).status).toBe(200);
    expect((await api('get', '/leave_requests', 'sara')).status).toBe(403);
    // removing what others depend on removes those too
    await send('put', `/users/${ids.sara}`, 'admin', { permission_overrides: { add: ['inv.manage'], remove: ['inv.view'] } }, 200);
    expect((await api('get', '/me', 'sara')).body.permissions).not.toContain('inv.manage');
    await send('put', `/users/${ids.sara}`, 'admin', { permission_overrides: null }, 200);
  });
  it('a manager can look after more than one department', async () => {
    const names = async () => (await api('get', '/employees', 'mgr')).body.map(e => e.name);
    expect(await names()).not.toContain('Omar Sales');
    await send('put', `/users/${ids.mgr}`, 'admin', { scope_departments: ['Sales', 'No such one'] }, 200);
    expect(await names()).toContain('Omar Sales');
    await send('put', `/departments/${(await one("SELECT id FROM departments WHERE name = 'Sales'")).id}`, 'admin', { name: 'Sales & Service' }, 200);
    expect(await names()).toContain('Omar Sales');
  });
  it('nobody without administrator rights can give away more than they have', async () => {
    await send('put', `/users/${ids.acc}`, 'acc', { role: 'HR' }, 403);
    await send('put', `/users/${ids.sara}`, 'acc', { permission_overrides: { add: ['hr.salaries'] } }, 403);
    await send('put', `/users/${ids.sara}`, 'acc', { role: 'HR' }, 403);
    await send('post', '/roles', 'acc', { id: 'SNEAKY', label: 'x', permissions: 'system.settings', scope: 'ALL' }, 403);
    await send('put', '/roles/ACCMGR', 'acc', { permissions: 'hr.users,hr.view,system.roles,hr.salaries' }, 403);
    await send('put', '/roles/STAFF', 'acc', { permissions: 'hr.attendance,hr.leaves,hr.salaries.view' }, 403);
    await send('put', '/roles/ADMIN', 'acc', { label: 'Boss' }, 403);
    await send('post', '/roles', 'acc', { id: 'READER', label: 'Reader', permissions: ['hr.view'], scope: 'ALL' }, 201);
    await send('delete', '/roles/READER', 'acc', undefined, 200);
    await send('put', '/roles/ADMIN', 'admin', { permissions: '', scope: 'SELF', label: 'Administrator' }, 200);
    expect((await api('get', '/me', 'admin')).body.scope).toBe('ALL');
  });
  it('asset staff can be limited to their own department', async () => {
    const it1 = (await send('post', '/items', 'admin', { name: 'IT laptop', department: 'IT', cost: 1000 }, 201)).id;
    const st1 = (await send('post', '/items', 'admin', { name: 'Store scanner', department: 'Store', cost: 500 }, 201)).id;
    const list = (await api('get', '/items', 'store')).body;
    expect(list.map(i => i.id)).toEqual([st1]);
    expect(list[0]).not.toHaveProperty('cost');                                 // no "Costs and values"
    for (const [m, url] of [['put', `/items/${it1}`], ['post', `/items/${it1}/assign`], ['post', `/items/${it1}/dispose`], ['delete', `/items/${it1}`]]) {
      await send(m, url, 'store', { name: 'x', employee_id: ids.saraEmp, mode: 'SCRAPPED' }, 403);
    }
    expect((await api('get', '/movements', 'store')).body.every(x => x.item_id === st1)).toBe(true);
    expect((await api('get', '/items/export', 'store')).text).not.toContain('IT laptop');
    await send('put', `/items/${st1}`, 'store', { name: 'Store scanner 2', cost: 1 }, 200);
    expect(Number((await one('SELECT cost FROM items WHERE id = ?', [st1])).cost)).toBe(500);       // what you cannot see you cannot change
  });
  it('the directory shows sign-in names only to those who manage accounts', async () => {
    expect((await api('get', '/directory', 'sara')).body[0]).not.toHaveProperty('username');
    expect((await api('get', '/directory', 'acc')).body[0]).toHaveProperty('username');
  });
  it('a switched-off feature disappears for everyone, the administrator included', async () => {
    expect((await api('get', '/leave_requests', 'admin')).status).toBe(200);
    await set({ module_leave: false, module_announcements: false });
    expect((await api('get', '/leave_requests', 'admin')).status).toBe(403);
    expect((await api('get', '/announcements', 'admin')).status).toBe(403);
    const me = (await api('get', '/me', 'admin')).body;
    expect(me.permissions).not.toContain('hr.leaves');
    expect(me.features).not.toContain('leave');
    await set({ module_leave: true, module_announcements: true });
    expect((await api('get', '/leave_requests', 'admin')).status).toBe(200);
  });
  it('managers cannot delete their own attendance', async () => {
    const id = (await send('post', '/attendance', 'admin', { user_id: ids.mgr, date: '2025-03-10', status: 'LATE' }, 201)).id;
    await send('delete', `/attendance/${id}`, 'mgr', undefined, 403);
    await send('delete', `/attendance/${id}`, 'admin', undefined, 200);
  });
});

d('settings, lists and own fields', () => {
  it('describes every setting for the screen and names the field that is wrong', async () => {
    const f = (await api('get', '/settings/form', 'admin')).body;
    expect(f.fields.length).toBeGreaterThan(60);
    expect(f.fields.find(x => x.key === 'module_loans')).toMatchObject({ type: 'bool', needs: 'module_payroll' });
    await send('get', '/settings/form', 'sara', undefined, 403);
    expect(await send('post', '/settings', 'admin', { grace_minutes: 999 }, 400)).toMatchObject({ field: 'grace_minutes' });
    expect((await set({ grace_minutes: 20, company_name: 'Acme Ltd' })).settings).toMatchObject({ grace_minutes: 20, company_name: 'Acme Ltd' });
    expect((await api('get', '/settings')).body).toMatchObject({ company_name: 'Acme Ltd' });
    expect((await api('get', '/settings')).body).not.toHaveProperty('grace_minutes');
    await settings.load();
    expect(settings.get()).toMatchObject({ grace_minutes: 20, company_name: 'Acme Ltd' });
  });
  it('the mail password is encrypted in the database and never sent out', async () => {
    await set({ smtp_password: 'mail-pass' });
    expect((await one('SELECT smtp_password FROM settings')).smtp_password).toMatch(/^enc:v1:/);
    expect((await api('get', '/settings', 'admin')).body.smtp_password).toBe('••••••');
    await set({ smtp_password: '••••••', smtp_user: 'x' });
    expect(settings.get().smtp_password).toBe('mail-pass');
    await set({ smtp_password: null, smtp_user: null });
  });
  it('renaming a list entry follows to the records that use it; used and required entries stay', async () => {
    const opt = await send('post', '/lookup_options', 'admin', { category: 'ASSET_CATEGORY', label: 'Barcode scanner' }, 201);
    const id = (await send('post', '/items', 'admin', { name: 'Scanner', category: 'Barcode scanner' }, 201)).id;
    await send('put', `/lookup_options/${opt.id}`, 'admin', { value: 'Scanner', label: 'Scanner' }, 200);
    expect((await one('SELECT category FROM items WHERE id = ?', [id])).category).toBe('Scanner');
    await send('delete', `/lookup_options/${opt.id}`, 'admin', undefined, 409);
    const unpaid = (await one("SELECT id FROM lookup_options WHERE category = 'LEAVE_TYPE' AND value = 'UNPAID'")).id;
    await send('delete', `/lookup_options/${unpaid}`, 'admin', undefined, 400);
    await send('put', `/lookup_options/${unpaid}`, 'admin', { value: 'FREE' }, 400);
  });
  it('own fields are checked, searchable, private when marked so, and part of the export', async () => {
    const size = await send('post', '/custom_fields', 'admin', { entity: 'employees', label: 'Shirt size', type: 'CHOICE', options: 'S\nM\nL' }, 201);
    const blood = await send('post', '/custom_fields', 'admin', { entity: 'employees', label: 'Blood group', type: 'TEXT', private: true }, 201);
    await send('put', `/employees/${ids.saraEmp}`, 'admin', { custom: { [size.id]: 'XXL' } }, 400);
    await send('put', `/employees/${ids.saraEmp}`, 'admin', { custom: { [size.id]: 'm', [blood.id]: 'O+' } }, 200);
    const seen = async (who) => (await api('get', '/employees', who)).body.find(e => e.id === ids.saraEmp).custom;
    expect(await seen('admin')).toEqual({ [size.id]: 'M', [blood.id]: 'O+' });
    expect(await seen('mgr')).toEqual({ [size.id]: 'M' });
    const csv = (await api('get', '/employees/export', 'admin')).text;
    expect(csv.split('\n')[0]).toContain('"Shirt size"');
    await send('delete', `/custom_fields/${size.id}`, 'admin', undefined, 409);
  });
  it('people with a history are marked as left, not deleted', async () => {
    const emp = await send('post', '/employees', 'admin', { name: 'Office Boy', joining_date: '2024-01-01' }, 201);
    await send('post', '/attendance', 'admin', { employee_id: emp.id, date: '2025-03-10', status: 'PRESENT' }, 201);
    expect((await send('delete', `/employees/${emp.id}`, 'admin', undefined, 409)).error).toMatch(/1 attendance entry/);
    const typo = await send('post', '/employees', 'admin', { name: 'Typo' }, 201);
    await send('delete', `/employees/${typo.id}`, 'admin', undefined, 200);
  });
});

d('audit trail', () => {
  it('records old and new values, the address and who; pay stays hidden from others', async () => {
    await send('put', `/employees/${ids.saraEmp}`, 'admin', { phone: '0333', base_salary: 90000 }, 200);
    await send('post', '/roles', 'admin', { id: 'AUDITOR', label: 'Auditor', permissions: 'system.audit', scope: 'SELF' }, 201);
    await mkUser('aud', { username: 'audi', full_name: 'Audi Tor', role: 'AUDITOR' });
    const last = async (who) => (await api('get', `/audit-logs?table=employees&record=${ids.saraEmp}&page=1&limit=1`, who)).body;
    const full = await last('admin');
    expect(full.total).toBeGreaterThan(0);
    expect(full.data[0]).toMatchObject({ action: 'UPDATE', user_name: expect.any(String), details: { changes: { phone: ['0300', '0333'], base_salary: [0, 90000] } } });
    expect(full.data[0].ip).toBeTruthy();
    expect((await last('aud')).data[0].details.changes).toMatchObject({ phone: ['0300', '0333'], base_salary: ['•••', '•••'] });
    expect((await api('get', '/audit-logs?page=1&search=0333 update', 'admin')).body.total).toBeGreaterThan(0);
    await send('get', '/audit-logs', 'sara', undefined, 403);
  });
});

d('what the last audit found', () => {
  it('a password that has to be typed again cannot be guessed there', async () => {
    await set({ lockout_attempts: 3 });
    const change = (current_password) => api('post', '/me', 'omar').send({ email: 'omar@example.com', current_password });
    expect((await change('')).status).toBe(400);                        // nothing typed is not a guess
    for (const p of ['one', 'two', 'three']) expect((await change(p)).status).toBe(400);
    const r = await change(PW);
    expect([r.status, r.body.error]).toEqual([429, expect.stringMatching(/Too many wrong passwords/)]);
    expect((await signIn({ username: 'omar' })).status).toBe(429);
    await send('post', `/users/${ids.omar}/unlock`, 'admin', {}, 200);
    await set({ lockout_attempts: 10 });
    expect((await one("SELECT COUNT(*) AS n FROM audit_logs WHERE action = 'LOGIN-FAILED' AND user_id = ? AND details LIKE '%asked again%'", [ids.omar])).n).toBe(3);
  });
  it('what is hidden cannot be found out by sorting or searching', async () => {
    await send('post', '/roles', 'admin', { id: 'LOOKER', label: 'Looker', permissions: 'hr.view,inv.view,system.audit', scope: 'ALL' }, 201);
    await mkUser('look', { username: 'looker', full_name: 'Aaa Looker', role: 'LOOKER' });
    await send('post', '/employees', 'admin', { name: 'Zed Rich', base_salary: 900000, national_id: '99887-1' }, 201);
    const names = async (who, q) => { const r = await api('get', `/employees?${q}`, who); expect(r.status).toBe(200); return r.body.map(e => e.name); };
    expect((await names('admin', 'sort=base_salary&dir=desc'))[0]).toBe('Zed Rich');
    expect(await names('look', 'sort=base_salary&dir=desc')).toEqual(await names('look', ''));
    expect([await names('admin', 'search=99887'), await names('look', 'search=99887')]).toEqual([['Zed Rich'], []]);
    const f = await send('post', '/custom_fields', 'admin', { entity: 'items', label: 'Safe code', private: true }, 201);
    const it = await send('post', '/items', 'admin', { name: 'Office safe', cost: 777, custom: { [f.id]: 'opensesame' } }, 201);
    const found = async (who) => (await api('get', '/items?search=opensesame', who)).body.map(i => i.id);
    expect([await found('admin'), await found('look')]).toEqual([[it.id], []]);
    const log = async (who) => (await api('get', '/audit-logs?page=1&search=900000', who)).body.total;
    expect(await log('admin')).toBeGreaterThan(0);
    expect(await log('look')).toBe(0);
  });
  it('a deleted department is no longer in anybody\'s care', async () => {
    const dep = await send('post', '/departments', 'admin', { name: 'Annex' }, 201);
    await send('put', `/users/${ids.mgr}`, 'admin', { scope_departments: ['Annex', 'Store'] }, 200);
    await send('delete', `/departments/${dep.id}`, 'admin', undefined, 200);
    expect((await api('get', '/me', 'mgr')).body.departments).toEqual(['IT', 'Store']);
    await send('put', `/users/${ids.mgr}`, 'admin', { scope_departments: [] }, 200);
  });
  it('says which logins are out of reach, and keeps to it', async () => {
    const beyond = async (who) => Object.fromEntries((await api('get', '/users', who)).body.map(u => [u.id, u.beyond]));
    const seen = await beyond('acc');
    expect([seen[ids.acc], seen[ids.sara]]).toEqual([undefined, undefined]);
    expect(seen[ids.mgr]).toMatch(/^"/);                                 // the name of the first permission that is missing
    expect(Object.values(await beyond('admin')).filter(Boolean)).toEqual([]);
    // Attendance and leave of one's own are nothing to be careful about; those of a department are.
    const give = async (who) => (await api('get', '/permissions', who)).body.may_give;
    expect(await give('acc')).toEqual(expect.arrayContaining(['STAFF', 'ACCMGR']));
    expect(await give('acc')).not.toEqual(expect.arrayContaining(['MANAGER']));
    expect(await give('admin')).toContain('ADMIN');
    await send('post', `/users/${ids.sara}/unlock`, 'acc', {}, 200);
    for (const [method, url] of [['post', '/reset-link'], ['post', '/sign-out'], ['delete', '']]) expect((await api(method, `/users/${ids.mgr}${url}`, 'acc').send({})).status, method + url).toBe(403);
    expect((await api('get', '/me', 'mgr')).status).toBe(200);
  });
  it('a message reaches only people the sender looks after, and its text is not logged', async () => {
    await send('post', '/roles', 'admin', { id: 'DEPTHR', label: 'Dept HR', permissions: 'hr.view,hr.announce', scope: 'DEPARTMENT' }, 201);
    await mkUser('lena', { username: 'lena', full_name: 'Lena Lead', role: 'DEPTHR', department: (await one('SELECT department FROM users WHERE id = ?', [ids.omar])).department });
    await send('post', '/notifications', 'lena', { recipient_id: ids.omar, message: 'Please bring your badge' }, 201);
    await send('post', '/notifications', 'lena', { recipient_id: ids.sara, message: 'Please bring your badge' }, 403);
    expect((await api('get', '/notifications', 'omar')).body[0]).toMatchObject({ sender_name: 'Lena Lead', message: 'Please bring your badge' });
    const log = (await api('get', '/audit-logs?table=notifications', 'admin')).body;
    expect(log.map(l => l.record_id)).toEqual([ids.omar]);
    expect(JSON.stringify(log)).not.toMatch(/badge/);
  });
  it('answers malformed requests instead of failing', async () => {
    expect((await api('get', '/items/%E0%A4%A/about', 'admin')).status).toBe(400);
    expect((await request(app).get('/api/me').set('Cookie', 'xplocore_session=%E0%A4%A')).status).toBe(401);
    const id = (await one('SELECT id FROM items LIMIT 1')).id;
    expect((await api('post', `/items/${id}/image`, 'admin').attach('wrong', Buffer.from('x'), { filename: 'x.png', contentType: 'image/png' })).status).toBe(400);
  });
});

d('uploads', () => {
  it('refuses files that are not what they claim to be', async () => {
    const id = (await one('SELECT id FROM items LIMIT 1')).id;
    const up = (buf, name, type) => api('post', `/items/${id}/image`, 'admin').attach('file', buf, { filename: name, contentType: type });
    expect((await up(Buffer.from('<script>1</script>'), 'x.png', 'image/png')).status).toBe(400);
    expect((await up(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), 'x.png', 'image/png')).status).toBe(200);
    const logo = await api('post', '/settings/logo', 'admin').attach('file', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), { filename: 'l.png', contentType: 'image/png' });
    expect(logo.status).toBe(200);
    expect((await api('get', '/settings/logo')).headers['content-type']).toBe('image/png');
    await send('delete', '/settings/logo', 'admin', undefined, 200);
    expect((await api('get', '/settings/logo')).status).toBe(404);
  });
});
