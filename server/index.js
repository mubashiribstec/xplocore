'use strict';
const config = require('./config');
config.assertProductionSafe();

const { pool, waitForDb } = require('./db');
const { migrate } = require('./migrate');
const { loadSchema } = require('./schema');
const settings = require('./settings');
const { buildApp } = require('./app');
const { startJobs } = require('./jobs');

/** Connect, migrate and load caches. Exported so tests can boot the same way. */
const init = async () => {
  await waitForDb();
  await migrate();
  await loadSchema();
  await settings.load();
  // Very old installs could end up with an empty system id; the licence is bound to it.
  if (!settings.get().system_id) {
    await settings.update({ system_id: require('crypto').randomBytes(4).toString('hex').toUpperCase() });
  }
};

const start = async () => {
  const app = buildApp();
  // Listen first so /health answers "starting" while the database comes up.
  const server = app.listen(config.PORT, '0.0.0.0', () => console.log(`XploCore server listening on port ${config.PORT} (${config.NODE_ENV})`));
  server.requestTimeout = 60 * 60 * 1000;               // a large backup may take long to upload; for everything else see limitUpload
  try {
    await init();
    console.log('Database ready.');
    startJobs();
  } catch (e) {
    console.error('[FATAL] Could not initialise the database:', e.message);
    process.exit(1);
  }

  const shutdown = (signal) => {
    console.log(`[${signal}] received, draining connections...`);
    server.close(async () => {
      try { await pool.end(); } catch (_) { /* already closed */ }
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('unhandledRejection', (e) => console.error('[unhandledRejection]', e));
};

if (require.main === module) start();

module.exports = { init, start };
