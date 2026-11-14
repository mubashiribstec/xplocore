'use strict';
const crypto = require('crypto');
const bcrypt = require('bcrypt');
const { ensureTable, ensureIndex } = require('./helpers');

const V = (n) => `VARCHAR(${n})`;
const MONEY = 'DECIMAL(15,2)';

const TABLES = {
  settings: [
    ['id', `${V(50)} PRIMARY KEY`],
    ['software_name', `${V(255)} DEFAULT 'SmartStock Enterprise'`],
    ['primary_color', `${V(50)} DEFAULT 'indigo'`],
    ['license_key', 'TEXT'], ['license_expiry', 'DATE'], ['system_id', V(100)],
    ['software_description', 'TEXT'],
    ['software_logo', `${V(255)} DEFAULT 'fa-user-shield'`],
    ['min_checkout_hours', 'DECIMAL(4,2) DEFAULT 0.5'],
    ['working_hours_start', `${V(5)} DEFAULT '09:00'`],
    ['working_hours_end', `${V(5)} DEFAULT '17:00'`],
    ['currency_symbol', `${V(10)} DEFAULT 'Rs.'`],
    ['timezone', `${V(50)} DEFAULT 'UTC'`],
    ['default_leave_days', 'INT DEFAULT 20'],
    ['smtp_host', V(255)], ['smtp_port', 'INT DEFAULT 587'], ['smtp_secure', 'BOOLEAN DEFAULT FALSE'],
    ['smtp_user', V(255)], ['smtp_password', V(255)], ['smtp_from', V(255)], ['public_url', V(255)],
    ['pf_amount', `${MONEY} DEFAULT 2000`], ['pf_percent_of_base', 'DECIMAL(5,2) DEFAULT 0'],
    ['pf_eligible_after_months', 'INT DEFAULT 3'], ['annual_increment_percent', 'DECIMAL(5,2) DEFAULT 10'],
    ['default_probation_months', 'INT DEFAULT 3']
  ],
  users: [
    ['id', `${V(50)} PRIMARY KEY`], ['username', `${V(50)} UNIQUE`], ['password', V(100)],
    ['role', V(20)], ['full_name', V(100)], ['department', V(100)], ['email', V(150)],
    ['is_active', 'BOOLEAN DEFAULT TRUE'], ['force_password_change', 'BOOLEAN DEFAULT FALSE'],
    ['token_version', 'INT DEFAULT 1'], ['shift_start_time', `${V(10)} DEFAULT '09:00'`],
    ['team_lead_id', V(50)], ['manager_id', V(50)], ['joining_date', 'DATE'], ['designation', V(100)],
    ['password_reset_token', V(80)], ['password_reset_expires', 'DATETIME'], ['shift_id', V(50)]
  ],
  employees: [
    ['id', `${V(50)} PRIMARY KEY`], ['name', V(100)], ['email', V(100)], ['department', V(100)],
    ['role', V(100)], ['joining_date', 'DATE'], ['is_active', 'BOOLEAN DEFAULT TRUE'],
    ['base_salary', `${MONEY} DEFAULT 30000.00`], ['probation_months', 'INT DEFAULT 3'],
    ['team_lead_id', V(50)], ['manager_id', V(50)]
  ],
  items: [
    ['id', `${V(50)} PRIMARY KEY`], ['name', `${V(255)} NOT NULL`], ['model', V(255)], ['type', V(100)],
    ['category', V(100)], ['purchaseDate', 'DATE'], ['assignmentDate', 'DATE'], ['cost', MONEY],
    ['serial', V(100)], ['location', V(255)], ['department', V(100)], ['status', V(50)],
    ['assignedTo', V(100)], ['description', 'TEXT'], ['cpu', V(255)], ['ram', V(255)], ['storage', V(255)],
    ['image', V(255)], ['supplier', V(100)], ['specs', 'TEXT'], ['warranty', 'DATE'],
    ['condition_status', V(50)], ['next_maintenance', 'DATE'], ['salePrice', MONEY],
    ['buyerName', V(255)], ['buyerContact', V(255)], ['saleDate', 'DATE'],
    ['low_stock_threshold', 'INT DEFAULT 0'], ['depreciation_rate_yearly', 'DECIMAL(5,2) DEFAULT 0'],
    ['budget_id', V(50)], ['kit_parent_id', V(50)], ['is_kit', 'BOOLEAN DEFAULT FALSE']
  ],
  departments: [
    ['id', `${V(50)} PRIMARY KEY`], ['name', `${V(255)} NOT NULL`], ['head', V(100)],
    ['manager', V(255)], ['budget_allocated', MONEY]
  ],
  attendance: [
    ['id', `${V(100)} PRIMARY KEY`], ['user_id', V(50)], ['employee_id', V(50)], ['username', V(100)],
    ['date', 'DATE'], ['check_in', 'DATETIME'], ['check_out', 'DATETIME'], ['status', V(20)],
    ['location', V(100)], ['logged_by', V(50)]
  ],
  leave_requests: [
    ['id', `${V(50)} PRIMARY KEY`], ['user_id', V(50)], ['employee_id', V(50)], ['username', V(100)],
    ['start_date', 'DATE'], ['end_date', 'DATE'], ['leave_type', V(20)], ['reason', 'TEXT'],
    ['status', `${V(20)} DEFAULT 'PENDING'`], ['logged_by', V(50)]
  ],
  leave_balances: [
    ['id', `${V(80)} PRIMARY KEY`], ['user_id', V(50)], ['employee_id', V(50)], ['leave_type', V(20)],
    ['year', 'INT'], ['total_days', 'INT'], ['used_days', 'INT DEFAULT 0']
  ],
  holidays: [
    ['id', `${V(50)} PRIMARY KEY`], ['date', 'DATE NOT NULL'], ['label', `${V(255)} NOT NULL`],
    ['type', `${V(20)} DEFAULT 'PUBLIC'`], ['recurring', 'BOOLEAN DEFAULT FALSE']
  ],
  lookup_options: [
    ['id', `${V(80)} PRIMARY KEY`], ['category', `${V(40)} NOT NULL`], ['value', `${V(100)} NOT NULL`],
    ['label', `${V(150)} NOT NULL`], ['sort_order', 'INT DEFAULT 0'], ['active', 'BOOLEAN DEFAULT TRUE'],
    ['color', V(50)]
  ],
  announcements: [
    ['id', `${V(50)} PRIMARY KEY`], ['title', `${V(255)} NOT NULL`], ['body', 'TEXT'],
    ['type', `${V(20)} DEFAULT 'GENERAL'`], ['audience', `${V(20)} DEFAULT 'ALL'`],
    ['audience_value', V(100)], ['pinned', 'BOOLEAN DEFAULT FALSE'], ['posted_by', V(50)],
    ['posted_by_name', V(100)], ['posted_at', 'DATETIME DEFAULT CURRENT_TIMESTAMP'],
    ['expires_at', 'DATETIME'], ['color', `${V(50)} DEFAULT 'indigo'`]
  ],
  roles: [
    ['id', `${V(50)} PRIMARY KEY`], ['label', V(100)], ['description', 'TEXT'],
    ['permissions', 'TEXT'], ['color', V(50)]
  ],
  shifts: [
    ['id', `${V(50)} PRIMARY KEY`], ['label', `${V(100)} NOT NULL`],
    ['start_time', `${V(5)} DEFAULT '09:00'`], ['end_time', `${V(5)} DEFAULT '17:00'`],
    ['grace_minutes', 'INT DEFAULT 15'], ['working_days', `${V(20)} DEFAULT '1,2,3,4,5'`],
    ['color', `${V(50)} DEFAULT 'indigo'`]
  ],
  employee_documents: [
    ['id', `${V(50)} PRIMARY KEY`], ['employee_id', `${V(50)} NOT NULL`], ['type', V(50)],
    ['original_filename', V(255)], ['stored_filename', V(255)], ['size', 'INT'], ['mime_type', V(100)],
    ['uploaded_by', V(50)], ['uploaded_at', 'DATETIME DEFAULT CURRENT_TIMESTAMP']
  ],
  notifications: [
    ['id', 'INT AUTO_INCREMENT PRIMARY KEY'], ['recipient_id', V(50)], ['sender_name', V(100)],
    ['message', 'TEXT'], ['type', V(50)], ['is_read', 'BOOLEAN DEFAULT FALSE'],
    ['timestamp', 'DATETIME DEFAULT CURRENT_TIMESTAMP']
  ],
  budgets: [
    ['id', `${V(50)} PRIMARY KEY`], ['person_name', V(100)], ['total_limit', MONEY],
    ['spent_amount', MONEY], ['category', V(100)], ['frequency', V(20)], ['notes', 'TEXT'],
    ['department_id', V(50)]
  ],
  gate_passes: [
    ['id', `${V(50)} PRIMARY KEY`], ['type', V(20)], ['itemId', V(50)], ['itemName', V(255)],
    ['personName', V(100)], ['contact', V(100)], ['reason', 'TEXT'], ['date', 'DATE'],
    ['time', V(10)], ['expectedReturn', 'DATE'], ['status', V(20)]
  ],
  movements: [
    ['id', `${V(50)} PRIMARY KEY`], ['date', 'DATETIME'], ['item', V(255)], ['from', V(255)],
    ['to', V(255)], ['employee', V(100)], ['department', V(100)], ['status', V(50)]
  ],
  suppliers: [
    ['id', `${V(50)} PRIMARY KEY`], ['name', V(255)], ['contact_person', V(100)], ['phone', V(50)],
    ['email', V(100)], ['address', 'TEXT'], ['category', V(100)], ['rating', 'INT']
  ],
  maintenance_logs: [
    ['id', `${V(50)} PRIMARY KEY`], ['itemId', V(50)], ['issueType', V(100)], ['description', 'TEXT'],
    ['cost', MONEY], ['status', V(50)], ['isRepairable', 'BOOLEAN'], ['startDate', 'DATE']
  ],
  licenses: [
    ['id', `${V(50)} PRIMARY KEY`], ['softwareName', V(255)], ['keyString', V(255)],
    ['seatsTotal', 'INT'], ['seatsUsed', 'INT'], ['expiryDate', 'DATE'], ['supplier', V(100)], ['cost', MONEY]
  ],
  audit_logs: [
    ['id', 'INT AUTO_INCREMENT PRIMARY KEY'], ['user_id', V(50)], ['action', V(20)],
    ['table_name', V(50)], ['record_id', V(100)], ['timestamp', 'DATETIME DEFAULT CURRENT_TIMESTAMP']
  ],
  salary_history: [
    ['id', `${V(50)} PRIMARY KEY`], ['employee_id', V(50)], ['employee_name', V(100)],
    ['amount_paid', MONEY], ['pf_deduction', MONEY], ['bonus', MONEY], ['payment_date', 'DATE'],
    ['month_year', V(20)], ['paid_by', V(50)]
  ],
  attendance_delete_requests: [
    ['id', `${V(50)} PRIMARY KEY`], ['attendance_id', V(100)], ['requested_by', V(100)],
    ['reason', 'TEXT'], ['status', `${V(20)} DEFAULT 'PENDING'`],
    ['timestamp', 'DATETIME DEFAULT CURRENT_TIMESTAMP']
  ]
};

