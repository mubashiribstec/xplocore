// Points in time are stored in UTC; days in filters, reports and downloads are days of the organisation.
import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import { HAS_DB, api, ids, boot, shutdown, mkUser, require } from './helpers.js';

const d = HAS_DB ? describe : describe.skip;
let query, settings, time;
const get = async (url) => { const r = await api('get', url, 'admin'); expect(r.status, `${url}: ${JSON.stringify(r.body)}`).toBe(200); return r; };
// In Karachi (UTC+5) the 1st of March 2026 begins at 19:00 UTC on the 28th of February.
const LAST_OF_FEBRUARY = '2026-02-28 18:59:59', FIRST_OF_MARCH = '2026-02-28 19:00:00', LATE_ON_THE_FIRST = '2026-03-01 18:59:59', SECOND_OF_MARCH = '2026-03-01 19:00:00';
const MOMENTS = [LAST_OF_FEBRUARY, FIRST_OF_MARCH, LATE_ON_THE_FIRST, SECOND_OF_MARCH], DAY = 'from=2026-03-01&to=2026-03-01';

beforeAll(async () => {
  if (!HAS_DB) return;
  ({ query, settings } = await boot());
  time = require('../../server/time');
  await api('post', '/departments', 'admin').send({ name: 'IT' });
  await api('post', '/settings', 'admin').send({ timezone: 'Asia/Karachi', timezone_confirmed: true });
  await mkUser('sara', { username: 'sara', full_name: 'Sara Staff', role: 'STAFF', department: 'IT', base_salary: 60000 });
}, 60000);
afterAll(shutdown);

d('the clock of the organisation', () => {
  it('knows when a day begins, also when the clocks change', () => {
    const start = (zone, day) => { const old = settings.get().timezone; settings.get().timezone = zone; try { return time.dayStart(day); } finally { settings.get().timezone = old; } };
    expect(start('Asia/Karachi', '2026-03-01')).toBe(FIRST_OF_MARCH);
    expect(start('America/New_York', '2026-03-08')).toBe('2026-03-08 05:00:00');
    expect(start('America/New_York', '2026-03-09')).toBe('2026-03-09 04:00:00');
    expect(start('Africa/Cairo', '2026-04-24')).toBe('2026-04-23 22:00:00');         // no midnight: 00:00 becomes 01:00
    expect(start('America/Havana', '2026-03-08')).toBe('2026-03-08 05:00:00');       // the same, west of Greenwich
  });

  it('the audit log is filtered by those days', async () => {
    for (const [i, at] of MOMENTS.entries()) await query("INSERT INTO audit_logs (user_id, action, table_name, record_id, timestamp) VALUES (?, 'UPDATE', 'clock', ?, ?)", [ids.sara, String(i), at]);
    expect((await get(`/audit-logs?table=clock&${DAY}`)).body.map(r => r.record_id).sort()).toEqual(['1', '2']);
    expect((await get('/audit-logs?table=clock&from=2026-02-28T19:00:00Z')).body.length).toBeGreaterThan(0);
    const file = (await get(`/audit_logs/export?table=clock&${DAY}`)).text;
    expect(file).toContain('"2026-03-01 00:00:00"'); expect(file).toContain('"2026-03-01 23:59:59"'); expect(file).not.toMatch(/T\d\d:\d\d:\d\dZ/);
  });

  it('so are loans, in the list and in the report', async () => {
    for (const [i, at] of MOMENTS.entries()) {
      await query("INSERT INTO loans (id, employee_id, employee_name, kind, amount, balance, status, created_at, decided_at) VALUES (?, ?, 'Sara Staff', 'LOAN', 1000, 0, 'PAID', ?, ?)", [`LN-T${i}`, ids.saraEmp, at, at]);
    }
    expect((await get(`/loans?${DAY}`)).body.map(r => r.id).sort()).toEqual(['LN-T1', 'LN-T2']);
    expect((await get(`/reports/loans?${DAY}`)).body.rows.map(r => r.given)).toEqual(['2026-03-01', '2026-03-01']);
  });

  it('so are movements and repairs', async () => {
    const item = (await api('post', '/items', 'admin').send({ name: 'Laptop', category: 'Computers', cost: 1000 })).body.id;
    for (const at of MOMENTS) await query("INSERT INTO movements (id, item, item_id, `from`, `to`, status, date) VALUES (?, 'Laptop', ?, 'A', 'B', 'MOVED', ?)", [`MV-${at}`.slice(0, 40), item, at]);
    expect((await get(`/movements?${DAY}`)).body).toHaveLength(2);
    expect((await get(`/reports/movements?${DAY}`)).body.rows.map(r => r.date).sort()).toEqual(['2026-02-28T19:00:00Z', '2026-03-01T18:59:59Z']);
    expect((await get(`/reports/movements?${DAY}&format=csv`)).text).toContain('"2026-03-01 00:00:00"');
    await query("INSERT INTO maintenance_logs (id, itemId, issueType, status, startDate, resolved_at) VALUES ('MT-T', ?, 'Hardware', 'FIXED', '2026-02-27', ?)", [item, FIRST_OF_MARCH]);
    const [ticket] = (await get('/reports/repairs?from=2026-02-27&to=2026-02-27')).body.rows;
    expect([ticket.closed, ticket.days]).toEqual(['2026-03-01', 2]);
  });
});
