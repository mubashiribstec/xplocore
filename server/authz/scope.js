'use strict';
const { forbidden } = require('../http');

/**
 * Data scope: which people's HR rows a caller may see or change.
 *   ALL         everyone
 *   DEPARTMENT  self + people in the caller's department
 *   TEAM        self + people who report to the caller (team lead or manager)
 *   SELF        only the caller
 * People are either accounts (users) or staff without an account (employees);
 * HR rows carry user_id and/or employee_id, so every filter checks both.
 */

/** WHERE fragment for tables with user_id + employee_id columns. Returns null for "no filter". */
const personScope = (user, alias = '') => {
  if (user.isAdmin || user.scope === 'ALL') return null;
  const a = alias ? `${alias}.` : '';
  const self = `(${a}user_id = ? OR ${a}employee_id IN (SELECT id FROM employees WHERE user_id = ?))`;
  const selfParams = [user.id, user.id];
  if (user.scope === 'TEAM') {
    return {
      sql: `(${self} OR ${a}user_id IN (SELECT id FROM users WHERE team_lead_id = ? OR manager_id = ?)
             OR ${a}employee_id IN (SELECT id FROM employees WHERE team_lead_id = ? OR manager_id = ?))`,
      params: [...selfParams, user.id, user.id, user.id, user.id]
    };
  }
  if (user.scope === 'DEPARTMENT' && user.department) {
    return {
      sql: `(${self} OR ${a}user_id IN (SELECT id FROM users WHERE department = ?)
             OR ${a}employee_id IN (SELECT id FROM employees WHERE department = ?))`,
      params: [...selfParams, user.department, user.department]
    };
  }
  return { sql: self, params: selfParams };
};

/** WHERE fragment for the employees table itself. */
const employeeScope = (user, alias = '') => {
  if (user.isAdmin || user.scope === 'ALL') return null;
  const a = alias ? `${alias}.` : '';
  if (user.scope === 'TEAM') {
    return { sql: `(${a}user_id = ? OR ${a}team_lead_id = ? OR ${a}manager_id = ?)`, params: [user.id, user.id, user.id] };
  }
  if (user.scope === 'DEPARTMENT' && user.department) {
    return { sql: `(${a}user_id = ? OR ${a}department = ?)`, params: [user.id, user.department] };
  }
  return { sql: `${a}user_id = ?`, params: [user.id] };
};

const isSelf = (user, { user_id, employee_id }) =>
  (!!user_id && user_id === user.id) || (!!employee_id && employee_id === user.employee_id);

/** True when the person (account and/or staff record) falls inside the caller's scope. */
const personInScope = async (conn, user, { user_id = null, employee_id = null }) => {
  if (user.isAdmin || user.scope === 'ALL') return true;
  if (isSelf(user, { user_id, employee_id })) return true;
  if (user.scope === 'SELF') return false;
  const people = [];
  if (user_id) people.push(...await conn.query('SELECT department, team_lead_id, manager_id FROM users WHERE id = ?', [user_id]));
  if (employee_id) people.push(...await conn.query('SELECT department, team_lead_id, manager_id, user_id FROM employees WHERE id = ?', [employee_id]));
  return people.some(p => {
    if (p.user_id && p.user_id === user.id) return true;
    if (user.scope === 'TEAM') return p.team_lead_id === user.id || p.manager_id === user.id;
    if (user.scope === 'DEPARTMENT') return !!user.department && p.department === user.department;
    return false;
  });
};

const assertPersonInScope = async (conn, user, person) => {
  if (!(await personInScope(conn, user, person))) throw forbidden('That person is outside the data scope of your role');
};

module.exports = { personScope, employeeScope, isSelf, personInScope, assertPersonInScope };
