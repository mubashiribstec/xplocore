#!/usr/bin/env node
'use strict';
/**
 * Help from the command line, for whoever looks after the server. The software
 * may go on running meanwhile.
 *
 *   Docker:   docker compose exec app node server/cli.js <command>
 *   without:  node server/cli.js <command>
 */
const HELP = `XploCore, commands:

  status                     is everything all right?
  password <username>        new one-time password for somebody who cannot sign in any more
                             (also unblocks the account and turns two-step sign-in off)
  backup                     make a backup now
  backups                    list the backups
  restore <file> --yes       replace all data with a backup (a name from the list, or a path)
  licence                    show the System ID and the state of the licence
  licence <key>              activate with a key
  licence --create [date]    let this installation activate itself, without an end or until a
                             date (YYYY-MM-DD). Not if the software has an owner who makes the keys
`;
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const say = (...a) => process.stdout.write(`${a.join(' ')}\n`);
const stop = (msg) => { process.stderr.write(`${msg}\n`); process.exitCode = 1; };
const size = (n) => require('./services/health').bytes(n);
/** As root (docker compose exec, sudo) work as the account that owns the data: the server must be able to read what is written here. */
const asOwner = () => {
  const owner = process.getuid?.() === 0 && fs.statSync(require('./config').UPLOAD_DIR, { throwIfNoEntry: false });
  if (owner && owner.uid) { process.setgroups([]); process.setgid(owner.gid); process.setuid(owner.uid); }
};

const COMMANDS = {
  async status() {
    const { checks, details } = await require('./services/health').health(null);
    for (const [k, v] of details) say(`${k}: ${v}`);
    say('');
    for (const c of checks) say(`${{ ok: '  ok    ', advice: '  better', problem: '  WRONG ' }[c.state]}  ${c.title}: ${c.text}`);
    if (checks.some(c => c.state === 'problem')) process.exitCode = 2;
  },
  async password([username]) {
    if (!username) return stop('Whose password? Example: password admin');
    const { withTx } = require('./db');
    const temp = `${crypto.randomBytes(9).toString('base64url').replace(/[-_]/g, 'x')}#7a`, hash = await require('bcrypt').hash(temp, 10);
    const user = await withTx(async (conn) => {
      const u = (await conn.query('SELECT id, username, is_active FROM users WHERE username = ?', [username]))[0];
      if (!u) return null;
      await conn.query('UPDATE users SET password = ?, force_password_change = 1, is_active = 1, totp_enabled = 0, totp_secret = NULL, totp_last_step = NULL, recovery_codes = NULL, password_changed_at = UTC_TIMESTAMP() WHERE id = ?', [hash, u.id]);
      await conn.query('DELETE FROM login_attempts');
      await require('./auth/sessions').endAll(conn, u.id);
      return u;
    });
    if (!user) return stop(`There is no account "${username}".`);
    await require('./audit').logAudit('SYSTEM', 'UPDATE', 'users', user.id, 'password reset on the server');
    say(`Username:  ${user.username}\nPassword:  ${temp}\n\nIt works once: a new password must be chosen after signing in.${user.is_active ? '' : '\nThe account was switched off and is active again.'}`);
  },
  async backup([kind = 'manual']) {
    const backup = require('./backup');
    if (!backup.KINDS[kind]) return stop(`Unknown kind of backup: ${kind}`);
    const b = await backup.create(kind);
    say(`${path.join(backup.DIR, b.name)} (${size(b.size)})`);
  },
  async backups() {
    const { list, DIR } = require('./backup'), all = await list();
    say(`${all.length} in ${DIR}`);
    for (const b of all) say(`${b.made_at}  ${size(b.size).padStart(7)}  ${b.label.padEnd(28)}${b.name}`);
  },
  async restore(args) {
    const name = args.find(a => a !== '--yes'), { fileOf, restore } = require('./backup');
    if (!name) return stop('Which backup? See the list with: backups');
    const file = fs.existsSync(name) ? path.resolve(name) : await fileOf(name);
    if (!args.includes('--yes')) return stop(`This replaces all present data with ${path.basename(file)}.\nWhat is there now is saved as a backup first. If you are sure, add --yes`);
    const r = await restore(file);
    const n = Object.values(r.restored).reduce((a, b) => a + b, 0);
    await require('./audit').logAudit('SYSTEM', 'RESTORE', 'backup', path.basename(file), `${n} records; before that a backup was made: ${r.saved}`);
    say(`Restored ${n} records. What was there before: ${r.saved}\nEverybody has to sign in again.`);
  },
  async licence([key, until]) {
    const settings = require('./settings'), { createOwnKey, verifyLicense, selfActivation } = require('./license'), id = settings.get().system_id;
    if (key === '--create') {
      if (!selfActivation()) return stop(`This software only accepts keys from its vendor. Ask for one for the System ID ${id}.`);
      if (until && !/^\d{4}-\d\d-\d\d$/.test(until)) return stop('The date must look like 2027-12-31');
      key = createOwnKey(id, until || '2099-12-31');
    }
    if (key) {
      const v = verifyLicense(key, id);
      if (!v.valid) return stop(v.error);
      await settings.update({ license_key: key, license_expiry: v.payload.expiry });
    }
    const l = settings.licenseState();
    say(`System ID:  ${id}\nLicence:    ${l.trial ? `trial until ${l.expiry}` : l.valid ? `active until ${l.expiry}${l.name ? `, issued to ${l.name}` : ''}` : `not active. ${l.reason || ''}`}`);
    if (l.trial) return say('To go on after that, send the System ID to your vendor, and enter the key you receive under Settings, Licence.');
    if (l.valid) return;
    say(selfActivation() ? 'To activate it here:  docker compose exec app node server/cli.js licence --create' : 'Send the System ID to your vendor, and enter the key you receive after signing in.');
    process.exitCode = 2;
  }
};
COMMANDS.license = COMMANDS.licence;

const main = async () => {
  const [name, ...args] = process.argv.slice(2), run = COMMANDS[name];
  if (!run) { say(HELP); if (name) process.exitCode = 1; return; }
  asOwner();
  await require('./index').init();
  await run(args);
};
main().catch(e => stop(e.sqlMessage || e.message)).finally(() => require('./db').pool.end().catch(() => {}));
