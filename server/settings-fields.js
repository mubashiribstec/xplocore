'use strict';
const { z } = require('zod');
const { THEME_COLORS } = require('./constants');
const { isIP } = require('net');
const { isValidZone } = require('./time-zone');

/**
 * Every setting there is. One entry here is all a new setting needs: the server
 * validates and stores it, and the Settings screen draws the control from it.
 *
 *   see      who receives the value: 'public' (sign-in page), 'member', 'admin'
 *   column   older settings live in their own column; the rest in settings.options
 *   type     text, area, number, bool, choice, time, days, date, zone, colour,
 *            icon, email, url, secret
 */
const GROUPS = [
  { id: 'company', title: 'Company', icon: 'fa-building', hint: 'Printed on payslips, letters, reports and gate passes' },
  { id: 'look', title: 'Name and look', icon: 'fa-palette', hint: 'How this system presents itself' },
  { id: 'region', title: 'Region and format', icon: 'fa-globe', hint: 'Time zone, dates and money' },
  { id: 'modules', title: 'Features', icon: 'fa-toggle-on', hint: 'Switch off what you do not use. Nothing is deleted.' },
  { id: 'attendance', title: 'Attendance', icon: 'fa-user-clock', hint: 'Working time and check-in rules', feature: 'attendance' },
  { id: 'leave', title: 'Leave', icon: 'fa-calendar-alt', hint: 'Rules for requests and allowances', feature: 'leave' },
  { id: 'payroll', title: 'Payroll', icon: 'fa-file-invoice-dollar', hint: 'How salaries are worked out', feature: 'payroll' },
  { id: 'assets', title: 'Assets', icon: 'fa-cube', hint: 'Numbering, warranty and repairs', feature: 'assets' },
  { id: 'notify', title: 'Notifications', icon: 'fa-bell', hint: 'Who is told about what, and how' },
  { id: 'security', title: 'Security', icon: 'fa-shield-halved', hint: 'Passwords, sign-in and devices' },
  { id: 'email', title: 'E-mail', icon: 'fa-envelope', hint: 'Needed for password links and e-mail notifications' },
  { id: 'data', title: 'Backup and storage', icon: 'fa-database', hint: 'Automatic backups and clean-up' }
];

const NOTIFY = [['BOTH', 'Alert and e-mail'], ['APP', 'Alert only'], ['OFF', 'Off']];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'].map((m, i) => [String(i + 1), m]);
const event = (label, def = 'BOTH', hint) => ({ group: 'notify', type: 'choice', options: NOTIFY, default: def, see: 'admin', label, hint });

