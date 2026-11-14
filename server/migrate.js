'use strict';
const fs = require('fs');
const path = require('path');
const { pool } = require('./db');

/** Apply every migration in ./migrations that has not run on this database yet. */
const migrate = async ({ log = console } = {}) => {
  const conn = await pool.getConnection();
  try {
    // Only one server instance may migrate at a time.
    const lock = await conn.query("SELECT GET_LOCK('smartstock_migrate', 60) AS ok");
    if (Number(lock[0].ok) !== 1) throw new Error('Could not obtain the migration lock');
    await conn.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      version INT PRIMARY KEY, name VARCHAR(100), applied_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);
    const done = new Set((await conn.query('SELECT version FROM schema_migrations')).map(r => Number(r.version)));
    const files = fs.readdirSync(path.join(__dirname, 'migrations')).filter(f => /^\d+_.*\.js$/.test(f)).sort();
    for (const f of files) {
      const m = require(path.join(__dirname, 'migrations', f));
      if (done.has(m.version)) continue;
      log.log(`[migrate] applying ${f}`);
      await m.up(conn);
      await conn.query('INSERT INTO schema_migrations (version, name) VALUES (?, ?)', [m.version, m.name]);
    }
  } finally {
    await conn.query("SELECT RELEASE_LOCK('smartstock_migrate')").catch(() => {});
    conn.release();
  }
};

module.exports = { migrate };
