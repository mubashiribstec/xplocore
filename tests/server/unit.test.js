// Pure-logic tests for the backend (no database needed).
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

process.env.NODE_ENV = 'test';
const require = createRequire(import.meta.url);
const { verifyLicense, generateLicense } = require('../../server/license');
const { can, MODULES, ALL_PERMISSIONS } = require('../../server/authz/permissions');
const { personScope, employeeScope, isSelf } = require('../../server/authz/scope');
const time = require('../../server/time');
const { classify } = require('../../server/services/attendance');
const { parseCsv } = require('../../server/routes/admin');
const { csvCell } = require('../../server/csv');
const { hashResetToken, newResetToken, signToken, verifyToken } = require('../../server/auth/tokens');
const { escapeHtml } = require('../../server/http');

const user = (o = {}) => ({ id: 'U-1', employee_id: 'EMP-1', department: 'IT', isAdmin: false, perms: new Set(), scope: 'SELF', ...o });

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
    expect(can(user({ isAdmin: true }), 'system.settings')).toBe(true);
    expect(can(null, null)).toBe(false);
  });
  it('every module rule refers to a known permission', () => {
    for (const [name, m] of Object.entries(MODULES)) {
      for (const rule of [m.read, m.write]) {
        for (const p of [].concat(rule || [])) expect(ALL_PERMISSIONS, `${name}: ${p}`).toContain(p);
      }
    }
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
    expect(personScope(user({ scope: 'DEPARTMENT', department: null })).params).toEqual(['U-1', 'U-1']);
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
});

describe('tokens', () => {
  it('stores only a hash of reset tokens', () => {
    const { raw, hash } = newResetToken();
    expect(hash).toHaveLength(64);
    expect(hash).not.toContain(raw);
    expect(hashResetToken(raw)).toBe(hash);
  });
  it('round-trips a session token and rejects a tampered one', () => {
    const t = signToken({ id: 'U-1', username: 'a', role: 'STAFF', token_version: 3 });
    expect(verifyToken(t)).toMatchObject({ id: 'U-1', tv: 3 });
    expect(() => verifyToken(`${t}x`)).toThrow();
  });
  it('escapes HTML for e-mails', () => {
    expect(escapeHtml('<a href="x">')).toBe('&lt;a href=&quot;x&quot;&gt;');
  });
});
