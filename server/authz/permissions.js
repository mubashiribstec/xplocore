'use strict';
const { forbidden } = require('../http');

/**
 * Every permission there is, grouped and worded as the role editor shows it.
 * This is the only definition: the server checks against it and the screens
 * read it from GET /permissions.
 */
const CATALOG = [
  { group: 'Staff', items: [
    ['hr.view', 'Staff directory', 'Open the staff directory and org chart'],
    ['hr.employees.manage', 'Add and edit staff', 'Create and change staff records'],
    ['hr.employees.delete', 'Delete staff records', 'Remove records created by mistake'],
    ['hr.private', 'Private details', 'See national ID, address, bank account, date of birth and private fields'],
    ['hr.documents', 'Staff documents', 'See, upload and delete contracts, ID copies and other files'],
    ['hr.letters', 'Letters', 'Print salary certificates, experience letters and similar'],
    ['hr.departments', 'Departments', 'Add, rename and delete departments'],
    ['hr.announce', 'Announcements', 'Post and edit announcements'],
    ['hr.users', 'Accounts', 'Create logins, reset passwords and assign roles']
  ] },
  { group: 'Time and leave', items: [
    ['hr.attendance', 'Attendance', 'Open attendance and check in / out'],
    ['hr.attendance.manage', 'Record attendance', 'Record or correct attendance of others, decide corrections'],
    ['hr.calendar', 'Holidays and shifts', 'Maintain the holiday calendar and working shifts'],
    ['hr.leaves', 'Leave', 'Open leave and request time off'],
    ['hr.leaves.approve', 'Approve leave', 'Approve, reject and cancel leave of others'],
    ['hr.leaves.balance', 'Leave allowances', 'Set how many days a person has']
  ] },
  { group: 'Payroll', items: [
    ['hr.salaries.view', 'See salaries', 'See salaries, payroll and payslips of others'],
    ['hr.salaries', 'Run payroll', 'Record payslips and undo them'],
    ['hr.salaries.edit', 'Change salaries', 'Change salaries, allowances and yearly increments'],
    ['hr.loans', 'Advances and loans', 'Decide requests, record advances, loans and repayments']
  ] },
  { group: 'Assets', items: [
    ['inv.view', 'Asset register', 'Open the asset overview, register and kits'],
    ['inv.costs', 'Costs and values', 'See prices, costs and book values'],
    ['inv.manage', 'Add and edit assets', 'Create and change assets and kits'],
    ['inv.move', 'Assign and return', 'Assign, take back, gate passes and movements'],
    ['inv.dispose', 'Sell, scrap, write off', 'Take assets out of the register for good'],
    ['inv.delete', 'Delete assets', 'Remove assets created by mistake'],
    ['inv.maintenance', 'Maintenance', 'Record and close repairs'],
    ['inv.requests', 'Staff requests', 'Handle requests for equipment and problem reports'],
    ['inv.stockcheck', 'Stock checks', 'Count and verify what is really there'],
    ['inv.procure', 'Purchases', 'Record orders, receive goods and see what to reorder'],
    ['inv.budget', 'Budgets', 'Maintain purchase budgets'],
    ['sys.suppliers', 'Suppliers', 'Maintain suppliers'],
    ['sys.licenses', 'Software licences', 'Maintain software licences and keys']
  ] },
  { group: 'Data', items: [
    ['reports.view', 'Reports', 'Open reports for the data the role may see'],
    ['data.export', 'Export', 'Download lists and reports as files'],
    ['data.import', 'Import', 'Upload spreadsheets into lists the role may edit']
  ] },
  { group: 'Administration', items: [
    ['system.settings', 'Settings', 'Company profile, policies, modules, e-mail and licence'],
    ['system.lists', 'Lists, fields and letters', 'Dropdown options, own fields and letter texts'],
    ['system.roles', 'Roles', 'Create and change roles, up to one\'s own access'],
    ['system.audit', 'Audit log', 'See who did what, and system health'],
    ['system.backup', 'Backups', 'Create and download backups. They hold all data, including salaries and private details']
  ] }
];
const ALL_PERMISSIONS = CATALOG.flatMap(g => g.items.map(([key]) => key));
const LABELS = Object.fromEntries(CATALOG.flatMap(g => g.items.map(([key, label]) => [key, label])));
const SCOPES = ['ALL', 'DEPARTMENT', 'TEAM', 'SELF'];
const ASSET_SCOPES = ['ALL', 'DEPARTMENT', 'SELF'];

