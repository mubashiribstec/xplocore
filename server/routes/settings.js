'use strict';
const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const config = require('../config');
const settings = require('../settings');
const { health } = require('../services/health');
const { GROUPS, FIELDS, validate } = require('../settings-fields');
const { verifyLicense } = require('../license');
const { sendMail } = require('../mailer');
const { audit } = require('../audit');
const { matches } = require('../filetype');
const { h, bad, HttpError, writeLimiter } = require('../http');
const { can, requirePerm } = require('../authz/permissions');
const { isOn } = require('../authz/features');

// GET /settings is public: the sign-in page needs the branding. Everything else
// is only returned to signed-in callers, and the mail and licence details only
// to those who maintain the settings.
const getSettings = async (req, res) => {
  await settings.licensed();
  if (!req.user) return res.json(settings.brandingView());
  res.json(can(req.user, 'system.settings') ? settings.adminView() : settings.memberView());
};

// ------------------------------------------------------------------ company logo
const LOGO_DIR = path.join(config.UPLOAD_DIR, 'branding');
const LOGO_TYPES = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp' };
const getLogo = (_req, res) => {
  const name = settings.get().company_logo, file = name && path.join(LOGO_DIR, path.basename(name));
  if (!file || !fs.existsSync(file)) return res.status(404).end();
  res.setHeader('Content-Type', Object.keys(LOGO_TYPES).find(k => LOGO_TYPES[k] === path.extname(file)) || 'image/png');
  // The page asks for /settings/logo?v=<file name>, so a new logo is a new address.
  res.setHeader('Cache-Control', 'public, max-age=604800');
  fs.createReadStream(file).pipe(res);
};
/** Width of a square PNG that is large enough to stand for the software on a phone, otherwise 0. */
const iconSize = (file) => {
  if (!file || path.extname(file) !== '.png') return 0;
  const head = Buffer.alloc(24);
  try { const fd = fs.openSync(file, 'r'); fs.readSync(fd, head, 0, 24, 0); fs.closeSync(fd); } catch (_) { return 0; }
  const w = head.readUInt32BE(16);
  return head.toString('latin1', 1, 4) === 'PNG' && w === head.readUInt32BE(20) && w >= 192 ? w : 0;
};
/** Lets phones and browsers install the software like an app, under the name the company gave it. */
const getManifest = (_req, res) => {
  const s = settings.get(), logo = s.company_logo && path.join(LOGO_DIR, path.basename(s.company_logo)), size = iconSize(logo), name = s.software_name || 'XploCore';
  const icons = size ? [{ src: `/api/settings/logo?v=${encodeURIComponent(s.company_logo)}`, sizes: `${size}x${size}`, type: 'image/png' }]
    : [{ src: '/icon-192.png', sizes: '192x192', type: 'image/png' }, { src: '/icon-512.png', sizes: '512x512', type: 'image/png' }, { src: '/icon-mask.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }];
  const page = (id, title, feature) => (isOn(feature) ? [{ name: title, url: `/#/${id}` }] : []);
  res.setHeader('Cache-Control', 'no-cache');
  res.type('application/manifest+json').send(JSON.stringify({
    name, short_name: name.slice(0, 12), id: '/', start_url: '/', scope: '/', display: 'standalone', background_color: '#f8fafc', theme_color: '#ffffff', icons,
    shortcuts: [...page('attendance', 'Attendance', 'attendance'), ...page('leaves', 'Leave', 'leave'), ...page('my-assets', 'My assets', 'assets')]
  }));
};
const uploadLogo = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => { fs.mkdirSync(LOGO_DIR, { recursive: true }); cb(null, LOGO_DIR); },
    filename: (_req, file, cb) => cb(null, `logo-${Date.now()}-${crypto.randomBytes(3).toString('hex')}${LOGO_TYPES[file.mimetype]}`)
  }),
  limits: { fileSize: 2 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => cb(LOGO_TYPES[file.mimetype] ? null : bad('Choose a PNG, JPEG or WebP picture'), !!LOGO_TYPES[file.mimetype])
});
const dropLogo = (name) => { if (name) fs.unlink(path.join(LOGO_DIR, path.basename(name)), () => {}); };

