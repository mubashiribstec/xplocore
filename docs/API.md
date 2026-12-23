# XploCore API reference

Base path `/api`. JSON in, JSON out. Send `Authorization: Bearer <token>` on
everything except the public routes. Errors: `{ "error": "message", "code"?, "request_id"? }`.

| Status | Meaning |
| --- | --- |
| 400 | invalid input (message says what) |
| 401 | not signed in / session ended (a wrong *current password* is 400) |
| 403 | no permission, outside data scope, `PASSWORD_CHANGE_REQUIRED`, `LICENSE_REQUIRED` |
| 404 / 409 | not found / conflict (duplicate, already paid, overlap…) |
| 413 / 429 | request too large / rate limited |
| 503 | starting up |

Permission column: `—` = any signed-in user, `public` = no login.

## Health, session, settings

| Method | Path | Permission | Notes |
| --- | --- | --- | --- |
| GET | `/health` (no `/api`) | public | `{status, db}`; 503 until ready |
| GET | `/settings` | public | branding only when signed out; more for members; everything except secrets for `system.settings` |
| POST | `/login` | public | `{username, password}` → `{token, user}` |
| POST | `/forgot-password` | public | `{username?, email?}`; always answers 200 |
| POST | `/reset-password` | public | `{token, newPassword}` |
| GET | `/me` | — | `{user, permissions, scope, role}` |
| POST | `/me` | — | `{full_name?, email?}` |
| GET | `/home` | — | home screen data; parts the role may not see are `null` |
| GET | `/my/payslips` | — | own payslips |
| GET | `/my/contact` | — | own phone, address, emergency contact (saved with `POST /me`) |
| POST | `/refresh` | — | new token |
| POST | `/logout` | — | ends all sessions of the user |
| POST | `/users/change-password` | — | `{currentPassword, newPassword}` → `{token}` |
| POST | `/license/activate` | `system.settings` | `{license_key}` |
| POST | `/settings` | `system.settings` | partial update, validated; `timezone_confirmed: true` confirms the zone |
| POST | `/smtp/test` | `system.settings` | `{to}` |
| GET | `/system-info` | `system.settings` | row counts, versions |

## Accounts

| Method | Path | Permission | Notes |
| --- | --- | --- | --- |
| GET | `/users` | `hr.users` | no credentials in the response |
| GET | `/directory` | — | names and reporting lines only |
| POST | `/users` | `hr.users` | creates the login and its staff record; `employee_id` links an existing record |
| PUT | `/users/:id` | `hr.users` | partial; password, e-mail, username and role only for accounts with no more access than the caller |
| DELETE | `/users/:id` | `hr.users` | staff record is kept, marked inactive |
| POST | `/users/:id/reset-link` | `hr.users` | one-time link |

## Generic data routes

For each table below:

- `GET /<table>` — optional `?search=`, `?status=`, `?from=&to=` (tables with a
  date), `?user_id=`, `?employee_id=`, `?itemId=`, `?category=`,
  `?page=&limit=` (returns `{data, total, page, limit}`; without `page` a plain array).
- `POST /<table>` — create; the server assigns `id` → `201 {id, warning?}`.
- `PUT /<table>/:id` — change only the fields sent. Natural-key tables accept `?upsert=1`.
- `DELETE /<table>/:id`.
- `GET /<table>/export` — CSV of what the caller may read.

| Table | Read | Write | Notes |
| --- | --- | --- | --- |
| `departments` | — | `hr.departments` | rename cascades |
| `employees` | `hr.view` / `hr.salaries` / `inv.manage` | `hr.employees.manage` | scoped; salary fields need `hr.salaries`; `leaving_date` ends the employment |
| `roles` | — | `system.settings` | natural key; `permissions` CSV, `scope` |
| `attendance` | `hr.attendance` | `hr.attendance.manage` | scoped; staff use check-in / out |
| `leave_requests` | `hr.leaves` | dedicated routes | scoped |
| `items` | `inv.view` / `inv.procure` / `inv.maintenance` / `inv.move` | `inv.manage` / `inv.procure` | `image`, holder and sale fields are set by the action routes; stock needs `inv.manage` |
| `budgets` | `inv.budget` / `inv.procure` | `inv.budget` | `spent_amount` is computed |
| `gate_passes` | `inv.view` / `inv.move` | `inv.move` | |
| `movements` | `inv.view` / `inv.move` | read-only | written by asset actions; `?item_id=` for one asset |
| `suppliers` | `sys.suppliers` / `inv.procure` / `inv.view` / `sys.licenses` | `sys.suppliers` | |
| `maintenance_logs` | `inv.maintenance` / `inv.view` | `inv.maintenance` | drives asset status |
| `licenses` | `sys.licenses` | `sys.licenses` | |
| `salary_history` | `hr.salaries` | dedicated routes | scoped |
| `attendance_delete_requests` | `hr.attendance` | dedicated routes | |
| `holidays`, `shifts` | — | `hr.attendance.manage` | natural key |
| `lookup_options` | — | `system.settings` | natural key |
| `announcements` | — (audience-filtered) | `hr.announce` | author stamped by the server |