const INDEXES = [
  ['attendance', 'idx_attendance_user_date', 'user_id, date'],
  ['attendance', 'idx_attendance_employee_date', 'employee_id, date'],
  ['notifications', 'idx_notifications_recipient', 'recipient_id, is_read'],
  ['leave_requests', 'idx_leave_requests_user', 'user_id, status'],
  ['leave_requests', 'idx_leave_requests_employee', 'employee_id, status'],
  ['items', 'idx_items_status', 'status'], ['items', 'idx_items_budget', 'budget_id'],
  ['items', 'idx_items_kit_parent', 'kit_parent_id'], ['items', 'idx_items_category', 'category'],
  ['audit_logs', 'idx_audit_logs_table', 'table_name, timestamp'],
  ['audit_logs', 'idx_audit_logs_user', 'user_id, timestamp'],
  ['salary_history', 'idx_salary_history_emp', 'employee_id, payment_date'],
  ['movements', 'idx_movements_date', 'date'],
  ['employee_documents', 'idx_emp_docs_employee', 'employee_id, uploaded_at'],
  ['users', 'idx_users_email', 'email'], ['employees', 'idx_employees_email', 'email'],
  ['employees', 'idx_employees_dept', 'department'],
  ['lookup_options', 'idx_lookup_active', 'category, active, sort_order'],
  ['announcements', 'idx_announcements_posted', 'posted_at'],
  ['announcements', 'idx_announcements_expires', 'expires_at']
];

