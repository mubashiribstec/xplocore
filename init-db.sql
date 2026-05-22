-- SmartStock HR Enterprise - MariaDB bootstrap schema.
-- Loaded automatically by the `db` service in docker-compose.yml.
-- The Express server also creates these tables on startup via initializeDb()
-- using IF NOT EXISTS, so this file and server.js stay safely in sync.

CREATE DATABASE IF NOT EXISTS smartstock;
USE smartstock;

CREATE TABLE IF NOT EXISTS settings (
  id VARCHAR(50) PRIMARY KEY,
  software_name VARCHAR(255) DEFAULT 'SmartStock Enterprise',
  primary_color VARCHAR(50) DEFAULT 'indigo',
  license_key TEXT,
  license_expiry DATE,
  system_id VARCHAR(100),
  software_description TEXT,
  software_logo VARCHAR(255) DEFAULT 'fa-user-shield',
  min_checkout_hours DECIMAL(4,2) DEFAULT 0.5,
  working_hours_start VARCHAR(5) DEFAULT '09:00',
  working_hours_end VARCHAR(5) DEFAULT '17:00',
  currency_symbol VARCHAR(10) DEFAULT 'Rs.',
  timezone VARCHAR(50) DEFAULT 'UTC',
  default_leave_days INT DEFAULT 20,
  smtp_host VARCHAR(255),
  smtp_port INT DEFAULT 587,
  smtp_secure BOOLEAN DEFAULT FALSE,
  smtp_user VARCHAR(255),
  smtp_password VARCHAR(255),
  smtp_from VARCHAR(255),
  public_url VARCHAR(255),
  pf_amount DECIMAL(15,2) DEFAULT 2000,
  pf_percent_of_base DECIMAL(5,2) DEFAULT 0,
  pf_eligible_after_months INT DEFAULT 3,
  annual_increment_percent DECIMAL(5,2) DEFAULT 10,
  default_probation_months INT DEFAULT 3
);

CREATE TABLE IF NOT EXISTS users (
  id VARCHAR(50) PRIMARY KEY,
  username VARCHAR(50) UNIQUE,
  password VARCHAR(100),
  role VARCHAR(20),
  full_name VARCHAR(100),
  department VARCHAR(100),
  email VARCHAR(150),
  is_active BOOLEAN DEFAULT TRUE,
  force_password_change BOOLEAN DEFAULT FALSE,
  password_reset_token VARCHAR(80),
  password_reset_expires DATETIME,
  token_version INT DEFAULT 1,
  shift_start_time VARCHAR(10) DEFAULT '09:00',
  shift_id VARCHAR(50),
  team_lead_id VARCHAR(50),
  manager_id VARCHAR(50),
  joining_date DATE,
  designation VARCHAR(100)
);

CREATE TABLE IF NOT EXISTS shifts (
  id VARCHAR(50) PRIMARY KEY,
  label VARCHAR(100) NOT NULL,
  start_time VARCHAR(5) DEFAULT '09:00',
  end_time VARCHAR(5) DEFAULT '17:00',
  grace_minutes INT DEFAULT 15,
  working_days VARCHAR(20) DEFAULT '1,2,3,4,5',
  color VARCHAR(50) DEFAULT 'indigo'
);

CREATE TABLE IF NOT EXISTS lookup_options (
  id VARCHAR(80) PRIMARY KEY,
  category VARCHAR(40) NOT NULL,
  value VARCHAR(100) NOT NULL,
  label VARCHAR(150) NOT NULL,
  sort_order INT DEFAULT 0,
  active BOOLEAN DEFAULT TRUE,
  color VARCHAR(50),
  UNIQUE KEY uq_lookup_cat_val (category, value)
);

CREATE TABLE IF NOT EXISTS announcements (
  id VARCHAR(50) PRIMARY KEY,
  title VARCHAR(255) NOT NULL,
  body TEXT,
  type VARCHAR(20) DEFAULT 'GENERAL',
  audience VARCHAR(20) DEFAULT 'ALL',
  audience_value VARCHAR(100),
  pinned BOOLEAN DEFAULT FALSE,
  posted_by VARCHAR(50),
  posted_by_name VARCHAR(100),
  posted_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  expires_at DATETIME,
  color VARCHAR(50) DEFAULT 'indigo'
);

