'use strict';
const { forbidden } = require('../http');

const ALL_PERMISSIONS = [
  'hr.view', 'hr.employees.manage', 'hr.attendance', 'hr.attendance.manage', 'hr.leaves',
  'hr.leaves.approve', 'hr.salaries', 'hr.announce', 'hr.users', 'hr.departments',
  'inv.view', 'inv.manage', 'inv.move', 'inv.maintenance', 'inv.procure', 'inv.budget',
  'sys.suppliers', 'sys.licenses', 'system.settings'
];
const SCOPES = ['ALL', 'DEPARTMENT', 'TEAM', 'SELF'];

/**
 * Who may read / write each generic table.
 *   null      -> any signed-in member
 *   'perm'    -> needs that permission
 *   [a, b]    -> needs any one of them
 *   false     -> never through the generic endpoints (dedicated routes only)
 * `scoped` marks HR tables whose rows are filtered by the role's data scope.
 */
const MODULES = {
  departments:   { read: null, write: 'hr.departments' },
  employees:     { read: ['hr.view', 'hr.salaries', 'inv.manage'], write: 'hr.employees.manage', scoped: 'employee' },
  users:         { read: 'hr.users', write: false },
  roles:         { read: null, write: 'system.settings' },
  attendance:    { read: 'hr.attendance', write: 'hr.attendance.manage', scoped: 'person' },
  leave_requests: { read: 'hr.leaves', write: false, scoped: 'person' },
  items:         { read: ['inv.view', 'inv.procure', 'inv.maintenance', 'inv.move'], write: ['inv.manage', 'inv.procure'] },
  budgets:       { read: ['inv.budget', 'inv.procure'], write: 'inv.budget' },
  gate_passes:   { read: ['inv.view', 'inv.move'], write: 'inv.move' },
  movements:     { read: ['inv.view', 'inv.move'], write: false },
  suppliers:     { read: ['sys.suppliers', 'inv.procure', 'inv.view', 'sys.licenses'], write: 'sys.suppliers' },
  maintenance_logs: { read: ['inv.maintenance', 'inv.view'], write: 'inv.maintenance' },
  licenses:      { read: 'sys.licenses', write: 'sys.licenses' },
  salary_history: { read: 'hr.salaries', write: false, scoped: 'salary' },
  attendance_delete_requests: { read: 'hr.attendance', write: false, scoped: 'request' },
  holidays:      { read: null, write: 'hr.attendance.manage' },
  shifts:        { read: null, write: 'hr.attendance.manage' },
  lookup_options: { read: null, write: 'system.settings' },
  announcements: { read: null, write: 'hr.announce' }
};

// Tables whose id is a meaningful key chosen by the admin (create-or-update allowed).
const NATURAL_KEY_TABLES = new Set(['roles', 'holidays', 'shifts', 'lookup_options']);

const can = (user, perm) => {
  if (!user) return false;
  if (user.isAdmin || perm === null || perm === undefined) return true;
  if (perm === false) return false;
  if (Array.isArray(perm)) return perm.some(p => user.perms.has(p));
  return user.perms.has(perm);
};

const requirePerm = (perm) => (req, _res, next) => (can(req.user, perm) ? next() : next(forbidden()));
const assertPerm = (req, perm, msg) => { if (!can(req.user, perm)) throw forbidden(msg); };

module.exports = { ALL_PERMISSIONS, SCOPES, MODULES, NATURAL_KEY_TABLES, can, requirePerm, assertPerm };
