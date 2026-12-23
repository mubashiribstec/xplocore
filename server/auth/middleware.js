'use strict';
const { query } = require('../db');
const { verifyToken } = require('./tokens');
const { HttpError } = require('../http');
const settings = require('../settings');

// Short-lived caches so each request doesn't hit the users / roles tables.
const TTL_MS = 30 * 1000;
const userCache = new Map();   // id -> { row, expires }
const roleCache = new Map();   // id -> { role, expires }
const bumpUserCache = (id) => { if (id) userCache.delete(id); else userCache.clear(); };
const bumpRoleCache = () => roleCache.clear();

const fetchAuthUser = async (id) => {
  const hit = userCache.get(id);
  if (hit && hit.expires > Date.now()) return hit.row;
  const rows = await query(
    `SELECT u.id, u.username, u.role, u.is_active, u.token_version, u.full_name, u.department,
            u.force_password_change, (SELECT e.id FROM employees e WHERE e.user_id = u.id LIMIT 1) AS employee_id
       FROM users u WHERE u.id = ?`, [id]
  );
  if (!rows.length) return null;
  userCache.set(id, { row: rows[0], expires: Date.now() + TTL_MS });
  return rows[0];
};

const fetchRole = async (roleId) => {
  const hit = roleCache.get(roleId);
  if (hit && hit.expires > Date.now()) return hit.role;
  const rows = await query('SELECT id, label, color, permissions, scope, delegable FROM roles WHERE id = ?', [roleId]);
  const r = rows[0];
  const role = {
    id: roleId,
    label: r?.label || roleId,
    color: r?.color || 'slate',
    perms: new Set(String(r?.permissions || '').split(',').map(s => s.trim()).filter(Boolean)),
    scope: r?.scope || 'SELF',
    delegable: !!r?.delegable
  };
  roleCache.set(roleId, { role, expires: Date.now() + TTL_MS });
  return role;
};

const resolveUser = async (req) => {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!token) return { error: 'Authentication required' };
  let claims;
  try { claims = verifyToken(token); } catch (_) { return { error: 'Session expired. Please log in again.' }; }
  // Check the live row so a disabled / deleted / logged-out account is cut off
  // immediately instead of when its token eventually expires.
  const live = await fetchAuthUser(claims.id);
  if (!live) return { error: 'Account no longer exists' };
  if (!live.is_active) return { error: 'Account disabled' };
  if (claims.tv !== live.token_version) return { error: 'Session revoked. Please log in again.' };
  const role = await fetchRole(live.role);
  const isAdmin = live.role === 'ADMIN';
  return {
    user: {
      id: live.id, username: live.username, role: live.role, tv: live.token_version,
      full_name: live.full_name, department: live.department || null, employee_id: live.employee_id || null,
      mustChangePassword: !!live.force_password_change,
      isAdmin, perms: role.perms, scope: isAdmin ? 'ALL' : role.scope, roleLabel: role.label, roleColor: role.color
    }
  };
};

const authenticate = async (req, _res, next) => {
  const r = await resolveUser(req);
  if (r.error) return next(new HttpError(401, r.error));
  req.user = r.user;
  next();
};

/** Attach req.user when a valid token is present, but never reject. */
const optionalAuth = async (req, _res, next) => {
  if (req.headers.authorization) {
    const r = await resolveUser(req).catch(() => ({}));
    if (r.user) req.user = r.user;
  }
  next();
};

/** Accounts flagged for a forced password change can do nothing else first. */
const requirePasswordChanged = (req, _res, next) =>
  (req.user?.mustChangePassword
    ? next(new HttpError(403, 'You must change your password before continuing', { code: 'PASSWORD_CHANGE_REQUIRED' }))
    : next());

const licenseGuard = (_req, _res, next) => {
  if (!settings.isLoaded()) return next(new HttpError(503, 'System initializing'));
  if (!settings.licenseState().valid) return next(new HttpError(403, 'License Required', { code: 'LICENSE_REQUIRED' }));
  next();
};

module.exports = {
  authenticate, optionalAuth, requirePasswordChanged, licenseGuard,
  bumpUserCache, bumpRoleCache, fetchAuthUser, fetchRole
};