const LOOKUPS = [
  ['LEAVE_TYPE', 'VACATION', 'Vacation', 1, 'indigo'], ['LEAVE_TYPE', 'SICK', 'Sick Leave', 2, 'rose'],
  ['LEAVE_TYPE', 'CASUAL', 'Casual Leave', 3, 'amber'], ['LEAVE_TYPE', 'OTHER', 'Other', 4, 'slate'],
  ['ASSET_CATEGORY', 'Computers', 'Computers', 1, 'indigo'], ['ASSET_CATEGORY', 'Peripherals', 'Peripherals', 2, 'cyan'],
  ['ASSET_CATEGORY', 'Networking', 'Networking', 3, 'emerald'], ['ASSET_CATEGORY', 'Accessories', 'Accessories', 4, 'amber'],
  ['ASSET_CATEGORY', 'Furniture', 'Furniture', 5, 'slate'], ['ASSET_CATEGORY', 'Kit', 'Kit (bundle)', 6, 'violet'],
  ['ISSUE_TYPE', 'Hardware Failure', 'Hardware Failure', 1, 'rose'], ['ISSUE_TYPE', 'Physical Damage', 'Physical Damage', 2, 'rose'],
  ['ISSUE_TYPE', 'Software Corruption', 'Software Corruption', 3, 'amber'], ['ISSUE_TYPE', 'Screen Damage', 'Screen Damage', 4, 'amber'],
  ['ISSUE_TYPE', 'Battery Issue', 'Battery Issue', 5, 'amber'],
  ['DOC_TYPE', 'CONTRACT', 'Contract', 1, 'indigo'], ['DOC_TYPE', 'NID', 'National ID', 2, 'blue'],
  ['DOC_TYPE', 'PASSPORT', 'Passport', 3, 'blue'], ['DOC_TYPE', 'CERTIFICATE', 'Certificate', 4, 'emerald'],
  ['DOC_TYPE', 'OFFER_LETTER', 'Offer Letter', 5, 'amber'], ['DOC_TYPE', 'OTHER', 'Other', 6, 'slate'],
  ['HOLIDAY_TYPE', 'PUBLIC', 'Public', 1, 'rose'], ['HOLIDAY_TYPE', 'COMPANY', 'Company', 2, 'amber'],
  ['HOLIDAY_TYPE', 'OPTIONAL', 'Optional', 3, 'slate']
];

