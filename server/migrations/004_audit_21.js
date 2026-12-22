'use strict';
const { addColumns, ensureIndex } = require('./helpers');

module.exports = {
  version: 4,
  name: 'audit_21',
  async up(conn) {
    // Shift and leaving date belong to the person, with or without a login.
    await addColumns(conn, 'employees', [['shift_id', 'VARCHAR(50)'], ['leaving_date', 'DATE'], ['leaving_reason', 'VARCHAR(255)']]);
    // What the salary came to after joining / leaving part-way through the month.
    await addColumns(conn, 'salary_history', [['earned_base', 'DECIMAL(15,2)']]);
    // The part of a request that falls after New Year is charged to that year.
    await addColumns(conn, 'leave_requests', [['days_next_year', 'DECIMAL(5,1) DEFAULT 0']]);
    // Housekeeping, 0 = keep forever.
    await addColumns(conn, 'settings', [
      ['audit_retention_days', 'INT DEFAULT 0'], ['notification_retention_days', 'INT DEFAULT 90']
    ]);
    // List screens and reports filter by period.
    await ensureIndex(conn, 'attendance', 'idx_attendance_date', 'date');
    await ensureIndex(conn, 'leave_requests', 'idx_leave_requests_dates', 'start_date, end_date');
    await ensureIndex(conn, 'salary_history', 'idx_salary_history_month', 'month_year');
    await ensureIndex(conn, 'items', 'idx_items_serial', 'serial');
    await ensureIndex(conn, 'items', 'idx_items_holder', 'assigned_employee_id');
    await ensureIndex(conn, 'maintenance_logs', 'idx_maintenance_item', 'itemId, status');
    await ensureIndex(conn, 'gate_passes', 'idx_gate_passes_item', 'itemId, status');
    await this.backfill(conn);
  },
  /** Data part; also run after restoring a backup made before this version. */
  async backfill(conn) {
    // Sunday used to be saved as 7 by the shift form; the rules use 0.
    await conn.query("UPDATE shifts SET working_days = REPLACE(working_days, '7', '0') WHERE working_days LIKE '%7%'");
    await conn.query('UPDATE employees e JOIN users u ON u.id = e.user_id SET e.shift_id = u.shift_id WHERE e.shift_id IS NULL AND u.shift_id IS NOT NULL');
    // Rows filed under a staff record before that person got a login.
    for (const t of ['attendance', 'leave_requests']) {
      await conn.query(`UPDATE \`${t}\` x JOIN employees e ON e.id = x.employee_id SET x.user_id = e.user_id WHERE x.user_id IS NULL AND e.user_id IS NOT NULL`);
    }
    // For balances keep the login's own row when both exist.
    await conn.query(
      `UPDATE leave_balances x JOIN employees e ON e.id = x.employee_id
          LEFT JOIN leave_balances o ON o.user_id = e.user_id AND o.leave_type = x.leave_type AND o.year = x.year
          SET x.user_id = e.user_id WHERE x.user_id IS NULL AND e.user_id IS NOT NULL AND o.id IS NULL`
    );
  }
};
