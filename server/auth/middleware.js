'use strict';
const { query } = require('../db');
const sessions = require('./sessions');
const { HttpError } = require('../http');
const settings = require('../settings');
const { ALL_PERMISSIONS, expand } = require('../authz/permissions');
const { switchedOff } = require('../authz/features');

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
    `SELECT u.id, u.username, u.role, u.is_active, u.full_name, u.department, u.force_password_change, u.permission_overrides, u.scope_departments,
            u.totp_enabled, u.remote_checkin, TIMESTAMPDIFF(DAY, u.password_changed_at, UTC_TIMESTAMP()) AS password_age,
            (SELECT e.id FROM employees e WHERE e.user_id = u.id LIMIT 1) AS employee_id
       FROM users u WHERE u.id = ?`, [id]
  );
  if (!rows.length) return null;
  userCache.set(id, { row: rows[0], expires: Date.now() + TTL_MS });
  return rows[0];
};

const listOf = (csv) => String(csv || '').split(',').map(s => s.trim()).filter(Boolean);
/** A JSON list, as saved by the account form. */
const jsonList = (text) => { try { const v = JSON.parse(text || '[]'); return Array.isArray(v) ? v.map(String) : []; } catch (_) { return []; } };
const fetchRole = async (roleId) => {
  const hit = roleCache.get(roleId);
  if (hit && hit.expires > Date.now()) return hit.role;
  const r = (await query('SELECT id, label, color, permissions, scope, asset_scope, delegable FROM roles WHERE id = ?', [roleId]))[0];
  const role = {
    id: roleId, label: r?.label || roleId, color: r?.color || 'slate',
    perms: roleId === 'ADMIN' ? new Set(ALL_PERMISSIONS) : expand(listOf(r?.permissions).filter(k => ALL_PERMISSIONS.includes(k))),
    scope: roleId === 'ADMIN' ? 'ALL' : (r?.scope || 'SELF'), assetScope: roleId === 'ADMIN' ? 'ALL' : (r?.asset_scope || 'ALL'), delegable: !!r?.delegable
  };
  roleCache.set(roleId, { role, expires: Date.now() + TTL_MS });
  return role;
};

/** Exceptions for one person: { add: [], remove: [] }. */
const overridesOf = (row) => {
  try { const o = JSON.parse(row?.permission_overrides || '{}') || {}; return { add: [].concat(o.add || []), remove: [].concat(o.remove || []) }; }
  catch (_) { return { add: [], remove: [] }; }
};
/** What a person may do: the role, plus or minus their own exceptions. */
const effectivePerms = (role, row) => {
  if (role.id === 'ADMIN') return new Set(ALL_PERMISSIONS);
  const { add, remove } = overridesOf(row);
  if (!add.length && !remove.length) return role.perms;
  const all = expand([...role.perms, ...add.filter(k => ALL_PERMISSIONS.includes(k))]);
  // Taking a permission away also takes away what cannot work without it.
  for (const k of Array.from(all)) if (remove.some(r => expand([k]).has(r))) all.delete(k);
  return all;
};
const departmentsOf = (row) => Array.from(new Set([row.department, ...jsonList(row.scope_departments)].filter(Boolean)));

/** Everything the access rules need to know about an account. */
const describeUser = async (live) => {
  const role = await fetchRole(live.role), s = settings.get(), isAdmin = live.role === 'ADMIN';
  const off = switchedOff(), perms = new Set([...effectivePerms(role, live)].filter(k => !off.has(k)));
  const expired = Number(s.password_expiry_days) > 0 && Number(live.password_age || 0) >= Number(s.password_expiry_days);
  const needsTwoFactor = s.two_factor === 'ALL' || (s.two_factor === 'ADMINS' && isAdmin) || (s.two_factor === 'MANAGERS' && role.scope !== 'SELF');
  return {
    id: live.id, username: live.username, role: live.role, full_name: live.full_name, department: live.department || null, departments: departmentsOf(live),
    employee_id: live.employee_id || null, isAdmin, perms, scope: role.scope, assetScope: role.assetScope, roleLabel: role.label, roleColor: role.color,
    remoteCheckin: !!live.remote_checkin, mustChangePassword: !!live.force_password_change || expired, passwordExpired: expired && !live.force_password_change,
    twoFactor: !!live.totp_enabled, mustSetUpTwoFactor: needsTwoFactor && !live.totp_enabled
  };
};

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);
const resolveUser = async (req) => {
  const { token, viaCookie } = sessions.tokenOf(req);
  if (!token) return { error: 'Authentication required' };
  // The browser adds the cookie to every request, so a change must also carry a
  // header that another website cannot set.
  if (viaCookie && !SAFE.has(req.method) && req.headers['x-requested-with'] !== 'XploCore') return { error: 'Request refused', status: 403 };
  const session = await sessions.find(token, { background: req.headers['x-background'] === '1' });
  if (!session) return { error: 'Your session has ended. Please sign in again.' };
  // Check the live row, so a disabled or deleted account is cut off immediately.
  const live = await fetchAuthUser(session.user_id);
  if (!live) return { error: 'Account no longer exists' };
  if (!live.is_active) return { error: 'Account disabled' };
  return { user: { ...await describeUser(live), sessionId: session.id } };
};

const authenticate = async (req, _res, next) => {
  const r = await resolveUser(req);
  if (r.error) return next(new HttpError(r.status || 401, r.error));
  req.user = r.user;
  next();
};

/** Attach req.user when a valid session is present, but never reject. */
const optionalAuth = async (req, _res, next) => {
  const r = await resolveUser(req).catch(() => ({}));
  if (r.user) req.user = r.user;
  next();
};

/** Accounts that must choose a password or set up the second step can do nothing else first. */
const requireSafeAccount = (req, _res, next) => {
  if (req.user?.mustChangePassword) return next(new HttpError(403, 'You must change your password before continuing', { code: 'PASSWORD_CHANGE_REQUIRED' }));
  if (req.user?.mustSetUpTwoFactor) return next(new HttpError(403, 'You must set up two-step sign-in before continuing', { code: 'TWO_FACTOR_SETUP_REQUIRED' }));
  next();
};

const licenseGuard = async (_req, _res, next) => {
  if (!settings.isLoaded()) return next(new HttpError(503, 'System initializing'));
  if (!(await settings.licensed())) return next(new HttpError(403, 'License Required', { code: 'LICENSE_REQUIRED' }));
  next();
};

module.exports = {
  authenticate, optionalAuth, requireSafeAccount, licenseGuard, describeUser, overridesOf, effectivePerms, departmentsOf, jsonList,
  bumpUserCache, bumpRoleCache, fetchAuthUser, fetchRole
};
