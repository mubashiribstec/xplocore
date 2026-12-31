'use strict';
const settings = require('./settings');

// Short code per table for human-readable sequential ids (EMP-000042).
const CODES = {
  employees: 'EMP', users: 'U', departments: 'DEP', suppliers: 'SUP', licenses: 'LIC',
  maintenance_logs: 'MNT', gate_passes: 'GP', movements: 'MOV', budgets: 'BUD',
  leave_requests: 'LV', salary_history: 'PAY', announcements: 'ANN', attendance: 'ATT',
  attendance_delete_requests: 'ADR', holidays: 'HOL', shifts: 'SHF', lookup_options: 'LK',
  roles: 'ROLE', employee_documents: 'DOC', custom_fields: 'CF', letter_templates: 'LET', salary_components: 'SC',
  loans: 'LOAN', loan_payments: 'LP', requests: 'REQ', stock_checks: 'CHK', license_seats: 'SEAT'
};

/**
 * Next free id for `table`. Uses a counter row so ids never repeat, and checks
 * the table so a counter can never collide with ids created by older versions.
 */
const nextId = async (conn, table, { kind } = {}) => {
  let code = CODES[table] || table.slice(0, 3).toUpperCase();
  if (table === 'items') {
    const prefix = String(settings.get().id_prefix || 'IBS').replace(/[^A-Za-z0-9]/g, '').slice(0, 10) || 'IBS';
    code = `${prefix}-${kind || 'AST'}`;
  }
  await conn.query('INSERT IGNORE INTO id_sequences (name, next_val) VALUES (?, 0)', [code]);
  for (;;) {
    const r = await conn.query('UPDATE id_sequences SET next_val = LAST_INSERT_ID(next_val + 1) WHERE name = ?', [code]);
    const id = `${code}-${String(r.insertId).padStart(6, '0')}`;
    const hit = await conn.query(`SELECT 1 FROM \`${table}\` WHERE id = ? LIMIT 1`, [id]);
    if (!hit.length) return id;
  }
};

module.exports = { nextId };
