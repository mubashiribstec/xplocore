const express = require('express');
const mariadb = require('mariadb');
const cors = require('cors');
const path = require('path');
const crypto = require('crypto');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const rateLimit = require('express-rate-limit');
const nodemailer = require('nodemailer');
const multer = require('multer');
const fs = require('fs');
const ExcelJS = require('exceljs');

const app = express();
const port = process.env.PORT || 3000;

// --- Config & Env ---
const NODE_ENV = process.env.NODE_ENV || 'development';
const IS_PROD = NODE_ENV === 'production';
const DEFAULT_JWT_SECRET = 'smartstock_jwt_2025_default';
const DEFAULT_LICENSE_SECRET = 'smartstock_enterprise_master_key_2025';
const JWT_SECRET = process.env.JWT_SECRET || DEFAULT_JWT_SECRET;
const LICENSE_SECRET = process.env.LICENSE_SECRET || DEFAULT_LICENSE_SECRET;
const CORS_ORIGIN = process.env.CORS_ORIGIN || (IS_PROD ? false : '*');

// Hard-fail in production if secrets are still defaults.
if (IS_PROD) {
  const fatals = [];
  if (JWT_SECRET === DEFAULT_JWT_SECRET)
    fatals.push('JWT_SECRET must be set to a strong value in production');
  if (LICENSE_SECRET === DEFAULT_LICENSE_SECRET)
    fatals.push('LICENSE_SECRET must be set to a strong value in production');
  if (!process.env.DB_PASSWORD)
    fatals.push('DB_PASSWORD must be set in production');
  if (fatals.length) {
    console.error('[FATAL] Refusing to start with insecure defaults:');
    fatals.forEach(m => console.error(`  - ${m}`));
    process.exit(1);
  }
} else {
  if (!process.env.JWT_SECRET) console.warn('[WARN] JWT_SECRET not set — using insecure default (dev only)');
  if (!process.env.LICENSE_SECRET) console.warn('[WARN] LICENSE_SECRET not set — using insecure default (dev only)');
  if (!process.env.DB_PASSWORD) console.warn('[WARN] DB_PASSWORD not set in environment');
}

app.use(cors({ origin: CORS_ORIGIN }));
app.use(express.json({ limit: '2mb' }));

// --- File uploads (employee documents) ---
const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(__dirname, 'uploads');
const EMP_DOC_DIR = path.join(UPLOAD_DIR, 'employee-docs');
const ITEM_IMG_DIR = path.join(UPLOAD_DIR, 'item-images');
try { fs.mkdirSync(EMP_DOC_DIR, { recursive: true }); } catch (_) {}
try { fs.mkdirSync(ITEM_IMG_DIR, { recursive: true }); } catch (_) {}

const docStorage = multer.diskStorage({
  destination: (req, _file, cb) => {
    const empId = (req.params.empId || 'unknown').replace(/[^A-Za-z0-9_-]/g, '_');
    const dir = path.join(EMP_DOC_DIR, empId);
    try { fs.mkdirSync(dir, { recursive: true }); } catch (_) {}
    cb(null, dir);
  },
  filename: (_req, file, cb) => {
    const safe = file.originalname.replace(/[^A-Za-z0-9._-]/g, '_').slice(-100);
    cb(null, `${Date.now()}-${crypto.randomBytes(4).toString('hex')}-${safe}`);
  }
});
const uploadDoc = multer({
  storage: docStorage,
  limits: { fileSize: 10 * 1024 * 1024 }, // 10 MB
  fileFilter: (_req, file, cb) => {
    // Accept common docs and images. `text/html` is deliberately excluded
    // (would otherwise let someone host a phishing page on the doc-download
    // endpoint). Plain text only.
    const mime = (file.mimetype || '').toLowerCase();
    const ok =
      mime === 'application/pdf' ||
      mime === 'application/msword' ||
      mime.startsWith('application/vnd.openxmlformats-officedocument.') ||
      mime.startsWith('application/vnd.ms-') ||
      mime.startsWith('image/') ||
      mime === 'text/plain' ||
      mime === 'text/csv';
    cb(ok ? null : new Error(`Unsupported file type: ${mime || 'unknown'}`), ok);
  }
});

const itemImgStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, ITEM_IMG_DIR),
  filename: (req, file, cb) => {
    const itemId = (req.params.itemId || 'unknown').replace(/[^A-Za-z0-9_-]/g, '_');
    const ext = (file.originalname.match(/\.[A-Za-z0-9]+$/) || ['.bin'])[0].toLowerCase();
    cb(null, `${itemId}-${Date.now()}-${crypto.randomBytes(3).toString('hex')}${ext}`);
  }
});
const uploadItemImage = multer({
  storage: itemImgStorage,
  limits: { fileSize: 4 * 1024 * 1024 }, // 4 MB
  fileFilter: (_req, file, cb) => {
    const ok = /^image\//.test(file.mimetype);
    cb(ok ? null : new Error('Only image files are allowed'), ok);
  }
});

// --- DB Pool ---
const pool = mariadb.createPool({
  host: process.env.DB_HOST || '127.0.0.1',
  user: process.env.DB_USER || 'inventory_user',
  password: process.env.DB_PASSWORD || 'inventory_password',
  database: process.env.DB_NAME || 'smartstock',
  connectionLimit: 30,
  acquireTimeout: 10000
});

// --- Settings Cache ---
let MEMORY_CACHE = {
  id: 'GLOBAL',
  software_name: 'SmartStock Enterprise',
  primary_color: 'indigo',
  system_id: null,
  license_key: null,
  license_expiry: null,
  is_db_connected: false,
  software_description: 'Enterprise Asset & HR Management',
  software_logo: 'fa-user-shield',
  min_checkout_hours: 0.5,
  working_hours_start: '09:00',
  working_hours_end: '17:00',
  currency_symbol: 'Rs.',
  timezone: 'UTC',
  default_leave_days: 20,
  smtp_host: null,
  smtp_port: 587,
  smtp_secure: false,
  smtp_user: null,
  smtp_password: null,
  smtp_from: null,
  public_url: null,
  // Payroll rules
  pf_amount: 2000,
  pf_percent_of_base: 0,
  pf_eligible_after_months: 3,
  annual_increment_percent: 10,
  default_probation_months: 3
};

// Keys that contain secrets — never returned by /settings.
const REDACTED_SETTINGS_KEYS = ['smtp_password'];

const publicSettings = (s) => {
  const out = { ...s };
  for (const k of REDACTED_SETTINGS_KEYS) {
    if (out[k]) out[k] = '••••••';
  }
  return out;
};

// --- Mailer (uses settings from MEMORY_CACHE; null transporter if not configured) ---
let mailerTransport = null;
let mailerSig = '';
const buildMailerKey = () =>
  `${MEMORY_CACHE.smtp_host || ''}|${MEMORY_CACHE.smtp_port || ''}|${MEMORY_CACHE.smtp_user || ''}|${MEMORY_CACHE.smtp_secure ? '1' : '0'}|${MEMORY_CACHE.smtp_password ? 'pw' : ''}`;
const getMailer = () => {
  const key = buildMailerKey();
  if (!MEMORY_CACHE.smtp_host) { mailerTransport = null; mailerSig = key; return null; }
  if (mailerTransport && mailerSig === key) return mailerTransport;
  mailerTransport = nodemailer.createTransport({
    host: MEMORY_CACHE.smtp_host,
    port: Number(MEMORY_CACHE.smtp_port) || 587,
    secure: !!MEMORY_CACHE.smtp_secure,
    auth: MEMORY_CACHE.smtp_user
      ? { user: MEMORY_CACHE.smtp_user, pass: MEMORY_CACHE.smtp_password || '' }
      : undefined
  });
  mailerSig = key;
  return mailerTransport;
};
const sendMail = async ({ to, subject, html, text }) => {
  const m = getMailer();
  if (!m) throw new Error('SMTP not configured');
  return m.sendMail({
    from: MEMORY_CACHE.smtp_from || MEMORY_CACHE.smtp_user || 'no-reply@localhost',
    to, subject, html, text
  });
};

// --- License ---
const generateSignature = (payload) =>
  crypto.createHmac('sha256', LICENSE_SECRET).update(payload).digest('hex');

const verifyLicense = (licenseKey, currentSystemId) => {
  if (!licenseKey || !licenseKey.includes('.')) return { valid: false, error: 'Malformed Key' };
  const [payloadBase64, signature] = licenseKey.split('.');
  try {
    const payloadJson = Buffer.from(payloadBase64, 'base64').toString();
    const payload = JSON.parse(payloadJson);
    if (signature !== generateSignature(payloadJson)) return { valid: false, error: 'Tamper Detected' };
    if (new Date(payload.expiry) < new Date()) return { valid: false, error: 'License Expired' };
    if (payload.sid !== currentSystemId) return { valid: false, error: 'System ID Mismatch' };
    return { valid: true, payload };
  } catch (e) { return { valid: false, error: 'Invalid Payload' }; }
};

// --- Rate Limiters (express-rate-limit v8: `max` is replaced by `limit`) ---
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many login attempts. Please try again in 15 minutes.' }
});

// Throttle writes/deletes from a single IP. Generous enough for bulk imports but
// stops obvious abuse. Applied to all mutating routes below.
const writeLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 120,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many requests. Please slow down and try again shortly.' }
});

// --- JWT Auth Middleware ---
// A short-TTL cache so we don't hit the users table on every request. Keys are
// user ids; entries expire after USER_CACHE_TTL_MS.
const USER_CACHE_TTL_MS = 60 * 1000;
const userCache = new Map();           // id -> { row, expires }
const bumpUserCache = (id) => { userCache.delete(id); };
const fetchAuthUser = async (id) => {
  const hit = userCache.get(id);
  if (hit && hit.expires > Date.now()) return hit.row;
  let conn;
  try {
    conn = await pool.getConnection();
    const rows = await conn.query(
      'SELECT id, username, role, is_active, token_version FROM users WHERE id = ?',
      [id]
    );
    if (!rows.length) return null;
    const row = rows[0];
    userCache.set(id, { row, expires: Date.now() + USER_CACHE_TTL_MS });
    return row;
  } catch (_) {
    return null;
  } finally { if (conn) conn.release(); }
};

const authMiddleware = async (req, res, next) => {
  const token = (req.headers['authorization'] || '').replace('Bearer ', '');
  if (!token) return res.status(401).json({ error: 'Authentication required' });
  let claims;
  try {
    claims = jwt.verify(token, JWT_SECRET);
  } catch (e) {
    return res.status(401).json({ error: 'Session expired. Please log in again.' });
  }
  // Look up the live row so a deactivated / removed / revoked user is cut off
  // even before the JWT expires. tv mismatch means logout / password change /
  // admin reset has invalidated this token.
  const live = await fetchAuthUser(claims.id);
  if (!live)                                  return res.status(401).json({ error: 'Account no longer exists' });
  if (!live.is_active)                        return res.status(401).json({ error: 'Account disabled' });
  if (claims.tv !== undefined && claims.tv !== live.token_version) {
    return res.status(401).json({ error: 'Session revoked. Please log in again.' });
  }
  req.user = { id: live.id, username: live.username, role: live.role, tv: live.token_version };
  next();
};

