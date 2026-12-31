'use strict';

/** "dell sara" finds rows where every word appears in some column, in any order. */
const words = (q) => String(q || '').trim().split(/\s+/).filter(Boolean).slice(0, 6);
const like = (w) => `%${w.replace(/[\\%_]/g, c => `\\${c}`)}%`;
/** Numbers people write in different ways: 0300 1234567 is also +92-300-1234567. */
const NUMBERS = new Set(['phone', 'national_id']);
const digits = (w) => (/^[\d()+./-]+$/.test(w) ? w.replace(/\D/g, '').replace(/^0+/, '') : '');

/** WHERE fragment for the given columns, or null when there is nothing to look for. */
const searchWhere = (columns, q, alias = '') => {
  const list = words(q), a = alias ? `${alias}.` : '', numbers = columns.filter(c => NUMBERS.has(c));
  if (!list.length || !columns.length) return null;
  const params = [];
  const sql = list.map(w => {
    const parts = columns.map(c => { params.push(like(w)); return `${a}\`${c}\` LIKE ?`; }), n = digits(w);
    if (n.length > 2) for (const c of numbers) { params.push(like(n)); parts.push(`REGEXP_REPLACE(${a}\`${c}\`, '[^0-9]', '') LIKE ?`); }
    return `(${parts.join(' OR ')})`;
  }).join(' AND ');
  return { sql, params };
};
/** For names of pages and settings: every word of the search begins a word of the text, so "late" does not find "template". */
const matchesWords = (q, values) => {
  const text = values.filter(Boolean).join(' ').toLowerCase().split(/[^\p{L}\p{N}]+/u);
  return words(q.toLowerCase()).every(w => text.some(t => t.startsWith(w)));
};

module.exports = { words, like, searchWhere, matchesWords };
