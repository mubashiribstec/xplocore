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

module.exports = { csvCell, toCsv };
