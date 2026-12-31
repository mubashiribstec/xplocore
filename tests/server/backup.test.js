// Backups: what goes in comes out again, broken files change nothing, and only the right people may use them.
import { beforeAll, afterAll, describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { HAS_DB, PW, api, boot, shutdown, mkUser, login, ids, require } from './helpers.js';

const { pack, unpack } = require('../../server/archive');
const d = HAS_DB ? describe : describe.skip;
const UP = process.env.UPLOAD_DIR, DIR = process.env.BACKUP_DIR, tmp = fs.mkdtempSync('/tmp/xplo-backup-test-');
const LONG = `files/employee-docs/E1/${'a very long name '.repeat(9)}ü.pdf`;
const files = {
  'meta.json': '{"a":1}', 'files/empty.txt': '', 'files/block.bin': Buffer.alloc(512, 7), 'files/a b ü.txt': 'näme with umlaut', [LONG]: 'long', 'files/big.bin': Buffer.from(Array.from({ length: 300000 }, (_, i) => i * 31 % 251))
};
const read = async (file) => { const out = {}; for await (const e of unpack(file)) out[e.name] = (await e.read()); return out; };
const make = async (file, content) => { const t = pack(file); for (const [n, c] of Object.entries(content)) await t.add(n, c); await t.end(); return file; };

describe('archive format', () => {
  it('gives back what was put in, also skipping entries', async () => {
    const file = await make(path.join(tmp, 'a.tar.gz'), files), back = await read(file);
    expect(Object.keys(back)).toEqual(Object.keys(files));
    for (const [n, c] of Object.entries(files)) expect(Buffer.compare(back[n], Buffer.from(c)), n).toBe(0);
    const names = [];
    for await (const e of unpack(file)) names.push(e.name);
    expect(names).toEqual(Object.keys(files));
  });
  it('understands and is understood by the normal tar program', async () => {
    const out = path.join(tmp, 'out'), src = path.join(tmp, 'a.tar.gz');
    fs.mkdirSync(out);
    execFileSync('tar', ['-xzf', src, '-C', out]);
    for (const [n, c] of Object.entries(files)) expect(Buffer.compare(fs.readFileSync(path.join(out, n)), Buffer.from(c)), n).toBe(0);
    for (const format of ['gnu', 'pax', 'ustar']) {
      const other = path.join(tmp, `${format}.tar.gz`);
      execFileSync('tar', ['-czf', other, `--format=${format}`, '-C', out, './meta.json', ...(format === 'ustar' ? ['files/a b ü.txt'] : ['files'])]);
      const back = await read(other);
      expect(back['meta.json'].toString(), format).toBe('{"a":1}');
      if (format !== 'ustar') expect(back[LONG].toString(), format).toBe('long');
    }
  });
  it('says so when a file is cut off or something else', async () => {
    const whole = fs.readFileSync(path.join(tmp, 'a.tar.gz')), cut = path.join(tmp, 'cut.tar.gz'), other = path.join(tmp, 'other.tar.gz');
    fs.writeFileSync(cut, whole.subarray(0, whole.length - 400));
    await expect(read(cut)).rejects.toThrow('incomplete');
    fs.writeFileSync(cut, zlib.gzipSync(zlib.gunzipSync(whole).subarray(0, 100000)));
    await expect(read(cut)).rejects.toThrow('incomplete');
    fs.writeFileSync(other, zlib.gzipSync('hello '.repeat(500)));
    await expect(read(other)).rejects.toThrow('not a backup');
    fs.writeFileSync(other, 'hello '.repeat(500));
    await expect(read(other)).rejects.toThrow('not a backup');
  });
});

d('backup and restore', () => {
  let query, settings, backup, sara;
  const send = async (method, url, who, body, status) => {
    const r = await api(method, url, who).send(body);
    expect(r.status, `${method} ${url} as ${who}: ${JSON.stringify(r.body)}`).toBe(status);
    return r.body;
  };
  const upload = (file, who = 'admin', password = PW) => api('post', '/restore', who).field('password', password).attach('file', file);
  const suppliers = async () => (await query('SELECT name FROM suppliers ORDER BY name')).map(s => s.name);
  const again = async () => { await login('admin', 'admin'); await login('sara', 'sara'); await login('keeper', 'kim'); };
  /** Unpacks a backup, lets the test change it, and packs it again. */
  const changed = async (name, change) => { const c = await read(path.join(DIR, name)); change(c); return make(path.join(tmp, `changed-${Date.now()}.tar.gz`), c); };

  beforeAll(async () => {
    fs.rmSync(DIR, { recursive: true, force: true });
    for (const f of ['employee-docs', 'item-docs', 'item-images', 'branding']) fs.rmSync(path.join(UP, f), { recursive: true, force: true });
    ({ query, settings } = await boot());
    backup = require('../../server/backup');
    await send('post', '/departments', 'admin', { name: 'IT' }, 201);
    await send('post', '/roles', 'admin', { id: 'KEEPER', label: 'Keeper', permissions: 'system.backup', scope: 'SELF' }, 201);
    await mkUser('sara', { username: 'sara', full_name: 'Sara Staff', role: 'STAFF', department: 'IT', base_salary: 80000 });
    await mkUser('keeper', { username: 'kim', full_name: 'Kim Keeper', role: 'KEEPER', department: 'IT' });
    sara = ids.saraEmp;
    const r = await api('post', `/employees/${sara}/documents`, 'admin').field('title', 'Contract').attach('file', Buffer.from('%PDF-1.4 contract'), { filename: 'contract.pdf', contentType: 'application/pdf' });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    await send('post', '/suppliers', 'admin', { name: 'Before' }, 201);
  }, 120000);
  afterAll(async () => { fs.rmSync(tmp, { recursive: true, force: true }); await shutdown(); });

  let first;
  it('is made with every record and file, and without reset links', async () => {
    await query("UPDATE users SET password_reset_hash = 'secret-hash' WHERE id = ?", [ids.sara]);
    first = await send('post', '/backups', 'admin', {}, 201);
    expect(first).toMatchObject({ kind: 'manual', label: 'By hand' });
    expect((await send('get', '/backups', 'admin', undefined, 200)).map(b => b.name)).toEqual([first.name]);
    if (process.platform !== 'win32') expect(fs.statSync(path.join(DIR, first.name)).mode & 0o777).toBe(0o600);
    const c = await read(path.join(DIR, first.name)), meta = JSON.parse(c['meta.json']);
    expect(meta).toMatchObject({ format: 3, system_id: settings.get().system_id, tables: { users: 3, suppliers: 1 } });
    for (const t of ['sessions', 'login_attempts', 'schema_migrations']) expect(meta.tables).not.toHaveProperty(t);
    expect(c['data/users.0001.ndjson'].toString()).not.toContain('secret-hash');
    expect(Object.entries(c).filter(([n]) => n.startsWith('files/employee-docs/')).map(([, b]) => b.toString())).toEqual(['%PDF-1.4 contract']);
    const down = await api('get', `/backups/${first.name}`, 'keeper').buffer(true).parse((res, cb) => { const b = []; res.on('data', x => b.push(x)); res.on('end', () => cb(null, Buffer.concat(b))); });
    expect(Buffer.compare(down.body, fs.readFileSync(path.join(DIR, first.name)))).toBe(0);
  });

  it('is for those with the permission; only administrators restore and delete', async () => {
    const url = `/backups/${first.name}`;
    for (const [m, u] of [['get', '/backups'], ['post', '/backups'], ['get', url], ['delete', url], ['post', `${url}/restore`], ['post', '/restore']]) await send(m, u, 'sara', undefined, 403);
    await send('get', '/backups', 'keeper', undefined, 200);
    for (const [m, u] of [['delete', url], ['post', `${url}/restore`], ['post', '/restore']]) await send(m, u, 'keeper', undefined, 403);
    expect((await api('get', '/backups')).status).toBe(401);
    for (const n of ['nothing.tar.gz', '..%2F..%2Fpackage.json', encodeURIComponent(`../${path.basename(DIR)}/${first.name}`)]) await send('get', `/backups/${n}`, 'admin', undefined, 404);
  });

  it('a wrong password, a broken, incomplete or newer file changes nothing', async () => {
    await send('post', '/suppliers', 'admin', { name: 'After' }, 201);
    const doc = fs.readdirSync(path.join(UP, 'employee-docs'), { recursive: true }).length;
    const wrong = await upload(path.join(DIR, first.name), 'admin', 'wrong');
    expect([wrong.status, wrong.body.error]).toEqual([400, 'Password is incorrect']);
    const cases = [
      [c => { c['data/suppliers.0001.ndjson'] = `${c['data/suppliers.0001.ndjson']}${JSON.stringify({ id: 'X', name: 'x'.repeat(5000) })}\n`; }, /"suppliers", record 2: .*Nothing was changed/],
      [c => { c['data/users.0001.ndjson'] = c['data/users.0001.ndjson'].toString().replace(/"joining_date":"[^"]*"/, '"joining_date":"yesterday"'); }, /"users", record \d: "joining_date" must be a date/],
      [c => { delete c['data/suppliers.0001.ndjson']; }, /incomplete: 0 of 1 records in "suppliers"/],
      [c => { c['data/users.0001.ndjson'] = c['data/users.0001.ndjson'].toString().replaceAll('"role":"ADMIN"', '"role":"STAFF"'); }, /no administrator/],
      [c => { const m = JSON.parse(c['meta.json']); m.schema_version = 99; m.version = '9.0'; c['meta.json'] = JSON.stringify(m); }, /newer version \(9\.0\)/],
      [c => { delete c['meta.json']; }, /not a backup/]
    ];
    for (const [change, message] of cases) {
      const r = await upload(await changed(first.name, change));
      expect(r.status, JSON.stringify(r.body)).toBe(400);
      expect(r.body.error).toMatch(message);
    }
    fs.writeFileSync(path.join(tmp, 'text.json'), '{"hello": 1}');
    expect((await upload(path.join(tmp, 'text.json'))).body.error).toMatch(/not a backup/);
    expect(await suppliers()).toEqual(['After', 'Before']);
    expect(fs.readdirSync(path.join(UP, 'employee-docs'), { recursive: true }).length).toBe(doc);
    expect(fs.readdirSync(DIR).filter(n => n.endsWith('.part'))).toEqual([]);
    expect(fs.readdirSync(UP).filter(n => n.startsWith('.restore'))).toEqual([]);
    await send('get', '/me', 'admin', undefined, 200);                    // nobody was signed out either
  });

  it('brings back records and files, keeps the licence, and saves what was there before', async () => {
    const dir = path.join(UP, 'employee-docs');
    fs.rmSync(dir, { recursive: true });
    fs.mkdirSync(dir); fs.writeFileSync(path.join(dir, 'new.txt'), 'made after the backup');
    const old = await changed(first.name, c => { c['files/../../evil.txt'] = 'x'; c['files/other/evil.txt'] = 'x'; c['data/settings.0001.ndjson'] = c['data/settings.0001.ndjson'].toString().replaceAll(settings.get().system_id, 'OTHERSYS'); });
    const key = settings.get().license_key, r = await upload(old);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(await suppliers()).toEqual(['Before']);
    expect(fs.readdirSync(dir, { recursive: true }).filter(n => n.endsWith('.txt'))).toEqual([]);
    const doc = (await query('SELECT * FROM employee_documents'))[0];
    expect(fs.readdirSync(dir, { recursive: true }).some(n => n.endsWith(path.basename(doc.stored_name || doc.file_name || doc.path || '')))).toBe(true);
    expect(fs.existsSync(path.join(UP, '..', 'evil.txt')) || fs.existsSync(path.join(UP, 'other'))).toBe(false);
    expect(settings.get()).toMatchObject({ license_key: key }); expect(settings.licenseState().valid).toBe(true);
    await send('get', '/me', 'admin', undefined, 401);                    // everybody signs in again
    await again();
    const saved = (await send('get', '/backups', 'admin', undefined, 200)).find(b => b.name === r.body.saved);
    expect(saved).toMatchObject({ kind: 'restore' });
    await send('post', `/backups/${saved.name}/restore`, 'admin', { password: PW }, 200);       // and back again
    expect(await suppliers()).toEqual(['After', 'Before']);
    expect(fs.readFileSync(path.join(dir, 'new.txt'), 'utf8')).toBe('made after the backup');
    await again();
    // Going back to the oldest of the few that are kept: it must not be cleaned away before it is read.
    for (let i = 0; i < 4; i++) fs.copyFileSync(path.join(DIR, saved.name), path.join(DIR, `xplocore-2030010${i + 1}-000000-restore.tar.gz`));
    for (const b of (await backup.list()).filter(x => x.kind === 'restore' && x.made_at < saved.made_at)) await backup.remove(b.name);
    await send('post', `/backups/${saved.name}/restore`, 'admin', { password: PW }, 200);
    expect((await backup.list()).filter(b => b.kind === 'restore').length).toBe(5);
    await again();
    const log = (await send('get', '/audit-logs?action=RESTORE', 'admin', undefined, 200));
    expect(log.length).toBeGreaterThan(0);
  });

  it('nothing can be saved while a backup is being restored', async () => {
    const running = backup.restore(path.join(DIR, first.name));
    expect(backup.isRestoring()).toBe(true);
    const r = await send('post', '/suppliers', 'admin', { name: 'Lost' }, 503);
    expect(r.error).toMatch(/being restored/);
    await expect(backup.create()).rejects.toThrow('being restored');
    await running;
    await again();
    expect(await suppliers()).toEqual(['Before']);
    await send('post', '/suppliers', 'admin', { name: 'Kept' }, 201);
  });

  it('accepts the JSON backup of version 1, links it and adds the new permissions', async () => {
    const data = {};
    for (const t of ['users', 'employees', 'roles', 'departments', 'items', 'settings', 'attendance']) data[t] = await query(`SELECT * FROM \`${t}\``);
    data.employees = [{ id: `EMP-${ids.sara}`, name: 'Sara Staff', department: 'IT', base_salary: 80000, joining_date: '2024-01-14T19:00:00.000Z', is_active: 1 }];
    data.roles = data.roles.map((r) => { const o = { ...r }; delete o.scope; if (o.id === 'HR') o.permissions = 'hr.view,hr.attendance,hr.leaves,hr.salaries,hr.users,hr.departments'; return o; });
    const file = path.join(tmp, 'old.json');
    fs.writeFileSync(file, JSON.stringify({ meta: { version: 1 }, data }));
    const lists = (await query('SELECT COUNT(*) AS n FROM lookup_options'))[0].n, up = fs.readdirSync(path.join(UP, 'employee-docs'), { recursive: true }).length;
    const r = await upload(file);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect((await query('SELECT user_id, joining_date FROM employees WHERE id = ?', [`EMP-${ids.sara}`]))[0]).toEqual({ user_id: ids.sara, joining_date: '2024-01-15' });
    const role = (await query("SELECT scope, permissions FROM roles WHERE id = 'HR'"))[0];
    expect(role.scope).toBe('ALL');
    expect(role.permissions).toContain('hr.leaves.approve');
    expect((await query('SELECT COUNT(*) AS c FROM users u WHERE NOT EXISTS (SELECT 1 FROM employees e WHERE e.user_id = u.id)'))[0].c).toBe(0);
    expect(await suppliers()).toEqual([]);                                 // a list that the backup does not know was empty then
    expect((await query('SELECT COUNT(*) AS n FROM lookup_options'))[0].n).toBe(lists);      // but the setup stays usable
    expect(fs.readdirSync(path.join(UP, 'employee-docs'), { recursive: true }).length).toBe(up);   // it holds no files, so ours stay
    await again();
  });

  it('is made once a day after the hour that was set, and old ones go', async () => {
    const time = require('../../server/time'), jobs = require('../../server/jobs'), hour = Number(time.orgNow().slice(11, 13));
    const daily = async () => (await backup.list()).filter(b => b.kind === 'daily');
    await send('post', '/settings', 'admin', { backup_daily: false }, 200);
    await jobs.dailyBackup();
    expect(await daily()).toEqual([]);
    if (hour < 23) {
      await send('post', '/settings', 'admin', { backup_daily: true, backup_hour: hour + 1 }, 200);
      await jobs.dailyBackup();
      expect(await daily()).toEqual([]);
    }
    for (const day of ['20200101', '20200102', '20200103', '20200104']) fs.writeFileSync(path.join(DIR, `xplocore-${day}-020000-daily.tar.gz`), 'x');
    await send('post', '/settings', 'admin', { backup_daily: true, backup_hour: 0, backup_keep: 3 }, 200);
    await jobs.dailyBackup(); await jobs.dailyBackup();
    expect((await daily()).map(b => b.made_at.slice(0, 10))).toEqual([time.orgToday(), '2020-01-04', '2020-01-03']);
    expect((await backup.list()).some(b => b.name === first.name)).toBe(true);
    const check = (await send('get', '/system-info', 'admin', undefined, 200)).checks.find(c => c.id === 'backup');
    expect(check.state).toBe('ok');
  });

  it('tells those in charge once when it cannot be made', async () => {
    const jobs = require('../../server/jobs'), quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    fs.renameSync(DIR, `${DIR}-away`); fs.writeFileSync(DIR, 'a file where the folder should be');
    try {
      await jobs.dailyBackup(); await jobs.dailyBackup();
      const got = (await query("SELECT recipient_id, message FROM notifications WHERE message LIKE 'The daily backup could not be made%'"));
      expect(got.map(n => n.recipient_id)).toEqual([ids.keeper]);
      const check = (await send('get', '/system-info', 'admin', undefined, 200)).checks.find(c => c.id === 'backup');
      expect(check).toMatchObject({ state: 'problem', to: ['settings', 'data'] });
    } finally { fs.rmSync(DIR); fs.renameSync(`${DIR}-away`, DIR); quiet.mockRestore(); }
  });

  it('is made before all data is deleted, so that a mistake can be undone', async () => {
    const people = (await query('SELECT COUNT(*) AS n FROM employees'))[0].n;
    await send('post', '/admin/factory-reset', 'admin', { confirm: 'RESET', password: PW }, 200);
    expect((await query('SELECT COUNT(*) AS n FROM employees'))[0].n).toBe(1);
    const saved = (await send('get', '/backups', 'admin', undefined, 200)).find(b => b.kind === 'reset');
    await send('post', `/backups/${saved.name}/restore`, 'admin', { password: PW }, 200);
    expect((await query('SELECT COUNT(*) AS n FROM employees'))[0].n).toBe(people);
    await again();
    await send('delete', `/backups/${saved.name}`, 'admin', undefined, 200);
    await send('get', `/backups/${saved.name}`, 'admin', undefined, 404);
  });
});
