// Version 3: what the new screens rely on. First load, staff documents, Home limits, import check, own fields, confirmations.
import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import request from 'supertest';
import { HAS_DB, require, boot, shutdown, api, mkUser, ids } from './helpers.js';

const d = HAS_DB ? describe : describe.skip;
let app, query;
const send = async (method, url, who, body, status) => {
  const r = await api(method, url, who).send(body);
  expect(r.status, `${method} ${url} as ${who}: ${JSON.stringify(r.body)}`).toBe(status);
  return r.body;
};
const get = async (url, who, status = 200) => send('get', url, who, undefined, status);
const PDF = Buffer.from('%PDF-1.4\n%test\n');

beforeAll(async () => {
  if (!HAS_DB) return;
  ({ query } = await boot());
  app = require('../../server/app').buildApp();
  for (const name of ['IT', 'Store']) await send('post', '/departments', 'admin', { name }, 201);
  await send('post', '/roles', 'admin', { id: 'STOREDEPT', label: 'Store', permissions: 'inv.view,inv.manage,inv.move,data.import', scope: 'SELF', asset_scope: 'DEPARTMENT' }, 201);
  await mkUser('hr', { username: 'hira', full_name: 'Hira HR', role: 'HR', department: 'IT' });
  await mkUser('mgr', { username: 'mona', full_name: 'Mona Manager', role: 'MANAGER', department: 'IT' });
  await mkUser('sara', { username: 'sara', full_name: 'Sara Staff', role: 'STAFF', department: 'IT' });
  await mkUser('store', { username: 'stor', full_name: 'Stor Keeper', role: 'STOREDEPT', department: 'Store' });
}, 120000);
afterAll(shutdown);

d('first load', () => {
  it('gives a visitor the look of the sign-in page and nothing private', async () => {
    const r = await request(app).get('/api/start');
    expect(r.status).toBe(200);
    expect(r.body.session).toBe(null);
    expect(r.body).not.toHaveProperty('lookups');
    expect(JSON.stringify(r.body.settings)).not.toMatch(/smtp|system_id|license_key/);
  });
  it('gives a signed-in person the session, the lists and the own fields in one answer', async () => {
    const r = await get('/start', 'sara');
    expect(r.session.user.username).toBe('sara');
    expect(r.lookups.some(l => l.category === 'LEAVE_TYPE')).toBe(true);
    expect(r).toHaveProperty('custom_fields');
  });
  it('roles say how many people have them, only to those who manage roles or accounts', async () => {
    expect((await get('/roles', 'admin')).find(r => r.id === 'STAFF').people).toBe(1);
    expect((await get('/roles', 'hr')).find(r => r.id === 'STAFF').people).toBe(1);
  });
});

d('staff documents', () => {
  const upload = (who, emp, name, type, content, fields = {}) => {
    let r = api('post', `/employees/${emp}/documents`, who);
    for (const [k, v] of Object.entries(fields)) r = r.field(k, v);
    return r.attach('file', content, { filename: name, contentType: type });
  };
  it('need their own permission; the person sees the own papers', async () => {
    const up = await upload('hr', ids.saraEmp, 'passport.pdf', 'application/pdf', PDF, { type: 'ID_CARD', title: 'Passport', expires_on: '2027-03-31' });
    expect(up.status, JSON.stringify(up.body)).toBe(201);
    const own = await get(`/employees/${ids.saraEmp}/documents`, 'sara');
    expect(own[0]).toMatchObject({ title: 'Passport', expires_on: '2027-03-31' });
    await get(`/employees/${ids.saraEmp}/documents`, 'mgr', 403);
    expect((await upload('sara', ids.saraEmp, 'x.pdf', 'application/pdf', PDF)).status).toBe(403);
    await send('put', `/employee-documents/${own[0].id}`, 'hr', { title: 'New passport', expires_on: '' }, 200);
    expect((await get(`/employees/${ids.saraEmp}/documents`, 'hr'))[0]).toMatchObject({ title: 'New passport', expires_on: null });
    await send('put', `/employee-documents/${own[0].id}`, 'sara', { title: 'Mine' }, 403);
    expect((await query("SELECT details FROM audit_logs WHERE table_name = 'employee_documents'")).length).toBeGreaterThan(1);
  });
  it('are refused when the content is not what the name says', async () => {
    const r = await upload('hr', ids.saraEmp, 'cv.pdf', 'application/pdf', Buffer.from('<html><script>alert(1)</script>'));
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/does not fit/);
  });
});

