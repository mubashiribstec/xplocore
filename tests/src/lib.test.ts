// Unit tests for the browser-side helpers that carry the app's correctness rules.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ymdLocal, parseDate, datetimeLocal, daysBetween, addDaysYmd, monthKey, monthLabel, formatDate, formatAgo, formatDateTime, setDateStyle, todayYmd } from '../../src/lib/dates.ts';
import { escapeHtml, html, raw } from '../../src/lib/html.ts';
import { can, feature, setSession, seesOthers, Session } from '../../src/lib/permissions.ts';
import { switchOff, switchOn } from '../../src/lib/access.ts';
import { stockByCategory, lowStock, isActiveAsset } from '../../src/lib/stock.ts';
import { buildChart, below, only } from '../../src/lib/orgchart.ts';
import { beginsWords, matchesSearch } from '../../src/lib/text.ts';
import { ItemStatus, InventoryItem, LookupOption } from '../../src/types.ts';

describe('dates', () => {
  it('keeps a plain date exactly as stored, whatever the time zone', () => {
    expect(ymdLocal('2025-03-10')).toBe('2025-03-10');
    expect(ymdLocal('2025-03-10 23:59:59')).toBe('2025-03-10');
    const d = parseDate('2025-03-10')!;
    expect([d.getFullYear(), d.getMonth(), d.getDate()]).toEqual([2025, 2, 10]);
  });
  it('parses wall-clock date-times as local time', () => {
    const d = parseDate('2025-03-10 09:05:00')!;
    expect([d.getHours(), d.getMinutes()]).toEqual([9, 5]);
    expect(datetimeLocal(d)).toBe('2025-03-10 09:05:00');
  });
  it('treats ISO strings with a zone as real instants', () => {
    expect(parseDate('2025-03-10T09:05:00Z')!.getTime()).toBe(Date.UTC(2025, 2, 10, 9, 5, 0));
  });
  it('handles empty and invalid input', () => {
    expect(parseDate('')).toBeNull();
    expect(parseDate('not a date')).toBeNull();
    expect(ymdLocal(null)).toBe('');
    expect(formatDate(undefined, '-')).toBe('-');
  });
  it('does calendar arithmetic', () => {
    expect(daysBetween('2025-03-10', '2025-03-17')).toBe(7);
    expect(daysBetween('2025-03-10', '2025-03-09')).toBe(-1);
    expect(addDaysYmd('2025-02-28', 1)).toBe('2025-03-01');
    expect(addDaysYmd('2024-02-28', 1)).toBe('2024-02-29');
    expect(monthKey('2025-03-10')).toBe('2025-03');
    expect(monthLabel('2026-11')).toBe('November 2026');
  });
});

describe('the clock of the organisation', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-31T19:26:00Z')); });
  afterEach(() => { vi.useRealTimers(); setDateStyle({}); });
  it('decides what day it is, whatever the device says', () => {
    setDateStyle({ timezone: 'Pacific/Kiritimati', timezone_confirmed: true });
    expect([todayYmd(), monthKey(), datetimeLocal()]).toEqual(['2027-01-01', '2027-01', '2027-01-01 09:26:00']);
    setDateStyle({ timezone: 'Pacific/Pago_Pago', timezone_confirmed: true });
    expect([todayYmd(), monthKey(), datetimeLocal()]).toEqual(['2026-12-31', '2026-12', '2026-12-31 08:26:00']);
  });
  it('shows points in time, and leaves stored days and hours alone', () => {
    setDateStyle({ timezone: 'Asia/Karachi', timezone_confirmed: true });
    expect(formatDateTime('2026-12-31T19:26:00Z')).toBe('1 Jan 2027 00:26');
    expect(formatDateTime('2026-12-31 19:26:00')).toBe('31 Dec 2026 19:26');
    expect(ymdLocal('2026-12-31')).toBe('2026-12-31');
    expect([formatAgo('2026-12-31T19:20:00Z'), formatAgo('2026-12-31T17:00:00Z')]).toEqual(['6 min ago', 'yesterday 22:00']);
  });
  it('is the one of the device until somebody confirms a time zone, or when the zone is unknown', () => {
    const device = datetimeLocal();
    setDateStyle({ timezone: 'Pacific/Kiritimati', timezone_confirmed: false }); expect(datetimeLocal()).toBe(device);
    setDateStyle({ timezone: 'Mars/Phobos', timezone_confirmed: true }); expect(datetimeLocal()).toBe(device);
  });
});

