'use strict';
const fs = require('fs/promises');
const path = require('path');
const { query } = require('../db');
const config = require('../config');
const settings = require('../settings');
const mailer = require('../mailer');
const { orgToday, orgNow, longDate } = require('../time');
const backup = require('../backup');

/** What the System health page shows: checks in plain words, how much is stored, and details for whoever gives support. */
const bytes = (n) => { let i = 0; for (; n >= 1024 && i < 4; i++) n /= 1024; return `${i && n < 10 ? n.toFixed(1) : Math.round(n)} ${['B', 'KB', 'MB', 'GB', 'TB'][i]}`; };
const DAY = 86400000;

/** Number and size of all uploaded files. */
const uploaded = async (dir) => {
  const total = { files: 0, bytes: 0 };
  for (const e of await fs.readdir(dir, { withFileTypes: true, recursive: true }).catch(() => [])) {
    if (e.isFile()) { total.files++; total.bytes += (await fs.stat(path.join(e.parentPath, e.name)).catch(() => ({ size: 0 }))).size; }
  }
  return total;
};

const STORED = [
  ['employees', 'Staff'], ['users', 'Accounts'], ['items', 'Assets'], ['attendance', 'Attendance entries'], ['leave_requests', 'Leave requests'], ['salary_history', 'Payslips'],
  ['movements', 'Asset movements'], ['maintenance_logs', 'Repair tickets'], ['requests', 'Staff requests'], ['gate_passes', 'Gate passes'], ['notifications', 'Alerts'], ['audit_logs', 'Audit log entries']
];