// --- License Guard ---
const licenseGuard = (req, res, next) => {
  const publicPaths = ['/login', '/settings', '/health', '/init-db'];
  if (publicPaths.some(p => req.path === p || req.path.startsWith(p + '/'))) return next();
  if (!MEMORY_CACHE.system_id) return res.status(503).json({ error: 'System initializing' });
  const v = verifyLicense(MEMORY_CACHE.license_key, MEMORY_CACHE.system_id);
  if (!v.valid) return res.status(403).json({ error: 'License Required', system_id: MEMORY_CACHE.system_id });
  next();
};

// --- Budget helpers ---
// When an item is upserted with a `budget_id`, keep `budgets.spent_amount` in
// sync. We compute the sum of all items charged to that budget so updates and
// deletes also stay correct, instead of incrementing blindly.
const recomputeBudgetSpent = async (conn, budgetId) => {
  if (!budgetId) return;
  try {
    const r = await conn.query(
      'SELECT COALESCE(SUM(cost), 0) AS total FROM items WHERE budget_id = ?',
      [budgetId]
    );
    const total = Number(r[0]?.total || 0);
    await conn.query('UPDATE budgets SET spent_amount = ? WHERE id = ?', [total, budgetId]);
  } catch (_) { /* non-fatal */ }
};

// --- Audit Logger ---
const logAudit = async (userId, action, tableName, recordId) => {
  let conn;
  try {
    conn = await pool.getConnection();
    await conn.query(
      'INSERT INTO audit_logs (user_id, action, table_name, record_id) VALUES (?, ?, ?, ?)',
      [userId || 'SYSTEM', action, tableName, String(recordId || '')]
    );
  } catch (_) { /* non-fatal */ }
  finally { if (conn) conn.release(); }
};

