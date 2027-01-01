'use strict';
const { addColumns } = require('./helpers');

/** The day a new installation began: it works for a while without a licence key (server/license.js). */
module.exports = {
  version: 7,
  name: 'trial',
  async up(conn) {
    await addColumns(conn, 'settings', [['trial_from', 'DATE']]);
    await conn.query("UPDATE settings SET trial_from = (SELECT DATE(MIN(applied_at)) FROM schema_migrations) WHERE id = 'GLOBAL' AND trial_from IS NULL");
  }
};
