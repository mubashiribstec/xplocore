'use strict';
const settings = require('../settings');

/**
 * Parts of the software an administrator can switch off. The permissions of a
 * part that is off count for nobody, so its screens and its data disappear
 * everywhere at once.
 */
const FEATURES = {
  attendance:    { label: 'Attendance', hint: 'Check-in, day sheet, monthly overview', perms: ['hr.attendance', 'hr.attendance.manage'] },
  leave:         { label: 'Leave', hint: 'Requests, approvals and allowances', perms: ['hr.leaves', 'hr.leaves.approve', 'hr.leaves.balance'] },
  payroll:       { label: 'Payroll', hint: 'Salaries and payslips', perms: ['hr.salaries.view', 'hr.salaries', 'hr.salaries.edit', 'hr.loans'] },
  loans:         { label: 'Advances and loans', hint: 'Requests and monthly repayment from the salary', perms: ['hr.loans'], needs: 'payroll' },
  announcements: { label: 'Announcements', hint: 'News and policies for staff', perms: ['hr.announce'] },
  assets:        { label: 'Assets', hint: 'Register, assignments and movements', perms: ['inv.view', 'inv.costs', 'inv.manage', 'inv.move', 'inv.dispose', 'inv.delete', 'inv.maintenance', 'inv.requests', 'inv.stockcheck', 'inv.procure', 'inv.budget', 'sys.suppliers'] },
  purchasing:    { label: 'Purchasing and budgets', hint: 'Orders, reordering and budgets', perms: ['inv.procure', 'inv.budget'], needs: 'assets' },
  maintenance:   { label: 'Maintenance', hint: 'Repairs and their cost', perms: ['inv.maintenance'], needs: 'assets' },
  gatepass:      { label: 'Gate passes', hint: 'Papers for assets that leave the building', perms: [], needs: 'assets' },
  requests:      { label: 'Staff requests', hint: 'Staff ask for equipment or report a problem', perms: ['inv.requests'], needs: 'assets' },
  stockcheck:    { label: 'Stock checks', hint: 'Count and verify what is really there', perms: ['inv.stockcheck'], needs: 'assets' },
  licences:      { label: 'Software licences', hint: 'Keys, seats and expiry dates', perms: ['sys.licenses'] }
};

const isOn = (key) => {
  const f = FEATURES[key];
  if (!f) return true;
  return settings.get()[`module_${key}`] !== false && (!f.needs || isOn(f.needs));
};
const allOn = () => Object.keys(FEATURES).filter(isOn);
/** Permissions that count for nobody right now. */
const switchedOff = () => new Set(Object.keys(FEATURES).filter(k => !isOn(k)).flatMap(k => FEATURES[k].perms));

const { HttpError } = require('../http');
const requireFeature = (key) => (_req, _res, next) => next(isOn(key) ? undefined : new HttpError(403, `${FEATURES[key].label} is switched off in Settings`));

module.exports = { FEATURES, isOn, allOn, switchedOff, requireFeature };
