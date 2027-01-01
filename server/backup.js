'use strict';
const fs = require('fs/promises');
const path = require('path');
const config = require('./config');
const { pool, query, withTx } = require('./db');
const settings = require('./settings');
const { cleanRow, hasTable } = require('./schema');
const { backfillAfter } = require('./migrate');
const { pack, unpack } = require('./archive');
const { unseal } = require('./secret');
const { verifyLicense } = require('./license');
const { orgNow, orgToday } = require('./time');
const { HttpError, bad, conflict, notFound } = require('./http');
const { bumpUserCache, bumpRoleCache } = require('./auth/middleware');
const sessions = require('./auth/sessions');
const custom = require('./services/custom');

/**
 * Backups: one .tar.gz with every record and every uploaded file, in a folder
 * next to the software. Made every day, before anything that could lose data
 * (update, restore, deleting everything), and whenever somebody asks for one.
 *
 *   meta.json                  version, number of records per table
 *   data/<table>.0001.ndjson   one record per line
 *   files/<folder>/…           uploaded files
 */
const DIR = config.BACKUP_DIR;
const FOLDERS = ['branding', 'employee-docs', 'item-docs', 'item-images'];
const NAME = /^xplocore-(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)(\d\d)-([a-z]+)\.tar\.gz$/;
/** Why a backup was made. Backups made by the software itself are cleaned up; those of a person never. */
const KINDS = { daily: 'Daily', manual: 'By hand', update: 'Before an update', restore: 'Before a restore', reset: 'Before deleting everything' };
const KEEP_OWN = 5;

const NEVER = new Set(['schema_migrations', 'sessions', 'login_attempts']);
/** How the company set the software up. Everything else is a record; an older backup without a table of records means that there were none. */
const SETUP = new Set(['settings', 'roles', 'users', 'lookup_options', 'shifts', 'holidays', 'custom_fields', 'letter_templates', 'salary_components']);
const HIDE = { users: ['password_reset_hash', 'password_reset_expires'] };
const tables = async (conn = { query }) => (await conn.query("SELECT TABLE_NAME AS t FROM information_schema.tables WHERE table_schema = DATABASE() AND TABLE_TYPE = 'BASE TABLE' ORDER BY TABLE_NAME"))
  .map(r => r.t).filter(t => !NEVER.has(t));
const recordTables = async (conn) => (await tables(conn)).filter(t => !SETUP.has(t));

const last = { failed: null, error: '' };              // of the daily backup; shown on the System health page
let busy = '';
/** Only one at a time: two would only slow each other down, or see half of a restore. */
const alone = async (what, fn) => {
  if (busy) throw conflict(`${busy} Please try again in a moment.`);
  busy = what;
  try { return await fn(); } finally { busy = ''; }
};
const RESTORING = 'A backup is being restored.';
const isRestoring = () => busy === RESTORING;

const readable = (e) => (e instanceof HttpError ? e
  : ['EACCES', 'EPERM', 'EROFS'].includes(e.code) ? new HttpError(500, `The software may not write into the backup folder (${DIR})`)
    : e.code === 'ENOSPC' ? new HttpError(507, 'The disk is full') : e);

// ------------------------------------------------------------------ list
const list = async () => {
  const out = [];
  for (const name of await fs.readdir(DIR).catch(() => [])) {
    if (!name.endsWith('.tar.gz')) continue;
    const s = await fs.stat(path.join(DIR, name)).catch(() => null), m = name.match(NAME);
    if (!s?.isFile()) continue;
    out.push({
      name, size: s.size, kind: KINDS[m?.[7]] ? m[7] : 'other', label: KINDS[m?.[7]] || 'Added by hand',
      made_at: m ? `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}:${m[6]}` : orgNow(s.mtime)
    });
  }
  return out.sort((a, b) => b.made_at.localeCompare(a.made_at));
};
/** Full path of a backup in the folder. Any other name is refused. */
const fileOf = async (name) => {
  if (!(await list()).some(b => b.name === name)) throw notFound('This backup is no longer there');
  return path.join(DIR, name);
};
const remove = async (name) => fs.rm(await fileOf(name));
const prune = async (kind, keep) => { for (const b of (await list()).filter(x => x.kind === kind).slice(keep)) await remove(b.name); };

