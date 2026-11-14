'use strict';
const crypto = require('crypto');
const config = require('./config');

const sign = (payload) => crypto.createHmac('sha256', config.LICENSE_SECRET).update(payload).digest('hex');

const safeEqual = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

/** Licence keys are `<base64 json>.<hmac>`; the payload carries expiry + system id. */
const verifyLicense = (licenseKey, currentSystemId) => {
  if (!licenseKey || !String(licenseKey).includes('.')) return { valid: false, error: 'Malformed Key' };
  const [payloadBase64, signature] = String(licenseKey).trim().split('.');
  try {
    const payloadJson = Buffer.from(payloadBase64, 'base64').toString();
    const payload = JSON.parse(payloadJson);
    if (!safeEqual(signature, sign(payloadJson))) return { valid: false, error: 'Tamper Detected' };
    // Valid through the end of the expiry day.
    if (new Date(`${payload.expiry}T23:59:59Z`) < new Date()) return { valid: false, error: 'License Expired', payload };
    if (payload.sid !== currentSystemId) return { valid: false, error: 'System ID Mismatch' };
    return { valid: true, payload };
  } catch (_) { return { valid: false, error: 'Invalid Payload' }; }
};

const generateLicense = (systemId, expiry) => {
  const payloadJson = JSON.stringify({ expiry, sid: systemId });
  return `${Buffer.from(payloadJson).toString('base64')}.${sign(payloadJson)}`;
};

module.exports = { verifyLicense, generateLicense };
