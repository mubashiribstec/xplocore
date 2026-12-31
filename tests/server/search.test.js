// The search in the top bar: finds what the person may see in the lists, and nothing else.
import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import { HAS_DB, boot, shutdown, api, mkUser, ids } from './helpers.js';

const d = HAS_DB ? describe : describe.skip;
let query;
const send = async (method, url, who, body, status) => {
  const r = await api(method, url, who).send(body);
  expect(r.status, `${method} ${url} as ${who}: ${JSON.stringify(r.body)}`).toBe(status);
  return r.body;
};
/** { employees: ['Sara Staff'], items: [...] } */
const find = async (q, who) => Object.fromEntries((await send('get', `/search?q=${encodeURIComponent(q)}`, who, undefined, 200)).map(g => [g.id, g.rows.map(r => r.title)]));
const asset = async (body) => (await send('post', '/items', 'admin', { category: 'Computers', status: 'AVAILABLE', purchaseDate: '2026-01-05', cost: 100, ...body }, 201)).id;

beforeAll(async () => {
  if (!HAS_DB) return;
  ({ query } = await boot());
  for (const name of ['IT', 'Store']) await send('post', '/departments', 'admin', { name }, 201);
  await send('post', '/roles', 'admin', { id: 'STOREDEPT', label: 'Store', permissions: 'inv.view,inv.manage,inv.move', scope: 'SELF', asset_scope: 'DEPARTMENT' }, 201);
  await send('post', '/roles', 'admin', { id: 'PAPERS', label: 'Papers', permissions: 'hr.view,hr.documents', scope: 'DEPARTMENT' }, 201);
  await mkUser('hr', { username: 'hira', full_name: 'Hira Office', role: 'HR', department: 'IT' });
  await mkUser('mgr', { username: 'mona', full_name: 'Mona Manager', role: 'MANAGER', department: 'IT' });
  await mkUser('sara', { username: 'sara', full_name: 'Sara Zenith', role: 'STAFF', department: 'IT' });
  await mkUser('omar', { username: 'omar', full_name: 'Omar Zenith', role: 'STAFF', department: 'Store' });
  await mkUser('store', { username: 'stor', full_name: 'Stor Keeper', role: 'STOREDEPT', department: 'Store' });
  await mkUser('papers', { username: 'pap', full_name: 'Pap Reader', role: 'PAPERS', department: 'IT' });
  await send('put', `/employees/${ids.saraEmp}`, 'admin', { phone: '+92-300-1234567', national_id: '35202-7654321-9' }, 200);
  ids.laptop = await asset({ name: 'Zenbook laptop', serial: 'ZB-77', department: 'IT' });
  ids.zebra = await asset({ name: 'Zebra printer', serial: 'ZB-78', department: 'Store' });
}, 120000);
afterAll(shutdown);

