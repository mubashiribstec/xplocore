const NAMED: Record<string, string> = {
  PURCHASED: 'On order', AVAILABLE: 'In stock', BACKUP: 'Spare', FAULTY: 'Out of order', 'RETURNED-FAULTY': 'Returned damaged', 'STATUS-CHANGE': 'Status changed',
  CHECKED: 'Checked, no repair', 'GATE-OUT': 'Taken out', 'GATE-IN': 'Brought back', id: 'ID', IT: 'IT', HR: 'HR'
};
/** Turn a stored code such as IN_USE into "In use". */
export const statusText = (s: unknown): string => {
  const t = String(s ?? '').trim();
  return !t ? '—' : NAMED[t] || t.replace(/[-_]/g, ' ').toLowerCase().replace(/^\p{L}/u, c => c.toUpperCase());
};
/** "1 day", "3 days". */
export const plural = (n: number | string, one: string, many = `${one}s`): string => `${Number(n).toLocaleString()} ${Number(n) === 1 ? one : many}`;
/** Does every word of the search appear somewhere in these values? */
export const matchesSearch = (search: string, values: unknown[]): boolean => {
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const text = values.map(v => (v && typeof v === 'object' ? JSON.stringify(v) : String(v ?? ''))).join(' ').toLowerCase();
  return words.every(w => text.includes(w));
};