## HR actions

| Method | Path | Permission | Notes |
| --- | --- | --- | --- |
| POST | `/attendance/check-in` | `hr.attendance` | body `{client_time?}` (ignored once the time zone is confirmed) |
| POST | `/attendance/check-out` | `hr.attendance` | |
| GET | `/attendance/day?date=` | `hr.attendance.manage` | the team on one date: record, leave, working day, shift times |
| POST | `/attendance/day` | `hr.attendance.manage` | `{date, entries: [{employee_id, status, check_in?, check_out?}]}` → `{saved, errors}` |
| GET | `/attendance/summary?month=YYYY-MM` | `hr.attendance` | per-person counts and day codes, scoped |
| POST | `/attendance_delete_requests` | `hr.attendance` | `{attendance_id, reason}` (own record) |
| POST | `/attendance_delete_requests/:id/decision` | `hr.attendance.manage` | `{status: APPROVED\|REJECTED}` |
| POST | `/leave_requests` | `hr.leaves` | `{start_date, end_date, leave_type, reason, half_day?, employee_id?}` → `{id, days}` |
| PUT | `/leave_requests/:id` | `hr.leaves` | owner while pending, or approver |
| POST | `/leave_requests/:id/decision` | `hr.leaves.approve` | `{status: APPROVED\|REJECTED\|CANCELLED, note?}`; idempotent |
| DELETE | `/leave_requests/:id` | `hr.leaves` | owner withdraws a pending request; approvers delete |
| GET | `/leave-balances/:id?year=&kind=employee` | `hr.leaves` | own, or in scope for approvers |
| POST | `/leave-balances` | `hr.leaves.approve` | `{user_id\|employee_id, leave_type, year, total_days}` |
| GET | `/payroll/preview?month=YYYY-MM` | `hr.salaries` | computed rows: `earned_base`, `employed_days`, `no_attendance`, `suggested_deduction` |
| POST | `/salary_history` | `hr.salaries` | `{employee_id, month, bonus?, deduction?, unpaid_days?, notes?}`; 409 if already paid |
| DELETE | `/salary_history/:id` | `hr.salaries` | undo a payslip |
| POST | `/employees/:id/increment` | `hr.salaries` | `{percent?}` |
| GET | `/employees/:empId/assets` | own, or `hr.view` in scope | assets the person holds |
| GET | `/reports` | — | reports the caller may run |
| GET | `/reports/:id?from=&to=&department=&format=csv` | per report | `{columns, rows, totals}` or CSV; at most one year |
| GET | `/employees/:empId/documents` | own, or `hr.view` in scope | |
| POST | `/employees/:empId/documents` | `hr.employees.manage` | multipart `file`, `type`; 10 MB |
| GET | `/employee-documents/:docId` | as list | file download |
| DELETE | `/employee-documents/:docId` | `hr.employees.manage` | |

## Inventory actions

| Method | Path | Permission | Notes |
| --- | --- | --- | --- |
| POST | `/items/batch` | `inv.manage` / `inv.procure` | `{item, quantity, serials?}` creates identical assets, all or nothing |
| GET | `/people` | `inv.manage` / `inv.move` | id, name, department of active staff |
| POST | `/items/:id/receive` | `inv.manage` / `inv.procure` | PURCHASED → AVAILABLE |
| POST | `/items/:id/assign` | `inv.manage` / `inv.move` | `{employee_id \| assignedTo, department?, note?}` |
| POST | `/items/:id/return` | `inv.manage` / `inv.move` | `{status?: AVAILABLE\|BACKUP\|FAULTY}` |
| POST | `/items/:id/dispose` | `inv.manage` | `{mode: SOLD\|SCRAPPED, salePrice?, buyerName?, …}` |
| POST | `/gate_passes/:id/close` | `inv.move` | |
| GET | `/items/:itemId/image` | any inventory read | binary |
| POST / DELETE | `/items/:itemId/image` | `inv.manage` | multipart `file`; PNG / JPEG / WebP / GIF, 4 MB |

## Notifications and administration

| Method | Path | Permission | Notes |
| --- | --- | --- | --- |
| GET | `/notifications`, `/notifications/unread-count` | — | own only |
| POST | `/notifications` | a manage / approve permission | `{recipient_id, message, type?}`; sender is the caller |
| POST | `/notifications/read` | — | `{ids}` (own only) |
| POST | `/notifications/clear-read` | — | |
| GET | `/audit-logs` | `system.settings` | `?table=&user=&action=&from=&to=&limit=&offset=` |
| GET | `/audit_logs/export` | `system.settings` | CSV |
| POST | `/:table/import` | `system.settings` | multipart `file` (CSV / XLSX) or `{csv}`; tables: employees, users, departments, items, budgets, suppliers, licenses, holidays |
| GET | `/backup` | `system.settings` | JSON of all tables |
| POST | `/restore` | administrator | `{backup}`; one transaction, up to 200 MB |
| POST | `/admin/factory-reset` | administrator | `{password, confirm: "RESET"}` |
