// Pure-logic tests for the backend (no database needed).
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { createRequire } from 'node:module';

process.env.NODE_ENV = 'test';
const require = createRequire(import.meta.url);
const { verifyLicense, generateLicense } = require('../../server/license');
const { can, expand, IMPLIES, MODULES, ALL_PERMISSIONS } = require('../../server/authz/permissions');
const { personScope, employeeScope, itemScope, isSelf } = require('../../server/authz/scope');
const time = require('../../server/time');
const { classify } = require('../../server/services/attendance');
const { csvCell, parseCsv, textOf } = require('../../server/csv');
const { parseNumber } = require('../../server/services/importer');
const { hashResetToken, newResetToken } = require('../../server/auth/reset');
const totp = require('../../server/auth/totp');
const { seal, unseal, isSealed } = require('../../server/secret');
const { detect } = require('../../server/filetype');
const { searchWhere } = require('../../server/search');
const { FIELDS, GROUPS, validate } = require('../../server/settings-fields');
const { escapeHtml } = require('../../server/http');

const user = (o = {}) => ({ id: 'U-1', employee_id: 'EMP-1', department: 'IT', departments: ['IT'], isAdmin: false, perms: new Set(), scope: 'SELF', assetScope: 'ALL', ...o });

describe('licence', () => {
  it('accepts a key for this system and rejects everything else', () => {
    const key = generateLicense('ABC123', '2099-12-31');
    expect(verifyLicense(key, 'ABC123').valid).toBe(true);
    expect(verifyLicense(key, 'OTHER').error).toBe('System ID Mismatch');
    expect(verifyLicense(generateLicense('ABC123', '2000-01-01'), 'ABC123').error).toBe('License Expired');
    expect(verifyLicense(`${key.split('.')[0]}.${'0'.repeat(64)}`, 'ABC123').error).toBe('Tamper Detected');
    expect(verifyLicense('', 'ABC123').valid).toBe(false);
    expect(verifyLicense('garbage', 'ABC123').valid).toBe(false);
  });
});

describe('permissions', () => {
  it('checks single, any-of, open and closed rules', () => {
    const u = user({ perms: new Set(['inv.view']) });
    expect(can(u, 'inv.view')).toBe(true);
    expect(can(u, 'inv.manage')).toBe(false);
    expect(can(u, ['inv.manage', 'inv.view'])).toBe(true);
    expect(can(u, null)).toBe(true);
    expect(can(u, false)).toBe(false);
    expect(can(null, null)).toBe(false);
  });
  it('every module rule refers to a known permission', () => {
    for (const [name, m] of Object.entries(MODULES)) {
      for (const rule of [m.read, m.write, m.remove]) {
        for (const p of [].concat(rule || [])) expect(ALL_PERMISSIONS, `${name}: ${p}`).toContain(p);
      }
    }
  });
});

describe('permission bundles', () => {
  it('include what they cannot work without', () => {
    expect([...expand(['hr.employees.delete'])].sort()).toEqual(['hr.employees.delete', 'hr.employees.manage', 'hr.view']);
    for (const [k, list] of Object.entries(IMPLIES)) for (const p of [k, ...list]) expect(ALL_PERMISSIONS, `${k}: ${p}`).toContain(p);
  });
});

