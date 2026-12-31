'use strict';
const { addColumns, ensureTable, ensureIndex } = require('./helpers');

const V = (n) => `VARCHAR(${n})`;
const MONEY = 'DECIMAL(15,2)';

/**
 * Permissions that existed before were split into finer ones. A role keeps
 * everything it could do: whoever had the key on the left also gets the ones on
 * the right.
 */
const SPLIT = {
  'hr.employees.manage': ['hr.employees.delete', 'hr.private', 'hr.documents', 'hr.letters', 'data.import', 'data.export'],
  'hr.attendance.manage': ['hr.calendar', 'reports.view', 'data.export'],
  'hr.leaves.approve': ['hr.leaves.balance', 'reports.view', 'data.export'],
  'hr.salaries': ['hr.salaries.view', 'hr.salaries.edit', 'hr.loans', 'hr.private', 'reports.view', 'data.export'],
  'hr.departments': ['data.import'],
  'inv.view': ['inv.costs', 'reports.view', 'data.export'],
  'inv.manage': ['inv.move', 'inv.delete', 'inv.dispose', 'inv.stockcheck', 'inv.requests', 'data.import'],
  'inv.procure': ['inv.costs'],
  'inv.move': ['reports.view', 'data.export'],
  'sys.suppliers': ['data.import'],
  'system.settings': ['system.lists', 'system.roles', 'system.audit', 'system.backup', 'data.import', 'data.export', 'reports.view']
};

const LETTERS = [
  ['LET-SALARY', 'Salary certificate', 1,
    'To whom it may concern\n\nThis is to certify that {{name}} has been working at {{company}} as {{job_title}} in the {{department}} department since {{joining_date}}.\n\nThe current monthly salary is {{salary}}.\n\nThis certificate is issued at the request of the employee.'],
  ['LET-EMPLOYMENT', 'Employment certificate', 2,
    'To whom it may concern\n\nThis is to certify that {{name}}, national ID {{national_id}}, is employed at {{company}} as {{job_title}} since {{joining_date}}.\n\nThis certificate is issued at the request of the employee.'],
  ['LET-EXPERIENCE', 'Experience letter', 3,
    'To whom it may concern\n\n{{name}} worked at {{company}} as {{job_title}} in the {{department}} department from {{joining_date}} to {{leaving_date}} ({{service}}).\n\nDuring this time we found {{name}} to be hard-working and reliable. We wish {{name}} all the best for the future.']
];

