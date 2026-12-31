'use strict';
const { query } = require('./db');
const { bad } = require('./http');

// table -> Map(column -> { kind: 'bool' | 'number' | 'date' | 'datetime' | 'text', nullable })
let TABLES = {};

// Columns holding a real point in time (stored in UTC, sent to the client as ISO
// "…Z"; src/lib/dates.ts shows it as the organisation's clock did). Everything else
// that is a DATE / DATETIME is a business wall-clock value and is passed through
// untouched. For days (filters, reports, downloads) see orgTime and within in time.js.
const INSTANT_COLUMNS = {
  audit_logs: ['timestamp'], notifications: ['timestamp'], announcements: ['posted_at'],
  employee_documents: ['uploaded_at'], attendance_delete_requests: ['timestamp', 'decided_at'],
  leave_requests: ['created_at', 'decided_at', 'first_approved_at'], gate_passes: ['returned_at'],
  movements: ['date'], maintenance_logs: ['resolved_at'], users: ['last_login_at', 'password_changed_at'],
  loans: ['created_at', 'decided_at'], loan_payments: ['paid_at'], requests: ['created_at', 'decided_at'],
  items: ['confirmed_at'], item_documents: ['uploaded_at'], license_seats: ['assigned_at'],
  stock_checks: ['started_at', 'closed_at'], stock_check_lines: ['checked_at'], announcement_acks: ['acked_at'], payroll_adjustments: ['updated_at'], salary_rates: ['created_at']
};

const kindOf = (r) => {
  const t = r.DATA_TYPE.toLowerCase();
  if (t === 'tinyint' && /tinyint\(1\)/i.test(r.COLUMN_TYPE)) return 'bool';
  if (['int', 'bigint', 'smallint', 'tinyint', 'mediumint', 'decimal', 'float', 'double'].includes(t)) return 'number';
  if (t === 'date') return 'date';
  if (t === 'datetime' || t === 'timestamp') return 'datetime';
  return 'text';
};

const loadSchema = async () => {
  const rows = await query(
    `SELECT TABLE_NAME, COLUMN_NAME, DATA_TYPE, COLUMN_TYPE, IS_NULLABLE
       FROM information_schema.columns WHERE table_schema = DATABASE()`
  );
  const next = {};
  for (const r of rows) {
    (next[r.TABLE_NAME] ||= new Map()).set(r.COLUMN_NAME, { kind: kindOf(r), nullable: r.IS_NULLABLE === 'YES' });
  }
  TABLES = next;
};

const hasTable = (t) => !!TABLES[t];
const columnsOf = (t) => (TABLES[t] ? Array.from(TABLES[t].keys()) : []);

const kindOfColumn = (t, c) => TABLES[t]?.get(c)?.kind;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DATETIME_RE = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(:\d{2})?(\.\d+)?(Z|[+-]\d{2}:?\d{2})?$/;

const coerce = (table, col, meta, v) => {
  if (v === undefined) return undefined;
  if (v === null) return null;
  switch (meta.kind) {
    case 'bool':
      if (v === '' ) return meta.nullable ? null : 0;
      return /^(1|true|yes|y|on)$/i.test(String(v)) ? 1 : 0;       // "Yes" is what CSV exports write
    case 'number': {
      if (v === '') return null;
      const n = Number(v);
      if (!Number.isFinite(n)) throw bad(`"${col}" must be a number`);
      return n;
    }
    case 'date': {
      if (v === '') return null;
      const s = String(v);
      if (DATE_RE.test(s)) return s;
      const m = s.match(DATETIME_RE);
      // Version 1 sent dates as the UTC instant of local midnight, which can fall
      // on the evening before; the nearest day is the date that was meant.
      if (m && m[5] === 'Z') return new Date(Date.parse(s) + 12 * 3600 * 1000).toISOString().slice(0, 10);
      if (m) return m[1];
      throw bad(`"${col}" must be a date (YYYY-MM-DD)`);
    }
    case 'datetime': {
      if (v === '') return null;
      const s = String(v);
      if (DATE_RE.test(s)) return `${s} 00:00:00`;
      const m = s.match(DATETIME_RE);
      if (m) return `${m[1]} ${m[2]}${m[3] || ':00'}`;
      throw bad(`"${col}" must be a date and time`);
    }
    default:
      return typeof v === 'object' ? JSON.stringify(v) : String(v);
  }
};

/**
 * Keep only real columns of `table`, drop `deny`, and coerce each value to the
 * column's type. This is the single gate every generic write, import and restore
 * goes through, so request-supplied keys can never reach the SQL text.
 */
const cleanRow = (table, data, { deny = [] } = {}) => {
  const cols = TABLES[table];
  if (!cols) throw bad(`Unknown table ${table}`);
  const out = {};
  for (const [k, v] of Object.entries(data || {})) {
    const meta = cols.get(k);
    if (!meta || deny.includes(k)) continue;
    const c = coerce(table, k, meta, v);
    if (c !== undefined) out[k] = c;
  }
  return out;
};

/** Shape a DB row for JSON: tinyint(1) -> boolean, UTC instants -> ISO "…Z". */
const rowOut = (table, row) => {
  const cols = TABLES[table];
  if (!cols || !row) return row;
  const instants = instantsOf(table);
  for (const k of Object.keys(row)) {
    const meta = cols.get(k);
    if (!meta || row[k] === null) continue;
    if (meta.kind === 'bool') row[k] = !!row[k];
    else if (meta.kind === 'datetime' && instants.includes(k) && typeof row[k] === 'string') {
      row[k] = `${row[k].slice(0, 19).replace(' ', 'T')}Z`;
    }
  }
  return row;
};
const instantsOf = (table) => INSTANT_COLUMNS[table] || [];
const rowsOut = (table, rows) => Array.from(rows, r => rowOut(table, r));

const insertSql = (table, row) => {
  const keys = Object.keys(row);
  return {
    sql: `INSERT INTO \`${table}\` (${keys.map(k => `\`${k}\``).join(',')}) VALUES (${keys.map(() => '?').join(',')})`,
    params: keys.map(k => row[k])
  };
};
const updateSql = (table, row, id) => {
  const keys = Object.keys(row).filter(k => k !== 'id');
  return {
    sql: `UPDATE \`${table}\` SET ${keys.map(k => `\`${k}\` = ?`).join(', ')} WHERE id = ?`,
    params: [...keys.map(k => row[k]), id],
    empty: keys.length === 0
  };
};

module.exports = { loadSchema, hasTable, columnsOf, kindOfColumn, cleanRow, instantsOf, rowsOut, insertSql, updateSql };
