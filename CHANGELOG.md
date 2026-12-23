# Changelog

## 2.2.0

Tested like a real office: owner, HR, accountant, manager, storekeeper and staff
worked through a month on computers and phones, including month-end. This release
fixes what slowed them down. The database is upgraded automatically at start.

### Easier
- **Imports** accept your own staff or asset list: usual headings, `15/07/2022`,
  `145,000`. The result explains every row; existing people are skipped. HR can
  import staff, a template is available.
- **Attendance by day**: see the whole team and record everybody at once.
- **Working days** of the company are a setting (six-day week).
- **Half-day leave**, days per year for each leave type, a reason when rejecting.
- **Quantity** for identical assets, *Receive all*, printed handover form and gate pass.
- Phone, national ID, bank account, address and emergency contact of staff; the
  payroll report shows the bank account.
- HR reaches holidays and shifts from Attendance. An administrator can let HR give
  chosen roles, such as Manager.
- The Back button closes an open window instead of leaving the page.

### Fixed
- Starting in the middle of a month no longer marks everybody absent for the days
  before, which payroll would then have deducted.
- New assets no longer get today as their warranty end, with a false alert.
- The asset register and other long lists are shown in pages; with 3,000 assets the
  register opens in under half a second instead of 1.6.
- Large windows no longer slide under the menu; payroll fits a laptop screen; at
  most three messages are shown at a time.

## 2.1.0

A second full audit. The database is upgraded automatically at start; take a
backup first.

### What users will notice
- **Home** is the first screen: check in / out, leave balance, announcements and,
  for approvers and asset staff, what is waiting for them.
- **My Payslips** for everyone and **Reports** with period, department, print and CSV.
- **Leaving**: last working day on the staff record, with the list of assets to
  collect, pro-rata last salary and automatic end of the login.
- One consistent look: readable text, labelled fields, proper dialogs instead of
  browser pop-ups, Settings in sections, tables that work on phones.
- Nobody but an administrator can change their own attendance or salary.
- Salaries are hidden without the *Payroll* permission, also from *Manage staff*.
- *Procurement* alone can no longer change or delete assets in stock.

### Security
- An administrator's login could be redirected or disabled through its staff
  record, or its password replaced by an import. Both are closed.
- Account managers can no longer take over accounts with more access than theirs.
- Payroll respects the data scope everywhere.
- The large restore upload is only read after sign-in; failed logins are also
  limited per network address.
- Updated dependencies with known vulnerabilities.

### Fixed
- Shifts can include Sunday; staff without a login can have a shift.
- A wrong current password no longer signs the user out.
- Saving any setting no longer confirms the default UTC time zone.
- Payroll: no pay for months before joining, pro-rata for joiners and leavers, no
  full-salary deduction for staff without attendance records, typed bonuses are
  kept while paying others.
- Giving a login to existing staff keeps their leave balance and history.
- Leave across New Year is charged to both years.
- Assets no longer stay *Faulty* after their ticket is deleted, or become
  available while another ticket is open.
- Double clicks can no longer create duplicate check-ins or leave requests.
- Backups of version 1.x get their staff links and permissions when restored.
- Yearly holidays, announcement audience lists, asset pickers for limited roles,
  org chart matching and many smaller points.

### Under the hood
- Data is loaded per screen instead of all at login; long lists are paged.
- Optional clean-up of old audit entries and read alerts.
- CI runs the browser test with an accessibility check, starts the real Docker
  stack, and repeats weekly.

## 2.0.0

Renamed from SmartStock HR Enterprise to **XploCore**.

A full audit and rewrite. See the "Upgrading from 1.x" section of the README
before updating an existing installation.

### Security
- Every API route now requires a login and the matching permission; reads are
  authorised and filtered by the role's data scope.
- Settings can no longer be changed without signing in; the public settings
  endpoint returns branding only.
- Account lists, login responses and exports never contain password hashes or
  reset tokens. Reset tokens are stored hashed.
- Request-supplied column names can no longer reach SQL (schema whitelist on
  every write, import and restore).
- Forced password change, leave decisions and attendance times are enforced by
  the server. Print windows escape all content.
- Security headers with a strict Content-Security-Policy, per-user rate limits,
  generic error responses with a request id.

### Data and logic
- Saves update only the fields sent; new records get sequential server-side ids.
- Versioned database migrations with start-up retry; dates no longer shift
  between time zones.
- Leave: working days, balances with pending days, overlap check, idempotent
  approve / reject / cancel, allowances that keep used days.
- Attendance: server check-in / check-out, shift-aware lateness, server-computed
  monthly calendar, removal requests with review.
- Payroll: month selector, one payslip per month, stored deductions, suggested
  deduction from unpaid days, yearly increment once per year.
- Assets: receive, assign, return, sell / scrap, maintenance and gate passes
  keep the asset status and the movement ledger in step.
- Roles: permission-based access for custom roles, manage / approve
  permissions, data scope (Everyone / Department / Team / Self).
- Transactional backup restore; real factory reset protected by password.

### Platform
- Backend split into modules under `server/`; frontend moved to `src/`.
- All dependencies upgraded; `npm audit` reports no vulnerabilities.
- Tailwind CSS compiled at build time, self-hosted fonts and icons, lazy-loaded
  screens, local QR code generation.
- Docker image runs as a non-root user with a healthcheck; the database port is
  not published; phpMyAdmin is opt-in.
- Unit, API and browser smoke tests; GitHub Actions check on Node 22 and 24.

### Removed
- `server.js`, `init-db.sql`, the IndexedDB cache, CDN scripts and leftover
  AI Studio configuration.
- Old loose documentation and `.txt` copies of scripts.
