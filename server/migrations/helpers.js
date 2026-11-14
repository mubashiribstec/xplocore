'use strict';

/**
 * Create a table from a column list, then make sure every listed column exists.
 * Running it against a database created by any earlier version converges it to
 * the same shape without touching existing data.
 */
const ensureTable = async (conn, table, columns, extras = []) => {
  const defs = columns.map(([name, def]) => `\`${name}\` ${def}`).concat(extras).join(',\n  ');
  await conn.query(`CREATE TABLE IF NOT EXISTS \`${table}\` (\n  ${defs}\n)`);
  for (const [name, def] of columns) {
    if (/PRIMARY KEY/i.test(def)) continue;
    await conn.query(`ALTER TABLE \`${table}\` ADD COLUMN IF NOT EXISTS \`${name}\` ${def}`);
  }
};

const addColumns = async (conn, table, columns) => {
  for (const [name, def] of columns) {
    await conn.query(`ALTER TABLE \`${table}\` ADD COLUMN IF NOT EXISTS \`${name}\` ${def}`);
  }
};

const ensureIndex = (conn, table, name, cols, unique = false) =>
  conn.query(`CREATE ${unique ? 'UNIQUE ' : ''}INDEX IF NOT EXISTS \`${name}\` ON \`${table}\` (${cols})`);

module.exports = { ensureTable, addColumns, ensureIndex };