describe('data scope filters', () => {
  it('gives no filter for ALL and administrators', () => {
    expect(personScope(user({ scope: 'ALL' }))).toBeNull();
    expect(employeeScope(user({ isAdmin: true }))).toBeNull();
  });
  it('limits SELF to the caller', () => {
    const f = personScope(user());
    expect(f.params).toEqual(['U-1', 'U-1']);
    expect(f.sql).not.toMatch(/department|team_lead/);
    expect(employeeScope(user())).toEqual({ sql: 'user_id = ?', params: ['U-1'] });
  });
  it('widens TEAM and DEPARTMENT, and falls back to self without a department', () => {
    expect(personScope(user({ scope: 'TEAM' })).sql).toMatch(/team_lead_id = \? OR manager_id = \?/);
    expect(personScope(user({ scope: 'DEPARTMENT' })).params).toContain('IT');
    expect(personScope(user({ scope: 'DEPARTMENT', department: null, departments: [] })).params).toEqual(['U-1', 'U-1']);
  });
  it('covers several departments and the asset register', () => {
    expect(personScope(user({ scope: 'DEPARTMENT', departments: ['IT', 'Sales'] })).params).toEqual(['U-1', 'U-1', 'IT', 'Sales', 'IT', 'Sales']);
    expect(itemScope(user())).toBeNull();
    expect(itemScope(user({ assetScope: 'DEPARTMENT', departments: ['IT', 'Sales'] })).params).toEqual(['EMP-1', 'IT', 'Sales']);
    expect(itemScope(user({ assetScope: 'SELF' })).params).toEqual(['EMP-1']);
    expect(itemScope(user({ assetScope: 'SELF', employee_id: null })).sql).toBe('1 = 0');
  });
  it('recognises own rows by account or staff record', () => {
    expect(isSelf(user(), { user_id: 'U-1' })).toBe(true);
    expect(isSelf(user(), { employee_id: 'EMP-1' })).toBe(true);
    expect(isSelf(user(), { user_id: 'U-2', employee_id: 'EMP-2' })).toBe(false);
    expect(isSelf(user({ employee_id: null }), { employee_id: null, user_id: null })).toBe(false);
  });
});

describe('time helpers', () => {
  it('does date maths on plain strings', () => {
    expect(time.addDays('2025-12-31', 1)).toBe('2026-01-01');
    expect(time.dayOfWeek('2026-11-14')).toBe(6);                 // Saturday
    expect(time.eachDay('2025-02-27', '2025-03-01')).toEqual(['2025-02-27', '2025-02-28', '2025-03-01']);
    expect(time.monthsBetween('2024-01-15', '2025-01-14')).toBe(11);
    expect(time.monthsBetween('2024-01-15', '2025-01-15')).toBe(12);
    expect(time.monthLabel('2026-11')).toBe('November 2026');
    expect(time.monthRange('2024-02')).toEqual({ from: '2024-02-01', to: '2024-02-29' });
    expect(time.naiveMinutes('2025-01-01 10:30:00') - time.naiveMinutes('2025-01-01 09:00:00')).toBe(90);
    expect(time.isValidZone('Asia/Karachi')).toBe(true);
    expect(time.isValidZone('Mars/Phobos')).toBe(false);
  });
});

describe('attendance classification', () => {
  const day = { start: 9 * 60, end: 17 * 60, grace: 15 };
  const night = { start: 22 * 60, end: 6 * 60, grace: 15 };
  it('uses the grace period', () => {
    expect(classify('2025-03-10 09:15:00', day)).toEqual({ date: '2025-03-10', status: 'PRESENT' });
    expect(classify('2025-03-10 09:16:00', day)).toEqual({ date: '2025-03-10', status: 'LATE' });
  });
  it('files an after-midnight check-in under the night shift that started the day before', () => {
    expect(classify('2025-03-10 22:10:00', night)).toEqual({ date: '2025-03-10', status: 'PRESENT' });
    expect(classify('2025-03-11 00:30:00', night)).toEqual({ date: '2025-03-10', status: 'LATE' });
  });
});

