'use strict';

/** Quote a CSV cell and neutralise spreadsheet formulas (=, +, -, @ at the start). */
const csvCell = (v) => {
  let s = v === null || v === undefined ? '' : (typeof v === 'boolean' ? (v ? 'Yes' : 'No') : String(v));
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
};

/** Rows -> CSV text with a BOM (so Excel reads UTF-8). `columns` = [{ key, label }]. */
const toCsv = (rows, columns) => {
  const cols = columns || Object.keys(rows[0] || {}).map(key => ({ key, label: key }));
  if (!cols.length) return '\uFEFF';
  return `\uFEFF${[cols.map(c => csvCell(c.label)).join(','), ...rows.map(r => cols.map(c => csvCell(r[c.key])).join(','))].join('\r\n')}`;
};

/** A file saved by a spreadsheet as text: UTF-8, "Unicode text" (UTF-16) or the Western alphabet of older programs. */
const textOf = (b) => {
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch (_) { return new TextDecoder('windows-1252').decode(b); }
};
/** CSV text -> headings and rows. Where the comma is the decimal sign, spreadsheets part the columns with ; instead. */
const parseCsv = (text) => {
  const rows = []; let row = [], cur = '', inQ = false;
  const s = String(text).replace(/^\uFEFF/, ''), head = s.split(/[\r\n]/, 1)[0].replace(/"[^"]*"/g, '');
  const sep = [',', ';', '\t'].reduce((best, c) => (head.split(c).length > head.split(best).length ? c : best));
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (inQ) {
      if (ch === '"' && s[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') inQ = false;
      else cur += ch;
    } else if (ch === '"') inQ = true;
    else if (ch === sep) { row.push(cur); cur = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      row.push(cur); cur = '';
      if (row.some(c => c !== '')) rows.push(row);
      row = [];
    } else cur += ch;
  }
  row.push(cur);
  if (row.some(c => c !== '')) rows.push(row);
  if (!rows.length) return { headers: [], rows: [] };
  const headers = rows[0].map(x => x.trim());
  return { headers, rows: rows.slice(1).map(arr => Object.fromEntries(headers.map((k, i) => [k, arr[i] ?? '']))) };
};

module.exports = { csvCell, toCsv, textOf, parseCsv };