const FIELDS = {
  // --- Company
  company_name: { group: 'company', type: 'text', max: 150, default: null, see: 'public', label: 'Company name', hint: 'Empty = the name of this system' },
  company_tax_id: { group: 'company', type: 'text', max: 100, default: null, see: 'member', label: 'Registration or tax number' },
  company_phone: { group: 'company', type: 'text', max: 60, default: null, see: 'member', label: 'Phone' },
  company_email: { group: 'company', type: 'email', max: 150, default: null, see: 'member', label: 'E-mail' },
  company_website: { group: 'company', type: 'text', max: 150, default: null, see: 'member', label: 'Website' },
  company_address: { group: 'company', type: 'area', max: 300, default: null, see: 'member', label: 'Address' },
  document_footer: { group: 'company', type: 'area', max: 300, default: null, see: 'member', label: 'Line at the bottom of printed papers', hint: 'For example: This paper is valid without a signature.' },
  company_logo: { group: 'company', type: 'text', max: 255, default: null, see: 'public', readOnly: true },

  // --- Look
  software_name: { group: 'look', type: 'text', max: 255, required: true, default: 'XploCore', see: 'public', column: true, label: 'Name of this system' },
  software_description: { group: 'look', type: 'text', max: 1000, default: 'Enterprise Asset & HR Management', see: 'public', column: true, label: 'Short description', hint: 'Shown on the sign-in page' },
  login_message: { group: 'look', type: 'area', max: 500, default: null, see: 'public', label: 'Message on the sign-in page', hint: 'For example who to call when someone cannot sign in' },
  software_logo: { group: 'look', type: 'icon', default: 'fa-user-shield', see: 'public', column: true, label: 'Icon', hint: 'Used when no logo is uploaded' },
  primary_color: { group: 'look', type: 'colour', default: 'indigo', see: 'public', column: true, label: 'Main colour' },
  default_theme: { group: 'look', type: 'choice', options: [['LIGHT', 'Light'], ['DARK', 'Dark'], ['SYSTEM', 'As the computer is set']], default: 'LIGHT', see: 'public', label: 'Background', hint: 'Everyone can choose their own in the menu at the top right' },

  // --- Region
  timezone: { group: 'region', type: 'zone', default: 'UTC', see: 'member', column: true, label: 'Time zone', hint: 'All times and "today" follow this, on every device' },
  timezone_confirmed: { group: 'region', type: 'bool', default: false, see: 'member', column: true, hidden: true },
  date_format: { group: 'region', type: 'choice', options: [['D MMM YYYY', '31 Dec 2026'], ['DD/MM/YYYY', '31/12/2026'], ['MM/DD/YYYY', '12/31/2026'], ['YYYY-MM-DD', '2026-12-31']], default: 'D MMM YYYY', see: 'member', label: 'Dates look like' },
  time_format: { group: 'region', type: 'choice', options: [['24', '17:30'], ['12', '5:30 PM']], default: '24', see: 'member', label: 'Times look like' },
  week_start: { group: 'region', type: 'choice', options: [['1', 'Monday'], ['0', 'Sunday'], ['6', 'Saturday']], default: '1', see: 'member', label: 'The week starts on' },
  currency_symbol: { group: 'region', type: 'text', max: 10, required: true, default: 'Rs.', see: 'member', column: true, label: 'Currency' },

  show_birthdays: { group: 'region', type: 'bool', default: false, see: 'member', label: 'Show birthdays of this week to everyone', hint: 'Name, day and month on the Home screen. Off: only people who may see private details' },

  // --- Attendance
  working_days: { group: 'attendance', type: 'days', default: '1,2,3,4,5', see: 'member', column: true, label: 'Working days', hint: 'For everyone without an own shift' },
  working_hours_start: { group: 'attendance', type: 'time', default: '09:00', see: 'member', column: true, label: 'Work starts' },
  working_hours_end: { group: 'attendance', type: 'time', default: '17:00', see: 'member', column: true, label: 'Work ends' },
  grace_minutes: { group: 'attendance', type: 'number', int: true, min: 0, max: 240, default: 15, unit: 'minutes', see: 'member', label: 'Late after', hint: 'Shifts have their own' },
  break_minutes: { group: 'attendance', type: 'number', int: true, min: 0, max: 240, default: 0, unit: 'minutes', see: 'member', label: 'Unpaid break per day', hint: 'Taken off on days with more than 5 hours' },
  self_checkin: { group: 'attendance', type: 'bool', default: true, see: 'member', label: 'Staff check in and out themselves', hint: 'Off: only managers record attendance' },
  checkin_networks: { group: 'attendance', type: 'area', max: 1000, default: null, see: 'admin', networks: true, label: 'Check-in only from these networks', hint: 'One address per line, such as 203.0.113.5 or 192.168.1.0/24. Empty = from anywhere. People marked "works remotely" are not limited.' },
  min_checkout_hours: { group: 'attendance', type: 'number', min: 0, max: 24, step: 0.25, default: 0.5, unit: 'hours', see: 'member', column: true, label: 'Check-out possible after' },
  half_day_hours: { group: 'attendance', type: 'number', min: 0, max: 24, step: 0.5, default: 0, unit: 'hours', see: 'member', label: 'Half a day when fewer worked than', hint: '0 = never' },
  lates_per_half_day: { group: 'attendance', type: 'number', int: true, min: 0, max: 31, default: 0, unit: 'times late', see: 'member', label: 'Half a day is deducted after', hint: '0 = being late is only recorded' },
  forgotten_checkout: { group: 'attendance', type: 'choice', options: [['ASK', 'Leave it open and remind the person'], ['SHIFT_END', 'Close it at the end of the shift']], default: 'ASK', see: 'member', label: 'When someone forgets to check out' },
  correction_days: { group: 'attendance', type: 'number', int: true, min: 0, max: 366, default: 31, unit: 'days back', see: 'member', label: 'Staff can ask for a correction', hint: '0 = not at all' },
  attendance_start_date: { group: 'attendance', type: 'date', default: null, see: 'member', column: true, label: 'Absences count from', hint: 'Empty = from the first day something was recorded for the person' },

  // --- Leave
  default_leave_days: { group: 'leave', type: 'number', int: true, min: 0, max: 365, default: 20, unit: 'days a year', see: 'member', column: true, label: 'Allowance per leave type', hint: 'Each type can have its own under Lists' },
  leave_counting: { group: 'leave', type: 'choice', options: [['WORKING', 'Working days only'], ['CALENDAR', 'Every day from first to last']], default: 'WORKING', see: 'member', label: 'What is taken from the allowance' },
  leave_approval: { group: 'leave', type: 'choice', options: [['ONE', 'One approval is enough'], ['TWO', 'The manager first, then HR']], default: 'ONE', see: 'member', label: 'Approval', hint: 'HR = approvers who see everyone' },
  leave_prorate: { group: 'leave', type: 'bool', default: false, see: 'member', label: 'New staff get a share of the yearly days', hint: 'By the months left in the year they joined' },
  leave_backdate_days: { group: 'leave', type: 'number', int: true, min: 0, max: 366, default: 31, unit: 'days back', see: 'member', label: 'Staff can request past dates', hint: 'Managers can record any date for others' },
  leave_self_cancel: { group: 'leave', type: 'bool', default: true, see: 'member', label: 'Staff can cancel approved leave before it starts', hint: 'The days go back to the allowance and the managers are told' },
  leave_visible: { group: 'leave', type: 'choice', options: [['NONE', 'Only their own leave'], ['DEPARTMENT', 'Who is away in their department'], ['ALL', 'Who is away in the whole company']], default: 'NONE', see: 'member', label: 'Staff see in the calendar', hint: 'Names and dates only, never the kind of leave' },
  leave_ahead_days: { group: 'leave', type: 'number', int: true, min: 30, max: 1000, default: 400, unit: 'days ahead', see: 'member', label: 'Requests can start at most' },

  // --- Payroll
  day_rate: { group: 'payroll', type: 'choice', options: [['WORKING', 'Salary ÷ working days of the month'], ['CALENDAR', 'Salary ÷ days of the month'], ['THIRTY', 'Salary ÷ 30']], default: 'WORKING', see: 'member', label: 'Value of one day', hint: 'For unpaid days and for joining or leaving during a month' },
  salary_rounding: { group: 'payroll', type: 'choice', options: [['0', 'No rounding'], ['1', 'Whole amounts'], ['5', 'To the nearest 5'], ['10', 'To the nearest 10'], ['50', 'To the nearest 50'], ['100', 'To the nearest 100']], default: '0', see: 'member', label: 'Round the paid amount' },
  overtime: { group: 'payroll', type: 'choice', options: [['OFF', 'Not paid'], ['SUGGEST', 'Worked out from attendance, HR confirms']], default: 'OFF', see: 'member', label: 'Overtime' },
  overtime_rate: { group: 'payroll', type: 'number', min: 0, max: 5, step: 0.1, default: 1.5, unit: '× hourly rate', see: 'member', label: 'Overtime on working days' },
  overtime_rate_off: { group: 'payroll', type: 'number', min: 0, max: 5, step: 0.1, default: 2, unit: '× hourly rate', see: 'member', label: 'Overtime on days off and holidays' },
  overtime_after: { group: 'payroll', type: 'number', int: true, min: 0, max: 240, default: 30, unit: 'minutes', see: 'member', label: 'Overtime counts after' },
  pf_label: { group: 'payroll', type: 'text', max: 40, required: true, default: 'Provident fund', see: 'member', label: 'Name of the fixed deduction', hint: 'Such as Provident fund, EOBI or Pension' },
  pf_amount: { group: 'payroll', type: 'number', min: 0, max: 1e12, default: 2000, see: 'member', column: true, label: 'Amount per month', money: true },
  pf_percent_of_base: { group: 'payroll', type: 'number', min: 0, max: 100, step: 0.5, default: 0, unit: '% of salary', see: 'member', column: true, label: 'Or a share of the salary', hint: 'Above 0 this is used instead of the amount' },
  pf_eligible_after_months: { group: 'payroll', type: 'number', int: true, min: 0, max: 600, default: 3, unit: 'months of service', see: 'member', column: true, label: 'Deducted after' },
  default_probation_months: { group: 'payroll', type: 'number', int: true, min: 0, max: 120, default: 3, unit: 'months', see: 'member', column: true, label: 'Probation' },
  annual_increment_percent: { group: 'payroll', type: 'number', min: 0, max: 100, step: 0.5, default: 10, unit: '%', see: 'member', column: true, label: 'Suggested yearly increment' },
  setup_hidden: { group: 'look', type: 'bool', default: false, see: 'admin', hidden: true },
  loan_requests: { group: 'payroll', type: 'bool', default: true, see: 'member', label: 'Staff can ask for an advance themselves' },
  loan_max_salaries: { group: 'payroll', type: 'number', min: 0, max: 120, step: 0.5, default: 0, unit: '× monthly salary', see: 'member', label: 'Highest advance or loan', hint: '0 = no limit' },
  lock_paid_months: { group: 'payroll', type: 'bool', default: true, see: 'member', label: 'Lock attendance once a month is paid', hint: 'To change it, undo the payslip first' },
  payslip_note: { group: 'payroll', type: 'area', max: 500, default: null, see: 'member', label: 'Note on every payslip' },

  // --- Assets
  id_prefix: { group: 'assets', type: 'text', max: 10, required: true, pattern: /^[A-Za-z0-9]{1,10}$/, message: 'Letters and digits only, up to 10', default: 'IBS', see: 'member', column: true, label: 'Asset tags start with', hint: 'For example IBS-AST-000012' },
  warranty_notice_days: { group: 'assets', type: 'number', int: true, min: 0, max: 365, default: 30, unit: 'days before', see: 'member', label: 'Remind about ending warranties and licences, and services that are due' },
  default_depreciation: { group: 'assets', type: 'number', min: 0, max: 100, step: 0.5, default: 0, unit: '% a year', see: 'member', label: 'Loss of value of new assets', hint: 'A category can have its own rate under Lists and fields' },
  repair_to_holder: { group: 'assets', type: 'bool', default: true, see: 'member', label: 'After a repair, give the asset back to the person who had it' },
  confirm_receipt: { group: 'assets', type: 'bool', default: false, see: 'member', label: 'Staff confirm that they received an asset', hint: 'They are asked on their Home page after an asset was handed to them' },
  budget_over: { group: 'assets', type: 'choice', options: [['WARN', 'Warn'], ['BLOCK', 'Refuse']], default: 'WARN', see: 'member', label: 'When a purchase goes over its budget' },
  budget_year_start: { group: 'assets', type: 'choice', options: MONTHS, default: '1', see: 'member', label: 'The budget year starts in', hint: 'Yearly budgets start again from zero in this month, monthly ones every month' },

  // --- Notifications
  notify_leave_request: event('Someone asks for leave', 'BOTH', 'To their managers, or to HR when they have none'),
  notify_leave_decision: event('Leave is approved, declined or changed', 'BOTH', 'To the person'),
  notify_attendance: event('Attendance corrections', 'BOTH', 'Requests to managers, decisions to the person'),
  notify_payslip: event('A payslip is ready', 'APP', 'To the person'),
  notify_loan: event('Advances and loans', 'BOTH', 'Requests to payroll, decisions to the person'),
  notify_request: event('Equipment requests and problem reports', 'BOTH', 'Requests to asset staff, decisions to the person'),
  notify_announcement: event('A new announcement', 'APP', 'To everyone it is meant for'),
  notify_document: event('A staff document expires soon', 'BOTH', 'To HR'),
  notify_probation: event('A probation period ends soon', 'APP', 'To HR and the manager'),
  notify_asset: event('An asset is handed to someone or comes back', 'APP', 'To the person'),
  notify_warranty: event('A warranty or licence ends, a service is due, or an asset is overdue', 'APP', 'To asset staff'),
  document_notice_days: { group: 'notify', type: 'number', int: true, min: 1, max: 365, default: 30, unit: 'days before', see: 'member', label: 'Remind about expiring documents' },

  // --- Security
  password_min_length: { group: 'security', type: 'number', int: true, min: 8, max: 64, default: 8, unit: 'characters', see: 'public', label: 'Shortest password' },
  password_rule: { group: 'security', type: 'choice', options: [['ANY', 'Any characters'], ['MIXED', 'Letters and numbers'], ['STRONG', 'Capital, small letter, number and symbol']], default: 'MIXED', see: 'public', label: 'Passwords must contain', hint: 'Whose password does not fit the rules chooses a new one at the next sign-in' },
  password_expiry_days: { group: 'security', type: 'number', int: true, min: 0, max: 3650, default: 0, unit: 'days', see: 'admin', label: 'New password needed every', hint: '0 = never' },
  two_factor: { group: 'security', type: 'choice', options: [['OPTIONAL', 'Up to each person'], ['ADMINS', 'Required for administrators'], ['MANAGERS', 'Required for everyone who sees data of others'], ['ALL', 'Required for everyone']], default: 'OPTIONAL', see: 'member', label: 'Two-step sign-in', hint: 'A code from a phone app in addition to the password' },
  lockout_attempts: { group: 'security', type: 'number', int: true, min: 0, max: 100, default: 10, unit: 'wrong passwords', see: 'admin', label: 'Block an account after', hint: '0 = never' },
  lockout_minutes: { group: 'security', type: 'number', int: true, min: 1, max: 1440, default: 15, unit: 'minutes', see: 'admin', label: 'Blocked for' },
  idle_minutes: { group: 'security', type: 'number', int: true, min: 5, max: 10080, default: 720, unit: 'minutes without use', see: 'member', label: 'Sign out after' },
  remember_days: { group: 'security', type: 'number', int: true, min: 0, max: 365, default: 30, unit: 'days', see: 'public', label: '"Keep me signed in" lasts', hint: '0 = not offered' },

  // --- E-mail
  smtp_host: { group: 'email', type: 'text', max: 255, default: null, see: 'admin', column: true, label: 'Mail server', hint: 'For example smtp.gmail.com' },
  smtp_port: { group: 'email', type: 'number', int: true, min: 1, max: 65535, default: 587, see: 'admin', column: true, label: 'Port' },
  smtp_secure: { group: 'email', type: 'bool', default: false, see: 'admin', column: true, label: 'Encrypted from the start', hint: 'On for port 465, off for 587' },
  smtp_user: { group: 'email', type: 'text', max: 255, default: null, see: 'admin', column: true, label: 'User name' },
  smtp_password: { group: 'email', type: 'secret', max: 255, default: null, see: 'admin', column: true, label: 'Password' },
  smtp_from: {
    group: 'email', type: 'text', max: 255, default: null, see: 'admin', column: true, label: 'Sender', hint: 'For example HR <hr@example.com>',
    pattern: /^([^<>"\n]*<[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+>|[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+)$/, message: 'Write an address, or a name and an address such as HR <hr@example.com>'
  },
  public_url: { group: 'email', type: 'url', max: 255, default: null, see: 'admin', column: true, label: 'Address of this system', hint: 'Used for links in e-mails, for example https://hr.example.com' },

  // --- Data
  backup_daily: { group: 'data', type: 'bool', default: true, see: 'admin', label: 'Create a backup every day' },
  backup_hour: { group: 'data', type: 'number', int: true, min: 0, max: 23, default: 2, unit: "o'clock", see: 'admin', label: 'Time of the backup' },
  backup_keep: { group: 'data', type: 'number', int: true, min: 1, max: 365, default: 14, unit: 'backups', see: 'admin', label: 'Keep the last' },
  audit_retention_days: { group: 'data', type: 'number', int: true, min: 0, max: 36500, default: 0, unit: 'days', see: 'admin', column: true, label: 'Keep the audit log', hint: '0 = forever' },
  notification_retention_days: { group: 'data', type: 'number', int: true, min: 0, max: 36500, default: 90, unit: 'days', see: 'admin', column: true, label: 'Keep alerts that were read', hint: '0 = forever' }
};

/** The switches for whole features come from one place, authz/features.js. */
const addFeatureSwitches = (features) => {
  for (const [key, f] of Object.entries(features)) {
    FIELDS[`module_${key}`] ||= { group: 'modules', type: 'bool', default: true, see: 'member', label: f.label, hint: f.hint, ...(f.needs ? { needs: `module_${f.needs}` } : {}) };
  }
};

const isNetwork = (v) => { const [ip, bits, more] = v.split('/'), kind = isIP(ip); return !!kind && more === undefined && (bits === undefined || (/^\d{1,3}$/.test(bits) && Number(bits) <= (kind === 4 ? 32 : 128))); };
const empty = (rule) => z.preprocess(v => (typeof v === 'string' && v.trim() === '' ? null : v), rule.nullable());
const ruleFor = (f) => {
  switch (f.type) {
    case 'bool': return z.boolean();
    case 'number': {
      let r = z.number({ error: 'Enter a number' }).min(f.min ?? 0, `Must be at least ${f.min ?? 0}`).max(f.max ?? 1e12, `Must be at most ${f.max ?? 1e12}`);
      if (f.int) r = r.int('Enter a whole number');
      return z.preprocess(v => (typeof v === 'string' && v.trim() !== '' ? Number(v) : v), r);
    }
    case 'choice': return z.preprocess(v => (typeof v === 'number' ? String(v) : v), z.enum(f.options.map(([v]) => v), { error: 'Choose one of the options' }));
    case 'time': return z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM (24-hour)');
    case 'days': return z.string().regex(/^[0-6](,[0-6]){0,6}$/, 'Choose at least one working day');
    case 'date': return empty(z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a date'));
    case 'zone': return z.string().refine(isValidZone, 'Unknown time zone');
    case 'colour': return z.enum(THEME_COLORS, { error: 'Unknown colour' });
    case 'icon': return z.string().trim().max(60).regex(/^fa-[a-z0-9-]+$/, 'Use a Font Awesome icon name such as fa-user-shield');
    case 'email': return empty(z.string().trim().max(f.max).regex(/^[^@\s]+@[^@\s]+\.[^@\s]+$/, 'Enter a valid e-mail address'));
    case 'url': return empty(z.string().trim().max(f.max).regex(/^https?:\/\/[^\s/]+/i, 'Start with http:// or https://'));
    case 'secret': return z.string().max(f.max).nullable();
    default: {
      let r = z.string().trim().max(f.max, `At most ${f.max} characters`);
      if (f.pattern) r = r.regex(f.pattern, f.message);
      if (f.networks) r = r.refine(v => v.split(/[\s,;]+/).filter(Boolean).every(isNetwork), 'Write one network address per line, such as 192.168.1.0/24');
      return f.required ? r.min(1, 'Must not be empty') : empty(r);
    }
  }
};
let schema = null;
/** Check a change. Unknown and read-only keys are dropped. */
const validate = (patch) => {
  schema ||= z.object(Object.fromEntries(Object.entries(FIELDS).filter(([, f]) => !f.readOnly).map(([k, f]) => [k, ruleFor(f)]))).partial().strip();
  return schema.safeParse(patch);
};

module.exports = { GROUPS, FIELDS, addFeatureSwitches, validate };
