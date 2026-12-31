'use strict';
const crypto = require('crypto');
const { query } = require('../db');
const config = require('../config');
const settings = require('../settings');

/**
 * One row per signed-in device. The browser holds a random token (in a cookie
 * scripts cannot read); the database only knows its keyed hash. Ending a row
 * signs that device out at once.
 */
const COOKIE = 'xplocore_session';
const CACHE_MS = 30 * 1000;
const cache = new Map();                 // id -> { row, until }
const forget = (id) => { if (id) cache.delete(id); else cache.clear(); };

const hash = (token) => crypto.createHmac('sha256', config.JWT_SECRET).update(String(token)).digest('hex');
const minutesFor = (remember) => {
  const s = settings.get();
  return remember && Number(s.remember_days) > 0 ? Number(s.remember_days) * 1440 : Math.max(5, Number(s.idle_minutes) || 720);
};

const create = async (req, userId, remember = false) => {
  const token = crypto.randomBytes(32).toString('base64url');
  const keep = !!remember && Number(settings.get().remember_days) > 0;
  await query(
    `INSERT INTO sessions (id, user_id, created_at, last_seen_at, expires_at, ip, user_agent, remember)
     VALUES (?, ?, UTC_TIMESTAMP(), UTC_TIMESTAMP(), DATE_ADD(UTC_TIMESTAMP(), INTERVAL ? MINUTE), ?, ?, ?)`,
    [hash(token), userId, minutesFor(keep), String(req.ip || '').slice(0, 64), String(req.headers['user-agent'] || '').slice(0, 255), keep ? 1 : 0]
  );
  return { token, remember: keep };
};

const cookieOptions = (req) => ({ httpOnly: true, sameSite: 'strict', secure: req.secure, path: '/api' });
const setCookie = (req, res, { token, remember }) =>
  res.cookie(COOKIE, token, { ...cookieOptions(req), ...(remember ? { maxAge: minutesFor(true) * 60 * 1000 } : {}) });
const clearCookie = (req, res) => res.clearCookie(COOKIE, cookieOptions(req));

/** Where the token came from matters: a cookie is sent by the browser itself, a header never is. */
const tokenOf = (req) => {
  const header = String(req.headers.authorization || '');
  if (header.startsWith('Bearer ')) return { token: header.slice(7).trim(), viaCookie: false };
  const hit = String(req.headers.cookie || '').split(';').map(p => p.trim()).find(p => p.startsWith(`${COOKIE}=`));
  return { token: hit ? hit.slice(COOKIE.length + 1) : '', viaCookie: !!hit };              // the token has no characters that would need decoding
};

/** The live session of a token, or null. Real use extends it; background polling does not. */
const find = async (token, { background = false } = {}) => {
  if (!token) return null;
  const id = hash(token);
  let hit = cache.get(id);
  if (!hit || hit.until < Date.now()) {
    const row = (await query('SELECT id, user_id, remember, TIMESTAMPDIFF(SECOND, last_seen_at, UTC_TIMESTAMP()) AS idle FROM sessions WHERE id = ? AND expires_at > UTC_TIMESTAMP()', [id]))[0];
    if (!row) { cache.delete(id); return null; }
    hit = { row, until: Date.now() + CACHE_MS, seen: Date.now() - Number(row.idle) * 1000 };
    cache.set(id, hit);
  }
  if (!background && Date.now() - hit.seen > 60 * 1000) {
    hit.seen = Date.now();
    await query('UPDATE sessions SET last_seen_at = UTC_TIMESTAMP(), expires_at = DATE_ADD(UTC_TIMESTAMP(), INTERVAL ? MINUTE) WHERE id = ?', [minutesFor(!!hit.row.remember), id]);
  }
  return hit.row;
};

const end = async (id, userId) => { await query('DELETE FROM sessions WHERE id = ? AND user_id = ?', [id, userId]); forget(id); };
/** Sign a person out on every device, except perhaps the one they are using. */
const endAll = async (conn, userId, exceptId = '') => {
  await conn.query('DELETE FROM sessions WHERE user_id = ? AND id <> ?', [userId, exceptId || '']);
  forget();
  conn.afterCommit?.push(() => forget());        // another request may have cached it before the commit
};
const listFor = (userId) => query(
  'SELECT id, created_at, last_seen_at, ip, user_agent, remember FROM sessions WHERE user_id = ? AND expires_at > UTC_TIMESTAMP() ORDER BY last_seen_at DESC', [userId]
);

module.exports = { create, setCookie, clearCookie, tokenOf, find, end, endAll, listFor, forget };