/** A permission is useless without these, so having it includes them. */
const IMPLIES = {
  'hr.employees.manage': ['hr.view'], 'hr.employees.delete': ['hr.employees.manage'], 'hr.private': ['hr.view'], 'hr.documents': ['hr.view'], 'hr.letters': ['hr.view'],
  'hr.attendance.manage': ['hr.attendance'], 'hr.calendar': ['hr.attendance'],
  'hr.leaves.approve': ['hr.leaves'], 'hr.leaves.balance': ['hr.leaves.approve'],
  'hr.salaries': ['hr.salaries.view'], 'hr.salaries.edit': ['hr.salaries.view'],
  'inv.procure': ['inv.costs'], 'inv.manage': ['inv.view'], 'inv.delete': ['inv.manage'], 'inv.dispose': ['inv.view'], 'inv.stockcheck': ['inv.view']
};
/** The given permissions plus everything they include. */
const expand = (keys) => {
  const out = new Set();
  const add = (k) => { if (!out.has(k)) { out.add(k); (IMPLIES[k] || []).forEach(add); } };
  for (const k of keys) add(k);
  return out;
};

/**
 * Who may read / write each generic table.
 *   null      -> any signed-in member
 *   'perm'    -> needs that permission
 *   [a, b]    -> needs any one of them
 *   false     -> never through the generic endpoints (dedicated routes only)
 * `remove` is what deleting needs when that is more than writing. `scoped`
 * marks tables whose rows are filtered by the role's data scope.
 */
const ITEM_READ = ['inv.view', 'inv.procure', 'inv.maintenance', 'inv.move', 'inv.requests'];
const MODULES = {
  departments:   { read: null, write: 'hr.departments' },
  employees:     { read: ['hr.view', 'hr.salaries.view'], write: 'hr.employees.manage', remove: 'hr.employees.delete', scoped: 'employee' },
  users:         { read: 'hr.users', write: false },
  roles:         { read: ['system.roles', 'hr.users', 'hr.announce'], write: 'system.roles' },
  attendance:    { read: 'hr.attendance', write: 'hr.attendance.manage', scoped: 'person' },
  leave_requests: { read: 'hr.leaves', write: false, scoped: 'person' },
  items:         { read: ITEM_READ, write: ['inv.manage', 'inv.procure'], remove: ['inv.delete', 'inv.procure'], scoped: 'item' },
  budgets:       { read: ['inv.budget', 'inv.procure'], write: 'inv.budget' },
  gate_passes:   { read: ['inv.view', 'inv.move'], write: 'inv.move', scoped: 'itemRef', feature: 'gatepass' },
  movements:     { read: ['inv.view', 'inv.move'], write: false, scoped: 'movement' },
  suppliers:     { read: ['sys.suppliers', 'inv.procure', 'inv.view', 'sys.licenses'], write: 'sys.suppliers' },
  maintenance_logs: { read: ['inv.maintenance', 'inv.view'], write: 'inv.maintenance', scoped: 'itemRef' },
  licenses:      { read: 'sys.licenses', write: 'sys.licenses' },
  salary_history: { read: 'hr.salaries.view', write: false, scoped: 'salary' },
  loans:         { read: 'hr.loans', write: false, scoped: 'salary', feature: 'loans' },
  attendance_delete_requests: { read: 'hr.attendance', write: false, scoped: 'request' },
  holidays:      { read: null, write: 'hr.calendar' },
  shifts:        { read: null, write: 'hr.calendar' },
  lookup_options: { read: null, write: 'system.lists' },
  custom_fields: { read: null, write: 'system.lists' },
  letter_templates: { read: ['hr.letters', 'system.lists'], write: 'system.lists' },
  salary_components: { read: 'hr.salaries.view', write: 'hr.salaries.edit' },
  announcements: { read: null, write: 'hr.announce', feature: 'announcements' },
  requests:      { read: 'inv.requests', write: false, scoped: 'assetRequest', feature: 'requests' },
  stock_checks:  { read: 'inv.stockcheck', write: false, scoped: 'stockCheck', feature: 'stockcheck' }
};

// Tables whose id is a meaningful key chosen by the admin (create-or-update allowed).
const NATURAL_KEY_TABLES = new Set(['roles', 'holidays', 'shifts', 'lookup_options']);

/** user.perms already holds everything: the role, the person's exceptions, minus features that are off. */
const can = (user, perm) => {
  if (!user || perm === false) return false;
  if (perm === null || perm === undefined) return true;
  return Array.isArray(perm) ? perm.some(p => user.perms.has(p)) : user.perms.has(perm);
};

const requirePerm = (perm) => (req, _res, next) => (can(req.user, perm) ? next() : next(forbidden()));

module.exports = { CATALOG, LABELS, IMPLIES, ALL_PERMISSIONS, SCOPES, ASSET_SCOPES, MODULES, NATURAL_KEY_TABLES, expand, can, requirePerm };
