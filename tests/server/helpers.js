// Shared boot code for the API suites. Each suite starts from an empty database.
import { createRequire } from 'node:module';
import crypto from 'node:crypto';
import request from 'supertest';

export const HAS_DB = !!process.env.TEST_DB_HOST;
process.env.NODE_ENV = 'test';
process.env.DB_HOST = process.env.TEST_DB_HOST || '127.0.0.1';
process.env.DB_PORT = process.env.TEST_DB_PORT || '3306';
// One database per worker when the files run side by side (see vitest.config).
const own = process.env.TEST_DB_PARALLEL === '1' ? `_${process.env.VITEST_POOL_ID || 1}` : '';
process.env.DB_NAME = (process.env.TEST_DB_NAME || 'smartstock_test') + own;
process.env.DB_USER = process.env.TEST_DB_USER || 'inventory_user';
process.env.DB_PASSWORD = process.env.TEST_DB_PASSWORD || 'inventory_password';
process.env.UPLOAD_DIR = (process.env.TEST_UPLOAD_DIR || '/tmp/smartstock-test-uploads') + own;
process.env.BACKUP_DIR = `${process.env.UPLOAD_DIR}-backups`;

export const require = createRequire(import.meta.url);
export const PW = 'Password#1';
export const tok = {}, ids = {};
let app;

export const api = (method, url, who) => {
  const r = request(app)[method](`/api${url}`);
  return who ? r.set('Authorization', `Bearer ${tok[who]}`) : r;
};
export const login = async (name, username, password = PW) => {
  const r = await api('post', '/login').send({ username, password, token: true });
  if (r.status !== 200) throw new Error(`login ${username}: ${r.status} ${JSON.stringify(r.body)}`);
  tok[name] = r.body.token;
};
/** Create an account as the administrator and sign it in under `key`. */
export const mkUser = async (key, body) => {
  const r = await api('post', '/users', 'admin').send({ password: PW, force_password_change: false, joining_date: '2024-01-15', ...body });
  if (r.status !== 201) throw new Error(`create ${key}: ${r.status} ${JSON.stringify(r.body)}`);
  ids[key] = r.body.id; ids[`${key}Emp`] = r.body.employee_id;
  await login(key, body.username);
};
/** Makes the test database when it is not there yet (and the user may do that). */
export const makeDb = async () => {
  const { DB_HOST: host, DB_PORT: port, DB_USER: user, DB_PASSWORD: password, DB_NAME: name } = process.env;
  const c = await require('mariadb').createConnection({ host, port: Number(port), user, password });
  await c.query(`CREATE DATABASE IF NOT EXISTS \`${name}\``).catch(() => {});
  await c.end();
};
/** Somebody who can make licence keys: `sign(payload)` does what tools/licence-maker.html does; `publicKey` is what the program gets to know. */
export const vendor = () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const sign = (payload) => { const data = `XPC1.${Buffer.from(JSON.stringify(payload)).toString('base64url')}`; return `${data}.${crypto.sign(null, Buffer.from(data), privateKey).toString('base64url')}`; };
  return { sign, publicKey, line: `key ${publicKey.export({ format: 'jwk' }).x}` };
};
/** Empty database -> migrated, licensed, administrator signed in with PW. */
export const boot = async () => {
  await makeDb();
  const { query } = require('../../server/db');
  const licence = require('../../server/license');
  Object.assign(licence.owner, { keys: [], oldUntil: null });              // whatever server/owner-key.txt says
  for (const { t } of await query('SELECT TABLE_NAME AS t FROM information_schema.tables WHERE table_schema = DATABASE()')) await query(`DROP TABLE \`${t}\``);
  await require('../../server/index').init();
  const settings = require('../../server/settings');
  app = require('../../server/app').buildApp();
  await login('admin', 'admin', 'admin');
  await api('post', '/users/change-password', 'admin').send({ currentPassword: 'admin', newPassword: PW });
  await api('post', '/license/activate', 'admin').send({ license_key: licence.createOwnKey(settings.get().system_id, '2099-12-31') });
  return { query, settings };
};
/** First Monday on or after a day of the year such as '03-01': always ahead, never more than the 400 days leave may be asked for. */
export const mondayFrom = (monthDay) => {
  const { orgToday, addDays, dayOfWeek } = require('../../server/time');
  const today = orgToday(), year = Number(today.slice(0, 4));
  let d = `${year}-${monthDay}` > addDays(today, 7) ? `${year}-${monthDay}` : `${year + 1}-${monthDay}`;
  while (dayOfWeek(d) !== 1) d = addDays(d, 1);
  return d;
};
export const shutdown = () => require('../../server/db').pool.end().catch(() => {});
