'use strict';
const crypto = require('crypto');

/** Time-based one-time codes (RFC 6238), as every authenticator app creates them. */
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const STEP = 30;

const toBase32 = (buf) => {
  let bits = 0, value = 0, out = '';
  for (const byte of buf) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { out += ALPHABET[(value >>> (bits - 5)) & 31]; bits -= 5; }
    value &= (1 << bits) - 1;
  }
  return bits ? out + ALPHABET[(value << (5 - bits)) & 31] : out;
};
const fromBase32 = (s) => {
  let bits = 0, value = 0;
  const out = [];
  for (const ch of String(s).toUpperCase().replace(/[^A-Z2-7]/g, '')) {
    value = (value << 5) | ALPHABET.indexOf(ch); bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
    value &= (1 << bits) - 1;
  }
  return Buffer.from(out);
};

const codeAt = (secret, step) => {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(step));
  const mac = crypto.createHmac('sha1', fromBase32(secret)).update(msg).digest();
  const at = mac[19] & 15;
  return String((mac.readUInt32BE(at) & 0x7fffffff) % 1000000).padStart(6, '0');
};
const currentStep = (now = Date.now()) => Math.floor(now / 1000 / STEP);

/** The step the code belongs to, or null. One step of clock difference is fine; a used code is not. */
const verifyCode = (secret, code, lastStep = 0, now = Date.now()) => {
  const typed = String(code || '').replace(/\s/g, '');
  if (!secret || !/^\d{6}$/.test(typed)) return null;
  for (const step of [currentStep(now), currentStep(now) - 1, currentStep(now) + 1]) {
    if (step > Number(lastStep || 0) && crypto.timingSafeEqual(Buffer.from(codeAt(secret, step)), Buffer.from(typed))) return step;
  }
  return null;
};

const newSecret = () => toBase32(crypto.randomBytes(20));
const otpUri = (secret, account, issuer) =>
  `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(account)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&digits=6&period=${STEP}`;

// Recovery codes: shown once, stored only as hashes, each works once.
const normalCode = (c) => String(c || '').toUpperCase().replace(/[^A-Z2-7]/g, '');
const hashRecovery = (c) => crypto.createHash('sha256').update(`recovery:${normalCode(c)}`).digest('hex');
const newRecoveryCodes = () => Array.from({ length: 10 }, () => toBase32(crypto.randomBytes(10)).slice(0, 10).replace(/(.{5})/, '$1-'));

module.exports = { newSecret, otpUri, verifyCode, codeAt, currentStep, newRecoveryCodes, hashRecovery, normalCode };
