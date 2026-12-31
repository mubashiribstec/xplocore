# API

Everything the pages do goes through this API, so other programs can do the same.
All addresses start with `/api`; JSON in, JSON out.

- [Signing in from a program](#signing-in-from-a-program)
- [Answers and errors](#answers-and-errors)
- [Plain lists](#plain-lists)
- [Addresses](#addresses): [own account](#own-account), [accounts and roles](#accounts-and-roles),
  [staff](#staff), [attendance](#attendance), [leave](#leave), [payroll](#payroll), [assets](#assets),
  [requests and stock checks](#requests-and-stock-checks), [alerts, search, reports](#alerts-search-reports),
  [settings](#settings), [administration](#administration)

A test compares this page with the program: an address that is missing here, or that is
gone, makes `npm test` fail.

## Signing in from a program

Make an account for the program, with a role that has only what it needs.

```bash
TOKEN=$(curl -s https://assets.example.com/api/login -H 'Content-Type: application/json' \
  -d '{"username":"reports","password":"…","token":true}' | jq -r .token)

curl -s "https://assets.example.com/api/employees?page=1&limit=100" -H "Authorization: Bearer $TOKEN"
```

The token works until it has not been used for the time set under Settings → Security.
`POST /logout` ends it. It has the same rights as the account: permissions, whose data,
and parts that are switched off count here too.

Browsers get a cookie instead. Requests with that cookie that change something also need
the header `X-Requested-With: XploCore`.

## Answers and errors

Errors look like `{ "error": "What is wrong, in plain words", "code"?, "field"?, "request_id"? }`.

| Status | Meaning |
| --- | --- |
| 400 | Something in the request is not right |
| 401 | Not signed in, or the session has ended |
| 403 | Not allowed, not your data, or part switched off. `code`: `PASSWORD_CHANGE_REQUIRED`, `TWO_FACTOR_SETUP_REQUIRED`, `LICENSE_REQUIRED` |
| 404 / 409 | Not there / does not fit (exists already, already paid, overlaps…) |
| 413 / 429 | Too large / too many requests (240 changes a minute per person, 10 wrong sign-ins in 15 minutes) |
| 503 | Starting, or a backup is being restored |

- Days are `2026-03-10`, months `2026-03`. Attendance times are the clock of the company,
  `2026-03-10 09:05:00`; other times are UTC with a `Z`.
  Days in `from` and `to` are days of the company. Downloads (CSV) show all times
  as the clock of the company did.
- `PUT` changes only the fields you send. Fields you may not see are left out of answers;
  sending one you may not change is refused or ignored.
- Creating answers `201 { "success": true, "id": "…", "warning"? }`.
- Files are sent as `multipart/form-data` in the field `file`, 10 MB at most.

## Plain lists

`GET /name`, `POST /name`, `PUT /name/:id`, `DELETE /name/:id` for each of these. *Read* and
*change* name the permission; several with "or" mean one is enough; "everybody" means
signed in; "—" means there are special addresses for it, below.

| Name | Read | Change | |
| --- | --- | --- | --- |
| `departments` | everybody | `hr.departments` | A new name is followed everywhere |
| `employees` | `hr.view` or `hr.salaries.view` | `hr.employees.manage`; delete `hr.employees.delete` | Staff records |
| `roles` | `system.roles`, `hr.users` or `hr.announce` | `system.roles` | `permissions` separated by commas, `scope`, `asset_scope` |
| `attendance` | `hr.attendance` | `hr.attendance.manage` | |
| `attendance_delete_requests` | `hr.attendance` | — | Corrections asked for |
| `leave_requests` | `hr.leaves` | — | |
| `holidays`, `shifts` | everybody | `hr.calendar` | |
| `salary_history` | `hr.salaries.view` | — | Payslips |
| `salary_components` | `hr.salaries.view` | `hr.salaries.edit` | Allowances and deductions |
| `loans` | `hr.loans` | — | |
| `announcements` | everybody, those meant for them | `hr.announce` | |
| `items` | `inv.view`, `inv.procure`, `inv.maintenance`, `inv.move` or `inv.requests` | `inv.manage` or `inv.procure`; delete `inv.delete` or `inv.procure` | Assets, orders, kits. State and holder change only through the actions below |
| `movements` | `inv.view` or `inv.move` | — | Written by the program |
| `maintenance_logs` | `inv.maintenance` or `inv.view` | `inv.maintenance` | Changes the state of the asset too |
| `gate_passes` | `inv.view` or `inv.move` | `inv.move` | |
| `requests` | `inv.requests` | — | |
| `stock_checks` | `inv.stockcheck` | — | |
| `budgets` | `inv.budget` or `inv.procure` | `inv.budget` | `spent_amount` is worked out |
| `suppliers` | `sys.suppliers`, `inv.procure`, `inv.view` or `sys.licenses` | `sys.suppliers` | |
| `licenses` | `sys.licenses` | `sys.licenses` | |
| `lookup_options`, `custom_fields` | everybody | `system.lists` | Lists, own fields |
| `letter_templates` | `hr.letters` or `system.lists` | `system.lists` | |

**Choosing rows:** `?search=` (every word must be found), `?status=OPEN,PENDING`, `?from=&to=`
(lists with a date), `?is_active=1`, and exact values for `id`, `user_id`, `employee_id`,
`itemId`, `item_id` (movements), `category`, `department`, `assigned_employee_id`, `month`,
`entity`. **Order:** `?sort=name&dir=desc`.

**Pages:** with `?page=1&limit=50` (500 at most) the answer is
`{ "data": [], "total": 0, "page": 1, "limit": 50 }`, without `page` a plain list of 20,000 rows
at most.

`roles`, `holidays`, `shifts` and `lookup_options` have ids you choose: `PUT /roles/AUDITOR?upsert=1`
creates or changes.

## Addresses

### Own account

| | | Needs | |
| --- | --- | --- | --- |
| GET | `/start` | nothing | Settings and, when signed in, the account in one answer |
| POST | `/login` | nothing | `{ username, password, code?, remember?, token? }`. Answers `{ two_factor_required: true }` when `code` is missing |
| POST | `/logout` | everybody | Ends this session |
| POST | `/forgot-password` | nothing | `{ username? or email? }`. The answer never tells whether the account exists |
| POST | `/reset-password` | nothing | `{ token, newPassword }` |
| GET | `/me` | everybody | `user`, `permissions`, `features`, `scope`, `asset_scope`, `departments`, `role` |
| POST | `/me` | everybody | `{ full_name?, email?, phone?, address?, emergency_contact?, current_password? }` |
| POST | `/users/change-password` | everybody | `{ currentPassword, newPassword }`. Signs out all other devices |
| GET | `/me/sessions` | everybody | Signed-in devices |
| DELETE | `/me/sessions/:id` | everybody | |
| POST | `/me/sessions/end-others` | everybody | |
| POST | `/two-factor/setup` | everybody | `{ password }` → `{ secret, uri }` |
| POST | `/two-factor/enable` | everybody | `{ code }` → `{ recovery_codes }` |
| POST | `/two-factor/recovery-codes` | everybody | `{ password }` → new codes |
| POST | `/two-factor/disable` | everybody | `{ password }` |
| GET | `/home` | everybody | What the Home page shows |
| GET | `/my/contact` | everybody | Own phone, address, emergency contact |
| GET | `/my/payslips` | everybody | |
| GET | `/my/loans` | everybody | With repayments |
| GET | `/my/assets` | everybody | What the person has, and own requests |
| POST | `/my/assets/:id/confirm` | everybody | "I have received this" |

### Accounts and roles

| | | Needs | |
| --- | --- | --- | --- |
| GET | `/users` | `hr.users` | |
| POST | `/users` | `hr.users` | `{ username, password, full_name, role, department?, employee_id?, … }`. Makes the staff record too, or connects `employee_id` |
| PUT | `/users/:id` | `hr.users` | Also `permission_overrides: { add: [], remove: [] }` and `scope_departments: []` |
| DELETE | `/users/:id` | `hr.users` | The staff record stays, inactive |
| POST | `/users/:id/reset-link` | `hr.users` | `{ link, emailed }`, valid for one hour |
| POST | `/users/:id/sign-out` | `hr.users` | On all devices |
| POST | `/users/:id/unlock` | `hr.users` | After too many wrong passwords |
| POST | `/users/:id/reset-two-factor` | `hr.users` | |
| GET | `/directory` | everybody | Names, departments and who reports to whom |
| GET | `/permissions` | `system.roles` or `hr.users` | Every permission with its explanation; roles the caller may give |

### Staff

| | | Needs | |
| --- | --- | --- | --- |
| GET | `/overview/staff` | `hr.view` | Numbers and charts |
| GET | `/employees/:empId/assets` | own, or `hr.view` | |
| GET | `/employees/:empId/documents` | own, or `hr.documents` | |
| POST | `/employees/:empId/documents` | `hr.documents` | `file`, `type`, `title?`, `expires_on?` |
| GET | `/employee-documents/:docId` | own, or `hr.documents` | The file |
| PUT | `/employee-documents/:docId` | `hr.documents` | `{ type?, title?, expires_on? }` |
| DELETE | `/employee-documents/:docId` | `hr.documents` | |
| GET | `/employees/:empId/letters/:templateId` | `hr.letters` | The letter, filled in |
| POST | `/announcements/:id/ack` | everybody | "I have read this" |
| GET | `/announcements/:id/acks` | `hr.announce` | Who has, who has not |

### Attendance

| | | Needs | |
| --- | --- | --- | --- |
| POST | `/attendance/check-in` | `hr.attendance` | |
| POST | `/attendance/check-out` | `hr.attendance` | |
| GET | `/attendance/me` | `hr.attendance` | Own entry of today |
| GET | `/attendance/day` | `hr.attendance.manage` | `?date=`. Everybody on one day |
| POST | `/attendance/day` | `hr.attendance.manage` | `{ date, entries: [{ employee_id, status, check_in: "09:00", check_out }] }` → `{ saved, errors }` |
| GET | `/attendance/summary` | `hr.attendance` | `?month=`. Days, hours and absence per person |
| POST | `/attendance_delete_requests` | `hr.attendance` | `{ kind: REMOVE, CHANGE or ADD, attendance_id or date, check_in?, check_out?, reason }` |
| POST | `/attendance_delete_requests/:id/decision` | `hr.attendance.manage` | `{ status: APPROVED or REJECTED, note? }` |
| DELETE | `/attendance_delete_requests/:id` | `hr.attendance` | Take back an own request |

### Leave

| | | Needs | |
| --- | --- | --- | --- |
| GET | `/leave-days` | `hr.leaves` | `?leave_type=&start_date=&end_date=&half_day=&employee_id=`. What it would cost, before asking |
| POST | `/leave_requests` | `hr.leaves` | `{ leave_type, start_date, end_date, half_day?, reason?, employee_id? }`. For others `hr.leaves.approve` |
| PUT | `/leave_requests/:id` | `hr.leaves` | Own while it is waiting, or `hr.leaves.approve` |
| POST | `/leave_requests/:id/decision` | `hr.leaves` | `{ status: APPROVED, REJECTED or CANCELLED, note? }`. Needs `hr.leaves.approve`, except to give back own leave |
| DELETE | `/leave_requests/:id` | `hr.leaves` | |
| GET | `/leave-calendar` | `hr.leaves` | `?month=` |
| GET | `/leave-balances` | `hr.leaves.approve` | `?year=`. Everybody |
| GET | `/leave-balances/:identityId` | `hr.leaves` | `?year=&kind=employee` when the id is a staff number, else an account |
| POST | `/leave-balances` | `hr.leaves.balance` | `{ employee_id, leave_type, year, total_days?, carried_days? }`; `null` = by the rules again |

### Payroll

| | | Needs | |
| --- | --- | --- | --- |
| GET | `/payroll/preview` | `hr.salaries.view` | `?month=`. Everybody, worked out |
| PUT | `/payroll/:month/:employeeId` | `hr.salaries` | Draft: `{ bonus?, deduction?, overtime?, loan?, notes? }` |
| POST | `/payroll/:month/pay` | `hr.salaries` | `{ employee_ids: [], payment_date?, payment_method?, payment_ref? }` → `{ paid, total, errors }` |
| GET | `/payroll/:month/bank-list` | `hr.salaries`, `hr.private` and `data.export` | CSV |
| POST | `/salary_history` | `hr.salaries` | One person: `{ employee_id, month, … }` as above |
| DELETE | `/salary_history/:id` | `hr.salaries` | Undo a payslip |
| GET | `/employees/:id/salary` | `hr.salaries.view` | Salary, its history, allowances and deductions |
| PUT | `/employees/:id/salary` | `hr.salaries.edit` | `{ base_salary?, from_month?, reason?, parts?: [{ id, amount }] }` |
| POST | `/employees/:id/increment` | `hr.salaries.edit` | Yearly raise: `{ percent?, from_month? }` |
| POST | `/loans` | everybody for themselves, others `hr.loans` | `{ kind: ADVANCE or LOAN, amount, instalment?, start_month?, reason?, employee_id? }` |
| PUT | `/loans/:id` | `hr.loans` | `{ instalment?, start_month? }` |
| DELETE | `/loans/:id` | own request, or `hr.loans` | Only when nothing has been paid back |
| POST | `/loans/:id/decision` | `hr.loans` | `{ status: APPROVED or REJECTED, instalment?, start_month?, note? }` |
| GET | `/loans/:id/payments` | `hr.loans` | |
| POST | `/loans/:id/payments` | `hr.loans` | `{ amount, note? }`, paid back outside the salary |
| POST | `/loans/:id/write-off` | `hr.loans` | `{ note }` |

### Assets

| | | Needs | |
| --- | --- | --- | --- |
| GET | `/overview/assets` | `inv.view` | Numbers and charts |
| GET | `/people` | `inv.move`, `inv.requests`, `sys.licenses` or `hr.loans` | Names to choose from |
| POST | `/items/batch` | `inv.manage` or `inv.procure` | `{ item: {…}, quantity, serials?: [] }`. All or nothing |
| POST | `/items/bulk` | as for one | `{ action: edit, receive, assign, return or dispose, ids: [], data: {…} }`. All or nothing |
| GET | `/items/:id/about` | read `items`, or the holder | The asset with repairs, passes, files, contents of a kit |
| POST | `/items/:id/receive` | `inv.manage` or `inv.procure` | `{ location?, serial?, warranty?, note? }` |
| POST | `/items/:id/assign` | `inv.move` | `{ employee_id or assignedTo, department?, location?, note? }` |
| POST | `/items/:id/return` | `inv.move` | `{ status?: AVAILABLE, BACKUP or FAULTY, location?, note? }` |
| POST | `/items/:id/dispose` | `inv.dispose` | `{ mode: SOLD, SCRAPPED or LOST, salePrice?, buyerName?, buyerContact?, note? }` |
| POST | `/items/:id/restore` | `inv.dispose` | `{ location?, note? }` |
| POST | `/items/:id/serviced` | `inv.maintenance` | `{ date?, cost?, vendor?, note?, next? }` |
| GET | `/items/:itemId/image` | read `items`, or the holder | The picture |
| POST | `/items/:itemId/image` | `inv.manage` | PNG, JPEG, WebP or GIF, 4 MB |
| DELETE | `/items/:itemId/image` | `inv.manage` | |
| POST | `/items/:itemId/documents` | `inv.manage` | `file`, `title?` |
| GET | `/item-documents/:docId` | read `items` | The file |
| DELETE | `/item-documents/:docId` | `inv.manage` | |
| POST | `/gate_passes/:id/close` | `inv.move` | It is back |
| GET | `/licenses/:id/seats` | `sys.licenses` | |
| POST | `/licenses/:id/seats` | `sys.licenses` | `{ employee_id or person_name, note? }` |
| DELETE | `/license-seats/:id` | `sys.licenses` | |

### Requests and stock checks

| | | Needs | |
| --- | --- | --- | --- |
| POST | `/requests` | everybody | `{ kind: ITEM, PROBLEM, RETURN or LOST, item_id?, category?, details, urgency? }` |
| POST | `/requests/:id/cancel` | own | |
| POST | `/requests/:id/decision` | `inv.requests` | `{ action: reject, accept, done, assign, repair, return or lost, item_id?, note?, … }`. The last four also need the permission for that step |
| POST | `/stock_checks` | `inv.stockcheck` | `{ title?, department?, location?, category? }` |
| DELETE | `/stock_checks/:id` | `inv.stockcheck` | Only while it is open |
| GET | `/stock_checks/:id/lines` | `inv.stockcheck` | |
| POST | `/stock_checks/:id/scan` | `inv.stockcheck` | `{ code }`, asset tag or serial number |
| PUT | `/stock_checks/:id/lines/:itemId` | `inv.stockcheck` | `{ result?: FOUND, MISSING or null, note? }` |
| POST | `/stock_checks/:id/close` | `inv.stockcheck` | `{ write_off?, restore?, move?, note? }` |

### Alerts, search, reports

| | | Needs | |
| --- | --- | --- | --- |
| GET | `/notifications` | everybody | Own alerts |
| GET | `/notifications/unread-count` | everybody | |
| POST | `/notifications` | `hr.leaves.approve`, `hr.attendance.manage`, `hr.employees.manage` or `hr.announce` | `{ recipient_id, message }`, a message to one person |
| POST | `/notifications/read` | everybody | `{ ids: [] }` |
| POST | `/notifications/clear-read` | everybody | |
| GET | `/search` | everybody | `?q=`. Groups of what the caller may see |
| GET | `/reports` | `reports.view` | Reports the caller may open |
| GET | `/reports/:id` | `reports.view`, and what the report is about | `?from=&to=&department=&format=csv`. One year at most |

Reports: `attendance`, `leave`, `leave_days`, `staff`, `documents`, `payroll`, `bank`, `fund`,
`loans`, `assets`, `holders`, `repairs`, `disposed`, `asset_dates`, `movements`.

### Settings

| | | Needs | |
| --- | --- | --- | --- |
| GET | `/settings` | nothing | Name and look; more when signed in; everything but secrets with `system.settings` |
| GET | `/settings/logo` | nothing | |
| GET | `/manifest` | nothing | For "add to home screen" |
| GET | `/settings/form` | `system.settings` | Every setting: name, explanation, kind, limits, default |
| POST | `/settings` | `system.settings` | Only the settings to change |
| POST | `/settings/logo` | `system.settings` | PNG, JPEG or WebP |
| DELETE | `/settings/logo` | `system.settings` | |
| POST | `/smtp/test` | `system.settings` | `{ to }` |
| POST | `/license/activate` | `system.settings` | `{ license_key }`. 400 says in words what is wrong with the key |

### Administration

| | | Needs | |
| --- | --- | --- | --- |
| GET | `/system-info` | `system.settings` or `system.audit` | System health |
| GET | `/audit-logs` | `system.audit` | `?search=&table=&user=&action=&record=&from=&to=&page=&limit=` |
| GET | `/:module/export` | read, and `data.export` | CSV of a plain list, `users` or `audit_logs`; the same choices as the list |
| GET | `/:module/template` | as import | Empty Excel file with the headings |
| POST | `/:module/import` | change, and `data.import` | `file` (Excel or CSV, 5 MB, 5,000 rows) or `{ csv }`. `?dry=1` only checks. For `employees`, `users`, `departments`, `items`, `budgets`, `suppliers`, `licenses`, `holidays` |
| GET | `/backups` | `system.backup` | |
| POST | `/backups` | `system.backup` | Make one now |
| GET | `/backups/:name` | `system.backup` | The file |
| DELETE | `/backups/:name` | administrator | |
| POST | `/backups/:name/restore` | administrator | `{ password }`. A backup of the present state is made first |
| POST | `/restore` | administrator | `file` and `password` |
| POST | `/admin/factory-reset` | administrator | `{ confirm: "RESET", password }` |

Outside `/api`: `GET /health` → `{ "status": "ok", "db": true }`, or status 503 until the program
is ready.