// --- DB Initialization ---
const initializeDb = async () => {
  let conn;
  try {
    conn = await pool.getConnection();
    console.log('MariaDB: Initializing Unified Enterprise Schema...');

    await conn.query(`CREATE TABLE IF NOT EXISTS settings (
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
    )`);

    // Forward-migration: add new columns to settings if upgrading from older schema.
    const settingsExtraCols = [
      ['working_hours_start', "VARCHAR(5) DEFAULT '09:00'"],
      ['working_hours_end',   "VARCHAR(5) DEFAULT '17:00'"],
      ['currency_symbol',     "VARCHAR(10) DEFAULT 'Rs.'"],
      ['timezone',            "VARCHAR(50) DEFAULT 'UTC'"],
      ['default_leave_days',  'INT DEFAULT 20'],
      ['smtp_host',           'VARCHAR(255)'],
      ['smtp_port',           'INT DEFAULT 587'],
      ['smtp_secure',         'BOOLEAN DEFAULT FALSE'],
      ['smtp_user',           'VARCHAR(255)'],
      ['smtp_password',       'VARCHAR(255)'],
      ['smtp_from',           'VARCHAR(255)'],
      ['public_url',          'VARCHAR(255)'],
      ['pf_amount',                  'DECIMAL(15,2) DEFAULT 2000'],
      ['pf_percent_of_base',         'DECIMAL(5,2) DEFAULT 0'],
      ['pf_eligible_after_months',   'INT DEFAULT 3'],
      ['annual_increment_percent',   'DECIMAL(5,2) DEFAULT 10'],
      ['default_probation_months',   'INT DEFAULT 3']
    ];
    for (const [col, type] of settingsExtraCols) {
      await conn.query(`ALTER TABLE settings ADD COLUMN ${col} ${type}`).catch(() => {});
    }

    await conn.query(`CREATE TABLE IF NOT EXISTS users (
      id VARCHAR(50) PRIMARY KEY,
      username VARCHAR(50) UNIQUE,
      password VARCHAR(100),
      role VARCHAR(20),
      full_name VARCHAR(100),
      department VARCHAR(100),
      email VARCHAR(150),
      is_active BOOLEAN DEFAULT TRUE,
      force_password_change BOOLEAN DEFAULT FALSE,
      token_version INT DEFAULT 1,
      shift_start_time VARCHAR(10) DEFAULT '09:00',
      team_lead_id VARCHAR(50),
      manager_id VARCHAR(50),
      joining_date DATE,
      designation VARCHAR(100)
    )`);
    // Forward-migration: add new user columns if upgrading.
    await conn.query("ALTER TABLE users ADD COLUMN email VARCHAR(150)").catch(() => {});
    await conn.query("ALTER TABLE users ADD COLUMN force_password_change BOOLEAN DEFAULT FALSE").catch(() => {});
    await conn.query("ALTER TABLE users ADD COLUMN password_reset_token VARCHAR(80)").catch(() => {});
    await conn.query("ALTER TABLE users ADD COLUMN password_reset_expires DATETIME").catch(() => {});
    // Token version: bumping this invalidates every JWT previously issued
    // for the user (used by logout / password change / admin password reset).
    await conn.query("ALTER TABLE users ADD COLUMN token_version INT DEFAULT 1").catch(() => {});

    await conn.query(`CREATE TABLE IF NOT EXISTS employees (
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
    )`);

    await conn.query(`CREATE TABLE IF NOT EXISTS items (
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
    )`);
    // Forward-migration: add new item columns if upgrading.
    await conn.query("ALTER TABLE items ADD COLUMN low_stock_threshold INT DEFAULT 0").catch(() => {});
    await conn.query("ALTER TABLE items ADD COLUMN depreciation_rate_yearly DECIMAL(5,2) DEFAULT 0").catch(() => {});
    await conn.query("ALTER TABLE items ADD COLUMN budget_id VARCHAR(50)").catch(() => {});
    await conn.query("ALTER TABLE items ADD COLUMN kit_parent_id VARCHAR(50)").catch(() => {});
    await conn.query("ALTER TABLE items ADD COLUMN is_kit BOOLEAN DEFAULT FALSE").catch(() => {});

    await conn.query(`CREATE TABLE IF NOT EXISTS departments (
      id VARCHAR(50) PRIMARY KEY,
      name VARCHAR(255) NOT NULL,
      head VARCHAR(100),
      manager VARCHAR(255),
      budget_allocated DECIMAL(15,2)
    )`);

    await conn.query(`CREATE TABLE IF NOT EXISTS attendance (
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
    )`);
    await conn.query("ALTER TABLE attendance ADD COLUMN employee_id VARCHAR(50)").catch(() => {});
    await conn.query("ALTER TABLE attendance ADD COLUMN logged_by VARCHAR(50)").catch(() => {});

    await conn.query(`CREATE TABLE IF NOT EXISTS leave_requests (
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
    )`);
    await conn.query("ALTER TABLE leave_requests ADD COLUMN employee_id VARCHAR(50)").catch(() => {});
    await conn.query("ALTER TABLE leave_requests ADD COLUMN logged_by VARCHAR(50)").catch(() => {});

    // Holidays calendar (used by AttendanceModule to not flag working-day absences).
    await conn.query(`CREATE TABLE IF NOT EXISTS holidays (
      id VARCHAR(50) PRIMARY KEY,
      date DATE NOT NULL,
      label VARCHAR(255) NOT NULL,
      type VARCHAR(20) DEFAULT 'PUBLIC',
      recurring BOOLEAN DEFAULT FALSE,
      UNIQUE KEY uq_holiday_date (date)
    )`);

    // Admin-managed enums (categories, leave types, document types, etc.)
    // Every form that used to hardcode a dropdown now reads from this table
    // so the admin can add / disable values without changing code.
    await conn.query(`CREATE TABLE IF NOT EXISTS lookup_options (
      id VARCHAR(80) PRIMARY KEY,
      category VARCHAR(40) NOT NULL,
      value VARCHAR(100) NOT NULL,
      label VARCHAR(150) NOT NULL,
      sort_order INT DEFAULT 0,
      active BOOLEAN DEFAULT TRUE,
      color VARCHAR(50),
      UNIQUE KEY uq_lookup_cat_val (category, value)
    )`);
    await conn.query('CREATE INDEX IF NOT EXISTS idx_lookup_active ON lookup_options (category, active, sort_order)').catch(() => {});

    // Company-wide announcements (admin + HR can post; everyone reads).
    await conn.query(`CREATE TABLE IF NOT EXISTS announcements (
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
    )`);
    await conn.query('CREATE INDEX IF NOT EXISTS idx_announcements_posted ON announcements (posted_at)').catch(() => {});
    await conn.query('CREATE INDEX IF NOT EXISTS idx_announcements_expires ON announcements (expires_at)').catch(() => {});

    // Seed defaults (INSERT IGNORE so admin edits are preserved across restarts).
    const seedLookups = [
      ['LEAVE_TYPE',     'VACATION',          'Vacation',           1, 'indigo'],
      ['LEAVE_TYPE',     'SICK',              'Sick Leave',         2, 'rose'],
      ['LEAVE_TYPE',     'CASUAL',            'Casual Leave',       3, 'amber'],
      ['LEAVE_TYPE',     'OTHER',             'Other',              4, 'slate'],

      ['ASSET_CATEGORY', 'Computers',         'Computers',          1, 'indigo'],
      ['ASSET_CATEGORY', 'Peripherals',       'Peripherals',        2, 'cyan'],
      ['ASSET_CATEGORY', 'Networking',        'Networking',         3, 'emerald'],
      ['ASSET_CATEGORY', 'Accessories',       'Accessories',        4, 'amber'],
      ['ASSET_CATEGORY', 'Furniture',         'Furniture',          5, 'slate'],
      ['ASSET_CATEGORY', 'Kit',               'Kit (bundle)',       6, 'violet'],

      ['ISSUE_TYPE',     'Hardware Failure',  'Hardware Failure',   1, 'rose'],
      ['ISSUE_TYPE',     'Physical Damage',   'Physical Damage',    2, 'rose'],
      ['ISSUE_TYPE',     'Software Corruption','Software Corruption', 3, 'amber'],
      ['ISSUE_TYPE',     'Screen Damage',     'Screen Damage',      4, 'amber'],
      ['ISSUE_TYPE',     'Battery Issue',     'Battery Issue',      5, 'amber'],

      ['DOC_TYPE',       'CONTRACT',          'Contract',           1, 'indigo'],
      ['DOC_TYPE',       'NID',               'National ID',        2, 'blue'],
      ['DOC_TYPE',       'PASSPORT',          'Passport',           3, 'blue'],
      ['DOC_TYPE',       'CERTIFICATE',       'Certificate',        4, 'emerald'],
      ['DOC_TYPE',       'OFFER_LETTER',      'Offer Letter',       5, 'amber'],
      ['DOC_TYPE',       'OTHER',             'Other',              6, 'slate'],

      ['HOLIDAY_TYPE',   'PUBLIC',            'Public',             1, 'rose'],
      ['HOLIDAY_TYPE',   'COMPANY',           'Company',            2, 'amber'],
      ['HOLIDAY_TYPE',   'OPTIONAL',          'Optional',           3, 'slate']
    ];
    for (const [category, value, label, ord, color] of seedLookups) {
      const id = `${category}-${value}`.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80);
      await conn.query(
        'INSERT IGNORE INTO lookup_options (id, category, value, label, sort_order, active, color) VALUES (?, ?, ?, ?, ?, 1, ?)',
        [id, category, value, label, ord, color]
      );
    }

    // leave_balances also gets employee_id so non-account staff can have allotments.
    await conn.query("ALTER TABLE leave_balances ADD COLUMN employee_id VARCHAR(50)").catch(() => {});

    await conn.query(`CREATE TABLE IF NOT EXISTS roles (
      id VARCHAR(50) PRIMARY KEY,
      label VARCHAR(100),
      description TEXT,
      permissions TEXT,
      color VARCHAR(50)
    )`);

    // Named shift profiles. Per-user shift_id overrides the global
    // settings.working_hours_start for LATE calculations.
    await conn.query(`CREATE TABLE IF NOT EXISTS shifts (
      id VARCHAR(50) PRIMARY KEY,
      label VARCHAR(100) NOT NULL,
      start_time VARCHAR(5) DEFAULT '09:00',
      end_time VARCHAR(5) DEFAULT '17:00',
      grace_minutes INT DEFAULT 15,
      working_days VARCHAR(20) DEFAULT '1,2,3,4,5',
      color VARCHAR(50) DEFAULT 'indigo'
    )`);
    await conn.query("ALTER TABLE users ADD COLUMN shift_id VARCHAR(50)").catch(() => {});

    // Per-employee document attachments (contracts, IDs, certificates, …).
    // The file bytes live on disk under UPLOAD_DIR; this row stores metadata.
    await conn.query(`CREATE TABLE IF NOT EXISTS employee_documents (
      id VARCHAR(50) PRIMARY KEY,
      employee_id VARCHAR(50) NOT NULL,
      type VARCHAR(50),
      original_filename VARCHAR(255),
      stored_filename VARCHAR(255),
      size INT,
      mime_type VARCHAR(100),
      uploaded_by VARCHAR(50),
      uploaded_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    await conn.query(`CREATE TABLE IF NOT EXISTS notifications (
      id INT AUTO_INCREMENT PRIMARY KEY,
      recipient_id VARCHAR(50),
      sender_name VARCHAR(100),
      message TEXT,
      type VARCHAR(50),
      is_read BOOLEAN DEFAULT FALSE,
      timestamp DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    await conn.query(`CREATE TABLE IF NOT EXISTS budgets (
      id VARCHAR(50) PRIMARY KEY,
      person_name VARCHAR(100),
      total_limit DECIMAL(15,2),
      spent_amount DECIMAL(15,2),
      category VARCHAR(100),
      frequency VARCHAR(20),
      notes TEXT,
      department_id VARCHAR(50)
    )`);

    await conn.query(`CREATE TABLE IF NOT EXISTS gate_passes (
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
    )`);

    await conn.query(`CREATE TABLE IF NOT EXISTS movements (
      id VARCHAR(50) PRIMARY KEY,
      date DATETIME,
      item VARCHAR(255),
      \`from\` VARCHAR(255),
      \`to\` VARCHAR(255),
      employee VARCHAR(100),
      department VARCHAR(100),
      status VARCHAR(50)
    )`);

    await conn.query(`CREATE TABLE IF NOT EXISTS suppliers (
      id VARCHAR(50) PRIMARY KEY,
      name VARCHAR(255),
      contact_person VARCHAR(100),
      phone VARCHAR(50),
      email VARCHAR(100),
      address TEXT,
      category VARCHAR(100),
      rating INT
    )`);

    await conn.query(`CREATE TABLE IF NOT EXISTS maintenance_logs (
      id VARCHAR(50) PRIMARY KEY,
      itemId VARCHAR(50),
      issueType VARCHAR(100),
      description TEXT,
      cost DECIMAL(15,2),
      status VARCHAR(50),
      isRepairable BOOLEAN,
      startDate DATE
    )`);

    await conn.query(`CREATE TABLE IF NOT EXISTS licenses (
      id VARCHAR(50) PRIMARY KEY,
      softwareName VARCHAR(255),
      keyString VARCHAR(255),
      seatsTotal INT,
      seatsUsed INT,
      expiryDate DATE,
      supplier VARCHAR(100),
      cost DECIMAL(15,2)
    )`);

    await conn.query(`CREATE TABLE IF NOT EXISTS audit_logs (
      id INT AUTO_INCREMENT PRIMARY KEY,
      user_id VARCHAR(50),
      action VARCHAR(20),
      table_name VARCHAR(50),
      record_id VARCHAR(100),
      timestamp DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    await conn.query(`CREATE TABLE IF NOT EXISTS salary_history (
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
    )`);
    // Forward-migration: backfill the unique key on upgrades. We dedupe first
    // so the ALTER doesn't fail on legacy duplicate rows.
    await conn.query(
      `DELETE s1 FROM salary_history s1
       INNER JOIN salary_history s2
         WHERE s1.employee_id = s2.employee_id
           AND s1.month_year  = s2.month_year
           AND s1.id          > s2.id`
    ).catch(() => {});
    await conn.query(
      'ALTER TABLE salary_history ADD UNIQUE KEY uq_salary_emp_month (employee_id, month_year)'
    ).catch(() => {});

    await conn.query(`CREATE TABLE IF NOT EXISTS attendance_delete_requests (
      id VARCHAR(50) PRIMARY KEY,
      attendance_id VARCHAR(100),
      requested_by VARCHAR(100),
      reason TEXT,
      status VARCHAR(20) DEFAULT 'PENDING',
      timestamp DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    await conn.query(`CREATE TABLE IF NOT EXISTS leave_balances (
      id VARCHAR(80) PRIMARY KEY,
      user_id VARCHAR(50),
      leave_type VARCHAR(20),
      year INT,
      total_days INT,
      used_days INT DEFAULT 0,
      UNIQUE KEY uq_user_type_year (user_id, leave_type, year)
    )`);

    // Performance indexes
    await conn.query('CREATE INDEX IF NOT EXISTS idx_attendance_user_date ON attendance (user_id, date)').catch(() => {});
    await conn.query('CREATE INDEX IF NOT EXISTS idx_notifications_recipient ON notifications (recipient_id, is_read)').catch(() => {});
    await conn.query('CREATE INDEX IF NOT EXISTS idx_leave_requests_user ON leave_requests (user_id, status)').catch(() => {});
    await conn.query('CREATE INDEX IF NOT EXISTS idx_items_status ON items (status)').catch(() => {});
    await conn.query('CREATE INDEX IF NOT EXISTS idx_audit_logs_table ON audit_logs (table_name, timestamp)').catch(() => {});
    await conn.query('CREATE INDEX IF NOT EXISTS idx_audit_logs_user ON audit_logs (user_id, timestamp)').catch(() => {});
    await conn.query('CREATE INDEX IF NOT EXISTS idx_salary_history_emp ON salary_history (employee_id, payment_date)').catch(() => {});
    await conn.query('CREATE INDEX IF NOT EXISTS idx_movements_date ON movements (date)').catch(() => {});
    // Cross-module joins / filters introduced in later phases.
    await conn.query('CREATE INDEX IF NOT EXISTS idx_items_budget ON items (budget_id)').catch(() => {});
    await conn.query('CREATE INDEX IF NOT EXISTS idx_items_kit_parent ON items (kit_parent_id)').catch(() => {});
    await conn.query('CREATE INDEX IF NOT EXISTS idx_items_category ON items (category)').catch(() => {});
    await conn.query('CREATE INDEX IF NOT EXISTS idx_attendance_employee_date ON attendance (employee_id, date)').catch(() => {});
    await conn.query('CREATE INDEX IF NOT EXISTS idx_leave_requests_employee ON leave_requests (employee_id, status)').catch(() => {});
    await conn.query('CREATE INDEX IF NOT EXISTS idx_emp_docs_employee ON employee_documents (employee_id, uploaded_at)').catch(() => {});
    await conn.query('CREATE INDEX IF NOT EXISTS idx_users_email ON users (email)').catch(() => {});
    await conn.query('CREATE INDEX IF NOT EXISTS idx_employees_email ON employees (email)').catch(() => {});
    await conn.query('CREATE INDEX IF NOT EXISTS idx_employees_dept ON employees (department)').catch(() => {});
    await conn.query('CREATE INDEX IF NOT EXISTS idx_holidays_date ON holidays (date)').catch(() => {});

    // Load settings
    const rows = await conn.query("SELECT * FROM settings WHERE id = 'GLOBAL'");
    if (rows.length > 0) {
      MEMORY_CACHE = { ...MEMORY_CACHE, ...rows[0], is_db_connected: true };
    } else {
      const sid = crypto.randomBytes(4).toString('hex').toUpperCase();
      await conn.query(
        `INSERT INTO settings (id, software_name, system_id, min_checkout_hours) VALUES ('GLOBAL', ?, ?, ?)`,
        [MEMORY_CACHE.software_name, sid, 0.5]
      );
      MEMORY_CACHE.system_id = sid;
      MEMORY_CACHE.is_db_connected = true;
    }

    // Seed admin with hashed password (INSERT IGNORE — won't overwrite existing).
    // force_password_change = TRUE so the first login must rotate the default.
    const adminHash = await bcrypt.hash('admin', 10);
    await conn.query(
      "INSERT IGNORE INTO users (id, username, password, role, full_name, is_active, force_password_change) VALUES ('U-001', 'admin', ?, 'ADMIN', 'System Administrator', 1, 1)",
      [adminHash]
    );

    // Seed default roles (matches PERMISSION_GROUPS in types.ts).
    // INSERT IGNORE preserves any custom edits made via RoleManagement.
    const defaultRoles = [
      ['ADMIN',     'Administrator',   'Full system access',
        'hr.view,hr.attendance,hr.leaves,hr.salaries,hr.users,hr.departments,inv.view,inv.move,inv.maintenance,inv.procure,inv.budget,sys.suppliers,sys.licenses,system.settings,system.users',
        'indigo'],
      ['HR',        'Human Resources', 'HR operations',
        'hr.view,hr.attendance,hr.leaves,hr.salaries,hr.users,hr.departments',
        'emerald'],
      ['MANAGER',   'Manager',         'Department management',
        'hr.view,hr.attendance,hr.leaves,inv.view,inv.procure,inv.budget',
        'amber'],
      ['TEAM_LEAD', 'Team Lead',       'Team supervision',
        'hr.view,hr.attendance,hr.leaves,inv.view',
        'cyan'],
      ['STAFF',     'Employee',        'Standard operational access',
        'hr.view,hr.attendance,hr.leaves',
        'slate']
    ];
    // One-time upgrade: bring legacy STAFF rows (which were seeded with just
    // "hr.view" in earlier phases) up to the new defaults. We only touch
    // rows that still match the old seed so admin customisations are kept.
    await conn.query(
      "UPDATE roles SET permissions = ? WHERE id = 'STAFF' AND permissions IN ('hr.view', '')",
      ['hr.view,hr.attendance,hr.leaves']
    ).catch(() => {});

    for (const r of defaultRoles) {
      await conn.query(
        'INSERT IGNORE INTO roles (id, label, description, permissions, color) VALUES (?, ?, ?, ?, ?)',
        r
      );
    }

    console.log('MariaDB: Database & Tables Initialized Successfully.');
  } catch (e) {
    console.error('DB Initialization Error:', e.message);
  } finally {
    if (conn) conn.release();
  }
};

initializeDb();

// --- Router Setup ---
const apiRouter = express.Router();
apiRouter.use(licenseGuard);

// ============================================================
// PUBLIC ROUTES — no JWT required
// ============================================================

app.get('/health', async (req, res) => {
  let conn;
  let dbOk = false;
  try {
    conn = await pool.getConnection();
    await conn.query('SELECT 1');
    dbOk = true;
  } catch (_) { /* dbOk stays false */ }
  finally { if (conn) conn.release(); }
  res.status(dbOk ? 200 : 503).json({
    status: dbOk ? 'ok' : 'degraded',
    db: dbOk,
    cache_loaded: MEMORY_CACHE.is_db_connected,
    sid: MEMORY_CACHE.system_id,
    env: NODE_ENV
  });
});

apiRouter.get('/settings', (req, res) => res.json(publicSettings(MEMORY_CACHE)));

const ALLOWED_SETTINGS_KEYS = [
  'software_name', 'primary_color', 'license_key', 'license_expiry',
  'software_description', 'software_logo', 'min_checkout_hours',
  'working_hours_start', 'working_hours_end',
  'currency_symbol', 'timezone', 'default_leave_days',
  'smtp_host', 'smtp_port', 'smtp_secure', 'smtp_user', 'smtp_password',
  'smtp_from', 'public_url',
  'pf_amount', 'pf_percent_of_base', 'pf_eligible_after_months',
  'annual_increment_percent', 'default_probation_months'
];

apiRouter.post('/settings', writeLimiter, async (req, res) => {
  let conn;
  try {
    const { license_key } = req.body;
    if (license_key) {
      const v = verifyLicense(license_key, MEMORY_CACHE.system_id);
      if (!v.valid) return res.status(400).json({ error: `Verification Failed: ${v.error}` });
      req.body.license_expiry = v.payload.expiry;
    }
    // Don't overwrite secrets with the redaction placeholder.
    for (const k of REDACTED_SETTINGS_KEYS) {
      if (req.body[k] === '••••••' || req.body[k] === undefined) delete req.body[k];
    }
    conn = await pool.getConnection();
    const updates = Object.keys(req.body).filter(k => ALLOWED_SETTINGS_KEYS.includes(k));
    if (updates.length > 0) {
      const setClause = updates.map(k => `\`${k}\` = ?`).join(', ');
      await conn.query(`UPDATE settings SET ${setClause} WHERE id = 'GLOBAL'`, updates.map(k => req.body[k]));
    }
    const safeUpdate = Object.fromEntries(
      Object.entries(req.body).filter(([k]) => ALLOWED_SETTINGS_KEYS.includes(k))
    );
    MEMORY_CACHE = { ...MEMORY_CACHE, ...safeUpdate };
    res.json({ success: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
  finally { if (conn) conn.release(); }
});

apiRouter.post('/login', loginLimiter, async (req, res) => {
  const { username, password } = req.body;
  if (!username || !password) return res.status(400).json({ error: 'Username and password required' });
  let conn;
  try {
    conn = await pool.getConnection();
    const rows = await conn.query(
      'SELECT * FROM users WHERE username = ? AND is_active = TRUE',
      [username]
    );
    if (rows.length === 0) return res.status(401).json({ error: 'Invalid credentials' });
    const user = rows[0];

    // Support both bcrypt hashes and legacy plaintext passwords
    let passwordMatch = false;
    if (user.password && user.password.startsWith('$2')) {
      passwordMatch = await bcrypt.compare(password, user.password);
    } else {
      passwordMatch = user.password === password;
      if (passwordMatch) {
        // Upgrade legacy plaintext password to hash on successful login
        const hash = await bcrypt.hash(password, 10);
        await conn.query('UPDATE users SET password = ? WHERE id = ?', [hash, user.id]);
      }
    }

    if (!passwordMatch) return res.status(401).json({ error: 'Invalid credentials' });

    const token = jwt.sign(
      { id: user.id, username: user.username, role: user.role, tv: user.token_version || 1 },
      JWT_SECRET,
      { expiresIn: '12h' }
    );

    const { password: _pw, ...safeUser } = user;
    // Coerce DB tinyint(1) to bool so the client gets a real boolean.
    safeUser.force_password_change = !!user.force_password_change;
    safeUser.is_active = !!user.is_active;
    res.json({ token, user: safeUser });
  } catch (err) { res.status(500).json({ error: 'DB Error' }); }
  finally { if (conn) conn.release(); }
});

apiRouter.post('/init-db', async (req, res) => {
  try {
    await initializeDb();
    res.json({ success: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// --- Forgot password (public, rate-limited) ---
const forgotLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many password reset attempts. Try again in an hour.' }
});

apiRouter.post('/forgot-password', forgotLimiter, async (req, res) => {
  const { username, email } = req.body || {};
  // Always answer 200 with a generic message so we don't leak which usernames exist.
  const generic = { success: true, message: 'If the account exists, a reset link has been sent.' };
  if (!username && !email) return res.json(generic);

  let conn;
  try {
    conn = await pool.getConnection();
    const rows = await conn.query(
      'SELECT id, username, email FROM users WHERE (username = ? OR email = ?) AND is_active = TRUE',
      [username || '', email || '']
    );
    if (rows.length === 0) return res.json(generic);
    const user = rows[0];
    if (!user.email) return res.json(generic); // can't email them, fail silently

    const token = crypto.randomBytes(24).toString('hex');
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000); // 1h
    await conn.query(
      'UPDATE users SET password_reset_token = ?, password_reset_expires = ? WHERE id = ?',
      [token, expiresAt, user.id]
    );

    const base = MEMORY_CACHE.public_url || `${req.protocol}://${req.get('host')}`;
    const link = `${base.replace(/\/$/, '')}/reset?token=${token}`;
    try {
      await sendMail({
        to: user.email,
        subject: `${MEMORY_CACHE.software_name || 'SmartStock'} password reset`,
        text: `Open this link to choose a new password (valid for 1 hour): ${link}`,
        html: `<p>Open this link to choose a new password (valid for 1 hour):</p><p><a href="${link}">${link}</a></p>`
      });
    } catch (e) {
      // SMTP not configured / unreachable — log and still return generic.
      console.warn('[forgot-password] sendMail failed:', e.message);
    }
    res.json(generic);
  } catch (e) {
    res.json(generic);
  } finally { if (conn) conn.release(); }
});

apiRouter.post('/reset-password', forgotLimiter, async (req, res) => {
  const { token, newPassword } = req.body || {};
  if (!token || !newPassword) return res.status(400).json({ error: 'Token and new password required' });
  if (String(newPassword).length < 6) return res.status(400).json({ error: 'New password must be at least 6 characters' });

  let conn;
  try {
    conn = await pool.getConnection();
    const rows = await conn.query(
      'SELECT id FROM users WHERE password_reset_token = ? AND password_reset_expires > NOW() AND is_active = TRUE',
      [token]
    );
    if (rows.length === 0) return res.status(400).json({ error: 'Invalid or expired token' });
    const hash = await bcrypt.hash(String(newPassword), 10);
    await conn.query(
      'UPDATE users SET password = ?, password_reset_token = NULL, password_reset_expires = NULL, force_password_change = 0, token_version = token_version + 1 WHERE id = ?',
      [hash, rows[0].id]
    );
    bumpUserCache(rows[0].id);
    await logAudit(rows[0].id, 'UPDATE', 'users', rows[0].id);
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  } finally { if (conn) conn.release(); }
});

// ============================================================
// APPLY JWT AUTH — all routes below require a valid token
// ============================================================
apiRouter.use(authMiddleware);

// --- Identity / Token Refresh ---
apiRouter.get('/me', async (req, res) => {
  let conn;
  try {
    conn = await pool.getConnection();
    const rows = await conn.query(
      'SELECT id, username, role, full_name, department, email, is_active, force_password_change, joining_date, designation FROM users WHERE id = ?',
      [req.user.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'User not found' });
    const u = rows[0];
    u.is_active = !!u.is_active;
    u.force_password_change = !!u.force_password_change;
    res.json({ user: u });
  } catch (e) { res.status(500).json({ error: e.message }); }
  finally { if (conn) conn.release(); }
});

apiRouter.post('/me', writeLimiter, async (req, res) => {
  // Self-service profile update: every authenticated user can edit a small
  // safe subset of their own row. Role / department / shift / is_active stay
  // admin-only via the regular /users POST.
  const SAFE_FIELDS = ['full_name', 'email'];
  const payload = {};
  for (const k of SAFE_FIELDS) {
    if (k in (req.body || {})) payload[k] = req.body[k];
  }
  if (Object.keys(payload).length === 0) return res.json({ success: true });
  let conn;
  try {
    conn = await pool.getConnection();
    const set = Object.keys(payload).map(k => `\`${k}\` = ?`).join(', ');
    await conn.query(`UPDATE users SET ${set} WHERE id = ?`, [...Object.values(payload), req.user.id]);
    await logAudit(req.user.id, 'UPDATE', 'users', req.user.id);
    res.json({ success: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
  finally { if (conn) conn.release(); }
});

apiRouter.post('/refresh', writeLimiter, (req, res) => {
  // Re-sign a fresh token from the current claims. Valid only if the request
  // itself carried a still-valid bearer token (authMiddleware already enforced that).
  const token = jwt.sign(
    { id: req.user.id, username: req.user.username, role: req.user.role, tv: req.user.tv },
    JWT_SECRET,
    { expiresIn: '12h' }
  );
  res.json({ token });
});

// --- Password Change ---
apiRouter.post('/users/change-password', writeLimiter, async (req, res) => {
  const { currentPassword, newPassword } = req.body;
  const userId = req.user.id;
  let conn;
  try {
    if (!newPassword || newPassword.length < 6)
      return res.status(400).json({ error: 'New password must be at least 6 characters' });
    conn = await pool.getConnection();
    const rows = await conn.query('SELECT * FROM users WHERE id = ?', [userId]);
    if (rows.length === 0) return res.status(404).json({ error: 'User not found' });
    const user = rows[0];
    const match = user.password.startsWith('$2')
      ? await bcrypt.compare(currentPassword, user.password)
      : user.password === currentPassword;
    if (!match) return res.status(401).json({ error: 'Current password is incorrect' });
    const hash = await bcrypt.hash(newPassword, 10);
    await conn.query(
      'UPDATE users SET password = ?, force_password_change = 0, token_version = token_version + 1 WHERE id = ?',
      [hash, userId]
    );
    bumpUserCache(userId);
    await logAudit(userId, 'UPDATE', 'users', userId);
    // Hand the caller a fresh token so the in-progress UI keeps working.
    const live = await fetchAuthUser(userId);
    const token = live ? jwt.sign(
      { id: live.id, username: live.username, role: live.role, tv: live.token_version },
      JWT_SECRET, { expiresIn: '12h' }
    ) : null;
    res.json({ success: true, token });
  } catch (e) { res.status(500).json({ error: e.message }); }
  finally { if (conn) conn.release(); }
});

// Logout / "sign out everywhere" — invalidates the caller's outstanding tokens.
apiRouter.post('/logout', writeLimiter, async (req, res) => {
  let conn;
  try {
    conn = await pool.getConnection();
    await conn.query('UPDATE users SET token_version = token_version + 1 WHERE id = ?', [req.user.id]);
    bumpUserCache(req.user.id);
    res.json({ success: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
  finally { if (conn) conn.release(); }
});

// --- Admin-initiated password reset link (works without SMTP) ---
apiRouter.post('/users/:id/reset-link', writeLimiter, async (req, res) => {
  if (req.user.role !== 'ADMIN') return res.status(403).json({ error: 'Admin access required' });
  let conn;
  try {
    conn = await pool.getConnection();
    const rows = await conn.query('SELECT id, username, email FROM users WHERE id = ? AND is_active = TRUE', [req.params.id]);
    if (rows.length === 0) return res.status(404).json({ error: 'User not found' });
    const target = rows[0];
    const token = crypto.randomBytes(24).toString('hex');
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000); // 1h
    await conn.query(
      'UPDATE users SET password_reset_token = ?, password_reset_expires = ? WHERE id = ?',
      [token, expiresAt, target.id]
    );
    const base = MEMORY_CACHE.public_url || `${req.protocol}://${req.get('host')}`;
    const link = `${base.replace(/\/$/, '')}/reset?token=${token}`;
    let emailed = false;
    // If the user has an email AND SMTP is configured, also email them.
    if (target.email && MEMORY_CACHE.smtp_host) {
      try {
        await sendMail({
          to: target.email,
          subject: `${MEMORY_CACHE.software_name || 'SmartStock'} password reset`,
          text: `An administrator has reset your password. Open this link to choose a new password (valid for 1 hour): ${link}`,
          html: `<p>An administrator has reset your password. Open this link to choose a new password (valid for 1 hour):</p><p><a href="${link}">${link}</a></p>`
        });
        emailed = true;
      } catch (_) { /* admin still has the copyable link */ }
    }
    await logAudit(req.user.id, 'UPDATE', 'users', target.id);
    res.json({ success: true, username: target.username, link, emailed, email: target.email || null });
  } catch (e) { res.status(500).json({ error: e.message }); }
  finally { if (conn) conn.release(); }
});

// --- Audit log viewer (admin only) ---
apiRouter.get('/audit-logs', async (req, res) => {
  if (req.user.role !== 'ADMIN')
    return res.status(403).json({ error: 'Admin access required' });
  let conn;
  try {
    conn = await pool.getConnection();
    const { table, user, action, from, to } = req.query;
    const limit = Math.min(1000, Math.max(1, parseInt(req.query.limit) || 200));
    const where = [];
    const params = [];
    if (table)  { where.push('table_name = ?'); params.push(table); }
    if (user)   { where.push('user_id = ?');    params.push(user); }
    if (action) { where.push('action = ?');     params.push(action); }
    if (from)   { where.push('timestamp >= ?'); params.push(from); }
    if (to)     { where.push('timestamp <= ?'); params.push(to); }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const rows = await conn.query(
      `SELECT * FROM audit_logs ${whereSql} ORDER BY timestamp DESC LIMIT ?`,
      [...params, limit]
    );
    res.json(Array.from(rows));
  } catch (e) { res.status(500).json({ error: e.message }); }
  finally { if (conn) conn.release(); }
});

// --- Item images ---
apiRouter.get('/items/:itemId/image', async (req, res) => {
  let conn;
  try {
    conn = await pool.getConnection();
    const rows = await conn.query('SELECT image FROM items WHERE id = ?', [req.params.itemId]);
    if (!rows.length || !rows[0].image) return res.status(404).end();
    const filePath = path.join(ITEM_IMG_DIR, rows[0].image);
    if (!fs.existsSync(filePath)) return res.status(410).end();
    // Cheap content-type sniff from the extension is fine here.
    const ext = filePath.split('.').pop()?.toLowerCase() || '';
    const ct = ext === 'png' ? 'image/png'
      : ext === 'webp' ? 'image/webp'
      : ext === 'gif' ? 'image/gif'
      : 'image/jpeg';
    res.setHeader('Content-Type', ct);
    res.setHeader('Cache-Control', 'private, max-age=300');
    fs.createReadStream(filePath).pipe(res);
  } catch (e) { res.status(500).json({ error: e.message }); }
  finally { if (conn) conn.release(); }
});

apiRouter.post('/items/:itemId/image', writeLimiter, (req, res, next) => {
  uploadItemImage.single('file')(req, res, err => {
    if (err) return res.status(400).json({ error: err.message });
    next();
  });
}, async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
  let conn;
  try {
    conn = await pool.getConnection();
    // Find the previous filename so we can delete it after the DB swap.
    const prev = await conn.query('SELECT image FROM items WHERE id = ?', [req.params.itemId]);
    const prevName = prev[0]?.image;
    await conn.query('UPDATE items SET image = ? WHERE id = ?', [req.file.filename, req.params.itemId]);
    if (prevName && prevName !== req.file.filename) {
      try { fs.unlinkSync(path.join(ITEM_IMG_DIR, prevName)); } catch (_) {}
    }
    await logAudit(req.user.id, 'UPDATE', 'items', req.params.itemId);
    res.json({ success: true, image: req.file.filename });
  } catch (e) {
    try { fs.unlinkSync(req.file.path); } catch (_) {}
    res.status(500).json({ error: e.message });
  } finally { if (conn) conn.release(); }
});

apiRouter.delete('/items/:itemId/image', writeLimiter, async (req, res) => {
  let conn;
  try {
    conn = await pool.getConnection();
    const prev = await conn.query('SELECT image FROM items WHERE id = ?', [req.params.itemId]);
    const prevName = prev[0]?.image;
    if (!prevName) return res.json({ success: true });
    await conn.query('UPDATE items SET image = NULL WHERE id = ?', [req.params.itemId]);
    try { fs.unlinkSync(path.join(ITEM_IMG_DIR, prevName)); } catch (_) {}
    await logAudit(req.user.id, 'UPDATE', 'items', req.params.itemId);
    res.json({ success: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
  finally { if (conn) conn.release(); }
});

// --- Employee documents ---
// List
apiRouter.get('/employees/:empId/documents', async (req, res) => {
  let conn;
  try {
    conn = await pool.getConnection();
    const rows = await conn.query(
      'SELECT id, employee_id, type, original_filename, size, mime_type, uploaded_by, uploaded_at FROM employee_documents WHERE employee_id = ? ORDER BY uploaded_at DESC',
      [req.params.empId]
    );
    res.json(Array.from(rows));
  } catch (e) { res.status(500).json({ error: e.message }); }
  finally { if (conn) conn.release(); }
});

// Upload
apiRouter.post('/employees/:empId/documents', writeLimiter, (req, res, next) => {
  uploadDoc.single('file')(req, res, (err) => {
    if (err) return res.status(400).json({ error: err.message });
    next();
  });
}, async (req, res) => {
  if (req.user.role !== 'ADMIN' && req.user.role !== 'HR')
    return res.status(403).json({ error: 'HR or admin access required' });
  if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
  const id = `DOC-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  let conn;
  try {
    conn = await pool.getConnection();
    await conn.query(
      `INSERT INTO employee_documents
       (id, employee_id, type, original_filename, stored_filename, size, mime_type, uploaded_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        req.params.empId,
        (req.body.type || 'OTHER').toString().slice(0, 50),
        req.file.originalname,
        req.file.filename,
        req.file.size,
        req.file.mimetype,
        req.user.id
      ]
    );
    await logAudit(req.user.id, 'UPSERT', 'employee_documents', id);
    res.json({ success: true, id });
  } catch (e) {
    // Best-effort cleanup of orphaned file.
    try { fs.unlinkSync(req.file.path); } catch (_) {}
    res.status(500).json({ error: e.message });
  } finally { if (conn) conn.release(); }
});

// Download
apiRouter.get('/employee-documents/:docId', async (req, res) => {
  let conn;
  try {
    conn = await pool.getConnection();
    const rows = await conn.query(
      'SELECT employee_id, original_filename, stored_filename, mime_type FROM employee_documents WHERE id = ?',
      [req.params.docId]
    );
    if (rows.length === 0) return res.status(404).json({ error: 'Not found' });
    const d = rows[0];
    const filePath = path.join(EMP_DOC_DIR, String(d.employee_id).replace(/[^A-Za-z0-9_-]/g, '_'), d.stored_filename);
    if (!fs.existsSync(filePath)) return res.status(410).json({ error: 'File missing on disk' });
    res.setHeader('Content-Type', d.mime_type || 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${(d.original_filename || 'document').replace(/"/g, '')}"`);
    fs.createReadStream(filePath).pipe(res);
  } catch (e) { res.status(500).json({ error: e.message }); }
  finally { if (conn) conn.release(); }
});

// Delete
apiRouter.delete('/employee-documents/:docId', writeLimiter, async (req, res) => {
  if (req.user.role !== 'ADMIN' && req.user.role !== 'HR')
    return res.status(403).json({ error: 'HR or admin access required' });
  let conn;
  try {
    conn = await pool.getConnection();
    const rows = await conn.query(
      'SELECT employee_id, stored_filename FROM employee_documents WHERE id = ?',
      [req.params.docId]
    );
    if (rows.length === 0) return res.status(404).json({ error: 'Not found' });
    const d = rows[0];
    await conn.query('DELETE FROM employee_documents WHERE id = ?', [req.params.docId]);
    try {
      const filePath = path.join(EMP_DOC_DIR, String(d.employee_id).replace(/[^A-Za-z0-9_-]/g, '_'), d.stored_filename);
      fs.unlinkSync(filePath);
    } catch (_) {}
    await logAudit(req.user.id, 'DELETE', 'employee_documents', req.params.docId);
    res.json({ success: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
  finally { if (conn) conn.release(); }
});

// --- Leave balance ---
// GET balance for either an account (user_id) or a non-account employee (?employee_id=…)
apiRouter.get('/leave-balances/:identityId', async (req, res) => {
  let conn;
  try {
    conn = await pool.getConnection();
    const year = parseInt(req.query.year) || new Date().getFullYear();
    const column = req.query.kind === 'employee' ? 'employee_id' : 'user_id';
    const rows = await conn.query(
      `SELECT * FROM leave_balances WHERE \`${column}\` = ? AND year = ?`,
      [req.params.identityId, year]
    );
    res.json(Array.from(rows));
  } catch (e) { res.status(500).json({ error: e.message }); }
  finally { if (conn) conn.release(); }
});

// --- SMTP test (admin) ---
apiRouter.post('/smtp/test', writeLimiter, async (req, res) => {
  if (req.user.role !== 'ADMIN') return res.status(403).json({ error: 'Admin access required' });
  const { to } = req.body || {};
  if (!to) return res.status(400).json({ error: 'Recipient required' });
  try {
    await sendMail({
      to,
      subject: `${MEMORY_CACHE.software_name || 'SmartStock'} — SMTP test`,
      text: 'SMTP is working.',
      html: '<p><b>SMTP is working.</b></p>'
    });
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// --- System info (admin) ---
apiRouter.get('/system-info', async (req, res) => {
  if (req.user.role !== 'ADMIN') return res.status(403).json({ error: 'Admin access required' });
  let conn;
  try {
    conn = await pool.getConnection();
    const tables = [
      'settings','users','employees','items','departments','attendance',
      'leave_requests','leave_balances','roles','notifications','budgets',
      'gate_passes','movements','suppliers','maintenance_logs','licenses',
      'audit_logs','salary_history','attendance_delete_requests'
    ];
    const counts = {};
    for (const t of tables) {
      try {
        const r = await conn.query(`SELECT COUNT(*) AS c FROM \`${t}\``);
        counts[t] = Number(r[0].c);
      } catch (_) { counts[t] = null; }
    }
    const sizeRows = await conn.query(
      `SELECT SUM(data_length + index_length) AS bytes
       FROM information_schema.tables WHERE table_schema = DATABASE()`
    );
    res.json({
      counts,
      db_bytes: Number(sizeRows[0]?.bytes || 0),
      node: process.version,
      uptime_seconds: Math.floor(process.uptime()),
      memory: process.memoryUsage(),
      env: NODE_ENV,
      smtp_configured: !!MEMORY_CACHE.smtp_host,
      system_id: MEMORY_CACHE.system_id,
      software_name: MEMORY_CACHE.software_name,
      license_expiry: MEMORY_CACHE.license_expiry,
      server_time: new Date().toISOString()
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  } finally { if (conn) conn.release(); }
});

// --- CSV import (admin) ---
// Body: { csv: string }. First non-empty line is the header row; subsequent
// rows are inserted with REPLACE INTO. Any row missing an `id` gets one auto-generated.
const IMPORTABLE_MODULES = new Set([
  'employees','users','departments','items','budgets','gate_passes',
  'movements','suppliers','maintenance_logs','licenses','leave_requests'
]);
const parseCsv = (text) => {
  const lines = String(text).replace(/\r\n?/g, '\n').split('\n').filter(l => l.length);
  if (lines.length === 0) return { headers: [], rows: [] };
  const parseLine = (line) => {
    const out = []; let cur = ''; let inQ = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (inQ) {
        if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
        else if (ch === '"') inQ = false;
        else cur += ch;
      } else {
        if (ch === ',') { out.push(cur); cur = ''; }
        else if (ch === '"') inQ = true;
        else cur += ch;
      }
    }
    out.push(cur);
    return out;
  };
  const headers = parseLine(lines[0]).map(h => h.trim());
  const rows = lines.slice(1).map(parseLine).map(arr => {
    const o = {};
    headers.forEach((h, i) => { o[h] = arr[i] ?? ''; });
    return o;
  });
  return { headers, rows };
};

// Memory storage for spreadsheet imports — small files (we cap below) so we
// don't want the disk write overhead of multer.diskStorage.
const uploadSheet = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 } // 5 MB
});

const parseXlsxBuffer = async (buf) => {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf);
  const ws = wb.worksheets[0];
  if (!ws) return { headers: [], rows: [] };
  const headerRow = ws.getRow(1);
  const headers = [];
  // ExcelJS uses 1-based column indexing.
  headerRow.eachCell({ includeEmpty: false }, (cell, col) => {
    headers[col - 1] = String(cell.value ?? '').trim();
  });
  const rows = [];
  ws.eachRow({ includeEmpty: false }, (row, idx) => {
    if (idx === 1) return; // skip header
    const obj = {};
    headers.forEach((h, i) => {
      if (!h) return;
      let v = row.getCell(i + 1).value;
      // Normalise common ExcelJS cell types.
      if (v && typeof v === 'object') {
        if ('text' in v) v = v.text;                  // rich text
        else if ('result' in v) v = v.result;         // formula result
        else if (v instanceof Date) v = v.toISOString().slice(0, 10);
        else v = String(v);
      }
      obj[h] = v ?? '';
    });
    if (Object.values(obj).some(x => x !== '' && x !== null && x !== undefined)) {
      rows.push(obj);
    }
  });
  return { headers, rows };
};

apiRouter.post('/:module/import', writeLimiter, (req, res, next) => {
  // Accept multipart (Excel/CSV file) OR a JSON body with a `csv` string.
  const ct = req.headers['content-type'] || '';
  if (ct.startsWith('multipart/form-data')) {
    uploadSheet.single('file')(req, res, err => err ? res.status(400).json({ error: err.message }) : next());
  } else {
    next();
  }
}, async (req, res) => {
  if (req.user.role !== 'ADMIN') return res.status(403).json({ error: 'Admin access required' });
  const { module } = req.params;
  if (!IMPORTABLE_MODULES.has(module)) return res.status(404).json({ error: 'Module not importable' });

  let headers = [], rows = [];
  try {
    if (req.file) {
      // Detect by mimetype / extension. Excel first, fall back to CSV.
      const name = (req.file.originalname || '').toLowerCase();
      const mime = req.file.mimetype || '';
      const isExcel = mime.includes('spreadsheetml') ||
                      mime.includes('ms-excel') ||
                      name.endsWith('.xlsx') || name.endsWith('.xlsm') || name.endsWith('.xls');
      if (isExcel) {
        ({ headers, rows } = await parseXlsxBuffer(req.file.buffer));
      } else {
        ({ headers, rows } = parseCsv(req.file.buffer.toString('utf8')));
      }
    } else {
      const { csv } = req.body || {};
      if (!csv) return res.status(400).json({ error: 'csv body field or file upload required' });
      ({ headers, rows } = parseCsv(csv));
    }
  } catch (e) {
    return res.status(400).json({ error: `Could not parse import: ${e.message}` });
  }

  if (!headers.length || !rows.length) return res.status(400).json({ error: 'No data rows found' });

  let conn;
  let inserted = 0, failed = 0; const errors = [];
  try {
    conn = await pool.getConnection();
    for (const row of rows) {
      try {
        const data = { ...row };
        // Coerce empty-string to null so DEFAULTs apply.
        for (const k of Object.keys(data)) if (data[k] === '') data[k] = null;
        if (!data.id) data.id = `${module.toUpperCase().slice(0, 3)}-${Date.now()}-${inserted}`;

        if (module === 'users') {
          if (!data.password) throw new Error('Password required for users');
          data.password = await bcrypt.hash(String(data.password), 10);
        }

        const keys = Object.keys(data);
        if (keys.length === 0) { failed++; continue; }
        const sql = `REPLACE INTO \`${module}\` (${keys.map(k => `\`${k}\``).join(',')}) VALUES (${keys.map(() => '?').join(',')})`;
        await conn.query(sql, keys.map(k => data[k]));
        inserted++;
      } catch (e) {
        failed++;
        if (errors.length < 10) errors.push(e.message);
      }
    }
    await logAudit(req.user.id, 'IMPORT', module, `+${inserted}/-${failed}`);
    res.json({ success: true, inserted, failed, errors });
  } catch (e) {
    res.status(500).json({ error: e.message });
  } finally { if (conn) conn.release(); }
});

// --- JSON backup / restore (admin) ---
const BACKUPABLE_TABLES = [
  'settings','users','employees','items','departments','attendance',
  'leave_requests','leave_balances','roles','notifications','budgets',
  'gate_passes','movements','suppliers','maintenance_logs','licenses',
  'salary_history','attendance_delete_requests','audit_logs','holidays','shifts',
  'lookup_options', 'announcements'
];

apiRouter.get('/backup', async (req, res) => {
  if (req.user.role !== 'ADMIN') return res.status(403).json({ error: 'Admin access required' });
  let conn;
  try {
    conn = await pool.getConnection();
    const data = {};
    for (const t of BACKUPABLE_TABLES) {
      try {
        const rows = await conn.query(`SELECT * FROM \`${t}\``);
        // Strip sensitive fields from users.
        data[t] = Array.from(rows).map(r => {
          if (t === 'users') {
            const { password_reset_token, password_reset_expires, ...rest } = r;
            return rest;
          }
          return r;
        });
      } catch (_) { data[t] = []; }
    }
    await logAudit(req.user.id, 'EXPORT', 'backup', BACKUPABLE_TABLES.length);
    res.setHeader('Content-Type', 'application/json');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="smartstock-backup-${new Date().toISOString().split('T')[0]}.json"`
    );
    res.send(JSON.stringify({
      meta: { exported_at: new Date().toISOString(), software_name: MEMORY_CACHE.software_name, system_id: MEMORY_CACHE.system_id, version: 1 },
      data
    }, (_, v) => typeof v === 'bigint' ? v.toString() : v, 2));
  } catch (e) {
    res.status(500).json({ error: e.message });
  } finally { if (conn) conn.release(); }
});

apiRouter.post('/restore', writeLimiter, async (req, res) => {
  if (req.user.role !== 'ADMIN') return res.status(403).json({ error: 'Admin access required' });
  const { backup, wipe = true } = req.body || {};
  if (!backup || !backup.data) return res.status(400).json({ error: 'Invalid backup payload' });

  let conn;
  let restored = {};
  try {
    conn = await pool.getConnection();
    // Disable FK checks during the restore for ordering safety; MariaDB default
    // doesn't enforce FKs anyway since we didn't declare any, but it's a
    // defensive line for future migrations.
    await conn.query('SET FOREIGN_KEY_CHECKS = 0');
    for (const t of BACKUPABLE_TABLES) {
      const rows = backup.data[t];
      if (!Array.isArray(rows)) continue;
      if (wipe) await conn.query(`DELETE FROM \`${t}\``);
      let n = 0;
      for (const row of rows) {
        try {
          const data = { ...row };
          for (const k of Object.keys(data)) if (data[k] === undefined) delete data[k];
          if (!Object.keys(data).length) continue;
          const keys = Object.keys(data);
          const sql = `REPLACE INTO \`${t}\` (${keys.map(k => `\`${k}\``).join(',')}) VALUES (${keys.map(() => '?').join(',')})`;
          await conn.query(sql, keys.map(k => data[k]));
          n++;
        } catch (_) { /* skip bad row */ }
      }
      restored[t] = n;
    }
    await conn.query('SET FOREIGN_KEY_CHECKS = 1');

    // Re-load settings cache.
    const rows = await conn.query("SELECT * FROM settings WHERE id = 'GLOBAL'");
    if (rows.length) MEMORY_CACHE = { ...MEMORY_CACHE, ...rows[0] };

    await logAudit(req.user.id, 'IMPORT', 'restore', JSON.stringify(restored));
    res.json({ success: true, restored });
  } catch (e) {
    res.status(500).json({ error: e.message });
  } finally { if (conn) conn.release(); }
});

apiRouter.post('/leave-balances', writeLimiter, async (req, res) => {
  let conn;
  try {
    const { user_id = null, employee_id = null, leave_type, year, total_days, used_days } = req.body;
    if ((!user_id && !employee_id) || !leave_type || !year)
      return res.status(400).json({ error: 'user_id (or employee_id), leave_type, year required' });
    if (req.user.role !== 'ADMIN' && user_id !== req.user.id)
      return res.status(403).json({ error: 'Admin access required to modify others\' balances' });
    const identity = user_id || `emp-${employee_id}`;
    const id = `${identity}-${leave_type}-${year}`;
    conn = await pool.getConnection();
    await conn.query(
      `INSERT INTO leave_balances (id, user_id, employee_id, leave_type, year, total_days, used_days)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE total_days = VALUES(total_days), used_days = VALUES(used_days), employee_id = VALUES(employee_id)`,
      [id, user_id, employee_id, leave_type, year, total_days || 0, used_days || 0]
    );
    await logAudit(req.user.id, 'UPSERT', 'leave_balances', id);
    res.json({ success: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
  finally { if (conn) conn.release(); }
});

// --- Notifications (filtered by authenticated user) ---
apiRouter.get('/notifications', async (req, res) => {
  let conn;
  try {
    conn = await pool.getConnection();
    const userId = req.user.id;
    const rows = await conn.query(
      'SELECT * FROM notifications WHERE recipient_id = ? ORDER BY timestamp DESC',
      [userId]
    );
    res.json(Array.from(rows));
  } catch (e) { res.status(500).json({ error: e.message }); }
  finally { if (conn) conn.release(); }
});

apiRouter.post('/notifications', writeLimiter, async (req, res) => {
  let conn;
  try {
    const { recipient_id, sender_name, message, type } = req.body || {};
    if (!recipient_id || !message)
      return res.status(400).json({ error: 'recipient_id and message required' });
    conn = await pool.getConnection();
    await conn.query(
      'INSERT INTO notifications (recipient_id, sender_name, message, type, is_read) VALUES (?, ?, ?, ?, 0)',
      [recipient_id, sender_name || '', message, type || 'INFO']
    );
    // Best-effort email: only if SMTP configured AND recipient has an email.
    if (MEMORY_CACHE.smtp_host) {
      try {
        const ur = await conn.query('SELECT email, full_name FROM users WHERE id = ?', [recipient_id]);
        if (ur.length && ur[0].email) {
          await sendMail({
            to: ur[0].email,
            subject: `${MEMORY_CACHE.software_name || 'SmartStock'}: ${type || 'notification'}`,
            text: message,
            html: `<p>${message}</p><p style="color:#94a3b8">— ${sender_name || 'System'}</p>`
          });
        }
      } catch (_) { /* email failures are non-fatal */ }
    }
    res.json({ success: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
  finally { if (conn) conn.release(); }
});

apiRouter.post('/notifications/clear-read', writeLimiter, async (req, res) => {
  let conn;
  try {
    conn = await pool.getConnection();
    await conn.query(
      'DELETE FROM notifications WHERE recipient_id = ? AND is_read = 1',
      [req.user.id]
    );
    res.json({ success: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
  finally { if (conn) conn.release(); }
});

apiRouter.post('/notifications/read', async (req, res) => {
  let conn;
  try {
    const { ids } = req.body;
    if (!Array.isArray(ids) || ids.length === 0) return res.json({ success: true });
    conn = await pool.getConnection();
    await conn.query(
      `UPDATE notifications SET is_read = TRUE WHERE id IN (${ids.map(() => '?').join(',')})`,
      ids
    );
    res.json({ success: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
  finally { if (conn) conn.release(); }
});

// --- CSV Export ---
const EXPORTABLE_MODULES = [
  'departments', 'employees', 'users', 'attendance', 'leave_requests',
  'items', 'budgets', 'gate_passes', 'movements', 'suppliers', 'maintenance_logs', 'licenses',
  'salary_history', 'audit_logs'
];

// Columns we never want in a CSV export.
const SENSITIVE_COLUMNS = new Set(['password']);

apiRouter.get('/:module/export', async (req, res) => {
  const { module } = req.params;
  if (!EXPORTABLE_MODULES.includes(module))
    return res.status(404).json({ error: 'Module not found' });
  let conn;
  try {
    conn = await pool.getConnection();
    const rows = await conn.query(`SELECT * FROM \`${module}\``);
    if (rows.length === 0) {
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', `attachment; filename="${module}.csv"`);
      return res.send('');
    }
    const keys = Object.keys(rows[0]).filter(k => !SENSITIVE_COLUMNS.has(k));
    const headers = keys.join(',');
    const csv = [
      headers,
      ...rows.map(r =>
        keys.map(k => `"${String(r[k] ?? '').replace(/"/g, '""')}"`).join(',')
      )
    ].join('\n');
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="${module}_export.csv"`);
    res.send(csv);
  } catch (e) { res.status(500).json({ error: e.message }); }
  finally { if (conn) conn.release(); }
});

// --- Searchable columns per module ---
const SEARCHABLE_COLUMNS = {
  employees: ['name', 'email', 'department', 'role'],
  items: ['name', 'model', 'serial', 'category', 'location', 'assignedTo', 'department'],
  users: ['username', 'full_name', 'department', 'role', 'email'],
  suppliers: ['name', 'contact_person', 'email', 'category'],
  departments: ['name', 'manager', 'head'],
  attendance: ['username', 'status', 'location'],
  movements: ['item', 'employee', 'department', 'status'],
  maintenance_logs: ['issueType', 'description', 'status'],
  leave_requests: ['username', 'leave_type', 'status'],
  gate_passes: ['itemName', 'personName', 'status'],
  budgets: ['person_name', 'category'],
  licenses: ['softwareName', 'supplier'],
  roles: ['label', 'description'],
  salary_history: ['employee_name', 'month_year'],
  attendance_delete_requests: ['requested_by', 'status'],
  holidays: ['label', 'type'],
  shifts: ['label'],
  lookup_options: ['category', 'value', 'label'],
  announcements: ['title', 'body', 'type']
};

// --- Generic CRUD with pagination, search, and audit logging ---
const modules = [
  'departments', 'employees', 'users', 'roles', 'attendance',
  'leave_requests', 'items', 'budgets', 'gate_passes',
  'movements', 'suppliers', 'maintenance_logs', 'licenses',
  'salary_history', 'attendance_delete_requests', 'holidays', 'shifts',
  'lookup_options', 'announcements'
];

// Per-module write authorisation. ADMIN always passes. Anything not in this
// map defaults to ADMIN-only (deny-by-default) so a future table addition
// can't accidentally be writable by every authenticated user.
const MODULE_WRITE_ROLES = {
  // High-trust system surfaces
  roles:                       ['ADMIN'],
  lookup_options:              ['ADMIN'],
  shifts:                      ['ADMIN'],
  holidays:                    ['ADMIN', 'HR'],

  // HR-class
  users:                       ['ADMIN'],                                  // also has dedicated guard below
  employees:                   ['ADMIN', 'HR'],
  salary_history:              ['ADMIN', 'HR'],
  attendance_delete_requests:  ['ADMIN', 'HR', 'MANAGER'],
  announcements:               ['ADMIN', 'HR'],                            // also has dedicated guard below
  departments:                 ['ADMIN', 'HR'],
  budgets:                     ['ADMIN', 'HR'],
  leave_balances:              ['ADMIN', 'HR'],                            // separate endpoint, but listed for parity

  // Inventory operator class
  items:                       ['ADMIN', 'MANAGER'],
  gate_passes:                 ['ADMIN', 'MANAGER', 'TEAM_LEAD'],
  movements:                   ['ADMIN', 'MANAGER'],
  suppliers:                   ['ADMIN', 'MANAGER'],
  maintenance_logs:            ['ADMIN', 'MANAGER'],
  licenses:                    ['ADMIN', 'MANAGER'],

  // Self-service surfaces (further row-level check applied below)
  attendance:                  ['ADMIN', 'HR', 'MANAGER', 'TEAM_LEAD', 'STAFF'],
  leave_requests:              ['ADMIN', 'HR', 'MANAGER', 'TEAM_LEAD', 'STAFF']
};

const MODULE_DELETE_ROLES = {
  ...MODULE_WRITE_ROLES,
  // Deletes are stricter than writes on self-service surfaces:
  attendance:                  ['ADMIN'],                                  // staff use attendance_delete_requests
  leave_requests:              ['ADMIN', 'HR', 'MANAGER', 'TEAM_LEAD', 'STAFF'] // staff can withdraw own (row-level check)
};

const isOwnRecord = (m, data, user) => {
  if (!data) return false;
  if (m === 'attendance' || m === 'leave_requests') {
    return data.user_id && data.user_id === user.id;
  }
  return false;
};

const authoriseWrite = (m, req, data) => {
  if (req.user.role === 'ADMIN') return { ok: true };
  const allowed = MODULE_WRITE_ROLES[m] || ['ADMIN'];
  if (!allowed.includes(req.user.role)) return { ok: false, code: 403, msg: `${req.user.role} cannot write to ${m}` };
  // Self-service: STAFF and TEAM_LEAD may only write rows targeting themselves.
  if ((m === 'attendance' || m === 'leave_requests')
      && (req.user.role === 'STAFF' || req.user.role === 'TEAM_LEAD')
      && !isOwnRecord(m, data, req.user)) {
    return { ok: false, code: 403, msg: `${req.user.role} can only modify their own ${m} rows` };
  }
  return { ok: true };
};

const authoriseDelete = async (m, req, conn) => {
  if (req.user.role === 'ADMIN') return { ok: true };
  const allowed = MODULE_DELETE_ROLES[m] || ['ADMIN'];
  if (!allowed.includes(req.user.role)) return { ok: false, code: 403, msg: `${req.user.role} cannot delete from ${m}` };
  // STAFF can only delete leave_requests they own. Look up before the delete.
  if (m === 'leave_requests' && (req.user.role === 'STAFF' || req.user.role === 'TEAM_LEAD')) {
    try {
      const r = await conn.query('SELECT user_id FROM leave_requests WHERE id = ?', [req.params.id]);
      if (!r.length || r[0].user_id !== req.user.id) {
        return { ok: false, code: 403, msg: `${req.user.role} can only withdraw their own leave requests` };
      }
    } catch (_) { return { ok: false, code: 500, msg: 'Auth check failed' }; }
  }
  return { ok: true };
};

modules.forEach(m => {
  // GET — supports ?search=, ?status=, ?page=, ?limit=
  apiRouter.get(`/${m}`, async (req, res) => {
    let conn;
    try {
      conn = await pool.getConnection();
      const search = req.query.search?.toString().trim();
      const status = req.query.status?.toString().trim();
      const isPaginated = req.query.page !== undefined;
      const page = Math.max(1, parseInt(req.query.page) || 1);
      const limit = Math.min(10000, Math.max(1, parseInt(req.query.limit) || 200));
      const offset = (page - 1) * limit;

      const where = [];
      const params = [];

      if (search && SEARCHABLE_COLUMNS[m]) {
        const cols = SEARCHABLE_COLUMNS[m];
        where.push(`(${cols.map(c => `\`${c}\` LIKE ?`).join(' OR ')})`);
        cols.forEach(() => params.push(`%${search}%`));
      }
      if (status) {
        where.push('`status` = ?');
        params.push(status);
      }

      const whereClause = where.length ? `WHERE ${where.join(' AND ')}` : '';

      if (isPaginated) {
        const [rows, countResult] = await Promise.all([
          conn.query(`SELECT * FROM \`${m}\` ${whereClause} LIMIT ? OFFSET ?`, [...params, limit, offset]),
          conn.query(`SELECT COUNT(*) as total FROM \`${m}\` ${whereClause}`, params)
        ]);
        return res.json({ data: Array.from(rows), total: Number(countResult[0].total), page, limit });
      }

      const rows = await conn.query(`SELECT * FROM \`${m}\` ${whereClause}`, params);
      res.json(Array.from(rows));
    } catch (e) { res.status(500).json({ error: e.message }); }
    finally { if (conn) conn.release(); }
  });

  // POST (upsert) — special-cases for the `users` table protect credentials.
  apiRouter.post(`/${m}`, writeLimiter, async (req, res) => {
    let conn;
    try {
      const data = { ...req.body };

      // Central authorisation: keeps every mutating route gated even if the
      // dedicated per-module check below is missed.
      const authz = authoriseWrite(m, req, data);
      if (!authz.ok) return res.status(authz.code).json({ error: authz.msg });

      if (m === 'users') {
        // Only ADMIN can create/modify other users via this endpoint.
        if (req.user.role !== 'ADMIN')
          return res.status(403).json({ error: 'Admin access required' });
        // Hash any provided password; never trust client to send a hash.
        if (data.password) {
          if (String(data.password).length < 6)
            return res.status(400).json({ error: 'Password must be at least 6 characters' });
          data.password = await bcrypt.hash(String(data.password), 10);
        } else {
          delete data.password; // don't blank it on edit
        }
        // Coerce booleans coming in as 0/1/string.
        if ('is_active' in data) data.is_active = data.is_active ? 1 : 0;
        if ('force_password_change' in data)
          data.force_password_change = data.force_password_change ? 1 : 0;
      }
      if (m === 'announcements') {
        // Only ADMIN and HR may post / edit announcements.
        if (req.user.role !== 'ADMIN' && req.user.role !== 'HR')
          return res.status(403).json({ error: 'HR or admin access required' });
        // Stamp the author server-side so a client can't forge it.
        data.posted_by = req.user.id;
        data.posted_by_name = data.posted_by_name || req.user.username || '';
        if ('pinned' in data) data.pinned = data.pinned ? 1 : 0;
      }

      conn = await pool.getConnection();
      const keys = Object.keys(data);
      if (keys.length === 0) return res.status(400).json({ error: 'No fields provided' });

      // Snapshot the previous budget link on items so we can recompute both
      // budgets when an item is reassigned from one budget to another.
      let priorBudgetId = null;
      if (m === 'items' && data.id) {
        try {
          const r = await conn.query('SELECT budget_id FROM items WHERE id = ?', [data.id]);
          priorBudgetId = r[0]?.budget_id || null;
        } catch (_) {}
      }

      // If password was omitted on a users upsert, REPLACE INTO would clobber it
      // with NULL. Detect that case and use an UPDATE-on-duplicate-key style.
      let result;
      if (m === 'users' && !('password' in data) && data.id) {
        const setClause = keys.map(k => `\`${k}\` = ?`).join(', ');
        // Try update first; if no rows, insert (without password — caller forgot it).
        result = await conn.query(`UPDATE users SET ${setClause} WHERE id = ?`, [...Object.values(data), data.id]);
        if (!result.affectedRows) {
          return res.status(400).json({ error: 'Password required to create a new user' });
        }
      } else {
        const sql = `REPLACE INTO \`${m}\` (${keys.map(k => `\`${k}\``).join(',')}) VALUES (${keys.map(() => '?').join(',')})`;
        result = await conn.query(sql, Object.values(data));
      }

      // Keep budgets.spent_amount consistent on insert / update / detach.
      if (m === 'items') {
        if (data.budget_id) await recomputeBudgetSpent(conn, data.budget_id);
        if (priorBudgetId && priorBudgetId !== data.budget_id) {
          await recomputeBudgetSpent(conn, priorBudgetId);
        }
      }

      await logAudit(req.user?.id, 'UPSERT', m, data.id || result.insertId);
      res.json({ success: true, affectedRows: result.affectedRows });
    } catch (e) { res.status(500).json({ error: e.message }); }
    finally { if (conn) conn.release(); }
  });

  // DELETE
  apiRouter.delete(`/${m}/:id`, writeLimiter, async (req, res) => {
    let conn;
    try {
      if (m === 'users') {
        if (req.user.role !== 'ADMIN')
          return res.status(403).json({ error: 'Admin access required' });
        if (req.params.id === req.user.id)
          return res.status(400).json({ error: 'You cannot delete your own account' });
      }
      if (m === 'announcements') {
        if (req.user.role !== 'ADMIN' && req.user.role !== 'HR')
          return res.status(403).json({ error: 'HR or admin access required' });
      }
      conn = await pool.getConnection();
      // Central authorisation (covers every module after the per-module gates).
      const authz = await authoriseDelete(m, req, conn);
      if (!authz.ok) return res.status(authz.code).json({ error: authz.msg });
      // For items, capture the budget_id before delete so we can re-sum it.
      let prevBudgetId = null;
      if (m === 'items') {
        try {
          const r = await conn.query('SELECT budget_id FROM items WHERE id = ?', [req.params.id]);
          prevBudgetId = r[0]?.budget_id || null;
        } catch (_) {}
      }
      await conn.query(`DELETE FROM \`${m}\` WHERE id = ?`, [req.params.id]);
      // When a user or employee is deleted, archive-orphan their HR records
      // by clearing the foreign reference rather than cascade-deleting (so
      // history remains visible for audit).
      if (m === 'users') {
        await conn.query('UPDATE attendance       SET user_id = NULL WHERE user_id = ?', [req.params.id]).catch(() => {});
        await conn.query('UPDATE leave_requests   SET user_id = NULL WHERE user_id = ?', [req.params.id]).catch(() => {});
        await conn.query('UPDATE leave_balances   SET user_id = NULL WHERE user_id = ?', [req.params.id]).catch(() => {});
        await conn.query('UPDATE notifications    SET recipient_id = NULL WHERE recipient_id = ?', [req.params.id]).catch(() => {});
      }
      if (m === 'employees') {
        await conn.query('UPDATE attendance       SET employee_id = NULL WHERE employee_id = ?', [req.params.id]).catch(() => {});
        await conn.query('UPDATE leave_requests   SET employee_id = NULL WHERE employee_id = ?', [req.params.id]).catch(() => {});
        await conn.query('UPDATE leave_balances   SET employee_id = NULL WHERE employee_id = ?', [req.params.id]).catch(() => {});
        await conn.query('UPDATE salary_history   SET employee_id = NULL WHERE employee_id = ?', [req.params.id]).catch(() => {});
        await conn.query('DELETE FROM employee_documents WHERE employee_id = ?', [req.params.id]).catch(() => {});
      }
      if (m === 'departments') {
        // We need the department NAME (most child rows reference by name).
        try {
          const r = await conn.query('SELECT name FROM departments WHERE id = ?', [req.params.id]);
          const name = r[0]?.name;
          if (name) {
            await conn.query("UPDATE users     SET department = '' WHERE department = ?", [name]).catch(() => {});
            await conn.query("UPDATE employees SET department = '' WHERE department = ?", [name]).catch(() => {});
            await conn.query("UPDATE items     SET department = '' WHERE department = ?", [name]).catch(() => {});
          }
        } catch (_) {}
      }
      if (m === 'suppliers') {
        try {
          const r = await conn.query('SELECT name FROM suppliers WHERE id = ?', [req.params.id]);
          const name = r[0]?.name;
          if (name) {
            await conn.query('UPDATE items    SET supplier = NULL WHERE supplier = ?', [name]).catch(() => {});
            await conn.query('UPDATE licenses SET supplier = NULL WHERE supplier = ?', [name]).catch(() => {});
          }
        } catch (_) {}
      }
      if (m === 'budgets') {
        // Detach items pointing at this budget so the dropdown doesn't keep a stale link.
        await conn.query('UPDATE items SET budget_id = NULL WHERE budget_id = ?', [req.params.id]).catch(() => {});
      }
      if (m === 'shifts') {
        // Users assigned to this shift fall back to the org default.
        await conn.query('UPDATE users SET shift_id = NULL WHERE shift_id = ?', [req.params.id]).catch(() => {});
      }
      if (m === 'items' && prevBudgetId) {
        await recomputeBudgetSpent(conn, prevBudgetId);
      }
      // When a kit is deleted, detach its children rather than orphaning.
      if (m === 'items') {
        await conn.query('UPDATE items SET kit_parent_id = NULL WHERE kit_parent_id = ?', [req.params.id]).catch(() => {});
      }
      await logAudit(req.user?.id, 'DELETE', m, req.params.id);
      res.json({ success: true });
    } catch (e) { res.status(500).json({ error: e.message }); }
    finally { if (conn) conn.release(); }
  });
});

// --- Static Files ---
const staticPath = path.join(__dirname, 'dist');
app.use('/api', apiRouter);
app.use(express.static(staticPath));
// Express 5 requires a named splat for wildcard routes (path-to-regexp v7+).
app.get('/*splat', (req, res) => {
  if (req.path.startsWith('/api')) return res.status(404).json({ error: 'API endpoint not found' });
  res.sendFile(path.join(staticPath, 'index.html'));
});

// --- Centralized Error Handler ---
app.use((err, req, res, next) => {
  console.error('[ERROR]', err.stack || err.message);
  res.status(err.status || 500).json({ error: err.message || 'Internal server error' });
});

const server = app.listen(port, '0.0.0.0', () =>
  console.log(`SmartStock Enterprise Server active on port ${port}`)
);

// Graceful shutdown — drain in-flight requests, then close the DB pool.
const shutdown = (signal) => {
  console.log(`[${signal}] received, draining connections...`);
  server.close(async () => {
    try { await pool.end(); } catch (_) {}
    console.log('Server closed. Goodbye.');
    process.exit(0);
  });
  // Hard exit if cleanup hangs.
  setTimeout(() => process.exit(1), 10000).unref();
};
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT',  () => shutdown('SIGINT'));