/** Each check: is it all right, worth improving (`advice`) or a `problem`? `to` is the page where it can be changed. */
const CHECKS = {
  async database({ size }) { return { title: 'Database', text: `Answers. It uses ${bytes(size)}.` }; },
  async secrets() {
    return config.HAS_DEFAULT_SECRETS && { state: 'problem', title: 'Secret keys', text: 'The keys are still the ones everybody can read in the download. Put your own JWT_SECRET and LICENSE_SECRET into the .env file and start the software again.' };
  },
  async connection({ req }) {
    if (!req) return null;                                       // asked from the command line
    const local = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(req.hostname);
    return req.secure ? { title: 'Connection', text: 'Encrypted (https).' } : local ? { title: 'Connection', text: 'Opened on the server itself.' }
      : { state: 'advice', title: 'Connection', text: 'Not encrypted: whoever is in the same network can read passwords. The installer switches encryption on (--domain); the installation guide shows how.' };
  },
  async backup() {
    const on = settings.get().backup_daily !== false, newest = (await backup.list())[0], to = ['settings', 'data'];
    const days = newest ? Math.floor((Date.parse(orgNow().slice(0, 10)) - Date.parse(newest.made_at.slice(0, 10))) / DAY) : null, text = newest ? `The last one is from ${longDate(newest.made_at.slice(0, 10))}, ${newest.made_at.slice(11, 16)}.` : 'There is none yet.';
    if (on && backup.last.failed) return { state: 'problem', title: 'Backup', text: `The daily backup could not be made: ${backup.last.error}. ${text}`, to };
    if (days === null || days > 7) return { state: on ? 'advice' : 'problem', title: 'Backup', text: `${text}${on ? '' : ' The daily backup is switched off.'}`, to };
    return on ? { title: 'Backup', text: `Every day. ${text}` } : { state: 'advice', title: 'Backup', text: `The daily backup is switched off. ${text}`, to };
  },
  async disk() {
    await fs.mkdir(config.UPLOAD_DIR, { recursive: true }).catch(() => {});
    const s = await fs.statfs(config.UPLOAD_DIR).catch(() => null);
    if (!s) return { state: 'problem', title: 'Disk', text: 'The folder for uploaded files cannot be read.' };
    const free = s.bavail * s.bsize, full = 1 - s.bavail / Math.max(1, s.blocks), text = `${bytes(free)} free, ${Math.round(full * 100)} % used.`;
    return free < 1024 ** 3 ? { state: 'problem', title: 'Disk', text: `Almost full: ${text} Make room soon, or nothing can be saved.` } : full > 0.9 ? { state: 'advice', title: 'Disk', text: `Getting full: ${text}` } : { title: 'Disk', text };
  },
  async email({ req }) {
    const { sent, failed, error } = mailer.state, to = ['settings', 'email'];
    if (!mailer.isConfigured()) return { state: 'advice', title: 'E-mail', text: 'Not set up. People get no messages by e-mail and cannot reset a password themselves.', to };
    if (failed && (!sent || failed > sent)) return { state: 'problem', title: 'E-mail', text: `The last message could not be sent: ${error}`, to };
    return { title: 'E-mail', text: !req ? 'Set up.' : sent ? `Works. Last message ${longDate(orgNow(sent))}, ${orgNow(sent).slice(11, 16)}.` : 'Set up. Nothing has been sent since the software was started.' };
  },
  async licence() {
    const l = settings.licenseState(), days = l.expiry ? Math.round((Date.parse(l.expiry) - Date.parse(orgToday())) / DAY) : null, to = ['settings', 'licence'];
    return !l.valid ? { state: 'problem', title: 'Licence', text: 'Not active.', to } : l.trial ? { state: 'advice', title: 'Licence', text: `Trial until ${longDate(l.expiry)}. To go on after that, ask your vendor for a key for the System ID ${settings.get().system_id}.`, to } : l.old ? { state: 'advice', title: 'Licence', text: `The present key was made by this installation itself and counts until ${longDate(l.expiry)}. Ask your vendor for a new one before that, for the System ID ${settings.get().system_id}.`, to } : days !== null && days <= 30 ? { state: 'advice', title: 'Licence', text: `Ends on ${longDate(l.expiry)}, in ${days} days.`, to } : { title: 'Licence', text: l.expiry ? `Active until ${longDate(l.expiry)}.` : 'Active.' };
  },
  async signIn() {
    const n = Number((await query("SELECT COUNT(*) AS n FROM users WHERE role = 'ADMIN' AND is_active = 1 AND COALESCE(totp_enabled, 0) = 0"))[0].n);
    return n && settings.get().two_factor === 'OPTIONAL' ? { state: 'advice', title: 'Sign-in of administrators', text: `${n === 1 ? 'One administrator signs' : `${n} administrators sign`} in with a password only. A second step on the phone keeps the account safe if the password gets known.`, to: ['settings', 'security/two_factor'] }
      : { title: 'Sign-in of administrators', text: 'Protected with a second step.' };
  },
  async timeZone() {
    const s = settings.get();
    return s.timezone_confirmed ? { title: 'Time zone', text: `${s.timezone}. Check-in times and "today" follow it.` } : { state: 'advice', title: 'Time zone', text: `Nobody has confirmed ${s.timezone} yet. Check-in times depend on it.`, to: ['settings', 'region/timezone'] };
  }
};

const health = async (req) => {
  const [{ size, tables }] = await query('SELECT SUM(data_length + index_length) AS size, COUNT(*) AS tables FROM information_schema.tables WHERE table_schema = DATABASE()');
  const [[ver], files, stored, checks] = await Promise.all([
    query('SELECT VERSION() AS v, (SELECT MAX(version) FROM schema_migrations) AS schema_version'), uploaded(config.UPLOAD_DIR),
    Promise.all(STORED.map(async ([t, label]) => ({ label, n: Number((await query(`SELECT COUNT(*) AS n FROM \`${t}\``))[0].n) }))),
    Promise.all(Object.entries(CHECKS).map(async ([id, check]) => { const c = await check({ req, size: Number(size || 0) }); return c && { id, state: 'ok', ...c }; }))
  ]);
  return {
    checks: checks.filter(Boolean), stored: [...stored, { label: 'Uploaded files', n: files.files, size: bytes(files.bytes) }], server_time: new Date().toISOString(),
    details: [
      ['Version', config.VERSION], ['Database', `${ver.v}, ${tables} tables, step ${ver.schema_version}`], ['Runs on', `Node ${process.version.slice(1)}, ${process.platform}`],
      ['Mode', config.NODE_ENV], ['Memory in use', bytes(process.memoryUsage().rss)], ['System ID', settings.get().system_id || '—']
    ],
    uptime_seconds: Math.floor(process.uptime())
  };
};

module.exports = { health, bytes };