const ROLES = [
  ['ADMIN', 'Administrator', 'Full system access',
    'hr.view,hr.attendance,hr.leaves,hr.salaries,hr.users,hr.departments,inv.view,inv.move,inv.maintenance,inv.procure,inv.budget,sys.suppliers,sys.licenses,system.settings,system.users', 'indigo'],
  ['HR', 'Human Resources', 'HR operations', 'hr.view,hr.attendance,hr.leaves,hr.salaries,hr.users,hr.departments', 'emerald'],
  ['MANAGER', 'Manager', 'Department management', 'hr.view,hr.attendance,hr.leaves,inv.view,inv.procure,inv.budget', 'amber'],
  ['TEAM_LEAD', 'Team Lead', 'Team supervision', 'hr.view,hr.attendance,hr.leaves,inv.view', 'cyan'],
  ['STAFF', 'Employee', 'Standard operational access', 'hr.view,hr.attendance,hr.leaves', 'slate']
];

module.exports = {
  version: 1,
  name: 'baseline',
  async up(conn) {
    for (const [table, cols] of Object.entries(TABLES)) await ensureTable(conn, table, cols);
    for (const [table, name, cols] of INDEXES) await ensureIndex(conn, table, name, cols);

    await ensureIndex(conn, 'holidays', 'uq_holiday_date', 'date', true).catch(() => {});
    await ensureIndex(conn, 'lookup_options', 'uq_lookup_cat_val', 'category, value', true).catch(() => {});
    await ensureIndex(conn, 'leave_balances', 'uq_user_type_year', 'user_id, leave_type, year', true).catch(() => {});
    // One payslip per employee per month: drop legacy duplicates first, then enforce.
    await conn.query(
      `DELETE s1 FROM salary_history s1 INNER JOIN salary_history s2
        WHERE s1.employee_id = s2.employee_id AND s1.month_year = s2.month_year AND s1.id > s2.id`
    );
    await ensureIndex(conn, 'salary_history', 'uq_salary_emp_month', 'employee_id, month_year', true);

    const settings = await conn.query("SELECT id FROM settings WHERE id = 'GLOBAL'");
    if (!settings.length) {
      await conn.query("INSERT INTO settings (id, system_id) VALUES ('GLOBAL', ?)",
        [crypto.randomBytes(4).toString('hex').toUpperCase()]);
    }
    // Default administrator; the first login is forced to change the password.
    await conn.query(
      "INSERT IGNORE INTO users (id, username, password, role, full_name, is_active, force_password_change) VALUES ('U-001', 'admin', ?, 'ADMIN', 'System Administrator', 1, 1)",
      [await bcrypt.hash('admin', 10)]
    );
    await conn.query("UPDATE roles SET permissions = ? WHERE id = 'STAFF' AND permissions IN ('hr.view', '')",
      ['hr.view,hr.attendance,hr.leaves']);
    for (const r of ROLES) {
      await conn.query('INSERT IGNORE INTO roles (id, label, description, permissions, color) VALUES (?, ?, ?, ?, ?)', r);
    }
    for (const [category, value, label, ord, color] of LOOKUPS) {
      const id = `${category}-${value}`.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80);
      await conn.query(
        'INSERT IGNORE INTO lookup_options (id, category, value, label, sort_order, active, color) VALUES (?, ?, ?, ?, ?, 1, ?)',
        [id, category, value, label, ord, color]
      );
    }
  }
};
