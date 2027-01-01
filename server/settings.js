'use strict';
const { query, withTx } = require('./db');
const { verifyLicense, trial } = require('./license');
const { seal, unseal, isSealed } = require('./secret');
const { FIELDS, addFeatureSwitches } = require('./settings-fields');

const isBool = (k) => FIELDS[k]?.type === 'bool';
let cache = null, loaded = false, saves = 0;
const defaults = () => {
  addFeatureSwitches(require('./authz/features').FEATURES);
  return { id: 'GLOBAL', system_id: null, license_key: null, license_expiry: null, ...Object.fromEntries(Object.entries(FIELDS).map(([k, f]) => [k, f.default])) };
};

const parseOptions = (text) => { try { return JSON.parse(text || '{}') || {}; } catch (_) { return {}; } };

/** Runs at the start and every few seconds, because the command line (server/cli.js) changes settings as well. */
const load = async () => {
  const next = defaults(), before = saves;
  const row = (await query("SELECT * FROM settings WHERE id = 'GLOBAL'"))[0];
  if (row) {
    const { options, ...columns } = row;
    for (const [k, v] of Object.entries(columns)) if (v !== null || !FIELDS[k]?.required) next[k] = isBool(k) ? !!v : v;
    for (const [k, v] of Object.entries(parseOptions(options))) if (FIELDS[k] && !FIELDS[k].column) next[k] = v;
    // A password saved before secrets were encrypted is encrypted now.
    if (row.smtp_password && !isSealed(row.smtp_password)) await query("UPDATE settings SET smtp_password = ? WHERE id = 'GLOBAL'", [seal(row.smtp_password)]);
    next.smtp_password = unseal(row.smtp_password);
  }
  if (before === saves) cache = next;                 // else somebody saved while we were reading: what is here is newer
  loaded = true;
  return cache;
};

const get = () => (cache ||= defaults());
/** An amount as people write it: "Rs. 1,250" or "Rs. 1,250.50". */
const money = (n) => {
  const v = Number(n) || 0, digits = Number.isInteger(v) ? 0 : 2;
  return `${get().currency_symbol || ''} ${v.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`.trim();
};
const isLoaded = () => loaded;

const licenseState = () => {
  const { license_key: key, system_id, trial_from } = get(), v = key ? verifyLicense(key, system_id, { stored: true }) : trial(trial_from, system_id);
  return { valid: v.valid, expiry: v.payload?.expiry || null, name: v.payload?.name || null, old: !!v.old, trial: !!v.trial, reason: v.valid ? (v.trial ? 'Trial' : 'Active') : v.error };
};

// --- What each kind of caller may see -------------------------------------------
const REDACTED = '••••••';
const seenBy = { public: ['public'], member: ['public', 'member'], admin: ['public', 'member', 'admin'] };
const view = (who) => {
  const lic = licenseState();
  const out = { id: 'GLOBAL' };
  for (const [k, f] of Object.entries(FIELDS)) if (seenBy[who].includes(f.see)) out[k] = f.type === 'secret' ? (get()[k] ? REDACTED : '') : (get()[k] ?? null);
  if (who !== 'public') out.system_id = get().system_id;
  if (who === 'admin') out.license_key = get().license_key;
  return { ...out, is_db_connected: loaded, license_valid: lic.valid, license_expiry: lic.expiry, license_reason: lic.reason, ...(who === 'admin' && { license_name: lic.name, license_trial: lic.trial }) };
};
const brandingView = () => view('public');
const memberView = () => view('member');
const adminView = () => view('admin');

const OWN_COLUMNS = ['system_id', 'license_key', 'license_expiry'];
/** Save checked values: each goes to its own column or into the shared options. */
const update = async (patch) => {
  const keys = Object.keys(patch).filter(k => FIELDS[k] || OWN_COLUMNS.includes(k));
  if (!keys.length) return get();
  await withTx(async (conn) => {
    const set = {}, extra = {};
    for (const k of keys) {
      if (FIELDS[k] && !FIELDS[k].column) extra[k] = patch[k];
      else set[k] = FIELDS[k]?.type === 'secret' ? seal(patch[k]) : (typeof patch[k] === 'boolean' ? (patch[k] ? 1 : 0) : patch[k]);
    }
    if (Object.keys(extra).length) {
      const cur = (await conn.query("SELECT options FROM settings WHERE id = 'GLOBAL' FOR UPDATE"))[0];
      set.options = JSON.stringify({ ...parseOptions(cur?.options), ...extra });
    }
    const cols = Object.keys(set);
    await conn.query(`UPDATE settings SET ${cols.map(k => `\`${k}\` = ?`).join(', ')} WHERE id = 'GLOBAL'`, cols.map(k => set[k]));
  });
  saves++;
  cache = { ...get(), ...Object.fromEntries(keys.map(k => [k, patch[k]])) };
  return cache;
};
/** Name to print on papers. */
const companyName = () => get().company_name || get().software_name || 'XploCore';

/** Is it active? The key can also come from the command line, so look again before saying no (at most once a second; who asks meanwhile waits for the same look). */
let looked = 0, looking = null;
const licensed = async () => {
  if (loaded && !licenseState().valid) {
    if (Date.now() - looked > 1000) { looked = Date.now(); looking = load(); }
    await looking;
  }
  return licenseState().valid;
};

module.exports = { load, get, money, isLoaded, update, licenseState, licensed, brandingView, memberView, adminView, companyName, REDACTED };
