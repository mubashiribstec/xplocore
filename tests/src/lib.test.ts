// Unit tests for the browser-side helpers that carry the app's correctness rules.
import { describe, it, expect, beforeEach } from 'vitest';
import { ymdLocal, parseDate, datetimeLocal, daysBetween, addDaysYmd, monthKey, monthLabel, formatDate } from '../../src/lib/dates.ts';
import { escapeHtml, html, raw } from '../../src/lib/html.ts';
import { can, setSession, seesOthers } from '../../src/lib/permissions.ts';
import { stockByCategory, lowStock, isActiveAsset } from '../../src/lib/stock.ts';
import { ItemStatus, InventoryItem } from '../../src/types.ts';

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
  beforeEach(() => setSession(null));
  it('denies everything when signed out', () => {
    expect(can('hr.view')).toBe(false);
    expect(can(null)).toBe(false);
  });
  it('grants only the listed permissions', () => {
    setSession({ user, permissions: ['hr.view', 'hr.leaves'], scope: 'SELF', role: { id: 'STAFF', label: 'Employee', color: 'slate' } });
    expect(can('hr.view')).toBe(true);
    expect(can('hr.salaries')).toBe(false);
    expect(can(['hr.salaries', 'hr.leaves'])).toBe(true);
    expect(can(undefined)).toBe(true);
    expect(seesOthers()).toBe(false);
  });
  it('treats the administrator wildcard as everything', () => {
    setSession({ user, permissions: ['*'], scope: 'ALL', role: { id: 'ADMIN', label: 'Administrator', color: 'indigo' } });
    expect(can('system.settings')).toBe(true);
    expect(seesOthers()).toBe(true);
  });
});

describe('stock', () => {
  const item = (o: Partial<InventoryItem>): InventoryItem => ({ id: 'x', name: 'x', model: '', category: 'Computers', serial: '', status: ItemStatus.AVAILABLE, location: '', assignedTo: '', department: '', purchaseDate: '', warranty: '', cost: 0, ...o });
  const items = [
    item({ id: '1', low_stock_threshold: 2 }),
    item({ id: '2', status: ItemStatus.ASSIGNED }),
    item({ id: '3', status: ItemStatus.SOLD, low_stock_threshold: 50 }),     // gone: must not raise the threshold
    item({ id: '4', status: ItemStatus.PURCHASED }),
    item({ id: '5', is_kit: true, category: 'Kit' }),                        // kit container: not stock
    item({ id: '6', category: 'Furniture' })
  ];
  it('ignores sold items and kits', () => {
    expect(items.filter(isActiveAsset).map(i => i.id)).toEqual(['1', '2', '4', '6']);
  });
  it('counts availability and flags low stock per category', () => {
    const computers = stockByCategory(items).find(s => s.category === 'Computers')!;
    expect(computers).toMatchObject({ total: 3, available: 1, onOrder: 1, threshold: 2, low: true });
    expect(lowStock(items).map(s => s.category)).toEqual(['Computers']);
  });
});
