'use strict';
const express = require('express');
const { z } = require('zod');
const { query } = require('../db');
const config = require('../config');
const settings = require('../settings');
const { verifyLicense } = require('../license');
const { sendMail } = require('../mailer');
const { logAudit } = require('../audit');
const { isValidZone } = require('../time');
const { h, bad, writeLimiter } = require('../http');
const { can, requirePerm } = require('../authz/permissions');
const { THEME_COLORS } = require('../constants');

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM (24-hour)');
const optText = (max) => z.string().trim().max(max).nullable().optional();

const SettingsPatch = z.object({
  software_name: z.string().trim().min(1).max(255),
  software_description: optText(1000),
  software_logo: z.string().trim().regex(/^fa-[a-z0-9-]+$/, 'Use a Font Awesome icon name such as fa-user-shield').max(60),
  primary_color: z.enum(THEME_COLORS),
  min_checkout_hours: z.coerce.number().min(0).max(24),
  working_hours_start: hhmm,
  working_hours_end: hhmm,
  currency_symbol: z.string().trim().min(1).max(10),
  timezone: z.string().refine(isValidZone, 'Unknown time zone'),
  default_leave_days: z.coerce.number().int().min(0).max(365),
  id_prefix: z.string().trim().regex(/^[A-Za-z0-9]{1,10}$/, 'Letters and digits only, up to 10'),
  smtp_host: optText(255),
  smtp_port: z.coerce.number().int().min(1).max(65535),
  smtp_secure: z.coerce.boolean(),
  smtp_user: optText(255),
  smtp_password: z.string().max(255).nullable().optional(),
  smtp_from: optText(255),
  public_url: z.union([z.literal(''), z.null(), z.string().trim().url().max(255).regex(/^https?:\/\//i)]).optional(),
  pf_amount: z.coerce.number().min(0).max(1e12),
  pf_percent_of_base: z.coerce.number().min(0).max(100),
  pf_eligible_after_months: z.coerce.number().int().min(0).max(600),
  annual_increment_percent: z.coerce.number().min(0).max(100),
  working_days: z.string().regex(/^[0-6](,[0-6]){0,6}$/, 'Choose at least one working day'),
  attendance_start_date: z.union([z.literal(''), z.null(), z.string().regex(/^\d{4}-\d{2}-\d{2}$/)]),
  audit_retention_days: z.coerce.number().int().min(0).max(36500),
  notification_retention_days: z.coerce.number().int().min(0).max(36500),
  default_probation_months: z.coerce.number().int().min(0).max(120)
}).partial().strip();

// GET /settings is public: the login screen needs the branding. Everything else
// is only returned to signed-in callers, and SMTP / licence key only to admins.
const getSettings = (req, res) => {
  if (!req.user) return res.json(settings.brandingView());
  res.json(can(req.user, 'system.settings') ? settings.adminView() : settings.memberView());
};

// Routes available as soon as the user is signed in (before the licence check),
// so an administrator can activate a fresh or expired installation.
const preLicenseRouter = express.Router();
preLicenseRouter.post('/license/activate', writeLimiter, requirePerm('system.settings'), h(async (req, res) => {
  const key = String(req.body?.license_key || '').trim();
  const v = verifyLicense(key, settings.get().system_id);
  if (!v.valid) throw bad(`Verification failed: ${v.error}`);
  await settings.update({ license_key: key, license_expiry: v.payload.expiry });
  await logAudit(req.user.id, 'UPDATE', 'settings', 'license', `expiry ${v.payload.expiry}`);
  res.json({ success: true, settings: settings.adminView() });
}));

const router = express.Router();

router.post('/settings', writeLimiter, requirePerm('system.settings'), h(async (req, res) => {
  const body = { ...(req.body || {}) };
  // The redaction placeholder means "unchanged".
  if (body.smtp_password === settings.REDACTED || body.smtp_password === undefined) delete body.smtp_password;
  const parsed = SettingsPatch.safeParse(body);
  if (!parsed.success) {
    const i = parsed.error.issues[0];
    throw bad(`${i.path.join('.') || 'settings'}: ${i.message}`);
  }
  const patch = parsed.data;
  for (const k of ['smtp_host', 'smtp_user', 'smtp_from', 'public_url', 'software_description', 'attendance_start_date']) {
    if (patch[k] === '') patch[k] = null;
  }
  if (patch.public_url) patch.public_url = patch.public_url.replace(/\/$/, '');
  // Attendance is stamped by the server once an admin has deliberately chosen the
  // zone. Saving the form with the untouched default does not count as choosing.
  if (req.body?.timezone_confirmed === true || ('timezone' in patch && patch.timezone !== settings.get().timezone)) patch.timezone_confirmed = true;
  await settings.update(patch);
  await logAudit(req.user.id, 'UPDATE', 'settings', 'GLOBAL', Object.keys(patch).filter(k => k !== 'smtp_password').join(','));
  res.json({ success: true, settings: settings.adminView() });
}));

router.post('/smtp/test', writeLimiter, requirePerm('system.settings'), h(async (req, res) => {
  const to = String(req.body?.to || '').trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) throw bad('Enter a valid recipient address');
  try {
    await sendMail({
      to, subject: `${settings.get().software_name || 'XploCore'} — SMTP test`,
      text: 'SMTP is working.', html: '<p><b>SMTP is working.</b></p>'
    });
  } catch (e) { throw bad(`SMTP test failed: ${e.message}`); }
  res.json({ success: true });
}));

router.get('/system-info', requirePerm('system.settings'), h(async (_req, res) => {
  const tables = await query(
    `SELECT TABLE_NAME AS t FROM information_schema.tables WHERE table_schema = DATABASE() AND TABLE_TYPE = 'BASE TABLE'`
  );
  const counts = {};
  for (const { t } of tables) {
    if (t === 'schema_migrations' || t === 'id_sequences') continue;
    const r = await query(`SELECT COUNT(*) AS c FROM \`${t}\``);
    counts[t] = Number(r[0].c);
  }
  const size = await query('SELECT SUM(data_length + index_length) AS bytes FROM information_schema.tables WHERE table_schema = DATABASE()');
  const ver = await query('SELECT VERSION() AS v, (SELECT MAX(version) FROM schema_migrations) AS schema_version');
  const s = settings.get();
  res.json({
    counts, table_count: Object.keys(counts).length,
    db_bytes: Number(size[0]?.bytes || 0), db_version: ver[0].v, schema_version: ver[0].schema_version,
    node: process.version, uptime_seconds: Math.floor(process.uptime()), memory: process.memoryUsage(),
    env: config.NODE_ENV, smtp_configured: !!s.smtp_host, system_id: s.system_id,
    software_name: s.software_name, license_expiry: settings.licenseState().expiry,
    server_time: new Date().toISOString()
  });
}));

module.exports = { router, preLicenseRouter, getSettings };