describe('CSV', () => {
  it('neutralises spreadsheet formulas but keeps numbers', () => {
    expect(csvCell('=HYPERLINK("http://evil")')).toBe(`"'=HYPERLINK(""http://evil"")"`);
    expect(csvCell('@cmd')).toBe(`"'@cmd"`);
    expect(csvCell('-42.5')).toBe('"-42.5"');
    expect(csvCell(null)).toBe('""');
    expect(csvCell(true)).toBe('"Yes"');
  });
  it('parses quoted fields, embedded commas, newlines and a BOM', () => {
    const { headers, rows } = parseCsv('﻿name,note\r\n"Khan, Sara","line1\nline2"\r\n\r\nBob,"say ""hi"""\n');
    expect(headers).toEqual(['name', 'note']);
    expect(rows).toEqual([{ name: 'Khan, Sara', note: 'line1\nline2' }, { name: 'Bob', note: 'say "hi"' }]);
  });
  it('reads what spreadsheet programs of other countries save', () => {
    const want = { headers: ['name', 'cost'], rows: [{ name: 'Café, Bar', cost: '1.234,50' }] };
    expect(parseCsv('name;cost\nCafé, Bar;1.234,50\n')).toEqual(want);
    expect(parseCsv(textOf(Buffer.from('name;cost\nCaf\xe9, Bar;1.234,50', 'latin1')))).toEqual(want);
    expect(parseCsv(textOf(Buffer.from('\ufeffname\tcost\r\nCafé, Bar\t1.234,50\r\n', 'utf16le')))).toEqual(want);
    expect(textOf(Buffer.from('\ufeffعلی'))).toBe('علی');
  });
  it('understands amounts however they are written, and refuses what is not clear', () => {
    for (const [typed, n] of [['1,234.56', 1234.56], ['1.234,56', 1234.56], ['1234,5', 1234.5], ['12,50', 12.5], ['Rs. 1,25,000/-', 125000], ['1 250 000', 1250000], ['-3,000', -3000], ['75', 75]]) expect(parseNumber(typed), typed).toBe(n);
    for (const typed of ['12,3456', '1,2,3', 'ten', '1.2.3']) expect(() => parseNumber(typed), typed).toThrow(/not a number/);
  });
});

describe('tokens', () => {
  it('stores only a hash of reset tokens', () => {
    const { raw, hash } = newResetToken();
    expect(hash).toHaveLength(64);
    expect(hash).not.toContain(raw);
    expect(hashResetToken(raw)).toBe(hash);
  });
  it('two-step codes follow the standard and work once', () => {
    // RFC 6238 test vectors (SHA-1, last six digits); the secret is "12345678901234567890".
    const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
    for (const [t, code] of [[59, '287082'], [1111111109, '081804'], [1234567890, '005924'], [20000000000, '353130']]) {
      expect(totp.codeAt(secret, Math.floor(t / 30))).toBe(code);
      const step = totp.verifyCode(secret, code, 0, t * 1000);
      expect(step).toBe(Math.floor(t / 30));
      expect(totp.verifyCode(secret, code, step, t * 1000)).toBeNull();               // used already
      expect(totp.verifyCode(secret, code, 0, (t + 120) * 1000)).toBeNull();           // too old
    }
    const codes = totp.newRecoveryCodes();
    expect(new Set(codes).size).toBe(10);
    expect(totp.hashRecovery(codes[0].toLowerCase().replace('-', ' '))).toBe(totp.hashRecovery(codes[0]));
  });
  it('encrypts secrets at rest', () => {
    const s = seal('smtp password');
    expect(isSealed(s)).toBe(true);
    expect(s).not.toContain('smtp password');
    expect(unseal(s)).toBe('smtp password');
    expect(unseal(`${s.slice(0, -4)}AAAA`)).toBeNull();
    expect(unseal('from an older version')).toBe('from an older version');
    expect(seal('')).toBeNull();
  });
  it('escapes HTML for e-mails', () => {
    expect(escapeHtml('<a href="x">')).toBe('&lt;a href=&quot;x&quot;&gt;');
  });
});

