'use strict';
const mariadb = require('mariadb');
const config = require('./config');

// dateStrings: DATE / DATETIME come back exactly as stored ('2025-03-10'), so
// no time-zone conversion can move a date by a day. Numbers come back as numbers.
const pool = mariadb.createPool({
  ...config.DB,
  acquireTimeout: 10000,
  dateStrings: true,
  decimalAsNumber: true,
  bigIntAsNumber: true,
  insertIdAsNumber: true,
  // Server-generated timestamps (NOW()) are UTC; see time.js / schema.js.
  initSql: "SET time_zone = '+00:00'"
});

const query = (sql, params) => pool.query(sql, params);

/** Run fn(conn) inside a transaction; commits on success, rolls back on any throw. */
const withTx = async (fn) => {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const result = await fn(conn);
    await conn.commit();
    return result;
  } catch (e) {
    try { await conn.rollback(); } catch (_) { /* connection already gone */ }
    throw e;
  } finally {
    conn.release();
  }
};

/** Wait for the database to accept connections (containers often start before it). */
const waitForDb = async ({ attempts = 30, delayMs = 2000, log = console } = {}) => {
  for (let i = 1; i <= attempts; i++) {
    try {
      await pool.query('SELECT 1');
      return;
    } catch (e) {
      if (i === attempts) throw e;
      log.warn(`[db] not ready (${e.code || e.message}); retry ${i}/${attempts - 1} in ${delayMs}ms`);
      await new Promise(r => setTimeout(r, delayMs));
    }
  }
};

module.exports = { pool, query, withTx, waitForDb };