CREATE TABLE IF NOT EXISTS employee_documents (
  id VARCHAR(50) PRIMARY KEY,
  employee_id VARCHAR(50) NOT NULL,
  type VARCHAR(50),
  original_filename VARCHAR(255),
  stored_filename VARCHAR(255),
  size INT,
  mime_type VARCHAR(100),
  uploaded_by VARCHAR(50),
  uploaded_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS employees (
  id VARCHAR(50) PRIMARY KEY,
  name VARCHAR(100),
  email VARCHAR(100),
  department VARCHAR(100),
  role VARCHAR(100),
  joining_date DATE,
  is_active BOOLEAN DEFAULT TRUE,
  base_salary DECIMAL(15,2) DEFAULT 30000.00,
  probation_months INT DEFAULT 3,
  team_lead_id VARCHAR(50),
  manager_id VARCHAR(50)
);

CREATE TABLE IF NOT EXISTS items (
  id VARCHAR(50) PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  model VARCHAR(255),
  type VARCHAR(100),
  category VARCHAR(100),
  purchaseDate DATE,
  assignmentDate DATE,
  cost DECIMAL(15,2),
  serial VARCHAR(100),
  location VARCHAR(255),
  department VARCHAR(100),
  status VARCHAR(50),
  assignedTo VARCHAR(100),
  description TEXT,
  cpu VARCHAR(255),
  ram VARCHAR(255),
  storage VARCHAR(255),
  image VARCHAR(255),
  supplier VARCHAR(100),
  specs TEXT,
  warranty DATE,
  condition_status VARCHAR(50),
  next_maintenance DATE,
  salePrice DECIMAL(15,2),
  buyerName VARCHAR(255),
  buyerContact VARCHAR(255),
  saleDate DATE,
  low_stock_threshold INT DEFAULT 0,
  depreciation_rate_yearly DECIMAL(5,2) DEFAULT 0,
  budget_id VARCHAR(50),
  kit_parent_id VARCHAR(50),
  is_kit BOOLEAN DEFAULT FALSE
);

CREATE TABLE IF NOT EXISTS holidays (
  id VARCHAR(50) PRIMARY KEY,
  date DATE NOT NULL,
  label VARCHAR(255) NOT NULL,
  type VARCHAR(20) DEFAULT 'PUBLIC',
  recurring BOOLEAN DEFAULT FALSE,
  UNIQUE KEY uq_holiday_date (date)
);

CREATE TABLE IF NOT EXISTS departments (
  id VARCHAR(50) PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  head VARCHAR(100),
  manager VARCHAR(255),
  budget_allocated DECIMAL(15,2)
);

CREATE TABLE IF NOT EXISTS attendance (
  id VARCHAR(100) PRIMARY KEY,
  user_id VARCHAR(50),
  employee_id VARCHAR(50),
  username VARCHAR(100),
  date DATE,
  check_in DATETIME,
  check_out DATETIME,
  status VARCHAR(20),
  location VARCHAR(100),
  logged_by VARCHAR(50)
);

CREATE TABLE IF NOT EXISTS leave_requests (
  id VARCHAR(50) PRIMARY KEY,
  user_id VARCHAR(50),
  employee_id VARCHAR(50),
  username VARCHAR(100),
  start_date DATE,
  end_date DATE,
  leave_type VARCHAR(20),
  reason TEXT,
  status VARCHAR(20) DEFAULT 'PENDING',
  logged_by VARCHAR(50)
);

CREATE TABLE IF NOT EXISTS roles (
  id VARCHAR(50) PRIMARY KEY,
  label VARCHAR(100),
  description TEXT,
  permissions TEXT,
  color VARCHAR(50)
);

CREATE TABLE IF NOT EXISTS notifications (
  id INT AUTO_INCREMENT PRIMARY KEY,
  recipient_id VARCHAR(50),
  sender_name VARCHAR(100),
  message TEXT,
  type VARCHAR(50),
  is_read BOOLEAN DEFAULT FALSE,
  timestamp DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS budgets (
  id VARCHAR(50) PRIMARY KEY,
  person_name VARCHAR(100),
  total_limit DECIMAL(15,2),
  spent_amount DECIMAL(15,2),
  category VARCHAR(100),
  frequency VARCHAR(20),
  notes TEXT,
  department_id VARCHAR(50)
);

CREATE TABLE IF NOT EXISTS gate_passes (
  id VARCHAR(50) PRIMARY KEY,
  type VARCHAR(20),
  itemId VARCHAR(50),
  itemName VARCHAR(255),
  personName VARCHAR(100),
  contact VARCHAR(100),
  reason TEXT,
  date DATE,
  time VARCHAR(10),
  expectedReturn DATE,
  status VARCHAR(20)
);

CREATE TABLE IF NOT EXISTS movements (
  id VARCHAR(50) PRIMARY KEY,
  date DATETIME,
  item VARCHAR(255),
  `from` VARCHAR(255),
  `to` VARCHAR(255),
  employee VARCHAR(100),
  department VARCHAR(100),
  status VARCHAR(50)
);

CREATE TABLE IF NOT EXISTS suppliers (
  id VARCHAR(50) PRIMARY KEY,
  name VARCHAR(255),
  contact_person VARCHAR(100),
  phone VARCHAR(50),
  email VARCHAR(100),
  address TEXT,
  category VARCHAR(100),
  rating INT
);

CREATE TABLE IF NOT EXISTS maintenance_logs (
  id VARCHAR(50) PRIMARY KEY,
  itemId VARCHAR(50),
  issueType VARCHAR(100),
  description TEXT,
  cost DECIMAL(15,2),
  status VARCHAR(50),
  isRepairable BOOLEAN,
  startDate DATE
);

CREATE TABLE IF NOT EXISTS licenses (
  id VARCHAR(50) PRIMARY KEY,
  softwareName VARCHAR(255),
  keyString VARCHAR(255),
  seatsTotal INT,
  seatsUsed INT,
  expiryDate DATE,
  supplier VARCHAR(100),
  cost DECIMAL(15,2)
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id VARCHAR(50),
  action VARCHAR(20),
  table_name VARCHAR(50),
  record_id VARCHAR(100),
  timestamp DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS salary_history (
  id VARCHAR(50) PRIMARY KEY,
  employee_id VARCHAR(50),
  employee_name VARCHAR(100),
  amount_paid DECIMAL(15,2),
  pf_deduction DECIMAL(15,2),
  bonus DECIMAL(15,2),
  payment_date DATE,
  month_year VARCHAR(20),
  paid_by VARCHAR(50),
  UNIQUE KEY uq_salary_emp_month (employee_id, month_year)
);

CREATE TABLE IF NOT EXISTS attendance_delete_requests (
  id VARCHAR(50) PRIMARY KEY,
  attendance_id VARCHAR(100),
  requested_by VARCHAR(100),
  reason TEXT,
  status VARCHAR(20) DEFAULT 'PENDING',
  timestamp DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS leave_balances (
  id VARCHAR(80) PRIMARY KEY,
  user_id VARCHAR(50),
  employee_id VARCHAR(50),
  leave_type VARCHAR(20),
  year INT,
  total_days INT,
  used_days INT DEFAULT 0,
  UNIQUE KEY uq_user_type_year (user_id, leave_type, year)
);

-- Default roles seed (matches PERMISSION_GROUPS in types.ts).
INSERT IGNORE INTO roles (id, label, description, permissions, color) VALUES
  ('ADMIN',     'Administrator',  'Full system access',
     'hr.view,hr.attendance,hr.leaves,hr.salaries,hr.users,hr.departments,inv.view,inv.move,inv.maintenance,inv.procure,inv.budget,sys.suppliers,sys.licenses,system.settings,system.users',
     'indigo'),
  ('HR',        'Human Resources','HR operations',
     'hr.view,hr.attendance,hr.leaves,hr.salaries,hr.users,hr.departments',
     'emerald'),
  ('MANAGER',   'Manager',        'Department management',
     'hr.view,hr.attendance,hr.leaves,inv.view,inv.procure,inv.budget',
     'amber'),
  ('TEAM_LEAD', 'Team Lead',      'Team supervision',
     'hr.view,hr.attendance,hr.leaves,inv.view',
     'cyan'),
  ('STAFF',     'Employee',       'Standard operational access',
     'hr.view',
     'slate');
