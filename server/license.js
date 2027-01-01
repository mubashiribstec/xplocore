'use strict';
/**
 * Licence keys.
 *
 * Signed keys, `XPC1.<payload>.<signature>`: only the owner of the software can make
 * them, with a private key that never leaves the owner (tools/licence-maker.html). The
 * program holds the public key in owner-key.txt. That is enough to check a licence key,
 * but not to make one.
 *
 * Own keys, `<payload>.<hmac>`: as long as owner-key.txt names no key, an installation
 * activates itself (cli.js licence --create), with its LICENSE_SECRET. Once there is an
 * owner key they end on the day given there, and no new ones are accepted.
 *
 * Trial: where the owner makes the keys, a new installation works without one for a while.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const config = require('./config');

const FORMAT = 'XPC1', TRIAL_DAYS = 30;

/** owner-key.txt -> { keys, oldUntil }. A line that cannot be read stops the start: better the previous version than a wrong key. */
const readOwner = (text) => {
  const keys = [];
  let oldUntil = null;
  for (const line of text.replace(/^\uFEFF/, '').split(/\r?\n/).map(l => l.trim())) {
    if (!line || line.startsWith('#')) continue;
    const [, name, value] = line.match(/^(\S+)\s+(\S+)$/) || [];
    if (name === 'key' && /^[\w-]{43}$/.test(value)) keys.push(crypto.createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: value }, format: 'jwk' }));
    else if (name === 'old-keys-until' && /^\d{4}-\d\d-\d\d$/.test(value)) oldUntil = value;
    else throw new Error(`server/owner-key.txt: this line cannot be read: ${line}`);
  }
  return { keys, oldUntil };
};
const owner = readOwner(fs.readFileSync(path.join(__dirname, 'owner-key.txt'), 'utf8'));
const selfActivation = () => !owner.keys.length;

const hmac = (payload) => crypto.createHmac('sha256', config.LICENSE_SECRET).update(payload).digest('hex');
const safeEqual = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

/** What a genuine key says, or null. Asked on every request, so the last answer is kept. */
let last = {};
const read = (key) => {
  if (last.key === key && last.keys === owner.keys) return last.payload;
  let payload = null;
  try {
    const parts = key.split('.');
    if (parts[0] === FORMAT) {
      const signed = Buffer.from(`${FORMAT}.${parts[1]}`), signature = Buffer.from(parts[2], 'base64url');
      if (parts.length === 3 && owner.keys.some(k => crypto.verify(null, signed, k, signature))) payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString());
    } else {
      const text = Buffer.from(parts[0], 'base64').toString();
      if (safeEqual(parts[1], hmac(text))) payload = JSON.parse(text);
    }
  } catch (_) { /* not a key */ }
  last = { key, keys: owner.keys, payload };
  return payload;
};

/** The day counts as over when it is over everywhere on earth, so nobody is locked out too early. */
const isOver = (day) => !(Date.parse(`${day}T23:59:59-12:00`) >= Date.now());
const long = (day) => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { dateStyle: 'long', timeZone: 'UTC' });
const same = (a, b) => String(a || '').trim().toUpperCase() === String(b || '').trim().toUpperCase();

/**
 * -> { valid, payload: { sid, expiry, name? }, error, old }
 * `stored`: the key this installation already has. Only then can a key from before the
 * owner key still count for a while (`old`); its expiry is then the end of that time.
 */
const verifyLicense = (licenseKey, systemId, { stored = false } = {}) => {
  const no = (error, payload) => ({ valid: false, error, payload });
  const key = String(licenseKey || '').replace(/\s+/g, '');              // line breaks from an e-mail do not matter
  if (!key.includes('.')) return no('This is not a complete licence key. Copy it again, from the first to the last character.');
  let payload = read(key);
  if (!payload) return no('This key is not genuine, or a part of it is missing or changed. Copy it again, or ask your vendor for a new one.');
  if (!same(payload.sid, systemId)) return no(`This key belongs to another installation. Ask your vendor for a key for the System ID ${systemId}.`);
  const old = !selfActivation() && !key.startsWith(`${FORMAT}.`);
  if (old) {
    if (!stored || !owner.oldUntil || isOver(owner.oldUntil)) return no(`A key made by the installation itself does not count any more. Ask your vendor for a key for the System ID ${systemId}.`);
    if (!(payload.expiry < owner.oldUntil)) payload = { ...payload, expiry: owner.oldUntil };
  }
  if (isOver(payload.expiry)) return no(`The licence ended on ${long(payload.expiry)}. Ask your vendor for a new key.`, payload);
  return { valid: true, payload, old };
};

/** The same answer for an installation that has no key. `from`: the day it was set up. */
const trial = (from, systemId) => {
  if (selfActivation() || !from) return { valid: false, error: null };
  const expiry = new Date(Date.parse(`${from}T00:00:00Z`) + TRIAL_DAYS * 86400000).toISOString().slice(0, 10), payload = { expiry };
  return isOver(expiry) ? { valid: false, error: `The trial ended on ${long(expiry)}. Ask your vendor for a key for the System ID ${systemId}.`, payload } : { valid: true, trial: true, payload };
};

/** A key an installation makes for itself. */
const createOwnKey = (systemId, expiry) => {
  const text = JSON.stringify({ expiry, sid: systemId });
  return `${Buffer.from(text).toString('base64')}.${hmac(text)}`;
};

module.exports = { FORMAT, owner, readOwner, selfActivation, verifyLicense, trial, createOwnKey };
