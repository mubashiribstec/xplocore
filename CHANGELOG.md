# Changelog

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
