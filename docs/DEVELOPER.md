# XploCore developer guide

For developers who need to change XploCore or add to it. It explains how the
code is organised, where each rule lives, and gives step-by-step recipes for the
most common changes. The endpoint list is in [`API.md`](./API.md).

- [1. Architecture](#1-architecture)
- [2. Folder layout](#2-folder-layout)
- [3. Running, testing and debugging](#3-running-testing-and-debugging)
- [4. Database](#4-database)
- [5. Permissions and data scope](#5-permissions-and-data-scope)
- [6. Recipe: add a new table / module](#6-recipe-add-a-new-table--module)
- [7. Recipe: other common changes](#7-recipe-other-common-changes)
- [8. Business rules and where to change them](#8-business-rules-and-where-to-change-them)
- [9. Runtime configuration (no code change)](#9-runtime-configuration-no-code-change)
- [10. Frontend conventions](#10-frontend-conventions)
- [11. Tests and CI](#11-tests-and-ci)
- [12. Release checklist](#12-release-checklist)

---

## 1. Architecture

```
Browser (React SPA, src/)  ──/api──▶  Express API (server/)  ──▶  MariaDB
                                          │
                                          └─ uploads/ (documents, asset images)
```

One Node process serves both the JSON API under `/api` and the built frontend
from `dist/`. There is no separate web server and no server-side rendering.

**Principle: the server decides.** Permissions, data scope, leave / attendance /
payroll maths and asset status changes are enforced in `server/`. The frontend
only hides what a user may not do; never rely on it for a rule.

### Request flow (`server/app.js`)

```
requestId → helmet (CSP) → compression → cors (dev only) → JSON body
  /health                                   public readiness probe
  /api
    GET /settings (optionalAuth)            branding for the login screen
    publicRouter                            login, forgot / reset password
    authenticate                            JWT + live user row + role
    sessionRouter                           /me, refresh, logout, change-password
    requirePasswordChanged                  blocks everything while a change is forced
    preLicenseRouter                        /license/activate
    licenseGuard                            403 LICENSE_REQUIRED without a valid licence
    settings, users, hr, inventory, notifications, admin, crud routers
  static files + SPA fallback ('/{*splat}')
  errorHandler
```

`authenticate` (`server/auth/middleware.js`) sets `req.user`:

```js
{ id, username, role, full_name, department, employee_id,
  isAdmin,            // role id === 'ADMIN'
  perms,              // Set of permission keys from roles.permissions
  scope,              // 'ALL' | 'DEPARTMENT' | 'TEAM' | 'SELF'
  mustChangePassword }
```

User and role rows are cached for 30 s; call `bumpUserCache(id)` /
`bumpRoleCache()` after changing them.

### Errors

Throw an `HttpError` (helpers `bad`, `forbidden`, `notFound`, `conflict` in
`server/http.js`) for anything the user should read. Anything else becomes a
generic 500 with a `request_id`; the detail goes to the server log only. Common
MariaDB errors (duplicate key, bad date…) are mapped to 400 / 409 automatically.
Wrap async handlers in `h(...)`.

### Sessions

JWT (HS256, 12 h) holding `{id, username, role, tv}`. `tv` must equal
`users.token_version`; logout, password change, role change or deactivation
increment it, which ends every session of that user. The browser keeps the token
in `localStorage` (`xplocore_token`) and refreshes it every 30 minutes.

---

## 2. Folder layout

```
server/
  index.js            start: assertProductionSafe → waitForDb → migrate → loadSchema → settings.load
  app.js              middleware and router order (see above)
  config.js           environment variables, production hard-fail
  db.js               pool, query(), withTx(fn), waitForDb()
  migrate.js          runs server/migrations/NNN_*.js once each
  migrations/         001_baseline, 002_authz_links_rules, 003_rename_xplocore, 004_audit_21, 005_field_test, helpers
  schema.js           column whitelist + type coercion (cleanRow), rowOut, insertSql / updateSql
  settings.js         cached settings row; brandingView / memberView / adminView
  time.js             orgNow / orgToday (organisation time zone) + date-string maths
  ids.js              nextId(conn, table): sequential ids (EMP-000042, IBS-AST-000123)
  license.js          verifyLicense / generateLicense
  jobs.js             hourly: leavers become inactive, clean-up of old audit entries / alerts
  csv.js mailer.js audit.js constants.js http.js
  auth/tokens.js      signToken / verifyToken, reset-token hashing
  auth/middleware.js  authenticate, optionalAuth, requirePasswordChanged, licenseGuard
  authz/permissions.js  ALL_PERMISSIONS, MODULES (per-table rules), can(), requirePerm()
  authz/scope.js      personScope / employeeScope SQL filters, assertPersonInScope
  services/           business rules, each function takes a transaction connection
    accounts.js         every write to a login, and login ↔ staff record sync
    importer.js         spreadsheet headings, dates and amounts → our columns
    people.js           shifts, holidays, resolvePerson (account ↔ staff record)
    leave.js  attendance.js  payroll.js  inventory.js  notify.js
  routes/
    me.js               home screen data, own payslips     reports.js   report definitions
    auth.js  settings.js  users.js  hr.js  inventory.js  notifications.js  admin.js
    crud.js             generic GET / POST / PUT / DELETE for every table in MODULES, with HOOKS
src/
  main.tsx            entry: fonts, icons, styles, ErrorBoundary
  App.tsx             session, data loading, routing by URL hash, modals
  nav.ts              every screen: id, icon, label, required permission
  api.ts              the only place that calls fetch()
  types.ts            shared types, PERMISSION_GROUPS, DATA_SCOPES, THEME_COLORS
  lib/                dates.ts  html.ts  permissions.ts  stock.ts  useAsyncAction.ts
  components/         one file per screen or form; ui.tsx = shared parts, Confirm.tsx = dialogs
  styles/index.css    Tailwind entry, theme palette, animations, colour safelist
tests/
  server/unit.test.js   pure backend logic        server/*.test.js     API against MariaDB
  src/lib.test.ts       frontend helpers           e2e/smoke.mjs        Playwright browser run
docs/                 this guide and the API reference
```

The server is CommonJS JavaScript; the frontend is TypeScript (ES modules).

---

## 3. Running, testing and debugging

```bash
npm ci
cp .env.example .env        # DB_HOST, DB_PORT, DB_PASSWORD at least
npm start                   # API on :3000; creates / migrates the schema
npm run dev                 # Vite on :5173 with hot reload, proxies /api → :3000
```

A throw-away database:

```bash
docker run -d --name xplo-dev-db -p 127.0.0.1:3306:3306 \
  -e MARIADB_ROOT_PASSWORD=root -e MARIADB_DATABASE=smartstock \
  -e MARIADB_USER=inventory_user -e MARIADB_PASSWORD=inventory_password mariadb:lts
```

First login is `admin` / `admin` (forced change). In development the licence
secret has a built-in default, so a key is simply:

```bash
node generate_license.js <SYSTEM_ID shown on the activation screen>
```

| Command | Use |
| --- | --- |
| `npm run typecheck` | TypeScript, frontend |
| `npm run lint` | ESLint, backend + frontend |
| `npm test` | unit tests; add `TEST_DB_HOST=… TEST_DB_PORT=… TEST_DB_NAME=…` to include the API suite (**it drops every table in that database**) |
| `npm run build` | production frontend into `dist/` |
| `npm run check` | all of the above |
| `BASE_URL=http://127.0.0.1:3000 npm run test:e2e` | browser smoke test; needs a fresh database and the built frontend |

Debugging tips:

- Every error response carries `request_id`; the same id prefixes the server log line.
- `GET /health` → `{"status":"ok","db":true}` once migrations and settings are loaded.
- Start the API with `node --inspect server/index.js` to attach a debugger.
- In development `CORS_ORIGIN` defaults to `*` and rate limits still apply
  (240 writes / minute per user, 10 logins / 15 minutes per IP + username).
- The audit log (`audit_logs`, screen "Audit Log") records who did what.

---

## 4. Database

### Tables

| Area | Tables |
| --- | --- |
| System | `settings` (single row `GLOBAL`), `roles`, `lookup_options`, `audit_logs`, `notifications`, `id_sequences`, `schema_migrations` |
| People | `users` (logins), `employees` (staff records, `user_id` links to the login), `departments`, `shifts`, `holidays`, `employee_documents`, `announcements` |
| HR | `attendance`, `attendance_delete_requests`, `leave_requests`, `leave_balances`, `salary_history` |
| Inventory | `items` (assets, kits via `is_kit` / `kit_parent_id`), `movements` (ledger), `maintenance_logs`, `gate_passes`, `budgets`, `suppliers`, `licenses` |

Conventions:

- Primary keys are strings generated by `nextId` (`EMP-000001`, `LV-000007`,
  `<prefix>-AST-000123`). `roles`, `holidays`, `shifts` and `lookup_options` use
  keys chosen by the admin ("natural key" tables).
- There are no foreign-key constraints; links are kept consistent in code
  (hooks in `routes/crud.js`, delete handlers in `routes/users.js`).
- Some links are by **name** for historic reasons: `department` on users /
  employees / items, `items.supplier`. Renames are cascaded in the hooks.
- A person is identified by `user_id` and / or `employee_id` on HR rows. Always
  go through `resolvePerson` / `personWhere` (`services/people.js`).

### Dates and times — read this before touching a date

The pool uses `dateStrings: true`, so the API sends exactly what is stored.

| Kind | Stored as | Sent as | Examples |
| --- | --- | --- | --- |
| Business date | `DATE` | `'2026-03-10'` | `joining_date`, `purchaseDate`, `leave_requests.start_date` |
| Business time (organisation wall clock) | `DATETIME` | `'2026-03-10 09:05:00'` | `attendance.check_in`, `announcements.expires_at` |
| Instant (UTC) | `DATETIME` in UTC | `'2026-03-10T09:05:00Z'` | `audit_logs.timestamp`, `movements.date`, `notifications.timestamp` |

Instant columns are listed in `INSTANT_COLUMNS` in `server/schema.js`; add a new
one there and write it with `utcNow()`. Business "now" is `orgNow()` /
`orgToday()` (uses `settings.timezone`). On the client never call
`new Date('2026-03-10')`; use `parseDate`, `formatDate`, `ymdLocal` from
`src/lib/dates.ts`.

### Adding a migration

Create `server/migrations/006_<name>.js` (next free number):

```js
'use strict';
const { addColumns, ensureIndex, ensureTable } = require('./helpers');

module.exports = {
  version: 4,
  name: 'employee_phone',
  async up(conn) {
    await addColumns(conn, 'employees', [['phone', 'VARCHAR(50)']]);
    await ensureIndex(conn, 'employees', 'idx_employees_phone', 'phone');
  }
};
```

Rules:

- **Never edit a migration that has shipped**; add a new one.
- Write it idempotently (`ADD COLUMN IF NOT EXISTS`, `INSERT IGNORE`): DDL is
  not transactional, so a half-applied migration is simply run again.
- It runs once per database, on start, under a lock (safe with several instances).
- A new column is writable through the generic API as soon as it exists
  (`schema.js` reads the real columns at start). To make it server-managed, add
  it to the table's `deny` list in `HOOKS` (`routes/crud.js`).
- Add the field to the TypeScript type in `src/types.ts`.

---

## 5. Permissions and data scope

### The two questions

1. **May this role do it?** → a permission key in `roles.permissions`
   (comma separated). List: `ALL_PERMISSIONS` in `server/authz/permissions.js`,
   mirrored for the UI in `PERMISSION_GROUPS` in `src/types.ts`.
2. **Whose records?** → `roles.scope` (`ALL`, `DEPARTMENT`, `TEAM`, `SELF`),
   applied to HR tables only.

`ADMIN` bypasses both. On the client `can('key')` (`src/lib/permissions.ts`)
answers from the session returned by `GET /api/me`; the administrator's
permission list is `['*']`.

### Per-table rules

`MODULES` in `server/authz/permissions.js`:

```js
employees: { read: ['hr.view', 'hr.salaries', 'inv.manage'], write: 'hr.employees.manage', scoped: 'employee' },
```

- `read` / `write`: `null` = any signed-in user, `'key'`, `['a','b']` = any of,
  `false` = no generic writes (the table has dedicated routes).
- `scoped`: `'person'` (rows with `user_id` / `employee_id`), `'employee'` (the
  employees table), `'request'` (attendance delete requests).

Generic routes in `routes/crud.js` apply these automatically, including CSV
export. Dedicated routes use `requirePerm('key')` and, for HR data,
`assertPersonInScope(conn, req.user, { user_id, employee_id })`.

### Adding a permission

1. Add the key to `ALL_PERMISSIONS` (`server/authz/permissions.js`).
2. Add it to a group in `PERMISSION_GROUPS` (`src/types.ts`) with label and description.
3. Use it: `requirePerm('x.y')` on a route, a `MODULES` rule, `can('x.y')` in a
   component, `permission` in `src/nav.ts`.
4. If built-in roles should get it, add a migration that appends it (copy the
   loop in `002_authz_links_rules.js`). Admins can also tick it in Role Management.

`tests/server/unit.test.js` fails if a `MODULES` rule names an unknown key.

---

## 6. Recipe: add a new table / module

Example: a **Vehicles** list with a driver and a registration expiry.

**1. Migration** — `server/migrations/006_vehicles.js`

```js
'use strict';
const { ensureTable } = require('./helpers');
module.exports = {
  version: 4, name: 'vehicles',
  async up(conn) {
    await ensureTable(conn, 'vehicles', [
      ['id', 'VARCHAR(50) PRIMARY KEY'],
      ['plate', 'VARCHAR(30) NOT NULL'],
      ['model', 'VARCHAR(100)'],
      ['driver_employee_id', 'VARCHAR(50)'],
      ['registration_expiry', 'DATE'],
      ['is_active', 'BOOLEAN DEFAULT TRUE']
    ]);
  }
};
```

**2. Id prefix** — `server/ids.js`, add to `CODES`: `vehicles: 'VEH'`.

**3. Access rule** — `server/authz/permissions.js`, add to `MODULES`:

```js
vehicles: { read: 'inv.view', write: 'inv.manage' },
```

That alone gives you `GET /api/vehicles` (search, paging), `POST`, `PUT /:id`
(partial update), `DELETE /:id`, with whitelisting, type coercion and audit log.

**4. Validation and side effects** — `server/routes/crud.js`, add to `HOOKS`:

```js
vehicles: {
  async beforeCreate(conn, req, data) {
    if (!String(data.plate || '').trim()) throw bad('Plate number is required');
    const dupe = await conn.query('SELECT 1 FROM vehicles WHERE plate = ?', [data.plate]);
    if (dupe.length) throw conflict('That plate is already registered');
  },
  async beforeUpdate(conn, req, data, cur) { /* validate changed fields */ },
  async afterDelete(conn, req, cur) { /* clean up links */ }
},
```

Hooks run inside the same transaction as the write. Available: `deny`
(columns clients may not set), `idKind`, `beforeCreate`, `afterCreate`,
`beforeUpdate(data, cur)`, `afterUpdate(row, cur)`, `beforeDelete`, `afterDelete`.
Also add search columns to `SEARCHABLE`, a default sort to `ORDER`, and a date
column to `DATE_COLUMN` if the list should filter by `?from=&to=`.
For import / export add the table to `IMPORTABLE` / it is exportable by default
(`server/routes/admin.js`).

**5. Types** — `src/types.ts`

```ts
export interface Vehicle { id: string; plate: string; model?: string; driver_employee_id?: string | null; registration_expiry?: string | null; is_active?: boolean }
```

**6. Screen** — `src/components/VehicleList.tsx`. For a simple list reuse
`GenericListView`; for a form use `Field`, `SubmitButton`, `inputCls` from
`ui.tsx` and `useAsyncAction`. Data calls:

```ts
const rows = await apiService.get<Vehicle>('vehicles');
await apiService.create('vehicles', { plate, model });          // server assigns the id
await apiService.update('vehicles', id, { model });             // only these fields change
await apiService.del('vehicles', id);
```

**7. Menu and routing** — `src/nav.ts`, add to a group:

```ts
{ id: 'vehicles', icon: 'fa-car', label: 'Vehicles', permission: 'inv.view' },
```

and in `src/App.tsx`: a `lazy(() => import('./components/VehicleList.tsx'))`
line and a `case 'vehicles':` in `renderModule()`. If several screens need the
data, also add it to `COLLECTION_READ`, `setters` and a `useState` in `App.tsx`
so `refresh(['vehicles'])` keeps it current.

**8. Tests** — add a `describeDb` block to `tests/server/api.test.js`
(permissions, validation, partial update) and run `npm run check`.

---

## 7. Recipe: other common changes

| I want to… | Change |
| --- | --- |
| Add a field to an existing form | migration (`addColumns`) → type in `src/types.ts` → input in the component. No server change unless it needs validation (`HOOKS`). |
| Make a field read-only for clients | add it to the table's `deny` in `HOOKS` |
| Add a business action (e.g. "lend asset") | function in a `services/*.js` file taking `(conn, user, id, body)` → route in `routes/inventory.js` or `routes/hr.js` wrapped in `withTx` + `requirePerm` + `logAudit` → method in `src/api.ts` → button |
| Add a setting | column via migration → default in `server/settings.js` (`cache`) → add to `MEMBER` or `ADMIN_EXTRA` there → validator in `SettingsPatch` (`routes/settings.js`) → field in `SettingsModule.tsx` and its `EDITABLE` list → `SystemSettings` type |
| Add a dropdown list admins can edit | new category string in `LOOKUP_CATEGORIES` (`src/types.ts`) → seed rows by migration → `apiService.getLookups('CATEGORY')` in the form |
| Add a theme colour | `THEME_COLORS` in `src/types.ts` **and** `server/constants.js` → a `[data-theme="x"]` block and the colour in both `@source inline` lines of `src/styles/index.css` |
| Add an attendance status | `STATUSES` in `services/attendance.js` and `AttendanceModule.tsx`; decide how `monthlySummary` counts it; colour in `ui.tsx` `STATUS_TONE` |
| Add an asset status | `STATUS` in `services/inventory.js`, `ItemStatus` in `src/types.ts`, colour in `ui.tsx`; review `isActiveAsset` / `isInStock` in `src/lib/stock.ts` |
| Send a notification | `notify(conn, recipientUserId, { sender, message, type })` from `services/notify.js` (also e-mails when SMTP is set) |
| Add an importable table | `IMPORTABLE`, `REQUIRED`, optional `IMPORT_DENY` in `routes/admin.js`; pass `canImport` to `GenericListView` |
| Change the password policy | `MIN_PASSWORD` / `validatePassword` in `routes/auth.js` and the `minLength` in the three password forms |
| Change session length | `TOKEN_TTL` in `auth/tokens.js` and the refresh interval in `App.tsx` |
| Change rate limits | `server/http.js` |

---

## 8. Business rules and where to change them

All in `server/services/`. Each function receives a transaction connection, so
a thrown error rolls everything back.

### Leave — `leave.js`

| Rule | Where |
| --- | --- |
| Which days count (shift working days minus holidays) | `listWorkingDays`, `isWorkingDay` in `people.js` |
| Balance check, pending days reserved | `assertBalance`, `pendingDays` |
| Default allowance when no row exists | `defaultDays` (leave type, else `settings.default_leave_days`) |
| Overlap rule | `assertNoOverlap` |
| Allowed status changes | `TRANSITIONS` (`PENDING → APPROVED / REJECTED`, `APPROVED → CANCELLED`) |
| Who may decide (not own leave unless admin, inside scope) | `decide` |
| Leave type without a balance limit | constant `UNPAID` |
| Which year is charged (split at New Year) | `chargesOf`, column `days_next_year` |
| Who is notified | end of `create` and `decide` |

### Attendance — `attendance.js`

| Rule | Where |
| --- | --- |
| Server time vs device time (`timezone_confirmed`) | `stampNow` |
| Late / present, night shifts | `classify` |
| One record per day, check-out window, minimum hours | `checkIn`, `checkOut` |
| Manual entries by managers | `prepareManual` (called from `HOOKS.attendance`) |
| Removal requests | `requestDelete`, `decideDelete` |
| Absences, unpaid days, day codes (P L D V U A H O) | `summaryFor` (any period), `monthlySummary` |

Unpaid days are added up in `summaryFor`: absent and unpaid-leave days, half days
not covered by leave. `attendanceStart` decides from when a person can be absent. Payroll uses that number.

### Payroll — `payroll.js`

| Rule | Where |
| --- | --- |
| Employed in the month (joining / leaving date) | `employedIn` |
| Pro-rata salary, probation, provident fund, increment due | `termsFor` |
| Suggested deduction (salary ÷ working days × unpaid days) | `preview` |
| Net pay formula, one payslip per month, no future months | `pay` |
| Yearly increment (percent from settings, once per 12 months) | `increment` |

Amounts are always computed on the server; the client sends only
`employee_id`, `month`, `bonus`, `deduction`.

### Inventory — `inventory.js`

| Rule | Where |
| --- | --- |
| Status flow: receive / assign / return / sell or scrap | `receive`, `assign`, `giveBack`, `dispose` |
| Kits move with their contents | inside `assign` / `giveBack` |
| Maintenance ticket ↔ asset status | `applyMaintenance`, `hasOpenTicket` |
| Gate pass open / close | `gatePassHooks`, `closeGatePass`, `markReturned` |
| Budget "spent" and over-limit warning | `recomputeBudget`, `budgetWarning` |
| Ledger entry format | `addMovement` |
| Validation on generic asset saves | `itemHooks` |

### Accounts — `accounts.js`

| Rule | Where |
| --- | --- |
| Columns shared by login and staff record | `SHARED`, `syncEmployee`, `syncAccount` |
| Who may grant a role / control a login | `accessBeyond`, `assertMayAssignRole`, `assertMayControl` |
| Last administrator stays | `assertNotLastAdmin` |
| Staff-record edits that reach a login | `assertMayEditLinkedStaff` |

Screens, the Staff Directory and imports all go through these functions. Never
write to `users` from anywhere else.

### Imports — `importer.js`

To understand another heading, add it to `HEADINGS`; the first name of each column
is the one used in the template.

### Reports — `routes/reports.js`

Add an entry to `REPORTS` (permission, columns, `rows()`); the screen, totals,
print view and CSV follow from it. `rows()` must apply the data scope.

### Concurrency

`withTx` runs at READ COMMITTED and repeats the function after a deadlock, so
queue side effects such as
e-mails in `conn.afterCommit`. Before a "does it exist already?" check for a person,
call `lockPerson`.

---

## 9. Runtime configuration (no code change)

Administrators change these in the app; do not hard-code them.

| What | Where in the app | Stored in |
| --- | --- | --- |
| Name, logo icon, theme colour, currency, time zone, working hours | Settings | `settings` |
| Default leave days, payroll rules (PF amount / percent, PF eligibility, probation, increment %) | Settings | `settings` |
| Asset tag prefix, public URL, SMTP | Settings | `settings` |
| Leave types, asset categories, issue types, document types, holiday types | Settings → lists | `lookup_options` |
| Shifts (start, end, grace, working days) and holidays | Settings | `shifts`, `holidays` |
| Roles, their permissions and data scope | Roles & Permissions | `roles` |
| Departments, budgets, suppliers | their own screens | — |

Read settings on the server with `settings.get()`; after writing use
`settings.update(patch)` so the cache stays correct.

---

## 10. Frontend conventions

- **Data access** only through `apiService` (`src/api.ts`). Errors are
  `ApiError` with the server's message; show them with `toast.error(err.message)`.
- **Create vs update**: `create()` when there is no id, `update(id, patch)` with
  only the changed fields. Never generate ids in the browser. Natural-key tables
  use `genericSave(table, data, { isNew })`.
- **Permissions**: `can('key')`; never compare role names.
- **Forms**: `Field`, `inputCls`, `SubmitButton`, `StatusBadge`, `money` from
  `components/ui.tsx`; wrap submit handlers in `useAsyncAction` so a double
  click cannot submit twice. Use `Button` / `IconButton` for buttons.
- **Tables**: `TableWrap` + `className="data-table"`; on phones each row becomes a
  labelled card (`stack={false}` turns that off). `Pager` + `getPaginated` for
  lists that grow without limit.
- **Questions**: `await confirmDialog({...})` / `promptDialog({...})`, never the
  browser's `confirm` / `prompt`.
- **Accessibility**: the browser test runs axe on every screen; text is at least
  12 px and `slate-500` or darker.
- **Dates**: `src/lib/dates.ts` only (`formatDate`, `formatDateTime`,
  `todayYmd`, `toYmd`, `daysBetween`, `monthKey`).
- **Printing**: build markup with the `html` tag from `src/lib/html.ts` (it
  escapes every value; wrap trusted fragments in `raw()`), then
  `printDocument({ title, body })`. No inline scripts — the CSP blocks them.
- **Theme**: use `primary-50 … primary-900` classes for the accent colour; they
  follow the Settings theme through CSS variables. A colour class built at
  runtime (`` `bg-${color}-500` ``) only works for the colours and shades listed
  in the `@source inline` lines of `src/styles/index.css`.
- **Stock numbers**: `isActiveAsset`, `stockByCategory`, `lowStock` in
  `src/lib/stock.ts` are the single definition used by badge, dashboard and reorder.
- **Screens are lazy-loaded** in `App.tsx`; after a change that affects shared
  data call the `onUpdate` / `refresh([...])` passed by `App`. List the
  collections a new screen needs in `TAB_DATA`.
- **Content-Security-Policy**: no CDN scripts, fonts or images. Add packages
  with npm and import them; external hosts must be added to the CSP in
  `server/app.js` deliberately.
- **Icons**: Font Awesome Free solid / regular (`fas fa-…`), bundled locally.

---

## 11. Tests and CI

| Suite | File | Needs |
| --- | --- | --- |
| Backend logic | `tests/server/unit.test.js` | nothing |
| API regression (security, leave, attendance, payroll, assets, backup…) | `tests/server/api.test.js`, `audit21.test.js`, `field.test.js` | MariaDB via `TEST_DB_*` |
| Frontend helpers | `tests/src/lib.test.ts` | nothing |
| Browser smoke | `tests/e2e/smoke.mjs` | running server, fresh DB, Playwright |

When you fix a bug, add the case to `api.test.js` first; the helper
`api(method, url, who)` signs requests as `admin`, `hr`, `mgr`, `sara` (staff),
`bob`, `aud` (custom role).

`.github/workflows/ci.yml` runs on every push: typecheck, lint, tests with a
MariaDB service, build and `npm audit` on Node 22 and 24; the browser test; and
`docker compose up` with a health check. It also runs weekly, so new security
advisories in dependencies are noticed.

---

## 12. Release checklist

1. `npm run check` with `TEST_DB_HOST` set — everything green.
2. New schema? A **new** numbered migration, idempotent, tested against a copy
   of a production database (start the server on the copy and read the log).
3. New permission? In `ALL_PERMISSIONS`, `PERMISSION_GROUPS`, and a migration if
   built-in roles need it.
4. New setting? In `settings.js`, `SettingsPatch`, `SettingsModule.tsx`.
5. Run the browser smoke test on the production build.
6. Update `CHANGELOG.md`, bump `version` in `package.json`.
7. Deploy: take a backup (Settings → Backup), then `./update.sh`
   (`docker compose up -d --build`); check `/health` and the server log for
   `[migrate] applying …` lines.
8. Rollback: redeploy the previous commit. Migrations only add things, so the
   older code keeps working; restore the backup only if data was changed wrongly.