describe('html escaping', () => {
  it('escapes every dangerous character', () => {
    expect(escapeHtml(`<img src=x onerror="a('b')">&`)).toBe('&lt;img src=x onerror=&quot;a(&#39;b&#39;)&quot;&gt;&amp;');
    expect(escapeHtml(null)).toBe('');
  });
  it('escapes interpolations in the html tag but keeps raw fragments', () => {
    const name = '<script>alert(1)</script>';
    expect(html`<td>${name}</td>`).toBe('<td>&lt;script&gt;alert(1)&lt;/script&gt;</td>');
    expect(html`<tr>${[raw('<td>a</td>'), '<b>']}</tr>`).toBe('<tr><td>a</td>&lt;b&gt;</tr>');
  });
});

describe('permissions', () => {
  const user = { id: 'U-1', username: 'u', full_name: 'U', role: 'STAFF', department: 'IT', is_active: true };
  const session = (over: Partial<Session>): Session => ({
    user, permissions: [], features: ['leave'], is_admin: false, scope: 'SELF', asset_scope: 'SELF', departments: ['IT'], role: { id: 'STAFF', label: 'Employee', color: 'slate' },
    must_change_password: false, password_expired: false, two_factor: false, must_set_up_two_factor: false, ...over
  });
  beforeEach(() => setSession(null));
  it('denies everything when signed out', () => {
    expect(can('hr.view')).toBe(false);
    expect(can(null)).toBe(false);
  });
  it('grants only the listed permissions', () => {
    setSession(session({ permissions: ['hr.view', 'hr.leaves'] }));
    expect(can('hr.view')).toBe(true);
    expect(can('hr.salaries')).toBe(false);
    expect(can(['hr.salaries', 'hr.leaves'])).toBe(true);
    expect(can(undefined)).toBe(true);
    expect(seesOthers()).toBe(false);
  });
  it('knows which parts of the software are on', () => {
    expect(feature('leave')).toBe(false);
    setSession(session({ scope: 'TEAM' }));
    expect(feature('leave')).toBe(true);
    expect(feature('payroll')).toBe(false);
    expect(feature(undefined)).toBe(true);
    expect(seesOthers()).toBe(true);
  });
  it('ticking a permission brings what it needs, unticking removes what needs it', () => {
    const implies = { 'hr.employees.delete': ['hr.employees.manage'], 'hr.employees.manage': ['hr.view'], 'hr.private': ['hr.view'] };
    expect(switchOn(implies, [], 'hr.employees.delete').sort()).toEqual(['hr.employees.delete', 'hr.employees.manage', 'hr.view']);
    expect(switchOff(implies, ['hr.view', 'hr.employees.manage', 'hr.private', 'hr.leaves'], 'hr.employees.manage')).toEqual(['hr.view', 'hr.private', 'hr.leaves']);
    expect(switchOff(implies, ['hr.view', 'hr.employees.manage', 'hr.private', 'hr.leaves'], 'hr.view')).toEqual(['hr.leaves']);
  });
});

