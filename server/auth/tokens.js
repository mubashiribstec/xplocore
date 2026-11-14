'use strict';
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const config = require('../config');

const TOKEN_TTL = '12h';

const signToken = (u) => jwt.sign(
  { id: u.id, username: u.username, role: u.role, tv: u.token_version ?? u.tv ?? 1 },
  config.JWT_SECRET,
  { expiresIn: TOKEN_TTL, algorithm: 'HS256' }
);
const verifyToken = (token) => jwt.verify(token, config.JWT_SECRET, { algorithms: ['HS256'] });

// Password-reset tokens: the user gets the raw token, the database only its hash.
const newResetToken = () => {
  const raw = crypto.randomBytes(32).toString('hex');
  return { raw, hash: hashResetToken(raw) };
};
const hashResetToken = (raw) => crypto.createHash('sha256').update(String(raw)).digest('hex');

module.exports = { signToken, verifyToken, newResetToken, hashResetToken };
