const express = require('express');
const mariadb = require('mariadb');
const cors = require('cors');
const path = require('path');
const crypto = require('crypto');

const app = express();
const port = process.env.PORT || 3000;

const LICENSE_SECRET = process.env.LICENSE_SECRET || 'smartstock_enterprise_master_key_2025';

app.use(cors());
app.use(express.json());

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

const pool = mariadb.createPool({
  host: process.env.DB_HOST || '127.0.0.1',
  user: process.env.DB_USER || 'inventory_user',
  password: process.env.DB_PASSWORD || 'inventory_password',
  database: process.env.DB_NAME || 'smartstock',
  connectionLimit: 30,
  acquireTimeout: 10000
});

const generateSignature = (payload) => crypto.createHmac('sha256', LICENSE_SECRET).update(payload).digest('hex');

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

const licenseGuard = (req, res, next) => {
  const publicPaths = ['/login', '/settings', '/health', '/init-db'];
  if (publicPaths.some(p => req.path.includes(p))) return next();
  if (!MEMORY_CACHE.system_id) return res.status(503).json({ error: 'System initializing' });
  const v = verifyLicense(MEMORY_CACHE.license_key, MEMORY_CACHE.system_id);
  if (!v.valid) return res.status(403).json({ error: 'License Required', system_id: MEMORY_CACHE.system_id });
  next();
};

const apiRouter = express.Router();
apiRouter.use(licenseGuard);
app.use('/api', apiRouter);

const initializeDb = async () => {
  let conn;
  try {
    conn = await pool.getConnection();
    console.log("MariaDB: Initializing Unified Enterprise Schema...");

    // 1. Settings Table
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

    // 2. Users Table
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

    // 3. Employees Table
    await conn.query(`CREATE TABLE IF NOT EXISTS employees (
      id VARCHAR(50) PRIMARY KEY,
      name VARCHAR(100),
      email VARCHAR(100),
      department VARCHAR(100),
      role VARCHAR(100),
      joining_date DATE,
      is_active BOOLEAN DEFAULT TRUE,
      base_salary DECIMAL(15, 2) DEFAULT 30000.00,
      probation_months INT DEFAULT 3,
      team_lead_id VARCHAR(50),
      manager_id VARCHAR(50)
    )`);

    // 4. Items Table (Asset Registry)
    await conn.query(`CREATE TABLE IF NOT EXISTS items (
      id VARCHAR(50) PRIMARY KEY,
      name VARCHAR(255) NOT NULL,
      model VARCHAR(255),
      type VARCHAR(100),
      category VARCHAR(100),
      purchaseDate DATE,
      assignmentDate DATE,
      cost DECIMAL(15, 2),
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
      salePrice DECIMAL(15, 2),
      buyerName VARCHAR(255),
      buyerContact VARCHAR(255),
      saleDate DATE
    )`);

    // 5. Departments Table
    await conn.query(`CREATE TABLE IF NOT EXISTS departments (
      id VARCHAR(50) PRIMARY KEY,
      name VARCHAR(255) NOT NULL,
      head VARCHAR(100),
      manager VARCHAR(255),
      budget_allocated DECIMAL(15, 2)
    )`);

    // 6. Attendance Table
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

    // 7. Leave Requests Table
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

    // 8. Roles Table
    await conn.query(`CREATE TABLE IF NOT EXISTS roles (
      id VARCHAR(50) PRIMARY KEY,
      label VARCHAR(100),
      description TEXT,
      permissions TEXT,
      color VARCHAR(50)
    )`);

    // 9. Notifications Table
    await conn.query(`CREATE TABLE IF NOT EXISTS notifications (
      id INT AUTO_INCREMENT PRIMARY KEY,
      recipient_id VARCHAR(50),
      sender_name VARCHAR(100),
      message TEXT,
      type VARCHAR(50),
      is_read BOOLEAN DEFAULT FALSE,
      timestamp DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    // 10. Budgets Table
    await conn.query(`CREATE TABLE IF NOT EXISTS budgets (
      id VARCHAR(50) PRIMARY KEY,
      person_name VARCHAR(100),
      total_limit DECIMAL(15, 2),
      spent_amount DECIMAL(15, 2),
      category VARCHAR(100),
      frequency VARCHAR(20),
      notes TEXT,
      department_id VARCHAR(50)
    )`);

    // 11. Gate Passes Table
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

    // 12. Movements Table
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

    // 13. Suppliers Table 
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

    // 14. Maintenance Logs
    await conn.query(`CREATE TABLE IF NOT EXISTS maintenance_logs (
      id VARCHAR(50) PRIMARY KEY,
      itemId VARCHAR(50),
      issueType VARCHAR(100),
      description TEXT,
      cost DECIMAL(15, 2),
      status VARCHAR(50),
      isRepairable BOOLEAN,
      startDate DATE
    )`);

    // 15. Licenses Table
    await conn.query(`CREATE TABLE IF NOT EXISTS licenses (
      id VARCHAR(50) PRIMARY KEY,
      softwareName VARCHAR(255),
      keyString VARCHAR(255),
      seatsTotal INT,
      seatsUsed INT,
      expiryDate DATE,
      supplier VARCHAR(100),
      cost DECIMAL(15, 2)
    )`);

    // Load Settings into Memory Cache
    const rows = await conn.query("SELECT * FROM settings WHERE id = 'GLOBAL'");
    if (rows.length > 0) {
      MEMORY_CACHE = { ...MEMORY_CACHE, ...rows[0], is_db_connected: true };
    } else {
      const sid = crypto.randomBytes(4).toString('hex').toUpperCase();
      await conn.query(`INSERT INTO settings (id, software_name, system_id, min_checkout_hours) VALUES ('GLOBAL', ?, ?, ?)`, [MEMORY_CACHE.software_name, sid, 0.5]);
      MEMORY_CACHE.system_id = sid;
      MEMORY_CACHE.is_db_connected = true;
    }

    // Seed Admin User
    await conn.query("REPLACE INTO users (id, username, password, role, full_name, is_active) VALUES ('U-001', 'admin', 'admin', 'ADMIN', 'System Administrator', 1)");

    console.log("MariaDB: Database & Tables Initialized Successfully.");
  } catch (e) {
    console.error("DB Initialization Error:", e.message);
  } finally {
    if (conn) conn.release();
  }
};

initializeDb();

app.get('/health', (req, res) => res.json({ status: 'ok', db: MEMORY_CACHE.is_db_connected, sid: MEMORY_CACHE.system_id }));

apiRouter.get('/settings', (req, res) => res.json(MEMORY_CACHE));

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
    const updates = Object.keys(req.body).filter(k => k !== 'id' && k !== 'is_db_connected');
    if (updates.length > 0) {
      const setClause = updates.map(k => `\`${k}\` = ?`).join(', ');
      const values = updates.map(k => req.body[k]);
      await conn.query(`UPDATE settings SET ${setClause} WHERE id = 'GLOBAL'`, values);
    }
    MEMORY_CACHE = { ...MEMORY_CACHE, ...req.body };
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
  finally { if (conn) conn.release(); }
});

