# Developer guide

How XploCore is built, where each rule lives, and how to change or extend it. Every
address of the API is in [API.md](./API.md).

1. [How it works](#1-how-it-works)
2. [Where things are](#2-where-things-are)
3. [Running and testing](#3-running-and-testing)
4. [Database](#4-database)
5. [Who may do what](#5-who-may-do-what)
6. [Recipe: a new list with its own page](#6-recipe-a-new-list-with-its-own-page)
7. [Recipes for smaller changes](#7-recipes-for-smaller-changes)
8. [Business rules](#8-business-rules)
9. [Pages](#9-pages)
10. [Before a release](#10-before-a-release) <!-- repository only -->

Before writing code, look whether an administrator can already do it: own fields,
lists, letters, roles, allowances and some 95 settings are changed in the program.

<!-- download only
> This download is the program without its automatic tests, so `npm test`, `npm run lint`
> and the folder `tests` mentioned below are not in it. Keep a list of what you change: a
> new version brings its own files, and your changes have to be made there again.
-->

## 1. How it works

```
Browser (React, src/)  ── /api ──▶  Express (server/)  ──▶  MariaDB
                                        ├─ uploads/   documents, pictures, logo
                                        └─ backups/   one .tar.gz a day
```

One Node process serves the API and the built pages from `dist/`.

**The server decides.** Permissions, whose data somebody sees, and all sums (leave,
attendance, payroll, budgets, state of an asset) are worked out in `server/`. The
pages only hide what a person cannot do. Never rely on a page for a rule.

### A request (`server/app.js`)

```
security headers → compression → JSON body (1 MB) → /health
/api
  /start  /settings  /settings/logo  /manifest     open to everybody (only what they may see)
  sign-in, forgotten password                       auth.publicRouter
  authenticate                                      session → live account → role → permissions
  own account, password, two-step sign-in           auth.sessionRouter
  requireSafeAccount                                a new password or second step comes first
  licence, then licenseGuard                        403 LICENSE_REQUIRED
  users, me, reports, time, payroll, documents, inventory, requests, search, admin…
  crud                                              every plain list
pages, then errorHandler
```

`req.user` holds everything the rules need:

```js
{ id, username, full_name, employee_id, role, roleLabel, isAdmin,
  department, departments,       // own one, and further ones they look after
  perms,                         // Set: role ± exceptions of this person, minus features that are off
  scope,                         // staff data:  ALL | DEPARTMENT | TEAM | SELF
  assetScope,                    // assets:      ALL | DEPARTMENT | SELF
  mustChangePassword, twoFactor, mustSetUpTwoFactor, sessionId }
```

Accounts, roles and sessions are cached for 30 seconds. After changing them call
`bumpUserCache(id)`, `bumpRoleCache()` or `sessions.forget()`.

### Signing in

Each signed-in device is a row in `sessions`. The browser holds a random token in a
cookie scripts cannot read; the database knows only its keyed hash. Because browsers
send cookies by themselves, every change must also carry the header
`X-Requested-With: XploCore`. Programs send `token: true` when signing in and use
`Authorization: Bearer <token>` instead.

### Errors

Throw `bad`, `forbidden`, `notFound` or `conflict` from `server/http.js` for
everything a person should read, in plain words. Anything else becomes "Something
went wrong" with a `request_id`; the details go to the log only. Wrap async routes
in `h(…)`.

### Saving

- `withTx(async conn => …)` runs in one transaction and is repeated after a deadlock.
  Things that must not happen twice, such as e-mails, go into `conn.afterCommit`
  (`notify` does that).
- Before checking "does it exist already?" for a person, call `lockPerson`.
- Pages send **only the fields that were changed**, so two people can work on the same
  record.
- Write to the log with `audit(req, action, table, id, details)`. Old and new values
  come from `changesOf(before, after)`; secrets are left out.

## 2. Where things are

```
server/
  license.js                                  checks licence keys, with the public key next to it
  index.js app.js config.js db.js http.js     start, order of the routes, .env, database, errors and limits
  migrations/  migrate.js  schema.js          tables; types and allowed columns are read from the real tables
  settings-fields.js  settings.js             every setting; its value
  authz/permissions.js                        every permission, and which list needs which one
  authz/features.js  authz/scope.js           parts that can be switched off; whose records
  auth/                                       sessions, passwords, two-step sign-in, middleware
  services/                                   the rules (chapter 8)
  routes/crud.js                              GET, POST, PUT, DELETE for all plain lists, with hooks
  routes/*.js                                 everything that is more than a plain list
  jobs.js  services/reminders.js              once an hour: leavers, raises, reminders, backup
  backup.js  archive.js  cli.js               backups; help from the command line
  csv.js  services/importer.js  search.js     import, export, search
src/
  App.tsx  Workspace.tsx  nav.ts              sign-in, frame, menu and pages
  api.ts  types.ts                            the only place that calls the server; types
  lib/                                        shared logic (store, dates, permissions, printing, address…)
  components/                                 one file per page or form; ui.tsx holds the shared parts
  styles/index.css  styles/dark.css           colours, tables, dark background
public/                                       icons, look.js (dark background before the first paint)
tests/                                        chapter 3
install.sh install.ps1 update.*               installing, updating, taking over
tools/licence-maker.html                      the owner's page that makes licence keys (README.md)
tools/make-download.mjs                       makes the ZIP a customer gets (README.md)
```

The first remark in each file says what it is for. The server is CommonJS
JavaScript, the pages are TypeScript.

## 3. Running and testing

```bash
docker run -d --name xplo-dev -p 127.0.0.1:3306:3306 -e MARIADB_ROOT_PASSWORD=root \
  -e MARIADB_DATABASE=smartstock -e MARIADB_USER=inventory_user -e MARIADB_PASSWORD=inventory_password mariadb:lts
npm ci
npm start            # server on :3000. Without a .env it uses exactly the database above
npm run dev          # pages on :5173, passes /api on to :3000
```

Sign in as `admin` / `admin`; a new password is asked for.

<!-- repository only -->
Then `node server/cli.js licence --create`. If `server/owner-key.txt` names a key, that is
refused: a new database works for 30 days, or empty the file on your computer only.
<!-- /repository only -->

<!-- repository only -->
| Command | |
| --- | --- |
| `npm run check` | types, code style, tests, build |
| `npm test` | without a database only the tests that need none |
| `TEST_DB_HOST=127.0.0.1 TEST_DB_USER=root TEST_DB_PASSWORD=root TEST_DB_PARALLEL=1 npm test` | all of them, side by side, in databases of their own (`smartstock_test_1`, …). **Every table in them is deleted first** |
| `BASE_URL=http://127.0.0.1:3000 npm run test:e2e` | the browser test: a fresh database, the built pages, Playwright. `ONLY=staff,phone` runs parts of it |
| `tests/install/docker.sh` | the installer with real containers; `… windows` for `install.ps1` |

| Tests | |
| --- | --- |
| `tests/server/unit.test.js`, `tests/src/lib.test.ts` | pure functions |
| `tests/server/security.test.js` | sign-in, permissions, settings, audit log |
| `tests/server/hr.test.js` | attendance, leave, payroll, loans, letters |
| `tests/server/assets.test.js` | life of an asset, requests, stock checks, budgets |
| `tests/server/backup.test.js`, `search.test.js`, `overview.test.js`, `screens.test.js` | as named |
| `tests/server/api.test.js`, `audit21.test.js`, `field.test.js` | faults found in earlier versions |
| `tests/server/licence.test.js` | licence keys, with and without an owner key |
| `tests/e2e/smoke.mjs` | clicks through the program, checks readability (axe), phones and the dark background |

Found a fault? Write the test first. `helpers.js` gives `boot()`, `mkUser()` and
`api('get', '/items', 'sara')`. GitHub runs everything on each push, on Node 22, 24
and 26, and once a week because of new security advisories.
<!-- /repository only -->

Helpful: every error answer has a `request_id` that is also in the log;
`node --inspect server/index.js` opens the debugger; the Audit log page shows what a
click really changed.

## 4. Database

- Tables: `settings`, `roles`, `users`, `sessions`, `login_attempts`, `employees`,
  `departments`, `employee_documents`, `letter_templates`, `attendance`,
  `attendance_delete_requests` (corrections), `leave_requests`, `leave_balances`,
  `shifts`, `holidays`, `salary_history` (payslips), `payroll_adjustments` (drafts),
  `salary_rates`, `salary_components`, `employee_components`, `loans`, `loan_payments`,
  `items` (assets, orders and kits), `movements`, `maintenance_logs`, `gate_passes`,
  `item_documents`, `requests`, `stock_checks`, `stock_check_lines`, `budgets`,
  `suppliers`, `licenses`, `license_seats`, `announcements`, `announcement_acks`,
  `notifications`, `reminders`, `lookup_options` (lists), `custom_fields`,
  `audit_logs`, `id_sequences`, `schema_migrations`.
- Ids come from `nextId(conn, table)`: `EMP-000042`, `IBS-AST-000123`. Only `roles`,
  `holidays`, `shifts` and `lookup_options` have ids chosen by people.
- There are no foreign keys; the hooks keep links right. Departments and suppliers are
  linked by **name**; the hooks follow a rename.
- A person is `employee_id`, or for old rows only `user_id`. Always go through
  `resolvePerson` and `personWhere` in `services/people.js`.
- Values of own fields are JSON in the column `custom`.

**Dates.** They travel as text, exactly as stored:

| Kind | Example | Written with |
| --- | --- | --- |
| Day | `2026-03-10` | `orgToday()` |
| Time on the clock of the company | `2026-03-10 09:05:00` | `orgNow()` |
| Moment in time (log, alerts, movements) | `2026-03-10T09:05:00Z` | `utcNow()`, column listed in `INSTANT_COLUMNS` in `schema.js`; which day it belongs to: `orgDay()`, `within()` |

In pages use `src/lib/dates.ts`; `new Date('2026-03-10')` is a day off in half of
the world.

**Migrations** are numbered files. They run once per database, at the start, under a
lock. Never change one that has been released. Write them so that running twice does
no harm (`addColumns`, `ensureTable`, `ensureIndex` in `helpers.js`,
`INSERT IGNORE`). What must also happen to data from an older **backup** goes into
`backfill`, which `up` calls as well.

## 5. Who may do what

1. **May they do it?** `CATALOG` in `server/authz/permissions.js` lists every permission
   with its explanation; the role editor is drawn from it. `IMPLIES` says what a
   permission brings along. Check with `requirePerm('inv.move')` on a route, or
   `can(req.user, 'inv.move')`.
2. **Whose records?** `server/authz/scope.js`: `personScope` and `employeeScope` for
   lists, `assertPersonInScope` for one record, `itemScope` and `assertItemInScope`
   for assets.
3. **Is that part switched on?** `authz/features.js`. The permissions of a part that is
   off count for nobody.

`MODULES` in `permissions.js` says for each plain list who may read and write it:

```js
suppliers: { read: ['sys.suppliers', 'inv.procure'], write: 'sys.suppliers' },
//  null = everybody who is signed in · 'key' · [any, of, these] · false = only through routes of its own
//  remove = more than writing is needed to delete · scoped = rows are filtered · feature = part it belongs to
```

Nobody may hand out, or change an account with, more than they have themselves:
`accessBeyond`, `assertMayControl` in `services/accounts.js`. All writes to `users` go
through that file.

In pages: `can('inv.move')`, `feature('gatepass')` and `isAdmin()` from
`src/lib/permissions.ts`. Never compare role names.

## 6. Recipe: a new list with its own page

Example: **Vehicles**, with the plate, the model and the end of the registration.

**1. Table:** `server/migrations/007_vehicles.js` (the next free number)

```js
'use strict';
const { ensureTable } = require('./helpers');

module.exports = {
  version: 7,
  name: 'vehicles',
  async up(conn) {
    await ensureTable(conn, 'vehicles', [
      ['id', 'VARCHAR(50) PRIMARY KEY'],
      ['plate', 'VARCHAR(30) NOT NULL'],
      ['model', 'VARCHAR(100)'],
      ['registered_until', 'DATE']
    ]);
  }
};
```

**2. Numbers:** in `server/ids.js` add to `CODES`: `vehicles: 'VEH'`

**3. Access:** in `server/authz/permissions.js` add to `MODULES`:

```js
  vehicles:      { read: 'inv.view', write: 'inv.manage' },
```

With that `GET`, `POST`, `PUT /:id` and `DELETE /:id` on `/api/vehicles`, pages, export,
types, allowed columns and the audit log work already.

**4. Rules:** in `server/services/lists.js` add, and name it in `module.exports`:

```js
const vehicles = {
  async check(conn, data, id) {
    if (!('plate' in data)) return;
    if (!filled(data.plate)) throw bad('The plate number is required');
    await unique(conn, 'vehicles', 'plate', data.plate, id, 'There is already a vehicle with this plate');
  },
  async beforeCreate(conn, req, data) { await this.check(conn, { plate: '', ...data }, ''); },
  async beforeUpdate(conn, req, data, cur) { await this.check(conn, data, cur.id); }
};
```

Hooks run in the same transaction as the write: `beforeCreate`, `afterCreate`,
`beforeUpdate`, `afterUpdate`, `beforeDelete`, `afterDelete`; `deny` names columns
nobody can set from outside. In `server/routes/crud.js` add to `SEARCHABLE`:
`vehicles: ['plate', 'model'],` and to `ORDER`: `vehicles: 'plate',`.

**5. Type and shared list:** in `src/types.ts`

```ts
export interface Vehicle { id: string; plate: string; model?: string | null; registered_until?: string | null }
```

and in `src/lib/store.tsx` add `vehicles: Vehicle[];` to `Data`, `vehicles: []` to
`EMPTY`, and `vehicles: 'inv.view'` to `READ`.

**6. Page:** `src/components/Vehicles.tsx`

```tsx
import React, { useState } from 'react';
import { Vehicle } from '../types.ts';
import { formatDate } from '../lib/dates.ts';
import { can } from '../lib/permissions.ts';
import { useOpened } from '../lib/route.ts';
import { useLists, useRemove, useSave } from '../lib/store.tsx';
import { matchesSearch } from '../lib/text.ts';
import { FormField } from './FieldControl.tsx';
import Modal from './Modal.tsx';
import PageSkeleton from './Skeleton.tsx';
import { Button, Card, EmptyRow, Menu, PageActions, SearchBox, SubmitButton, TableWrap, usePaged, useSorted } from './ui.tsx';

const VehicleForm: React.FC<{ vehicle?: Vehicle; onClose: () => void }> = ({ vehicle, onClose }) => {
  const [f, setF] = useState({ plate: vehicle?.plate || '', model: vehicle?.model || '', registered_until: vehicle?.registered_until || '' });
  const [save, busy] = useSave('vehicles');
  return (
    <Modal title={vehicle ? 'Edit vehicle' : 'New vehicle'} onClose={onClose}>
      <form className="space-y-5" onSubmit={async e => { e.preventDefault(); if (await save(vehicle, f)) onClose(); }}>
        <FormField def={{ key: 'plate', label: 'Plate', type: 'text', required: true, max: 30 }} value={f.plate} onChange={plate => setF({ ...f, plate })} />
        <FormField def={{ key: 'model', label: 'Model', type: 'text', max: 100 }} value={f.model} onChange={model => setF({ ...f, model })} />
        <FormField def={{ key: 'registered_until', label: 'Registered until', type: 'date' }} value={f.registered_until} onChange={registered_until => setF({ ...f, registered_until })} />
        <SubmitButton busy={busy} icon="fa-check">Save</SubmitButton>
      </form>
    </Modal>
  );
};

const Vehicles: React.FC<{ sub?: string }> = ({ sub }) => {
  const { vehicles, ready } = useLists('vehicles'), remove = useRemove('vehicles'), manage = can('inv.manage');
  const [search, setSearch] = useState(''), [form, setForm] = useState<{ vehicle?: Vehicle } | null>(null);
  const { rows, th } = useSorted(vehicles.filter(v => matchesSearch(search, [v.plate, v.model])), (v, k) => v[k as keyof Vehicle], 'plate');
  const paged = usePaged(rows);
  useOpened(sub, s => { if (manage) setForm({ vehicle: vehicles.find(v => v.id === s) }); }, ready);      // #/vehicles/new, #/vehicles/VEH-000001
  if (!ready) return <PageSkeleton />;
  return (
    <div className="space-y-5">
      <PageActions>{manage && <Button icon="fa-plus" onClick={() => setForm({})}>New vehicle</Button>}</PageActions>
      <SearchBox value={search} onChange={setSearch} label="Search vehicles" placeholder="Plate, model…" />
      <Card flush>
        <TableWrap label="Vehicles">
          <table className="data-table">
            <thead><tr>{th('plate', 'Plate')}{th('model', 'Model')}{th('registered_until', 'Registered until')}<th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {paged.rows.map(v => (
                <tr key={v.id}>
                  <td className="font-semibold text-slate-800">{v.plate}</td><td>{v.model || '—'}</td><td>{formatDate(v.registered_until)}</td>
                  <td className="text-right">{manage && <Menu label={`Actions for ${v.plate}`} items={[
                    { label: 'Edit', icon: 'fa-pen', onClick: () => setForm({ vehicle: v }) },
                    { label: 'Delete', icon: 'fa-trash', tone: 'danger', onClick: () => remove(v.id, v.plate) }
                  ]} />}</td>
                </tr>
              ))}
              {!rows.length && <EmptyRow span={4} icon="fa-car" title={vehicles.length ? 'Nothing found' : 'No vehicles yet'} />}
            </tbody>
          </table>
        </TableWrap>
        {paged.pager}
      </Card>
      {form && <VehicleForm vehicle={form.vehicle} onClose={() => setForm(null)} />}
    </div>
  );
};
export default Vehicles;
```

**7. Menu:** in `src/Workspace.tsx` add to `LOAD`:
`vehicles: () => import('./components/Vehicles.tsx'),` and in `src/nav.ts` to a group:

```ts
      { id: 'vehicles', icon: 'fa-car', label: 'Vehicles', permission: 'inv.view', words: 'car truck plate' },
```

**8. If wanted:** an entry in `TABLES` of `server/routes/search.js` (search at the top),
of `src/components/AuditLogViewer.tsx` (name in the audit log), a report in
`server/routes/reports.js`, a reminder in `server/services/reminders.js`, and
`IMPORTABLE` in `server/routes/admin.js` with headings in `services/importer.js`.

**9. Test** it in `tests/server/`: who may read and write, what is refused.

## 7. Recipes for smaller changes

| I want to… | Change |
| --- | --- |
| Add a setting | **One** entry in `server/settings-fields.js`. It is checked, stored and drawn from there. Read it with `settings.get().name`; in pages with `settingsNow().name` (only when `see` is `public` or `member`) |
| Add a field to a form | Migration with `addColumns` → type in `src/types.ts` → `FormField` in the form. (An administrator can add own fields without code.) |
| Make a column unchangeable from outside | `deny` in the hooks of the table |
| Add a permission | An entry in `CATALOG`, use it on a route, in `MODULES` or `nav.ts`; if built-in roles should have it, a migration (see `006_version_3.js`) |
| Add a part that can be switched off | An entry in `FEATURES` in `authz/features.js`, `feature:` in `MODULES` and `nav.ts` |
| Add an action ("lend an asset") | Function in `services/`, taking the transaction → route with `requirePerm`, `withTx`, `audit` → method in `src/api.ts` → button |
| Add a report | An entry in `REPORTS` in `routes/reports.js`: permission, columns, `rows()`. Screen, totals, print and CSV follow |
| Tell somebody something | `notify(conn, userId, { type, event, message, link })`; the event gets a setting with `event(…)` in `settings-fields.js` |
| Remind once | An entry in `services/reminders.js` |
| Understand another heading in imports | `HEADINGS` in `services/importer.js`; the first name is the one in the template |
| Add a word for letters | `values` in `services/letters.js` |
| Add a page to "Lists and fields" | `LIST_PAGES` in `src/nav.ts` and its editor in `components/Lists.tsx` |
| Add a main colour | `THEME_COLORS` in `src/types.ts` and `server/constants.js`, and its shades in `src/styles/index.css` |
| Change limits for requests | `server/http.js` |

## 8. Business rules

All in `server/services/`. They take the connection of the transaction, so an error
undoes everything.

| Question | Where |
| --- | --- |
| Which days does leave cost? Notice, overlap, year change | `leave.js`: `countedDays`, `assertInTime`, `assertNoOverlap`, `chargesOf` |
| Allowance, share for new staff, days carried over | `leave.js`: `byRule`, `figures` |
| Who decides, one or two approvals | `leave.js`: `TRANSITIONS`, `decide` |
| Late, night shift, half a day, closing a forgotten day | `attendance.js`: `classify`, `closing`, `isHalfDay`, `closeForgotten` |
| Corrections, months that are paid | `attendance.js`: `requestChange`, `decideChange`, `assertNotPaid` |
| Present, absent, overtime, unpaid days | `timesheet.js`: `summaryFor`, `attendanceStart` |
| Value of a day, joiners and leavers, rounding, net pay | `payroll.js`: `dayTerms`, `termsFor`, `workOut` |
| Salary from month to month, raises, allowances | `salaries.js` |
| Advances and instalments | `loans.js`: `dueIn`, `settle` |
| What may happen to an asset, and when | `inventory.js`: `receive`, `assign`, `giveBack`, `dispose`, `restore` |
| Repairs, gate passes, kits, budgets | `inventory.js`: `applyTicket`, `gatePassHooks`, `moveContents`, `checkBudget` |
| What staff ask for | `requests.js`: `ACTIONS` |
| Stock checks | `stockcheck.js` |
| Accounts and staff records | `accounts.js` |

Sums always come from the server. Pages send who, which month and what was typed in,
never a result.

## 9. Pages

- **Shared parts** are in `components/ui.tsx` (buttons, cards, tables, menus, badges,
  `money`, `useSorted`, `usePaged`), `FieldControl.tsx` (every kind of input),
  `Modal.tsx`, `Confirm.tsx` (questions; never `confirm()`), `Picker.tsx`, `Charts.tsx`.
- **Data:** `useLists('items')` loads a shared list once; `useSave`, `useRemove` and
  `changed('items')` refresh it and what depends on it. Other calls go through
  `apiService`. Use `useLatest` when the answer to an earlier question may arrive
  late, `useAsyncAction` so that a double click cannot send twice.
- **Address:** `#/items/IBS-AST-000012`. `go('items', id)` opens it, `useOpened` reacts to it.
- **Not saved yet:** dialogs ask by themselves; a page with inputs of its own calls
  `useUnsaved(changed)`.
- **Printing:** `lib/papers.ts` with the `html` tag from `lib/html.ts`, which escapes
  every value.
- **Colours:** `primary-…` follows the main colour; `slate`, `emerald`, `amber`, `rose`
  have a dark version. For something that must stay white use `bg-[#fff]`. Class names
  put together from parts must be in the list in `styles/index.css`.
- **Tables** become cards on phones; the last column has the menu.
- **Words:** plain ones. Say what happens, not how it is called inside.
- Scripts, styles, fonts and pictures come from the program itself; the
  Content-Security-Policy refuses everything else.

<!-- repository only -->
## 10. Before a release

1. `npm run check` with a test database, then the browser test on the built pages.
2. New columns or tables: a **new** migration, tried on a copy of real data.
3. `CHANGELOG.md`, `version` in `package.json` (`npm version --no-git-tag-version 3.4.0`).
4. Push, and wait until GitHub has checked everything, the installers included.
5. Update an installation with `./update.sh`. It makes a backup and goes back by itself
   when the new version does not start.
6. For customers: `npm run download`, and try the ZIP (README, "Selling it").

Going back by hand: install the older version again and restore the backup that was
made before the update. A backup made after it is refused by the older version.
<!-- /repository only -->
