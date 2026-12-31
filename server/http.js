'use strict';
const crypto = require('crypto');
const { rateLimit, ipKeyGenerator } = require('express-rate-limit');
const config = require('./config');

/** An error with an HTTP status that is safe to show to the client. */
class HttpError extends Error {
  constructor(status, message, extra) {
    super(message);
    this.status = status;
    this.expose = true;
    if (extra) this.extra = extra;
  }
}
const bad = (msg, extra) => new HttpError(400, msg, extra);
const forbidden = (msg = 'You do not have permission to do this') => new HttpError(403, msg);
const notFound = (msg = 'Not found') => new HttpError(404, msg);
const conflict = (msg) => new HttpError(409, msg);

/** Express 5 forwards rejected promises itself; this wrapper just keeps handlers tidy. */
const h = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

const requestId = (req, res, next) => {
  req.id = crypto.randomBytes(6).toString('hex');
  res.setHeader('X-Request-Id', req.id);
  next();
};

/** Nobody may keep the server busy by sending a request forever. Only a backup may take long to arrive (takeTime). */
const UPLOAD_MS = 5 * 60 * 1000;
const limitUpload = (req, res, next) => {
  if (Number(req.headers['content-length']) > 0 || req.headers['transfer-encoding']) {
    req.uploadLimit = setTimeout(() => { if (!req.complete) req.destroy(); }, UPLOAD_MS).unref();
    res.once('close', () => clearTimeout(req.uploadLimit));
  }
  next();
};
const takeTime = (req, _res, next) => { clearTimeout(req.uploadLimit); next(); };

// MariaDB error codes that mean "the client sent something invalid".
const DB_CLIENT_ERRORS = {
  1062: [409, 'A record with the same unique value already exists'],
  1406: [400, 'A value is too long for its field'],
  1264: [400, 'A number is out of range for its field'],
  1292: [400, 'A date or number has an invalid format'],
  1366: [400, 'A value has an invalid format'],
  1048: [400, 'A required field is missing']
};

const errorHandler = (err, req, res, _next) => {
  if (err && err.type === 'entity.too.large') return res.status(413).json({ error: 'Request is too large' });
  if (err && err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON body' });
  if (err && err.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'File is too large' });
  // A file that is not there, for example asked for by a page that was open during an update.
  if (err && err.statusCode === 404) return res.status(404).json({ error: 'Not found' });
  if (err && err.expose && err.status) {
    return res.status(err.status).json({ error: err.message, ...(err.extra || {}) });
  }
  // An upload that broke off, or an address with characters that make no sense.
  if (err && (err.name === 'MulterError' || /^(Unexpected end of form|Malformed part header|Multipart: )/.test(err.message))) return res.status(400).json({ error: 'The file did not arrive completely. Please try again.' });
  if (err && err.status >= 400 && err.status < 500) return res.status(err.status).json({ error: 'This request is not valid' });
  const mapped = err && DB_CLIENT_ERRORS[err.errno];
  if (mapped) return res.status(mapped[0]).json({ error: mapped[1] });
  // Unknown failure: log the detail, never send SQL / stack traces to the client.
  if (!config.IS_TEST) console.error(`[ERROR] ${req.id || '-'} ${req.method} ${req.originalUrl}:`, err && (err.stack || err.message || err));
  res.status(500).json({ error: 'Internal server error', request_id: req.id });
};

const limiter = (opts) => rateLimit({
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skip: () => config.IS_TEST,
  ...opts
});

// Only failed sign-ins count towards these two limits.
const loginLimiter = limiter({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  // Per IP + username so one person's typos don't lock out a whole office behind NAT.
  keyGenerator: (req) => `${ipKeyGenerator(req.ip)}|${String(req.body?.username || '').toLowerCase().slice(0, 60)}`,
  message: { error: 'Too many login attempts. Please try again in 15 minutes.' }
});
// Stops one address from trying a list of usernames.
const loginIpLimiter = limiter({
  windowMs: 15 * 60 * 1000,
  limit: 60,
  skipSuccessfulRequests: true,
  message: { error: 'Too many failed logins from this network. Please try again in 15 minutes.' }
});
const forgotLimiter = limiter({
  windowMs: 60 * 60 * 1000,
  limit: 10,
  message: { error: 'Too many password reset attempts. Try again in an hour.' }
});
const writeLimiter = limiter({
  windowMs: 60 * 1000,
  limit: 240,
  keyGenerator: (req) => (req.user ? `u:${req.user.id}` : ipKeyGenerator(req.ip)),
  message: { error: 'Too many requests. Please slow down and try again shortly.' }
});

const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, c => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));

module.exports = {
  HttpError, bad, forbidden, notFound, conflict, h, requestId, limitUpload, takeTime, errorHandler,
  loginLimiter, loginIpLimiter, forgotLimiter, writeLimiter, escapeHtml
};