describe('stock', () => {
  const item = (o: Partial<InventoryItem>): InventoryItem => ({ id: 'x', name: 'x', model: '', category: 'Computers', serial: '', status: ItemStatus.AVAILABLE, location: '', assignedTo: '', department: '', purchaseDate: '', warranty: '', cost: 0, ...o });
  const items = [
    item({ id: '1' }),
    item({ id: '2', status: ItemStatus.ASSIGNED }),
    item({ id: '3', status: ItemStatus.SOLD }),
    item({ id: '4', status: ItemStatus.PURCHASED }),
    item({ id: '5', is_kit: true, category: 'Kit' }),                        // kit container: not stock
    item({ id: '6', category: 'Furniture' }), item({ id: '7', status: ItemStatus.LOST })
  ];
  const category = (value: string, min_stock: number | null): LookupOption => ({ id: value, category: 'ASSET_CATEGORY', value, label: value, sort_order: 1, active: true, min_stock });
  const lists = [category('Computers', 2), category('Furniture', null), category('Phones', 0), category('Tools', null)];
  it('ignores what is sold or lost, and kits', () => {
    expect(items.filter(isActiveAsset).map(i => i.id)).toEqual(['1', '2', '4', '6']);
  });
  it('counts availability and flags low stock per category', () => {
    const computers = stockByCategory(items, lists).find(s => s.category === 'Computers')!;
    expect(computers).toMatchObject({ total: 3, available: 1, onOrder: 1, threshold: 2, low: true });
    // Nothing left of a category that wants a reminder at zero counts too.
    expect(lowStock(items, lists).map(s => s.category)).toEqual(['Computers', 'Phones']);
    expect(stockByCategory(items, lists).map(s => s.category)).toEqual(['Computers', 'Furniture', 'Phones']);
  });
});

describe('org chart', () => {
  const user = (id: string, manager_id?: string, extra = {}) => ({ id, full_name: `Name ${id}`, department: 'IT', designation: '', manager_id, team_lead_id: undefined, is_active: true, ...extra }) as any;
  const staff = (id: string, extra = {}) => ({ id, name: `Staff ${id}`, role: 'Guard', department: 'Office', is_active: true, ...extra }) as any;
  const names = (l: { name: string; under: any[] }[]): any[] => l.map(p => (p.under.length ? [p.name, names(p.under)] : p.name));
  it('puts everybody under their manager, with or without an account', () => {
    const { top, total } = buildChart([user('a'), user('b', 'a'), user('c', 'b')], [staff('1', { user_id: 'b', role: 'Team lead' }), staff('2', { manager_id: 'a' }), staff('3')]);
    expect(names(top)).toEqual([['Name a', [['Name b', ['Name c']], 'Staff 2']], 'Staff 3']);
    expect([total, below(top[0]), top[0].under[0].job]).toEqual([5, 3, 'Team lead']);
  });
  it('people who left are not in it, and whoever reported to them moves to the top', () => {
    const { top } = buildChart([user('a', undefined, { is_active: false }), user('b', 'a')], []);
    expect(names(top)).toEqual(['Name b']);
  });
  it('a circle of managers hides nobody', () => {
    const { top, loops } = buildChart([user('a', 'b'), user('b', 'a'), user('c', 'a')], []);
    expect(loops.map(p => p.id).sort()).toEqual(['a', 'b']);
    expect(names(top)).toEqual([['Name a', ['Name c']], 'Name b']);
  });
  it('a search keeps the managers above whoever was found', () => {
    const { top } = buildChart([user('a'), user('b', 'a'), user('c', 'b'), user('d', 'a')], []);
    expect(names(only(top, 'name c'))).toEqual([['Name a', [['Name b', ['Name c']]]]]);
  });
});

describe('search fields', () => {
  it('finds every word in any order, without minding accents', () => {
    expect(matchesSearch('garcia jose', ['José García', 'IT'])).toBe(true);
    expect(matchesSearch('jose finance', ['José García', 'IT'])).toBe(false);
    expect(matchesSearch('  ', ['anything'])).toBe(true);
    expect(matchesSearch('room 12', [{ room: 'Room 12' }])).toBe(true);
  });
  it('finds a phone number however it is written, and only in numbers', () => {
    for (const q of ['03001234567', '300 1234567', '+92-300-123', '(0300)1234567']) expect(matchesSearch(q, ['Sara', '+92 300 1234567']), q).toBe(true);
    expect(matchesSearch('300-1', ['IBS-AST-003001'])).toBe(false);
    expect(matchesSearch('99', ['+92 300 1234567'])).toBe(false);
  });
  it('compares page names by the beginning of the words', () => {
    expect(beginsWords('late', ['Letters', 'certificate template'])).toBe(false);
    expect(beginsWords('late', ['Late after'])).toBe(true);
    expect(beginsWords('pay sal', ['Pay salaries'])).toBe(true);
  });
});
