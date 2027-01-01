// Licence keys: made by the installation itself, or only by the owner of the software.
import { afterAll, afterEach, beforeAll, describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import { api, boot, HAS_DB, require, shutdown, vendor } from './helpers.js';

const lic = require('../../server/license');
const { verifyLicense: verify, createOwnKey, readOwner } = lic;
const ownedBy = (v, oldUntil = null) => Object.assign(lic.owner, { keys: v ? readOwner(v.line).keys : [], oldUntil });
const inDays = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const NOT_GENUINE = /not genuine/, OWN = /made by the installation itself/;
afterEach(() => { vi.useRealTimers(); ownedBy(null); });

describe('an installation without an owner key', () => {
  it('activates itself, and only itself', () => {
    const key = createOwnKey('ABC123', '2099-12-31');
    expect(verify(key, 'ABC123')).toMatchObject({ valid: true, old: false });
    expect(verify(key, 'OTHER').error).toMatch(/another installation.*OTHER/);
    expect(verify(createOwnKey('ABC123', '2000-01-01'), 'ABC123').error).toMatch(/ended on 1 January 2000/);
    expect(verify(`${key.split('.')[0]}.${'0'.repeat(64)}`, 'ABC123').error).toMatch(NOT_GENUINE);
    for (const nothing of ['', null, undefined, 'garbage']) expect(verify(nothing, 'ABC123').error).toMatch(/not a complete/);
    expect(verify('a.b', 'ABC123').error).toMatch(NOT_GENUINE);
  });
  it('does not know signed keys', () => expect(verify(vendor().sign({ sid: 'ABC123', expiry: '2099-12-31' }), 'ABC123').error).toMatch(NOT_GENUINE));
});

describe('an installation with an owner key', () => {
  const v = vendor(), key = v.sign({ sid: 'ABC123', expiry: '2099-12-31', name: 'Café Ünal' });
  it('accepts what the owner signed, also with line breaks from an e-mail', () => {
    ownedBy(v);
    expect(verify(key, 'ABC123')).toMatchObject({ valid: true, old: false, payload: { name: 'Café Ünal', expiry: '2099-12-31' } });
    expect(verify(` ${key.replace(/(.{40})/g, '$1\r\n')} `, 'abc123').valid).toBe(true);
    expect(verify(key, 'OTHER').error).toMatch(/another installation/);
  });
  it('accepts nothing that somebody else made or changed', () => {
    ownedBy(v);
    const [format, data, signature] = key.split('.'), more = Buffer.from(JSON.stringify({ sid: 'ABC123', expiry: '2199-12-31' })).toString('base64url');
    for (const fake of [`${format}.${more}.${signature}`, `${format}.${data}`, `${format}.${data}.`, `${format}.${data}.AAAA`, `XPC2.${data}.${signature}`, `${data}.${signature}`, `${key}.x`, vendor().sign({ sid: 'ABC123', expiry: '2099-12-31' })]) {
      expect(verify(fake, 'ABC123', { stored: true }), fake).toMatchObject({ valid: false, error: expect.stringMatching(NOT_GENUINE) });
    }
    for (const expiry of [undefined, null, 'never', '2027-13-45']) expect(verify(v.sign({ sid: 'ABC123', expiry }), 'ABC123').valid, String(expiry)).toBe(false);
  });
  it('lets no installation make its own', () => {
    const own = createOwnKey('ABC123', '2099-12-31');
    ownedBy(v);
    expect(lic.selfActivation()).toBe(false);
    for (const stored of [true, false]) expect(verify(own, 'ABC123', { stored }).error).toMatch(OWN);
  });
  it('gives an installation that made its own before time to change', () => {
    const own = createOwnKey('ABC123', '2099-12-31'), until = inDays(20);
    ownedBy(v, until);
    expect(verify(own, 'ABC123', { stored: true })).toMatchObject({ valid: true, old: true, payload: { expiry: until } });
    expect(verify(own, 'ABC123').error).toMatch(OWN);                                                  // but nobody can enter another one
    expect(verify(createOwnKey('ABC123', inDays(5)), 'ABC123', { stored: true }).payload.expiry).toBe(inDays(5));
    ownedBy(v, inDays(-3));
    expect(verify(own, 'ABC123', { stored: true }).error).toMatch(OWN);
  });
  it('counts the last day until it is over everywhere', () => {
    ownedBy(v);
    const march = v.sign({ sid: 'ABC123', expiry: '2027-03-05' }), at = (t) => { vi.useFakeTimers({ now: new Date(t) }); return verify(march, 'ABC123').valid; };
    expect([at('2027-03-05T00:00:00Z'), at('2027-03-06T11:00:00Z'), at('2027-03-06T13:00:00Z')]).toEqual([true, true, false]);
  });
  it('knows several owner keys, so that one can be replaced', () => {
    const next = vendor();
    lic.owner.keys = readOwner(`${v.line}\n${next.line}`).keys;
    for (const x of [v, next]) expect(verify(x.sign({ sid: 'ABC123', expiry: '2099-12-31' }), 'ABC123').valid).toBe(true);
  });
});

describe('a trial', () => {
  it('lasts 30 days, and only where the owner makes the keys', () => {
    expect(lic.trial(inDays(0), 'ABC123')).toEqual({ valid: false, error: null });
    ownedBy(vendor());
    expect(lic.trial(inDays(0), 'ABC123')).toMatchObject({ valid: true, trial: true, payload: { expiry: inDays(30) } });
    expect(lic.trial(inDays(-30), 'ABC123').valid).toBe(true);
    expect(lic.trial(inDays(-32), 'ABC123')).toMatchObject({ valid: false, error: expect.stringMatching(/trial ended on .*ABC123/) });
    for (const unknown of [null, undefined]) expect(lic.trial(unknown, 'ABC123').valid).toBe(false);
  });
});

describe('owner-key.txt', () => {
  it('is read as people write it, and never half', () => {
    expect(readOwner(`\uFEFF# text\r\n\r\n  ${vendor().line}  \r\nold-keys-until 2027-06-30\r\n`)).toMatchObject({ keys: [expect.anything()], oldUntil: '2027-06-30' });
    expect(readOwner('# nothing')).toEqual({ keys: [], oldUntil: null });
    for (const line of ['key', 'key abc', `${vendor().line}x`, 'old-keys-until 30.6.2027', 'something else']) expect(() => readOwner(line), line).toThrow(/cannot be read/);
  });
  it('is fine in this version', () => expect(() => readOwner(fs.readFileSync('server/owner-key.txt', 'utf8'))).not.toThrow());
  it('and no private key lies next to it', () => expect(fs.readdirSync('.').concat(fs.readdirSync('server'), fs.readdirSync('tools')).filter(n => /owner-key.*json/.test(n))).toEqual([]));
});

(HAS_DB ? describe : describe.skip)('activation', () => {
  let settings;
  const v = vendor(), activate = (license_key) => api('post', '/license/activate', 'admin').send({ license_key }), open = async () => (await api('get', '/items', 'admin')).status;
  beforeAll(async () => { ({ settings } = await boot()); });
  afterAll(shutdown);

  it('goes from its own key to one of the owner', async () => {
    const sid = settings.get().system_id, until = inDays(20), { health } = require('../../server/services/health');
    const card = async () => (await health(null)).checks.find(c => c.title === 'Licence');
    expect(await open()).toBe(200);
    ownedBy(v, until);
    expect(await open()).toBe(200);
    expect((await api('get', '/settings', 'admin')).body).toMatchObject({ license_valid: true, license_expiry: until, license_name: null });
    expect(await card()).toMatchObject({ state: 'advice', text: expect.stringContaining(sid) });
    ownedBy(v);
    expect(await open()).toBe(403);
    expect(await activate(createOwnKey(sid, '2099-12-31'))).toMatchObject({ status: 400, body: { error: expect.stringMatching(OWN) } });
    const r = await activate(v.sign({ sid, expiry: '2099-12-31', name: 'Harbour Foods' }).replace(/(.{50})/g, '$1\n'));
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.settings).toMatchObject({ license_valid: true, license_name: 'Harbour Foods', license_expiry: '2099-12-31' });
    expect(settings.get().license_key).not.toMatch(/\s/);
    expect(await open()).toBe(200);
    expect((await card()).state).toBe('ok');
    expect((await api('get', '/start')).body.settings).not.toHaveProperty('license_name');
  });

  const set = async (o) => { const { query } = require('../../server/db'); for (const [k, x] of Object.entries(o)) await query(`UPDATE settings SET ${k} = ? WHERE id = 'GLOBAL'`, [x]); await settings.load(); };
  it('a new installation works without a key for 30 days', async () => {
    const { query } = require('../../server/db'), sid = settings.get().system_id, { health } = require('../../server/services/health');
    expect(settings.get().trial_from).toBe((await query('SELECT DATE(MIN(applied_at)) AS d FROM schema_migrations'))[0].d);
    await set({ license_key: null, trial_from: inDays(-10) });
    expect(await open()).toBe(403);                                       // no owner key: it activates itself, as before
    expect((await api('get', '/start')).body.settings.license_reason).toBe(null);
    ownedBy(v);
    expect(await open()).toBe(200);
    expect((await api('get', '/settings', 'admin')).body).toMatchObject({ license_valid: true, license_trial: true, license_expiry: inDays(20) });
    expect((await health(null)).checks.find(c => c.title === 'Licence')).toMatchObject({ state: 'advice', text: expect.stringContaining(`System ID ${sid}`) });
    await set({ trial_from: inDays(-40) });
    expect(await open()).toBe(403);
    expect((await api('get', '/start')).body.settings).toMatchObject({ license_valid: false, license_reason: expect.stringContaining('The trial ended') });
    expect((await activate(v.sign({ sid, expiry: '2099-12-31', name: 'Harbour Foods' }))).status).toBe(200);
    expect((await api('get', '/settings', 'admin')).body).toMatchObject({ license_valid: true, license_trial: false });
  });
  it('a key that an installation made for itself does not turn into a trial', async () => {
    await set({ license_key: createOwnKey(settings.get().system_id, '2099-12-31'), trial_from: inDays(0) });
    ownedBy(v);
    expect(await open()).toBe(403);
  });
  it('setting the program up again and restoring the backup does not start another trial', async () => {
    const backup = require('../../server/backup'), sid = settings.get().system_id, again = async (key) => {
      await set({ license_key: key, trial_from: inDays(-25) });
      const b = await backup.create('manual');
      await set({ license_key: null, trial_from: inDays(0), system_id: 'NEW00001' });                // the same backup on a new installation
      await backup.restore(await backup.fileOf(b.name));
      const { trial_from, license_key, system_id } = settings.get();
      expect({ license_key, system_id }).toEqual({ license_key: null, system_id: 'NEW00001' });
      await set({ system_id: sid });
      return trial_from;
    };
    ownedBy(v);
    expect(await again(null)).toBe(inDays(-25));
    expect(await again(v.sign({ sid, expiry: '2000-01-01' }))).toBe(inDays(-25));
    expect(await again(v.sign({ sid, expiry: '2099-12-31' }))).toBe(inDays(0));        // had a licence, and waits for the key for the new computer
  });
});
