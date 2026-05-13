const express = require('express');
const mariadb = require('mariadb');
const cors = require('cors');
const path = require('path');
const crypto = require('crypto');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const rateLimit = require('express-rate-limit');

const app = express();
const port = process.env.PORT || 3000;

// --- Config & Env Warnings ---
const JWT_SECRET = process.env.JWT_SECRET || 'smartstock_jwt_2025_default';
const LICENSE_SECRET = process.env.LICENSE_SECRET || 'smartstock_enterprise_master_key_2025';
const CORS_ORIGIN = process.env.CORS_ORIGIN || '*';

if (!process.env.JWT_SECRET) console.warn('[WARN] JWT_SECRET not set — using insecure default');
if (!process.env.LICENSE_SECRET) console.warn('[WARN] LICENSE_SECRET not set — using insecure default');
if (!process.env.DB_PASSWORD) console.warn('[WARN] DB_PASSWORD not set in environment');

app.use(cors({ origin: CORS_ORIGIN }));
app.use(express.json());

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
  min_checkout_hours: 0.5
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

// --- Rate Limiter ---
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: { error: 'Too many login attempts. Please try again in 15 minutes.' }
});

// --- JWT Auth Middleware ---
const authMiddleware = (req, res, next) => {
  const token = (req.headers['authorization'] || '').replace('Bearer ', '');
  if (!token) return res.status(401).json({ error: 'Authentication required' });
  try {
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch (e) {
    return res.status(401).json({ error: 'Session expired. Please log in again.' });
  }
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
      min_checkout_hours DECIMAL(4,2) DEFAULT 0.5
    )`);

    await conn.query(`CREATE TABLE IF NOT EXISTS users (
      id VARCHAR(50) PRIMARY KEY,
      username VARCHAR(50) UNIQUE,
      password VARCHAR(100),
      role VARCHAR(20),
      full_name VARCHAR(100),
      department VARCHAR(100),
      is_active BOOLEAN DEFAULT TRUE,
      shift_start_time VARCHAR(10) DEFAULT '09:00',
      team_lead_id VARCHAR(50),
      manager_id VARCHAR(50),
      joining_date DATE,
      designation VARCHAR(100)
    )`);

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
      saleDate DATE
    )`);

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
      username VARCHAR(100),
      date DATE,
      check_in DATETIME,
      check_out DATETIME,
      status VARCHAR(20),
      location VARCHAR(100)
    )`);

    await conn.query(`CREATE TABLE IF NOT EXISTS leave_requests (
      id VARCHAR(50) PRIMARY KEY,
      user_id VARCHAR(50),
      username VARCHAR(100),
      start_date DATE,
      end_date DATE,
      leave_type VARCHAR(20),
      reason TEXT,
      status VARCHAR(20) DEFAULT 'PENDING'
    )`);

    await conn.query(`CREATE TABLE IF NOT EXISTS roles (
      id VARCHAR(50) PRIMARY KEY,
      label VARCHAR(100),
      description TEXT,
      permissions TEXT,
      color VARCHAR(50)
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

    // Performance indexes
    await conn.query('CREATE INDEX IF NOT EXISTS idx_attendance_user_date ON attendance (user_id, date)').catch(() => {});
    await conn.query('CREATE INDEX IF NOT EXISTS idx_notifications_recipient ON notifications (recipient_id, is_read)').catch(() => {});
    await conn.query('CREATE INDEX IF NOT EXISTS idx_leave_requests_user ON leave_requests (user_id, status)').catch(() => {});
    await conn.query('CREATE INDEX IF NOT EXISTS idx_items_status ON items (status)').catch(() => {});
    await conn.query('CREATE INDEX IF NOT EXISTS idx_audit_logs_table ON audit_logs (table_name, timestamp)').catch(() => {});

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

    // Seed admin with hashed password (INSERT IGNORE — won't overwrite existing)
    const adminHash = await bcrypt.hash('admin', 10);
    await conn.query(
      "INSERT IGNORE INTO users (id, username, password, role, full_name, is_active) VALUES ('U-001', 'admin', ?, 'ADMIN', 'System Administrator', 1)",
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
        'hr.view',
        'slate']
    ];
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