// ------------------------------------------------------------------ licence
// Available as soon as someone is signed in, so an administrator can activate a
// fresh or expired installation.
const preLicenseRouter = express.Router();
preLicenseRouter.post('/license/activate', writeLimiter, requirePerm('system.settings'), h(async (req, res) => {
  const key = String(req.body?.license_key || '').trim();
  const v = verifyLicense(key, settings.get().system_id);
  if (!v.valid) throw bad(`Verification failed: ${v.error}`);
  await settings.update({ license_key: key, license_expiry: v.payload.expiry });
  await audit(req, 'UPDATE', 'settings', 'license', `expiry ${v.payload.expiry}`);
  res.json({ success: true, settings: settings.adminView() });
}));

// ------------------------------------------------------------------ settings
const router = express.Router();
const admin = requirePerm('system.settings');

/** Everything the Settings screen needs to draw itself. */
router.get('/settings/form', admin, (_req, res) => res.json({
  groups: GROUPS,
  fields: Object.entries(FIELDS).filter(([, f]) => !f.hidden && !f.readOnly).map(([key, f]) => ({
    key, group: f.group, type: f.type, label: f.label, hint: f.hint, options: f.options, min: f.min, max: f.max, step: f.step,
    unit: f.unit, needs: f.needs, required: !!f.required, money: !!f.money, default: f.default
  }))
}));

router.post('/settings', writeLimiter, admin, h(async (req, res) => {
  const body = { ...(req.body || {}) };
  if (body.smtp_password === settings.REDACTED) delete body.smtp_password;      // the placeholder means "unchanged"
  const parsed = validate(body);
  if (!parsed.success) {
    const i = parsed.error.issues[0], key = String(i.path[0] || '');
    throw new HttpError(400, `${FIELDS[key]?.label || key || 'Settings'}: ${i.message}`, { field: key });
  }
  const now = settings.get(), patch = Object.fromEntries(Object.entries(parsed.data).filter(([k, v]) => String(v ?? '') !== String(now[k] ?? '')));
  if (patch.public_url) patch.public_url = patch.public_url.replace(/\/$/, '');
  const start = patch.working_hours_start ?? now.working_hours_start, end = patch.working_hours_end ?? now.working_hours_end;
  if (start === end) throw new HttpError(400, 'Work cannot start and end at the same time', { field: 'working_hours_end' });
  // Attendance is stamped by the server once someone has deliberately chosen the zone.
  if (body.timezone_confirmed === true || 'timezone' in patch) patch.timezone_confirmed = true;
  const changes = Object.fromEntries(Object.keys(patch).map(k => [k, FIELDS[k].type === 'secret' ? ['•••', '•••'] : [now[k] ?? null, patch[k]]]));
  await settings.update(patch);
  if (Object.keys(changes).length) await audit(req, 'UPDATE', 'settings', 'GLOBAL', { changes });
  res.json({ success: true, settings: settings.adminView() });
}));

router.post('/settings/logo', writeLimiter, admin, uploadLogo.single('file'), h(async (req, res) => {
  if (!req.file) throw bad('Choose a picture');
  if (!matches(req.file.mimetype, req.file.path)) { dropLogo(req.file.filename); throw bad('This file is not a real picture'); }
  const old = settings.get().company_logo;
  await settings.update({ company_logo: req.file.filename });
  dropLogo(old);
  await audit(req, 'UPDATE', 'settings', 'GLOBAL', 'logo');
  res.json({ success: true, settings: settings.adminView() });
}));
router.delete('/settings/logo', writeLimiter, admin, h(async (req, res) => {
  dropLogo(settings.get().company_logo);
  await settings.update({ company_logo: null });
  await audit(req, 'UPDATE', 'settings', 'GLOBAL', 'logo removed');
  res.json({ success: true, settings: settings.adminView() });
}));

router.post('/smtp/test', writeLimiter, admin, h(async (req, res) => {
  const to = String(req.body?.to || '').trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) throw bad('Enter a valid recipient address');
  try {
    await sendMail({
      to, subject: `${settings.get().software_name || 'XploCore'}: test e-mail`,
      text: 'E-mail is working.', html: '<p><b>E-mail is working.</b></p>'
    });
  } catch (e) { throw bad(`The mail server refused the test: ${e.message}`); }
  res.json({ success: true });
}));

router.get('/system-info', requirePerm(['system.settings', 'system.audit']), h(async (req, res) => res.json(await health(req))));

module.exports = { router, preLicenseRouter, getSettings, getLogo, getManifest, LOGO_DIR };