d('Home', () => {
  it('shows a store keeper only alerts of the own department', async () => {
    const soon = new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10);
    await send('post', '/items', 'admin', { name: 'IT laptop', category: 'Computers', department: 'IT', warranty: soon }, 201);
    await send('post', '/items', 'admin', { name: 'Store scanner', category: 'Computers', department: 'Store', warranty: soon }, 201);
    const names = (await get('/home', 'store')).inventory.warranties.map(w => w.name);
    expect(names).toEqual(['Store scanner']);
    expect((await get('/home', 'admin')).inventory.warranties.length).toBe(2);
    expect((await get('/home', 'sara')).inventory).toBeFalsy();
  });
});

d('import', () => {
  const file = (who, m, csv, q = '') => api('post', `/${m}/import${q}`, who).attach('file', Buffer.from(csv), { filename: 'a.csv', contentType: 'text/csv' });
  it('a check says what would happen and saves nothing', async () => {
    const csv = 'Employee Name,Department,Date of Joining\nAli One,IT,01/02/2025\nBad Date,IT,31/02/2025\nAli Two,Store,02/02/2025\n';
    const before = await query('SELECT COUNT(*) AS n FROM employees');
    const dry = await file('hr', 'employees', csv, '?dry=1');
    expect(dry.body).toMatchObject({ dry_run: true, created: 2, failed: 1 });
    expect(await query('SELECT COUNT(*) AS n FROM employees')).toEqual(before);
    expect((await query("SELECT COUNT(*) AS n FROM audit_logs WHERE action = 'IMPORT'"))[0].n).toBe(0);
    const real = await file('hr', 'employees', csv);
    expect(real.body).toMatchObject({ dry_run: false, created: 2, failed: 1 });
    expect((await query('SELECT COUNT(*) AS n FROM employees'))[0].n).toBe(before[0].n + 2);
  });
  it('rows that depend on each other are found in the check as well', async () => {
    const csv = 'Asset Name,Category,Serial Number\nA,Computers,SN-77\nB,Computers,SN-77\n';
    expect((await file('admin', 'items', csv, '?dry=1')).body).toMatchObject({ created: 1, failed: 1 });
    expect((await query("SELECT COUNT(*) AS n FROM items WHERE serial = 'SN-77'"))[0].n).toBe(0);
  });
  it('own fields are columns, in the template and in the file', async () => {
    const f = await send('post', '/custom_fields', 'admin', { entity: 'employees', label: 'Blood group', type: 'CHOICE', options: 'A+\nB+\nO+' }, 201);
    const g = await send('post', '/custom_fields', 'admin', { entity: 'employees', label: 'Visa until', type: 'DATE' }, 201);
    const t = await api('get', '/employees/template', 'hr').buffer(true).parse((res, cb) => { const c = []; res.on('data', x => c.push(x)); res.on('end', () => cb(null, Buffer.concat(c))); });
    const Excel = require('exceljs'), book = new Excel.Workbook();
    await book.xlsx.load(t.body);
    expect(book.worksheets[0].getRow(1).values).toEqual(expect.arrayContaining(['Blood group', 'Visa until']));
    const r = await file('hr', 'employees', 'Employee Name,Department,blood group,Visa until\nOwn Field,IT,o+,03/04/2027\nWrong Group,IT,Z,\n');
    expect(r.body).toMatchObject({ created: 1, failed: 1 });
    expect(r.body.errors[0]).toMatch(/Blood group/);
    const row = (await get('/employees?search=Own+Field', 'hr'))[0];
    expect(row.custom).toMatchObject({ [f.id]: 'O+', [g.id]: '2027-04-03' });
  });
});

d('announcements', () => {
  it('ask to confirm reading; the writer sees who has not', async () => {
    const a = await send('post', '/announcements', 'hr', { title: 'New policy', body: 'Please read', category: 'POLICY', audience: 'DEPT', audience_value: 'IT', needs_ack: true }, 201);
    expect((await get('/announcements', 'sara')).find(x => x.id === a.id)).toMatchObject({ needs_ack: true, acked: false });
    await send('post', `/announcements/${a.id}/ack`, 'sara', {}, 200);
    await send('post', `/announcements/${a.id}/ack`, 'sara', {}, 200);
    expect((await get('/announcements', 'sara')).find(x => x.id === a.id).acked).toBe(true);
    await send('post', `/announcements/${a.id}/ack`, 'store', {}, 404);
    const list = await get(`/announcements/${a.id}/acks`, 'hr');
    expect(list.find(x => x.full_name === 'Sara Staff').acked_at).toBeTruthy();
    expect(list.find(x => x.full_name === 'Mona Manager').acked_at).toBe(null);
    expect(list.some(x => x.full_name === 'Stor Keeper')).toBe(false);
    await get(`/announcements/${a.id}/acks`, 'sara', 403);
  });
});
