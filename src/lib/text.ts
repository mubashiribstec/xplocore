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
/** Lower case and without accents, so that "jose" finds José. */
const plain = (s: string) => s.normalize('NFD').replace(/\p{Mn}/gu, '').toLowerCase();
/** The digits of a phone or ID number, however it was written: 0300 1234567 is also +92-300-1234567. */
const digitsOf = (s: string) => s.replace(/\D/g, '');
/** For names of pages: every word of the search begins a word of the text, so "late" does not find "template". */
export const beginsWords = (search: string, values: (string | undefined)[]): boolean => {
  const text = plain(values.filter(Boolean).join(' ')).split(/[^\p{L}\p{N}]+/u);
  return plain(search.trim()).split(/\s+/).every(w => text.some(t => t.startsWith(w)));
};
/** Does every word of the search appear somewhere in these values? */
export const matchesSearch = (search: string, values: unknown[]): boolean => {
  const words = plain(search.trim()).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const texts = values.map(v => plain(v && typeof v === 'object' ? JSON.stringify(v) : String(v ?? ''))), text = texts.join(' ');
  let numbers: string[] | null = null;
  return words.every(w => {
    if (text.includes(w)) return true;
    const n = /^[\d()+./-]+$/.test(w) ? digitsOf(w).replace(/^0+/, '') : '';
    return n.length > 2 && (numbers ??= texts.filter(t => /^[\d\s()+./-]{5,}$/.test(t)).map(digitsOf)).some(t => t.includes(n));
  });
};