const filesIn = async (folder) => (await fs.readdir(path.join(config.UPLOAD_DIR, folder), { withFileTypes: true, recursive: true }).catch(() => []))
  .filter(e => e.isFile()).map(e => path.relative(config.UPLOAD_DIR, path.join(e.parentPath, e.name)).split(path.sep).join('/')).sort();

// ------------------------------------------------------------------ create
const CHUNK = 2 * 1024 * 1024;
/** A full disk would stop the database as well, so rather no backup than that. */
const roomFor = async () => {
  const newest = (await list())[0], { bavail, bsize } = await fs.statfs(DIR), free = bavail * bsize;
  if (free < (newest ? newest.size * 1.5 : 0) + 200 * 1024 * 1024) throw new HttpError(507, `There is not enough room on the disk for a backup (${Math.round(free / 1024 / 1024)} MB free)`);
};
/** What an interrupted backup or upload left behind. */
const tidy = async () => {
  for (const n of await fs.readdir(DIR)) if (n.endsWith('.part') && Date.now() - (await fs.stat(path.join(DIR, n))).mtimeMs > 86400000) await fs.rm(path.join(DIR, n));
};
const write = async (kind) => {
  try { await fs.mkdir(DIR, { recursive: true }); await tidy(); await roomFor(); } catch (e) { throw readable(e); }
  const taken = new Set((await list()).map(b => b.name)), nameAt = (s) => `xplocore-${s.slice(0, 8)}-${s.slice(8, 14)}-${kind}.tar.gz`;
  let name, ahead = 0;
  do name = nameAt(orgNow(new Date(Date.now() + 1000 * ahead++)).replace(/\D/g, '')); while (taken.has(name));       // never over another one of the same second
  const part = path.join(DIR, `${name}.part`);
  const conn = await pool.getConnection();
  let tar, done = false;
  try {
    // Everything is read as it was at this moment, while others go on working.
    await conn.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
    await conn.query('START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY');
    const counts = {}, s = settings.get();
    for (const t of await tables(conn)) counts[t] = Number((await conn.query(`SELECT COUNT(*) AS n FROM \`${t}\``))[0].n);
    const schema_version = (await conn.query('SELECT MAX(version) AS v FROM schema_migrations'))[0].v;
    tar = pack(part);
    await tar.add('meta.json', JSON.stringify({ format: 3, kind, made_at: new Date().toISOString(), version: config.VERSION, schema_version, software_name: s.software_name, system_id: s.system_id, tables: counts }, null, 1));
    for (const t of Object.keys(counts)) {
      let lines = [], size = 0, no = 0;
      const flush = async () => { if (lines.length) await tar.add(`data/${t}.${String(++no).padStart(4, '0')}.ndjson`, `${lines.join('\n')}\n`); lines = []; size = 0; };
      for await (const row of conn.queryStream(`SELECT * FROM \`${t}\``)) {
        for (const k of HIDE[t] || []) delete row[k];
        const line = JSON.stringify(row);
        lines.push(line); size += line.length;
        if (size > CHUNK) await flush();
      }
      await flush();
    }
    await conn.query('COMMIT');
    for (const folder of FOLDERS) {
      for (const f of await filesIn(folder)) await tar.addFile(`files/${f}`, path.join(config.UPLOAD_DIR, f)).catch(e => { if (e.code !== 'ENOENT') throw e; });       // deleted meanwhile
    }
    await tar.end();
    await fs.rename(part, path.join(DIR, name));
    done = true;
  } catch (e) {
    tar?.abort();
    await fs.rm(part, { force: true }).catch(() => {});
    throw readable(e);
  } finally { if (done) conn.release(); else conn.destroy(); }          // a half-read result must not go back to the pool
  return (await list()).find(b => b.name === name);
};
const create = (kind = 'manual') => alone('A backup is being made.', async () => {
  const made = await write(kind);
  if (kind !== 'daily' && kind !== 'manual') await prune(kind, KEEP_OWN);
  return made;
});

/** Once a day after the hour set, or as soon as the server runs again. */
const daily = async () => {
  const s = settings.get(), now = orgNow();
  if (s.backup_daily === false || Number(now.slice(11, 13)) < Number(s.backup_hour ?? 2)) return null;
  if ((await list()).some(b => b.kind === 'daily' && b.made_at.startsWith(orgToday()))) return null;
  try {
    const made = await create('daily');
    last.failed = null;
    await prune('daily', Math.max(1, Number(s.backup_keep) || 14));
    return made;
  } catch (e) { last.failed = new Date(); last.error = e.message; throw e; }
};