apiRouter.post('/login', async (req, res) => {
  const { username, password } = req.body;
  let conn;
  try {
    conn = await pool.getConnection();
    const rows = await conn.query('SELECT * FROM users WHERE username=? AND password=?', [username, password]);
    if (rows.length > 0) res.json(rows[0]);
    else res.status(401).json({ error: 'Invalid credentials' });
  } catch (err) { res.status(500).json({ error: 'DB Error' }); }
  finally { if (conn) conn.release(); }
});

apiRouter.post('/init-db', async (req, res) => {
  try {
    await initializeDb();
    res.json({ success: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

const modules = [
  'departments', 'employees', 'users', 'roles', 'attendance',
  'leave_requests', 'notifications', 'items', 'budgets',
  'gate_passes', 'movements', 'suppliers', 'maintenance_logs',
  'licenses'
];

modules.forEach(m => {
  apiRouter.get(`/${m}`, async (req, res) => {
    let conn;
    try {
      conn = await pool.getConnection();
      const rows = await conn.query(`SELECT * FROM \`${m}\``);
      res.json(Array.from(rows));
    } catch (e) { res.status(500).json({ error: e.message }); }
    finally { if (conn) conn.release(); }
  });

  apiRouter.post(`/${m}`, async (req, res) => {
    let conn;
    try {
      let data = req.body;
      conn = await pool.getConnection();
      const keys = Object.keys(data);
      const values = Object.values(data);
      const sql = `REPLACE INTO \`${m}\` (${keys.map(k => `\`${k}\``).join(',')}) VALUES (${keys.map(() => '?').join(',')})`;
      const result = await conn.query(sql, values);
      res.json({ success: true, affectedRows: result.affectedRows });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
    finally { if (conn) conn.release(); }
  });

  apiRouter.delete(`/${m}/:id`, async (req, res) => {
    let conn;
    try {
      conn = await pool.getConnection();
      await conn.query(`DELETE FROM \`${m}\` WHERE id = ?`, [req.params.id]);
      res.json({ success: true });
    } catch (e) { res.status(500).json({ error: e.message }); }
    finally { if (conn) conn.release(); }
  });
});

const staticPath = path.join(__dirname, 'dist');
app.use(express.static(staticPath));
app.get('*', (req, res) => {
  if (req.path.startsWith('/api')) {
    return res.status(404).json({ error: 'API endpoint not found' });
  }
  res.sendFile(path.join(staticPath, 'index.html'));
});

app.listen(port, '0.0.0.0', () => console.log(`SmartStock Enterprise Server active on ${port}`));
