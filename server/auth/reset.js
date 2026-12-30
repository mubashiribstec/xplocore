'use strict';
const crypto = require('crypto');

// Password-reset links: the user gets the raw token, the database only its hash.
const hashResetToken = (raw) => crypto.createHash('sha256').update(String(raw)).digest('hex');
const newResetToken = () => {
  const raw = crypto.randomBytes(32).toString('hex');
  return { raw, hash: hashResetToken(raw) };
};

module.exports = { newResetToken, hashResetToken };