app.get('/health', (req, res) =>
  res.json({ status: 'ok', db: MEMORY_CACHE.is_db_connected, sid: MEMORY_CACHE.system_id })
);

apiRouter.get('/settings', (req, res) => res.json(MEMORY_CACHE));

const ALLOWED_SETTINGS_KEYS = [
  'software_name', 'primary_color', 'license_key', 'license_expiry',
  'software_description', 'software_logo', 'min_checkout_hours'
];

apiRouter.post('/settings', async (req, res) => {
  let conn;
  try {
    const { license_key } = req.body;
    if (license_key) {
      const v = verifyLicense(license_key, MEMORY_CACHE.system_id);
      if (!v.valid) return res.status(400).json({ error: `Verification Failed: ${v.error}` });
      req.body.license_expiry = v.payload.expiry;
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
      { id: user.id, username: user.username, role: user.role },
      JWT_SECRET,
      { expiresIn: '12h' }
    );

    const { password: _pw, ...safeUser } = user;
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

// ============================================================
// APPLY JWT AUTH — all routes below require a valid token
// ============================================================
apiRouter.use(authMiddleware);

// --- Password Change ---
apiRouter.post('/users/change-password', async (req, res) => {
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
    await conn.query('UPDATE users SET password = ? WHERE id = ?', [hash, userId]);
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
  'items', 'budgets', 'gate_passes', 'movements', 'suppliers', 'maintenance_logs', 'licenses'
];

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
    const headers = Object.keys(rows[0]).join(',');
    const csv = [
      headers,
      ...rows.map(r =>
        Object.values(r).map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')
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
  users: ['username', 'full_name', 'department', 'role'],
  suppliers: ['name', 'contact_person', 'email', 'category'],
  departments: ['name', 'manager', 'head'],
  attendance: ['username', 'status', 'location'],
  movements: ['item', 'employee', 'department', 'status'],
  maintenance_logs: ['issueType', 'description', 'status'],
  leave_requests: ['username', 'leave_type', 'status'],
  gate_passes: ['itemName', 'personName', 'status'],
  budgets: ['person_name', 'category'],
  licenses: ['softwareName', 'supplier'],
  roles: ['label', 'description']
};

// --- Generic CRUD with pagination, search, and audit logging ---
const modules = [
  'departments', 'employees', 'users', 'roles', 'attendance',
  'leave_requests', 'items', 'budgets', 'gate_passes',
  'movements', 'suppliers', 'maintenance_logs', 'licenses'
];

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

  // POST (upsert)
  apiRouter.post(`/${m}`, async (req, res) => {
    let conn;
    try {
      const data = req.body;
      conn = await pool.getConnection();
      const keys = Object.keys(data);
      const values = Object.values(data);
      const sql = `REPLACE INTO \`${m}\` (${keys.map(k => `\`${k}\``).join(',')}) VALUES (${keys.map(() => '?').join(',')})`;
      const result = await conn.query(sql, values);
      await logAudit(req.user?.id, 'UPSERT', m, data.id || result.insertId);
      res.json({ success: true, affectedRows: result.affectedRows });
    } catch (e) { res.status(500).json({ error: e.message }); }
    finally { if (conn) conn.release(); }
  });

  // DELETE
  apiRouter.delete(`/${m}/:id`, async (req, res) => {
    let conn;
    try {
      conn = await pool.getConnection();
      await conn.query(`DELETE FROM \`${m}\` WHERE id = ?`, [req.params.id]);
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
app.get('*', (req, res) => {
  if (req.path.startsWith('/api')) return res.status(404).json({ error: 'API endpoint not found' });
  res.sendFile(path.join(staticPath, 'index.html'));
});

// --- Centralized Error Handler ---
app.use((err, req, res, next) => {
  console.error('[ERROR]', err.stack || err.message);
  res.status(err.status || 500).json({ error: err.message || 'Internal server error' });
});

app.listen(port, '0.0.0.0', () =>
  console.log(`SmartStock Enterprise Server active on port ${port}`)
);