module.exports = {
  version: 6,
  name: 'version_3',
  async up(conn) {
    // --- Accounts, sign-in and roles --------------------------------------------
    await addColumns(conn, 'users', [
      ['permission_overrides', 'TEXT'], ['scope_departments', 'TEXT'],
      ['totp_secret', V(255)], ['totp_enabled', 'BOOLEAN DEFAULT FALSE'], ['totp_last_step', 'BIGINT'], ['recovery_codes', 'TEXT'],
      ['password_changed_at', 'DATETIME'], ['last_login_at', 'DATETIME'], ['remote_checkin', 'BOOLEAN DEFAULT FALSE']
    ]);
    await addColumns(conn, 'roles', [['asset_scope', `${V(20)} DEFAULT 'ALL'`]]);
    await ensureTable(conn, 'sessions', [
      ['id', `${V(64)} PRIMARY KEY`], ['user_id', `${V(50)} NOT NULL`], ['created_at', 'DATETIME'], ['last_seen_at', 'DATETIME'],
      ['expires_at', 'DATETIME'], ['ip', V(64)], ['user_agent', V(255)], ['remember', 'BOOLEAN DEFAULT FALSE']
    ]);
    await ensureIndex(conn, 'sessions', 'idx_sessions_user', 'user_id');
    await ensureIndex(conn, 'audit_logs', 'idx_audit_logs_time', 'timestamp');
    await ensureIndex(conn, 'notifications', 'idx_notifications_time', 'recipient_id, timestamp');
    await ensureTable(conn, 'login_attempts', [
      ['username', `${V(80)} PRIMARY KEY`], ['failures', 'INT DEFAULT 0'], ['last_at', 'DATETIME'], ['locked_until', 'DATETIME']
    ]);
    await addColumns(conn, 'audit_logs', [['ip', V(64)]]);
    await conn.query('ALTER TABLE audit_logs MODIFY details MEDIUMTEXT');

    // Where an alert leads to, for example "leaves" or "employees/EMP-000001".
    await addColumns(conn, 'notifications', [['link', V(120)]]);

    // --- Settings that need no column of their own ------------------------------
    await addColumns(conn, 'settings', [['options', 'LONGTEXT']]);

    // --- Fields, lists and texts administrators define themselves ----------------
    await ensureTable(conn, 'custom_fields', [
      ['id', `${V(50)} PRIMARY KEY`], ['entity', `${V(20)} NOT NULL`], ['label', `${V(100)} NOT NULL`], ['type', `${V(20)} DEFAULT 'TEXT'`],
      ['options', 'TEXT'], ['required', 'BOOLEAN DEFAULT FALSE'], ['private', 'BOOLEAN DEFAULT FALSE'], ['active', 'BOOLEAN DEFAULT TRUE'], ['sort_order', 'INT DEFAULT 0']
    ]);
    await addColumns(conn, 'employees', [['custom', 'LONGTEXT'], ['date_of_birth', 'DATE']]);
    await addColumns(conn, 'items', [['custom', 'LONGTEXT']]);
    await ensureTable(conn, 'letter_templates', [
      ['id', `${V(50)} PRIMARY KEY`], ['name', `${V(100)} NOT NULL`], ['body', 'TEXT'], ['active', 'BOOLEAN DEFAULT TRUE'], ['sort_order', 'INT DEFAULT 0']
    ]);
    for (const [id, name, ord, body] of LETTERS) {
      await conn.query('INSERT IGNORE INTO letter_templates (id, name, sort_order, active, body) VALUES (?, ?, ?, 1, ?)', [id, name, ord, body]);
    }

    // --- Attendance and leave -----------------------------------------------------
    // Staff can ask for a correction as well as for removal.
    await addColumns(conn, 'attendance_delete_requests', [
      ['kind', `${V(10)} DEFAULT 'REMOVE'`], ['employee_id', V(50)], ['date', 'DATE'], ['check_in', 'DATETIME'], ['check_out', 'DATETIME'],
      ['decision_note', V(255)], ['decided_at', 'DATETIME']
    ]);
    // Empty = follow the rules (allowance of the type, days carried over); a number was set by hand.
    await addColumns(conn, 'leave_balances', [['carried_days', 'DECIMAL(5,1)']]);
    await conn.query('ALTER TABLE leave_balances MODIFY total_days DECIMAL(6,1) NULL DEFAULT NULL');
    await addColumns(conn, 'lookup_options', [
      ['carry_forward_max', 'DECIMAL(5,1)'], ['notice_days', 'INT'], ['min_stock', 'INT'], ['depreciation', 'DECIMAL(5,2)']
    ]);
    await addColumns(conn, 'leave_requests', [['first_approved_by', V(50)], ['first_approved_at', 'DATETIME']]);

    // --- Payroll --------------------------------------------------------------------
    await ensureTable(conn, 'salary_components', [
      ['id', `${V(50)} PRIMARY KEY`], ['label', `${V(100)} NOT NULL`], ['kind', `${V(20)} DEFAULT 'EARNING'`], ['method', `${V(20)} DEFAULT 'FIXED'`],
      ['amount', `${MONEY} DEFAULT 0`], ['applies_to', `${V(20)} DEFAULT 'ALL'`], ['active', 'BOOLEAN DEFAULT TRUE'], ['sort_order', 'INT DEFAULT 0']
    ]);
    await ensureTable(conn, 'employee_components', [
      ['id', `${V(110)} PRIMARY KEY`], ['employee_id', `${V(50)} NOT NULL`], ['component_id', `${V(50)} NOT NULL`], ['amount', MONEY]
    ]);
    await ensureIndex(conn, 'employee_components', 'idx_emp_components', 'employee_id');
    await ensureTable(conn, 'payroll_adjustments', [
      ['id', `${V(70)} PRIMARY KEY`], ['employee_id', `${V(50)} NOT NULL`], ['month', `${V(7)} NOT NULL`], ['bonus', MONEY], ['deduction', MONEY],
      ['overtime', MONEY], ['loan', MONEY], ['notes', V(255)], ['updated_by', V(50)], ['updated_at', 'DATETIME']
    ]);
    await ensureIndex(conn, 'payroll_adjustments', 'idx_payroll_adj_month', 'month');
    await addColumns(conn, 'salary_history', [
      ['month', V(7)], ['breakdown', 'TEXT'], ['overtime_hours', 'DECIMAL(7,1) DEFAULT 0'], ['overtime_pay', `${MONEY} DEFAULT 0`],
      ['allowances', `${MONEY} DEFAULT 0`], ['other_deductions', `${MONEY} DEFAULT 0`], ['loan_deduction', `${MONEY} DEFAULT 0`],
      ['rounding', 'DECIMAL(10,2) DEFAULT 0'], ['payment_method', V(50)], ['payment_ref', V(100)],
      // Last day whose attendance is part of the payslip.
      ['counted_to', 'DATE']
    ]);
    // What someone earns from which month on. '0000-00' = from the beginning.
    await ensureTable(conn, 'salary_rates', [
      ['id', `${V(70)} PRIMARY KEY`], ['employee_id', `${V(50)} NOT NULL`], ['from_month', `${V(7)} NOT NULL`], ['base_salary', `${MONEY} NOT NULL`],
      ['reason', V(255)], ['created_by', V(50)], ['created_at', 'DATETIME']
    ]);
    await ensureIndex(conn, 'salary_rates', 'idx_salary_rates_employee', 'employee_id, from_month');
    await ensureIndex(conn, 'salary_history', 'idx_salary_history_ym', 'month');
    await ensureTable(conn, 'loans', [
      ['id', `${V(50)} PRIMARY KEY`], ['employee_id', V(50)], ['employee_name', V(100)], ['kind', `${V(20)} DEFAULT 'ADVANCE'`],
      ['amount', `${MONEY} NOT NULL`], ['instalment', MONEY], ['start_month', V(7)], ['balance', `${MONEY} DEFAULT 0`],
      ['status', `${V(20)} DEFAULT 'PENDING'`], ['reason', 'TEXT'], ['requested_by', V(50)], ['created_at', 'DATETIME'],
      ['decided_by', V(50)], ['decided_at', 'DATETIME'], ['decision_note', V(255)]
    ]);
    await ensureIndex(conn, 'loans', 'idx_loans_employee', 'employee_id, status');
    await ensureTable(conn, 'loan_payments', [
      ['id', `${V(50)} PRIMARY KEY`], ['loan_id', `${V(50)} NOT NULL`], ['salary_id', V(50)], ['month', V(7)], ['amount', `${MONEY} NOT NULL`],
      ['method', V(20)], ['note', V(255)], ['paid_at', 'DATETIME'], ['recorded_by', V(50)]
    ]);
    await ensureIndex(conn, 'loan_payments', 'idx_loan_payments_loan', 'loan_id');

    // What was already sent or done once (reminders, daily jobs).
    await ensureTable(conn, 'reminders', [['id', `${V(150)} PRIMARY KEY`], ['sent_at', 'DATETIME']]);

    // --- Documents and announcements ---------------------------------------------------
    await addColumns(conn, 'employee_documents', [['title', V(150)], ['expires_on', 'DATE']]);
    await ensureIndex(conn, 'employee_documents', 'idx_emp_docs_expiry', 'expires_on');
    await addColumns(conn, 'announcements', [['needs_ack', 'BOOLEAN DEFAULT FALSE']]);
    await ensureTable(conn, 'announcement_acks', [
      ['id', `${V(110)} PRIMARY KEY`], ['announcement_id', `${V(50)} NOT NULL`], ['user_id', `${V(50)} NOT NULL`], ['acked_at', 'DATETIME']
    ]);
    await ensureIndex(conn, 'announcement_acks', 'idx_acks_announcement', 'announcement_id');

    // --- Assets ----------------------------------------------------------------------------
    // Who had the asset when it broke, so it can go back to them after the repair.
    await addColumns(conn, 'maintenance_logs', [
      ['holder_name', V(100)], ['holder_employee_id', V(50)], ['holder_department', V(100)], ['holder_since', 'DATE'], ['still_used', 'BOOLEAN DEFAULT FALSE'],
      ['vendor', V(255)], ['due_on', 'DATE'], ['resolution', V(255)], ['reported_by', V(50)], ['request_id', V(50)]
    ]);
    // Confirmed by the holder; regular service every so many months (next_maintenance = the next one).
    await addColumns(conn, 'items', [['confirmed_at', 'DATETIME'], ['service_months', 'INT']]);
    await ensureTable(conn, 'item_documents', [
      ['id', `${V(50)} PRIMARY KEY`], ['item_id', `${V(50)} NOT NULL`], ['title', V(150)], ['original_filename', V(255)], ['stored_filename', V(255)],
      ['size', 'INT'], ['mime_type', V(100)], ['uploaded_by', V(50)], ['uploaded_at', 'DATETIME']
    ]);
    await ensureIndex(conn, 'item_documents', 'idx_item_docs_item', 'item_id');
    await ensureTable(conn, 'license_seats', [
      ['id', `${V(50)} PRIMARY KEY`], ['license_id', `${V(50)} NOT NULL`], ['employee_id', V(50)], ['person_name', V(100)], ['note', V(255)], ['assigned_by', V(50)], ['assigned_at', 'DATETIME']
    ]);
    await ensureIndex(conn, 'license_seats', 'idx_seats_license', 'license_id');
    await ensureIndex(conn, 'license_seats', 'idx_seats_employee', 'employee_id');
    await ensureTable(conn, 'requests', [
      ['id', `${V(50)} PRIMARY KEY`], ['user_id', V(50)], ['employee_id', V(50)], ['person_name', V(100)], ['department', V(100)],
      ['kind', `${V(20)} NOT NULL`], ['category', V(100)], ['item_id', V(50)], ['item_name', V(255)], ['details', 'TEXT'], ['urgency', `${V(10)} DEFAULT 'NORMAL'`],
      ['status', `${V(20)} DEFAULT 'PENDING'`], ['created_at', 'DATETIME'], ['decided_by', V(50)], ['decided_at', 'DATETIME'], ['decision_note', V(255)], ['result_id', V(50)]
    ]);
    await ensureIndex(conn, 'requests', 'idx_requests_status', 'status, created_at');
    await ensureIndex(conn, 'requests', 'idx_requests_user', 'user_id');
    await ensureTable(conn, 'stock_checks', [
      ['id', `${V(50)} PRIMARY KEY`], ['title', `${V(150)} NOT NULL`], ['department', V(100)], ['location', V(255)], ['category', V(100)],
      ['status', `${V(20)} DEFAULT 'OPEN'`], ['started_by', V(50)], ['started_at', 'DATETIME'], ['closed_by', V(50)], ['closed_at', 'DATETIME'], ['note', 'TEXT']
    ]);
    await ensureTable(conn, 'stock_check_lines', [
      ['id', `${V(110)} PRIMARY KEY`], ['check_id', `${V(50)} NOT NULL`], ['item_id', `${V(50)} NOT NULL`], ['item_name', V(255)], ['serial', V(100)],
      ['expected', V(255)], ['result', V(20)], ['note', V(255)], ['checked_by', V(50)], ['checked_at', 'DATETIME']
    ]);
    await ensureIndex(conn, 'stock_check_lines', 'idx_stock_lines_check', 'check_id, result');

    for (const [value, label, ord] of [['BANK', 'Bank transfer', 1], ['CASH', 'Cash', 2], ['CHEQUE', 'Cheque', 3]]) {
      await conn.query(
        "INSERT IGNORE INTO lookup_options (id, category, value, label, sort_order, active, color) VALUES (?, 'PAYMENT_METHOD', ?, ?, ?, 1, 'slate')",
        [`PAYMENT_METHOD-${value}`, value, label, ord]
      );
    }
    // Kinds of budget used to be fixed in the program.
    for (const [i, label] of ['Operational Expense', 'Capital Expenditure', 'Marketing Budget', 'Petty Cash Fund', 'Tech Procurement'].entries()) {
      await conn.query("INSERT IGNORE INTO lookup_options (id, category, value, label, sort_order, active, color) VALUES (?, 'BUDGET_CATEGORY', ?, ?, ?, 1, 'slate')", [`BUDGET_CATEGORY-${i + 1}`, label, label, i + 1]);
    }
    await this.backfill(conn);
  },

  /** Data part; also run after restoring a backup made before this version. */
  async backfill(conn) {
    for (const r of await conn.query('SELECT id, permissions FROM roles')) {
      const set = new Set(String(r.permissions || '').split(',').map(s => s.trim()).filter(Boolean));
      const before = Array.from(set).join(',');
      set.delete('system.users');
      for (const [had, gets] of Object.entries(SPLIT)) if (set.has(had)) gets.forEach(k => set.add(k));
      const after = Array.from(set).join(',');
      if (after !== before) await conn.query('UPDATE roles SET permissions = ? WHERE id = ?', [after, r.id]);
    }
    // Allowances equal to the general one were never set by hand: let them follow the rule.
    await conn.query(`UPDATE leave_balances b JOIN lookup_options o ON o.category = 'LEAVE_TYPE' AND o.value = b.leave_type
      SET b.total_days = NULL WHERE b.total_days = COALESCE(o.default_days, (SELECT default_leave_days FROM settings LIMIT 1), 20)`);
    await conn.query('UPDATE users SET password_changed_at = UTC_TIMESTAMP() WHERE password_changed_at IS NULL');
    await conn.query("UPDATE salary_history SET month = DATE_FORMAT(STR_TO_DATE(CONCAT('1 ', month_year), '%e %M %Y'), '%Y-%m') WHERE month IS NULL AND month_year IS NOT NULL");
    // A person who was renamed kept the old name on their assets and records.
    await conn.query('UPDATE items i JOIN employees e ON e.id = i.assigned_employee_id SET i.assignedTo = e.name WHERE i.assignedTo <> e.name AND e.name IS NOT NULL');
    for (const t of ['attendance', 'leave_requests']) {
      await conn.query(`UPDATE \`${t}\` x JOIN employees e ON e.id = x.employee_id SET x.username = e.name WHERE x.username <> e.name AND e.name IS NOT NULL`);
    }
    // How much must stay in stock is a matter of the category, not of a single asset.
    for (const r of await conn.query("SELECT category, MAX(low_stock_threshold) AS n FROM items WHERE low_stock_threshold > 0 AND COALESCE(category, '') <> '' GROUP BY category")) {
      await conn.query("INSERT IGNORE INTO lookup_options (id, category, value, label, sort_order, active, color) VALUES (?, 'ASSET_CATEGORY', ?, ?, 50, 1, 'slate')", [`ASSET_CATEGORY-${r.category}`.slice(0, 80), r.category, r.category]);
      await conn.query("UPDATE lookup_options SET min_stock = GREATEST(COALESCE(min_stock, 0), ?) WHERE category = 'ASSET_CATEGORY' AND value = ?", [r.n, r.category]);
    }
    await conn.query('UPDATE items SET low_stock_threshold = 0 WHERE low_stock_threshold > 0');
    // "Expires on the 30th" means the 30th is still included.
    await conn.query('UPDATE announcements SET expires_at = DATE_ADD(expires_at, INTERVAL 86399 SECOND) WHERE TIME(expires_at) = 0');
  }
};
