'use strict';
const settings = require('../settings');
const { forbidden } = require('../http');
const { can } = require('../authz/permissions');
const { orgToday, monthsBetween } = require('../time');
const custom = require('./custom');

/** Letters for a staff member. {{name}} and so on are filled from the staff record; own fields work by their name. */
const LONG = (d) => (d ? new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${String(d).slice(0, 10)}T00:00:00Z`)) : '');
const BLANK = '____________';

const service = (from, to) => {
  if (!from) return '';
  const m = Math.max(0, monthsBetween(String(from).slice(0, 10), String(to || orgToday()).slice(0, 10))), y = Math.floor(m / 12);
  const part = (n, word) => (n ? `${n} ${word}${n === 1 ? '' : 's'}` : '');
  return [part(y, 'year'), part(m % 12, 'month')].filter(Boolean).join(' and ') || 'less than a month';
};

/** The finished text, and which details were missing (they are left as a line to fill in by hand). */
const render = async (template, emp, user) => {
  const s = settings.get(), text = String(template.body || '');
  if (/\{\{\s*salary\s*\}\}/i.test(text) && !can(user, 'hr.salaries.view')) throw forbidden('This letter shows the salary. You need the permission "See salaries" for it.');
  if (/\{\{\s*(national_id|address|date_of_birth)\s*\}\}/i.test(text) && !can(user, 'hr.private')) throw forbidden('This letter shows private details. You need the permission "Private details" for it.');
  const values = {
    name: emp.name, company: s.company_name || s.software_name, job_title: emp.role, department: emp.department, staff_number: emp.id,
    joining_date: LONG(emp.joining_date), leaving_date: LONG(emp.leaving_date), today: LONG(orgToday()), service: service(emp.joining_date, emp.leaving_date),
    salary: Number(emp.base_salary) > 0 ? `${s.currency_symbol || ''} ${Number(emp.base_salary).toLocaleString('en-US')}`.trim() : '',
    national_id: emp.national_id, address: emp.address, date_of_birth: LONG(emp.date_of_birth)
  };
  let own = {};
  try { own = JSON.parse(emp.custom || '{}'); } catch (_) { /* nothing written */ }
  for (const f of await custom.fieldsOf('employees')) {
    if (custom.hidden(f, user)) continue;
    const v = own[f.id];
    values[f.label.toLowerCase()] = f.type === 'DATE' ? LONG(v) : f.type === 'YESNO' ? (v ? 'yes' : 'no') : v;
  }
  const missing = new Set();
  const body = text.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (_, key) => {
    const v = values[key.toLowerCase()];
    if (v === undefined || v === null || v === '') { missing.add(key.replace(/_/g, ' ')); return BLANK; }
    return String(v);
  });
  return { title: template.name, body, missing: Array.from(missing), today: LONG(orgToday()) };
};

module.exports = { render, PLACEHOLDERS: ['name', 'company', 'job_title', 'department', 'staff_number', 'joining_date', 'leaving_date', 'service', 'salary', 'national_id', 'address', 'date_of_birth', 'today'] };