d('search', () => {
  it('finds nothing for one letter and treats special characters as text', async () => {
    expect(await find('z', 'admin')).toEqual({});
    expect(await find('%%', 'admin')).toEqual({});
    expect(await find('__', 'admin')).toEqual({});
    expect(await find('\' OR 1=1 -- ', 'admin')).toEqual({});
  });
  it('finds people by name, number and phone, however the phone is written', async () => {
    expect((await find('zenith', 'admin')).employees.sort()).toEqual(['Omar Zenith', 'Sara Zenith']);
    expect((await find('zenith sara', 'admin')).employees).toEqual(['Sara Zenith']);
    for (const q of ['03001234567', '300-1234567', '+923001234567', '(0300)1234567']) expect((await find(q, 'hr')).employees, q).toEqual(['Sara Zenith']);
    expect((await find(ids.saraEmp, 'admin')).employees).toEqual(['Sara Zenith']);
  });
  it('finds an ID card number only for those who may see private details', async () => {
    expect((await find('352027654321', 'hr')).employees).toEqual(['Sara Zenith']);
    expect(await find('352027654321', 'mgr')).toEqual({});
    expect(await find('35202-7654321-9', 'mgr')).toEqual({});
  });
  it('shows managers their own people, and staff only themselves', async () => {
    expect((await find('zenith', 'mgr')).employees).toEqual(['Sara Zenith']);
    expect((await find('zenith', 'sara')).employees).toEqual(['Sara Zenith']);
    expect(await find('omar', 'sara')).toEqual({});
    expect(await find('zenbook', 'sara')).toEqual({});
  });
  it('puts the exact tag or serial number first', async () => {
    const r = await send('get', '/search?q=zb-78', 'admin', undefined, 200);
    expect(r[0]).toMatchObject({ id: 'items', rows: [{ to: ['items', ids.zebra], exact: true }] });
    expect((await send('get', `/search?q=${ids.laptop.toLowerCase()}`, 'admin', undefined, 200))[0].rows[0]).toMatchObject({ to: ['items', ids.laptop], exact: true });
  });
  it('respects which assets a store keeper may see', async () => {
    expect((await find('zb', 'store')).items).toEqual(['Zebra printer']);
    expect((await find('zb', 'admin')).items).toEqual(['Zebra printer', 'Zenbook laptop']);
  });
  it('finds accounts, settings and reports only for those who may open them', async () => {
    const a = await find('stor', 'admin');
    expect(a.accounts).toEqual(['Stor Keeper']);
    expect((await find('late after', 'admin')).settings).toContain('Late after');
    expect((await find('payroll', 'admin')).reports.length).toBeGreaterThan(0);
    for (const who of ['mgr', 'sara', 'store']) {
      const r = { ...await find('stor', who), ...await find('late after', who) };
      expect(r, who).not.toHaveProperty('accounts');
      expect(r, who).not.toHaveProperty('settings');
    }
    expect(await find('sala', 'sara')).toEqual({});
  });
  it('finds staff papers by what they are, for people in reach of the reader', async () => {
    const up = async (emp, title) => { const r = await api('post', `/employees/${emp}/documents`, 'hr').field('type', 'CONTRACT').field('title', title).attach('file', Buffer.from('%PDF-1.4\n%test\n'), { filename: 'scan.pdf', contentType: 'application/pdf' }); expect(r.status, JSON.stringify(r.body)).toBe(201); };
    await up(ids.saraEmp, 'Employment agreement'); await up(ids.omarEmp, 'Employment agreement');
    expect((await find('agreement', 'hr')).documents).toHaveLength(2);
    expect((await find('agreement omar', 'hr')).documents).toHaveLength(1);
    expect((await find('agreement', 'papers')).documents).toHaveLength(1);          // only the own department
    expect(await find('agreement', 'mgr')).toEqual({});
    expect(await find('zenith', 'hr')).not.toHaveProperty('documents');              // a name alone does not list every paper of the person
  });
  it('never finds or returns a licence key', async () => {
    await send('post', '/licenses', 'admin', { softwareName: 'Zoom Rooms', keyString: 'SECRET-KEY-991', seatsTotal: 3 }, 201);
    expect((await find('zoom', 'admin')).licenses).toEqual(['Zoom Rooms']);
    expect(await find('SECRET-KEY-991', 'admin')).toEqual({});
    expect(JSON.stringify(await send('get', '/search?q=zoom', 'admin', undefined, 200))).not.toMatch(/SECRET-KEY/);
  });
  it('finds announcements only for the people they are meant for', async () => {
    await send('post', '/announcements', 'admin', { title: 'Zumba on Friday', body: 'Bring shoes', type: 'NEWS', audience: 'DEPT', audience_value: 'Store' }, 201);
    expect((await find('zumba', 'omar')).announcements).toEqual(['Zumba on Friday']);
    expect(await find('zumba', 'sara')).toEqual({});
  });
  it('leaves out parts that are switched off', async () => {
    await send('post', '/requests', 'sara', { kind: 'ITEM', category: 'Computers', details: 'Zippy docking station' }, 201);
    expect((await find('zippy', 'admin')).requests).toHaveLength(1);
    expect(await find('zippy', 'omar')).toEqual({});
    await send('post', '/settings', 'admin', { module_requests: false }, 200);
    expect(await find('zippy', 'admin')).toEqual({});
    await send('post', '/settings', 'admin', { module_requests: true }, 200);
  });
  it('says when there is more, and lists people who left last', async () => {
    for (let i = 0; i < 8; i++) await asset({ name: `Yoke ${i}` });
    const g = (await send('get', '/search?q=yoke', 'admin', undefined, 200)).find(x => x.id === 'items');
    expect(g.rows).toHaveLength(6);
    expect(g.more).toBe(true);
    await query('UPDATE employees SET is_active = 0 WHERE id = ?', [ids.omarEmp]);
    const people = (await send('get', '/search?q=zenith', 'admin', undefined, 200)).find(x => x.id === 'employees').rows;
    expect(people.map(p => [p.title, p.note])).toEqual([['Sara Zenith', null], ['Omar Zenith', 'Left']]);
  });
  it('needs a session', async () => { expect((await api('get', '/search?q=zenith')).status).toBe(401); });
});