// ------------------------------------------------------------------ restore
/** The records of a backup in portions: { table, rows } and the uploaded files: { file, read }. The first thing given is { meta }. */
async function* contents(file) {
  const fd = await fs.open(file, 'r'), first = Buffer.alloc(2);
  await fd.read(first, 0, 2, 0).finally(() => fd.close());
  if (first[0] !== 0x1f || first[1] !== 0x8b) {                 // up to version 2 a backup was one JSON file, without the uploaded files
    let old;
    try { old = JSON.parse(await fs.readFile(file, 'utf8')); } catch (_) { throw bad('This file is not a backup'); }
    if (!old?.data || typeof old.data !== 'object') throw bad('This file is not a backup');
    const own = Object.entries(old.data).filter(([, rows]) => Array.isArray(rows));
    yield { meta: { schema_version: Number(old.meta?.schema_version) || 1, tables: Object.fromEntries(own.map(([t, rows]) => [t, rows.length])) } };
    for (const [table, rows] of own) {
      let part = [], size = 0;
      for (const r of rows) {
        part.push(r); size += JSON.stringify(r).length;                 // assets of version 1 may hold whole pictures
        if (size > CHUNK) { yield { table, rows: part }; part = []; size = 0; }
      }
      yield { table, rows: part };
    }
    return;
  }
  let meta = null;
  for await (const e of unpack(file)) {
    if (!meta) {
      if (e.name !== 'meta.json' || e.size > 1 << 20) throw bad('This file is not a backup');
      try { meta = JSON.parse((await e.read()).toString('utf8')); } catch (_) { throw bad('This file is not a backup'); }
      if (!meta?.tables || !meta.schema_version) throw bad('This file is not a backup');
      yield { meta };
      continue;
    }
    const data = e.name.match(/^data\/([a-z_]+)\.\d+\.ndjson$/);
    if (data) yield { table: data[1], rows: (await e.read()).toString('utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) };
    else if (e.name.startsWith('files/')) yield { file: e.name.slice(6), size: e.size, read: e.read };
  }
}

/** Several records per statement; if one is refused, find out which. */
const insertRows = async (conn, table, rows, before) => {
  const cols = Object.keys(rows[0]), one = `(${cols.map(() => '?').join(',')})`;
  const send = (part) => conn.query(`INSERT INTO \`${table}\` (${cols.map(c => `\`${c}\``).join(',')}) VALUES ${part.map(() => one).join(',')}`, part.flatMap(r => cols.map(c => r[c])));
  try { await send(rows); } catch (e) {
    if ([1213, 1205].includes(e.errno)) throw e;                 // a deadlock: everything is run again
    for (let i = 0; i < rows.length; i++) await send([rows[i]]).catch(x => { throw bad(`The backup cannot be used: "${table}", record ${before + i + 1}: ${x.sqlMessage || x.message}. Nothing was changed.`); });
  }
};

const load = async (conn, file, inbox) => {
  await fs.rm(inbox, { recursive: true, force: true });
  const keep = (({ system_id, license_key, license_expiry, trial_from }) => ({ system_id, license_key, license_expiry, trial_from }))(settings.get()), restored = {};
  let meta;
  for await (const part of contents(file)) {
    if (part.meta) {
      ({ meta } = part);
      if (!meta.tables.users) throw bad('The backup has no accounts; restoring it would lock everyone out');
      for (const t of await tables(conn)) if (t in meta.tables || !SETUP.has(t)) await conn.query(`DELETE FROM \`${t}\``);
    } else if (part.table) {
      const t = part.table;
      if (!hasTable(t) || NEVER.has(t)) continue;
      let batch = [], shape = '';
      const flush = async () => { if (batch.length) await insertRows(conn, t, batch, restored[t] || 0); restored[t] = (restored[t] || 0) + batch.length; batch = []; };
      for (const raw of part.rows) {
        let row;
        try { row = cleanRow(t, raw); } catch (e) { throw bad(`The backup cannot be used: "${t}", record ${(restored[t] || 0) + batch.length + 1}: ${e.message}. Nothing was changed.`); }
        const own = Object.keys(row).join();
        if (!own) continue;
        if (own !== shape || batch.length === 300) { await flush(); shape = own; }
        batch.push(row);
      }
      await flush();
    } else {
      const to = path.join(inbox, part.file);
      if (!FOLDERS.includes(part.file.split('/')[0]) || !to.startsWith(inbox + path.sep) || part.file.split('/').includes('..')) continue;
      await fs.mkdir(path.dirname(to), { recursive: true });
      const fd = await fs.open(to, 'w');
      try { for (let left = part.size; left > 0;) { const b = await part.read(1 << 20); await fd.write(b); left -= b.length; } } finally { await fd.close(); }
    }
  }
  if (meta.format >= 3) for (const [t, n] of Object.entries(meta.tables)) if (hasTable(t) && !NEVER.has(t) && (restored[t] || 0) !== n) throw bad(`The backup file is incomplete: ${restored[t] || 0} of ${n} records in "${t}". Nothing was changed.`);
  if (!Number((await conn.query("SELECT COUNT(*) AS n FROM users WHERE role = 'ADMIN' AND password IS NOT NULL AND password <> ''"))[0].n)) throw bad('The backup has no administrator account; restoring it would lock everyone out');
  // An older backup lacks what later versions derived from it (staff links, data
  // scopes, newer permissions…): derive it the same way the upgrade does.
  await backfillAfter(conn, Number(meta.schema_version));
  // The licence belongs to this installation, not to the backup. A trial goes on where it was, so that setting the
  // program up again does not start another one; whoever had a licence can use the new trial until the next key comes.
  const from = (await conn.query("SELECT system_id, license_key, trial_from FROM settings WHERE id = 'GLOBAL'"))[0] || {};
  const had = from.license_key && verifyLicense(from.license_key, from.system_id, { stored: true }).valid;
  const trial_from = !had && from.trial_from && from.trial_from < keep.trial_from ? from.trial_from : keep.trial_from;
  await conn.query("UPDATE settings SET system_id = ?, license_key = ?, license_expiry = ?, trial_from = ? WHERE id = 'GLOBAL'", [keep.system_id, keep.license_key, keep.license_expiry, trial_from]);
  // Two-step codes of another installation cannot be read here; without this nobody using them could sign in.
  for (const u of await conn.query('SELECT id, totp_secret FROM users WHERE totp_enabled = TRUE')) {
    if (!unseal(u.totp_secret)) await conn.query('UPDATE users SET totp_enabled = 0, totp_secret = NULL, recovery_codes = NULL WHERE id = ?', [u.id]);
  }
  await conn.query('DELETE FROM sessions');                     // the accounts may be different ones now: everybody signs in again
  return { restored, withFiles: meta.format >= 3 };
};

