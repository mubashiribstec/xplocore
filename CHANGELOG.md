# Changelog

## 3.3.0

<!-- repository only -->
### Selling it
- `npm run download` makes the ZIP file a customer gets. It installs and updates without
  this repository, and leaves out tests, tools and the notes for the owner. Licence terms
  (a draft) and a list of the software from others are in it.
- In such a copy `update` explains how to bring in the next ZIP file.

### Installing
<!-- /repository only -->
- Starting `install.cmd` inside a ZIP file that was not unpacked now says what to do.
- Without Docker, the installer of a newly unpacked folder puts its version into the
  installation it finds, instead of only building the old one again.

## 3.2.0

### Trial
- A new installation works for **30 days without a key**. Administrators see the days left
  on every page; the installer, the health page and **Settings → Licence** show them too.
  Afterwards a key is needed, and everything that was entered is still there.
- Restoring a backup on a new installation does not start the trial again. Whoever had a
  licence can use the trial on a new computer until the new key arrives.
<!-- repository only -->
- This needs an owner key in the program. Installations that activated themselves keep the
  time the owner gives them, as in 3.1.0.
<!-- /repository only -->

<!-- repository only -->
## 3.1.0

### Safer licence keys
- The owner of the software can now make licence keys that nobody else can make. They are
  signed with a private key that stays with the owner; the program only holds the public
  half, which checks keys. Before, every installation contained the secret that makes them.
- **Licence maker**: a page for the owner (`tools/licence-maker.html`) that opens with a
  double click and works without internet. It replaces `generate_license.js`. How to
  switch over: README, "Licence keys".
- Nothing changes until an owner key is put into the program: until then installations go
  on activating themselves. Afterwards the keys they made count until a day the owner sets.
- Settings show who the licence was issued to, and a key that is refused says why.
- A licence counts until its last day is over in the company's own time zone as well.

<!-- /repository only -->
## 3.0.0

The largest update so far: new screens, new rules and far more control without a
programmer. Nothing you entered is lost; the database is upgraded automatically.

### Before you update
- Run the new installer over the old version: `install.cmd` on Windows, `./install.sh` on
  Linux and Mac. It finds the earlier installation, makes a backup, keeps data and
  passwords, and goes back by itself if the new version does not start.
- Everybody signs in once more. Who still has a weak password chooses a new one.
- Roles can do what they could do before, with two exceptions: who only looks after assets
  sees the names of staff but no longer their records, and downloading lists needs its own
  permission. Several permissions were split into smaller ones, so have a look at **Roles**.
- A yearly budget now counts purchases of the present year only, a monthly one those of the
  present month. The sum of all years is shown as well.
- Programs that use the API must send `token: true` when they sign in.

### Installing and looking after it
- **One-click install** for Windows, Linux and Mac that looks for an earlier installation
  first. `--check` says whether everything is all right, `--domain` sets up https.
- **Backups** every day and by hand, with all files, restored on the screen or from the
  command line. Backups of earlier versions still work.
- **System health** in plain words, and help from the command line for a lost password.

### More control
- **Some 95 settings** with explanations, search and *Discard*. Parts you do not use can be
  switched off.
- **40 permissions** instead of 19, with explanations; exceptions for one person; people who
  look after several departments; assets limited to a department or to one's own.
- **Lists and fields:** leave types, kinds of document, ways to pay, asset categories,
  locations… and **own fields** for staff and assets.
- **Letters** such as salary certificates, with your own texts.
- Name, logo, colour, and light or dark background.

### Staff, attendance and leave
- All pages, reports, filters and downloads use the clock of the company, also on a phone or
  computer that is set to another time zone.
- Staff window with documents (end dates, reminders), assets, leave, pay, history, letters.
- Attendance by day, month and list; corrections that staff ask for; breaks, half days,
  overtime, check-in only from the office network, forgotten check-outs.
- Leave says what it costs before it is sent. Calendar, one or two approvals, notice, days
  carried over, share of the year for new staff.
- Announcements can ask for a confirmation. Messages to one person.

### Payroll
- The whole month on one page, with drafts; pay everybody at once; list for the bank.
- Allowances and deductions, salary by month, overtime, rounding.
- **Advances and loans**, repaid from the salary by themselves.

### Assets
- One window per asset with history, repairs and files; the same actions for many at once.
- **My assets:** staff ask for equipment, report problems, give back, confirm receipt.
- **Stock checks** with the camera of a phone, labels, regular services.
- After a repair the asset goes back to the person who had it.
- Deliveries in parts, budgets per month or year, software licences with names.

### Easier and faster
- **One search** (Ctrl+K) for people, assets, papers, settings, pages and actions.
- New look with charts for assets and staff, sortable tables, cards on phones; can be
  installed like an app. Nothing typed is lost without a question.
- Reports, payroll and the audit log are two to four times faster with many records.

### Security
- Two-step sign-in, signed-in devices that can be ended, blocking after wrong passwords,
  rules for passwords.
- Audit log with old and new values, and from where somebody signed in.
- Sign-in data is out of reach for scripts, the mail password is encrypted, uploads are
  checked by content.

### For developers
- `GUIDE.md`, `INSTALL.md`, `docs/DEVELOPER.md` and `docs/API.md` are new. A test compares the
  API page with the program.
- More than 290 tests and a browser test on every push, with Node 22, 24 and 26, and trials of both
  installers. All packages are up to date.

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
- Unit, API and browser smoke tests; an automatic check on Node 22 and 24.

### Removed
- `server.js`, `init-db.sql`, the IndexedDB cache, CDN scripts and leftover
  AI Studio configuration.
- Old loose documentation and `.txt` copies of scripts.
