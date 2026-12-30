'use strict';
const crypto = require('crypto');
const config = require('./config');

/**
 * Secrets kept in the database (mail password, two-step codes) are encrypted, so
 * a copied database or backup file does not reveal them. The key comes from
 * LICENSE_SECRET: the one secret that stays the same for the life of an
 * installation (changing it would also invalidate the licence).
 */
const KEY = Buffer.from(crypto.hkdfSync('sha256', config.LICENSE_SECRET, 'xplocore', 'secrets-at-rest', 32));
const PREFIX = 'enc:v1:';

const seal = (plain) => {
  if (plain === null || plain === undefined || plain === '') return null;
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', KEY, iv);
  const data = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
  return PREFIX + Buffer.concat([iv, c.getAuthTag(), data]).toString('base64');
};

/** The plain text; values from before encryption pass through; null when the key does not fit. */
const unseal = (stored) => {
  if (!stored || !String(stored).startsWith(PREFIX)) return stored || null;
  try {
    const raw = Buffer.from(String(stored).slice(PREFIX.length), 'base64');
    const d = crypto.createDecipheriv('aes-256-gcm', KEY, raw.subarray(0, 12));
    d.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8');
  } catch (_) { return null; }
};
const isSealed = (v) => String(v || '').startsWith(PREFIX);

module.exports = { seal, unseal, isSealed };