/** What the backup says about itself. */
const metaOf = async (file) => { for await (const part of contents(file)) return part.meta; };

/** Replace all data with a backup. All or nothing; what was there is saved as a backup first. */
const restore = (file) => alone(RESTORING, async () => {
  const meta = await metaOf(file), current = Number((await query('SELECT MAX(version) AS v FROM schema_migrations'))[0].v);
  if (Number(meta.schema_version) > current) throw bad(`This backup was made with a newer version (${meta.version || 'unknown'}). Update the software first.`);
  const saved = await write('restore'), inbox = path.join(config.UPLOAD_DIR, `.restore-${Date.now()}`);
  try {
    const { restored, withFiles } = await withTx(conn => load(conn, file, inbox));
    if (withFiles) {
      await fs.mkdir(path.join(inbox, 'old'), { recursive: true });
      for (const f of FOLDERS) {
        const live = path.join(config.UPLOAD_DIR, f);
        await fs.rename(live, path.join(inbox, 'old', f)).catch(() => {});
        await fs.rename(path.join(inbox, f), live).catch(() => fs.mkdir(live, { recursive: true }));
      }
    }
    await prune('restore', KEEP_OWN);                            // not earlier: the backup in use may be one of them
    return { restored, saved: saved.name };
  } catch (e) { throw readable(e); } finally {
    await fs.rm(inbox, { recursive: true, force: true }).catch(() => {});
    await settings.load();
    sessions.forget(); custom.bump(); bumpUserCache(); bumpRoleCache();
  }
});

module.exports = { DIR, KINDS, last, list, fileOf, remove, create, daily, restore, isRestoring, tables, recordTables };
