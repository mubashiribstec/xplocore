'use strict';
const { addColumns, ensureIndex } = require('./helpers');

const NEW_KEYS = {
  ADMIN: ['hr.employees.manage', 'hr.attendance.manage', 'hr.leaves.approve', 'hr.announce', 'inv.manage'],
  HR: ['hr.employees.manage', 'hr.attendance.manage', 'hr.leaves.approve', 'hr.announce'],
  MANAGER: ['hr.attendance.manage', 'hr.leaves.approve', 'inv.manage', 'inv.move'],
  TEAM_LEAD: ['hr.leaves.approve', 'inv.move']
};
const SCOPES = { ADMIN: 'ALL', HR: 'ALL', MANAGER: 'DEPARTMENT', TEAM_LEAD: 'TEAM', STAFF: 'SELF' };

module.exports = {
  version: 2,
  name: 'authz_links_rules',
  async up(conn) {
    // --- Roles: data scope + finer permissions --------------------------------
    await conn.query('ALTER TABLE users MODIFY role VARCHAR(50)');
    await addColumns(conn, 'roles', [['scope', "VARCHAR(20) DEFAULT 'SELF'"]]);

    // --- Password reset tokens are now stored hashed ---------------------------
    await addColumns(conn, 'users', [['password_reset_hash', 'VARCHAR(64)']]);
    await conn.query('ALTER TABLE users DROP COLUMN IF EXISTS password_reset_token');
    await conn.query('UPDATE users SET password_reset_expires = NULL');

    // --- Explicit account <-> staff link ---------------------------------------
    await addColumns(conn, 'employees', [['user_id', 'VARCHAR(50)'], ['last_increment_date', 'DATE']]);
    await ensureIndex(conn, 'employees', 'idx_employees_user', 'user_id');

    // --- Inventory links ---------------------------------------------------------
    await addColumns(conn, 'items', [['assigned_employee_id', 'VARCHAR(50)']]);
    await addColumns(conn, 'movements', [['item_id', 'VARCHAR(50)'], ['note', 'VARCHAR(255)'], ['logged_by', 'VARCHAR(50)']]);
    await ensureIndex(conn, 'movements', 'idx_movements_item', 'item_id');
    await addColumns(conn, 'gate_passes', [['returned_at', 'DATETIME'], ['logged_by', 'VARCHAR(50)']]);
    await addColumns(conn, 'maintenance_logs', [['resolved_at', 'DATETIME']]);

    // --- Payroll -----------------------------------------------------------------
    await addColumns(conn, 'salary_history', [
      ['deduction', 'DECIMAL(15,2) DEFAULT 0'], ['base_salary', 'DECIMAL(15,2)'],
      ['unpaid_days', 'DECIMAL(5,1) DEFAULT 0'], ['notes', 'VARCHAR(255)']
    ]);

    // --- Leave ---------------------------------------------------------------------
    await addColumns(conn, 'leave_requests', [
      ['days', 'DECIMAL(5,1)'], ['decided_by', 'VARCHAR(50)'], ['decided_at', 'DATETIME'],
      ['created_at', 'DATETIME DEFAULT CURRENT_TIMESTAMP']
    ]);
    await conn.query('ALTER TABLE leave_balances MODIFY total_days DECIMAL(6,1), MODIFY used_days DECIMAL(6,1) DEFAULT 0');
    await ensureIndex(conn, 'leave_balances', 'idx_leave_bal_emp', 'employee_id, leave_type, year');

    // --- Attendance ----------------------------------------------------------------
    await addColumns(conn, 'attendance', [['note', 'VARCHAR(255)']]);
    await addColumns(conn, 'attendance_delete_requests', [['user_id', 'VARCHAR(50)'], ['decided_by', 'VARCHAR(50)']]);

    // --- Settings / audit / ids ------------------------------------------------------
    await addColumns(conn, 'settings', [
      ['timezone_confirmed', 'BOOLEAN DEFAULT FALSE'], ['id_prefix', "VARCHAR(10) DEFAULT 'IBS'"]
    ]);
    await addColumns(conn, 'audit_logs', [['details', 'TEXT']]);
    await conn.query(`CREATE TABLE IF NOT EXISTS id_sequences (
      name VARCHAR(40) PRIMARY KEY, next_val INT NOT NULL DEFAULT 0
    )`);
    await this.backfill(conn);
  },
  /** Data part; also run after restoring a backup made before this version. */
  async backfill(conn) {
    for (const [id, scope] of Object.entries(SCOPES)) {
      await conn.query('UPDATE roles SET scope = ? WHERE id = ?', [scope, id]);
    }
    for (const [id, keys] of Object.entries(NEW_KEYS)) {
      const rows = await conn.query('SELECT permissions FROM roles WHERE id = ?', [id]);
      if (!rows.length) continue;
      const set = new Set(String(rows[0].permissions || '').split(',').map(s => s.trim()).filter(Boolean));
      keys.forEach(k => set.add(k));
      await conn.query('UPDATE roles SET permissions = ? WHERE id = ?', [Array.from(set).join(','), id]);
    }
    await conn.query(
      `UPDATE employees e JOIN users u ON e.id = CONCAT('EMP-', u.id)
          SET e.user_id = u.id WHERE e.user_id IS NULL`
    );
    // Every account gets a staff record (salary 0 = "not set", flagged in payroll).
    await conn.query(
      `INSERT INTO employees (id, user_id, name, email, department, role, joining_date, is_active, base_salary)
       SELECT CONCAT('EMP-', u.id), u.id, u.full_name, u.email, u.department, u.designation, u.joining_date, u.is_active, 0
         FROM users u
        WHERE NOT EXISTS (SELECT 1 FROM employees e WHERE e.user_id = u.id)
          AND NOT EXISTS (SELECT 1 FROM employees e2 WHERE e2.id = CONCAT('EMP-', u.id))`
    );
    await conn.query("INSERT IGNORE INTO lookup_options (id, category, value, label, sort_order, active, color) VALUES ('LEAVE_TYPE-UNPAID', 'LEAVE_TYPE', 'UNPAID', 'Unpaid Leave', 9, 1, 'slate')");
    // Back-fill employee_id on HR rows that only carry the account id.
    for (const t of ['attendance', 'leave_requests', 'leave_balances']) {
      await conn.query(
        `UPDATE \`${t}\` x JOIN employees e ON e.user_id = x.user_id
            SET x.employee_id = e.id WHERE x.employee_id IS NULL AND x.user_id IS NOT NULL`
      );
    }
    // Historic requests were deducted as calendar days; keep that figure so a later
    // cancellation gives back exactly what was taken.
    await conn.query('UPDATE leave_requests SET days = DATEDIFF(end_date, start_date) + 1 WHERE days IS NULL AND start_date IS NOT NULL AND end_date IS NOT NULL');
  }
};
