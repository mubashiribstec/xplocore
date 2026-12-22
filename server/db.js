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
  // Read committed: after waiting for a lock, a transaction must see what the
  // other one just saved, or duplicate checks would look at an old snapshot.
  initSql: ["SET time_zone = '+00:00'", 'SET SESSION TRANSACTION ISOLATION LEVEL READ COMMITTED']
});

const query = (sql, params) => pool.query(sql, params);

// Deadlock / lock wait timeout: MariaDB rolled the transaction back and it is safe to run again.
const RETRYABLE = new Set([1213, 1205]);

/**
 * Run fn(conn) inside a transaction; commits on success, rolls back on any throw.
 * fn may run more than once. Things that cannot be undone (e-mails) go into
 * conn.afterCommit, which runs once and only when the data was really saved.
 */
const withTx = async (fn, attempt = 1) => {
  const conn = await pool.getConnection();
  try {
    conn.afterCommit = [];
    await conn.beginTransaction();
    const result = await fn(conn);
    await conn.commit();
    for (const task of conn.afterCommit) task();
    return result;
  } catch (e) {
    try { await conn.rollback(); } catch (_) { /* connection already gone */ }
    if (!RETRYABLE.has(e.errno) || attempt >= 4) throw e;
  } finally {
    conn.afterCommit = null;
    conn.release();
  }
  await new Promise(r => setTimeout(r, 20 * attempt + Math.random() * 40));
  return withTx(fn, attempt + 1);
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
