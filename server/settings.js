'use strict';
const { query } = require('./db');
const { verifyLicense } = require('./license');

let cache = {
  id: 'GLOBAL', software_name: 'XploCore', primary_color: 'indigo',
  software_logo: 'fa-user-shield', software_description: 'Enterprise Asset & HR Management',
  system_id: null, license_key: null, license_expiry: null,
  min_checkout_hours: 0.5, working_hours_start: '09:00', working_hours_end: '17:00',
  currency_symbol: 'Rs.', timezone: 'UTC', timezone_confirmed: false, default_leave_days: 20,
  id_prefix: 'IBS',
  smtp_host: null, smtp_port: 587, smtp_secure: false, smtp_user: null, smtp_password: null,
  smtp_from: null, public_url: null,
  pf_amount: 2000, pf_percent_of_base: 0, pf_eligible_after_months: 3,
  annual_increment_percent: 10, default_probation_months: 3,
  working_days: '1,2,3,4,5', attendance_start_date: null,
  audit_retention_days: 0, notification_retention_days: 90
};
let loaded = false;

const BOOLS = ['smtp_secure', 'timezone_confirmed'];

const load = async () => {
  const rows = await query("SELECT * FROM settings WHERE id = 'GLOBAL'");
  if (rows.length) {
    const row = { ...rows[0] };
    for (const k of BOOLS) if (k in row) row[k] = !!row[k];
    cache = { ...cache, ...row };
  }
  loaded = true;
  return cache;
};

const get = () => cache;
const isLoaded = () => loaded;

const licenseState = () => {
  const v = verifyLicense(cache.license_key, cache.system_id);
  return { valid: v.valid, expiry: v.payload?.expiry || null, reason: v.valid ? 'Active' : (cache.license_key ? v.error : 'Unlicensed') };
};

// --- What each kind of caller may see -------------------------------------------
const BRANDING = ['id', 'software_name', 'primary_color', 'software_logo', 'software_description'];
const MEMBER = [
  ...BRANDING, 'system_id', 'min_checkout_hours', 'working_hours_start', 'working_hours_end',
  'currency_symbol', 'timezone', 'timezone_confirmed', 'default_leave_days', 'id_prefix',
  'pf_amount', 'pf_percent_of_base', 'pf_eligible_after_months', 'annual_increment_percent',
  'default_probation_months', 'working_days', 'attendance_start_date'
];
const ADMIN_EXTRA = ['smtp_host', 'smtp_port', 'smtp_secure', 'smtp_user', 'smtp_from', 'public_url', 'license_key', 'audit_retention_days', 'notification_retention_days'];
const REDACTED = '••••••';

const pick = (keys) => Object.fromEntries(keys.map(k => [k, cache[k] ?? null]));
const withStatus = (o) => {
  const lic = licenseState();
  return { ...o, is_db_connected: loaded, license_valid: lic.valid, license_expiry: lic.expiry, license_reason: lic.reason };
};
const brandingView = () => withStatus(pick(BRANDING));
const memberView = () => withStatus(pick(MEMBER));
const adminView = () => withStatus({ ...pick([...MEMBER, ...ADMIN_EXTRA]), smtp_password: cache.smtp_password ? REDACTED : '' });

const update = async (patch) => {
  const keys = Object.keys(patch);
  if (!keys.length) return cache;
  await query(
    `UPDATE settings SET ${keys.map(k => `\`${k}\` = ?`).join(', ')} WHERE id = 'GLOBAL'`,
    keys.map(k => (typeof patch[k] === 'boolean' ? (patch[k] ? 1 : 0) : patch[k]))
  );
  cache = { ...cache, ...patch };
  return cache;
};

module.exports = { load, get, isLoaded, update, licenseState, brandingView, memberView, adminView, REDACTED };