describe('files, search and settings', () => {
  it('recognises files by their content', () => {
    expect(detect(Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2]))).toBe('png');
    expect(detect(Buffer.from('%PDF-1.7 ...'))).toBe('pdf');
    expect(detect(Buffer.from('<script>alert(1)</script>'))).toBe('text');
    expect(detect(Buffer.from([1, 0, 2, 0]))).toBeNull();
  });
  it('finds every word in any column and takes % and _ literally', () => {
    const w = searchWhere(['name', 'serial'], '  dell 50%_x ');
    expect(w.sql).toBe('(`name` LIKE ? OR `serial` LIKE ?) AND (`name` LIKE ? OR `serial` LIKE ?)');
    expect(w.params).toEqual(['%dell%', '%dell%', '%50\\%\\_x%', '%50\\%\\_x%']);
    expect(searchWhere(['name'], '   ')).toBeNull();
  });
  it('every setting is complete and its default is valid', () => {
    const groups = GROUPS.map(g => g.id);
    for (const [k, f] of Object.entries(FIELDS)) {
      expect(groups, k).toContain(f.group);
      expect(['public', 'member', 'admin'], k).toContain(f.see);
      if (!f.hidden && !f.readOnly) expect(f.label, k).toBeTruthy();
      if (!f.readOnly) expect(validate({ [k]: f.default }).success, k).toBe(true);
    }
    expect(validate({ grace_minutes: -1 }).success).toBe(false);
    expect(validate({ checkin_networks: '192.168.1.0/24\n203.0.113.5' }).success).toBe(true);
    expect(validate({ checkin_networks: 'office' }).success).toBe(false);
    expect(validate({ smtp_from: 'HR <hr@example.com>' }).success).toBe(true);
    expect(validate({ smtp_from: 'HR hr@example.com' }).success).toBe(false);
    expect(validate({ company_logo: '../../etc/passwd' }).data).toEqual({});
  });
});

describe('texts that must match the program', () => {
  it('the letter editor names every word that is filled in', () => {
    const editor = fs.readFileSync('src/components/Lists.tsx', 'utf8');
    for (const word of require('../../server/services/letters').PLACEHOLDERS) expect(editor).toContain(`{{${word}}}`);
  });
  it('amounts have no or two digits after the point', () => {
    const { money, get } = require('../../server/settings'), sign = get().currency_symbol;
    expect([1250, 1250.5, 26541591.3, 0].map(n => money(n).replace(sign, '').trim())).toEqual(['1,250', '1,250.50', '26,541,591.30', '0']);
  });
});

describe('docs/API.md', () => {
  const page = fs.readFileSync('docs/API.md', 'utf8');
  it('lists every address of the program, and none that is gone', () => {
    const real = new Set();
    const dig = (stack) => { for (const l of stack) { if (l.route) Object.keys(l.route.methods).forEach(m => real.add(`${m.toUpperCase()} ${l.route.path}`)); else if (l.handle?.stack) dig(l.handle.stack); } };
    dig(require('../../server/app').buildApp().router.stack.find(l => l.name === 'router' && l.handle.stack.length > 5).handle.stack);
    const said = new Set([...page.matchAll(/^\| (GET|POST|PUT|DELETE) \| `([^`]+)` \|/gm)].map(m => `${m[1]} ${m[2]}`));
    for (const [name, m] of Object.entries(MODULES).filter(([k]) => k !== 'users')) {
      said.add(`GET /${name}`);
      if (m.write !== false) for (const a of [`POST /${name}`, `PUT /${name}/:id`, `DELETE /${name}/:id`]) said.add(a);
    }
    expect([...real].filter(a => !said.has(a)), 'missing in the page').toEqual([]);
    expect([...said].filter(a => !real.has(a)), 'not in the program').toEqual([]);
  });
  it('names the right permissions for every plain list', () => {
    const keys = (v) => [].concat(v || []).sort(), found = {};
    for (const [, names, read, change] of page.matchAll(/^\| ((?:`\w+`(?:, )?)+) \| ([^|]+) \| ([^|]+) \| [^|]*\|$/gm)) {
      const inside = (s) => [...s.matchAll(/`([^`]+)`/g)].map(m => m[1]).sort(), [write, remove = ''] = change.split('; delete');
      for (const n of inside(names)) found[n] = { read: inside(read), write: inside(write), remove: inside(remove) };
    }
    expect(found).toEqual(Object.fromEntries(Object.entries(MODULES).filter(([k]) => k !== 'users').map(([k, m]) => [k, { read: keys(m.read), write: keys(m.write), remove: keys(m.remove) }])));
  });
});
