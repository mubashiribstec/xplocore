# Administrator handbook

How the modules fit together and what to set up first. For installation see
[`INSTALL_LINUX.md`](./INSTALL_LINUX.md).

## First-time setup (in this order)

1. **Sign in** as `admin` / `admin`, set a new password, activate the licence.
2. **Settings**
   - Confirm the organisation **time zone** (check-in times are then stamped by
     the server, not by each person's device).
   - Company name, logo icon, theme colour, currency.
   - Working hours, default leave days per type, payroll rules (provident fund,
     probation, yearly increment), asset tag prefix.
   - Public URL + SMTP if you want e-mail notifications and password resets.
3. **Lists** (Settings → manage lists): leave types, asset categories, issue
   types, document types, holiday types. An `UNPAID` leave type is included.
4. **Shifts and holidays** (Settings): working days and start time per shift
   decide "late" and which days count as absences; holidays are never absences.
5. **Departments**, then **Roles & Permissions** (see below), then **Accounts**.

## People: accounts and staff records

- Every **account** (login) has a **staff record**. Creating an account creates
  the record; name, department and reporting line stay in step between the two.
- People who never log in (drivers, office assistants…) are added in the
  **Staff Directory** only. HR can log their attendance and leave for them, and
  they appear in payroll. You can give them a login later from Accounts
  ("Existing staff record").
- Deleting an account removes the login only: the staff record and all history
  stay, marked **inactive** (out of payroll and absence counts). Reactivate or
  delete it from the Staff Directory.
- Salary and probation live on the staff record and are visible only to roles
  with the *Payroll* permission.

## Roles

A role = a list of permissions + a data scope.

| Built-in role | Scope          | In short                                              |
| ------------- | -------------- | ----------------------------------------------------- |
| Administrator | Everyone       | Everything, always                                    |
| HR            | Everyone       | Staff, attendance, leave approval, payroll, accounts  |
| Manager       | Own department | Approves leave and records attendance for the department; manages assets |
| Team Lead     | Own team       | Approves leave for people who report to them          |
| Employee      | Self only      | Own check-in/out, leave requests, profile             |

Create your own roles freely. A user who manages accounts can only hand out
roles that contain no more permissions than they hold themselves.

## Attendance

- Staff press **Check In / Check Out**. One record per day; "late" is measured
  against their shift start plus the grace period. Night shifts are supported.
- A forgotten check-out from an earlier day does not block today; people with
  *Manage attendance* see it under "check-ins without a check-out" and fix it.
- Staff cannot edit records. They can **request removal**; the request appears
  in a review box for people who manage attendance.
- The calendar is computed on the server: absences consider the joining date,
  the shift's working days, holidays and approved leave.

## Leave

- A request counts **working days only** and is checked against the balance for
  that leave type and year (pending requests are reserved). Overlapping requests
  are refused. `UNPAID` leave has no balance limit.
- Approving deducts the days, cancelling an approved leave gives them back, and
  repeating a click changes nothing. Allowances are set under
  **Leave allowances** and never alter days already used.
- The requester's team lead and manager are notified of a new request; the
  requester is notified of the decision.

## Payroll

- Choose the month. For each active staff member the server shows base salary,
  provident fund, attendance, **unpaid days** (absences + unpaid leave + half
  days × 0.5) and a **suggested deduction** = salary ÷ working days × unpaid
  days. Change or clear it, add a bonus, then **Pay**.
- One payslip per person per month. Staff without a base salary are flagged
  "Not set" and cannot be paid until one is entered.
- During probation no provident fund is deducted. "Increment due" appears 12
  months after joining or the last increment and can be applied once a year.

## Assets

Life cycle: **On order** → *Receive* → **Available** → *Assign* → **Assigned**
→ *Return* → **Available** … → *Sell / Scrap*.

- **Procurement**: record a purchase (optionally charged to a budget; the
  budget's "spent" updates automatically and warns when it is exceeded). When
  the goods arrive press **Receive**.
- **Asset Registry**: add existing items directly, assign to a staff member,
  return to stock, sell or scrap. Asset tags are numbered by the server
  (`PREFIX-AST-000123`).
- **Maintenance**: opening a ticket marks the asset *Faulty*; *Fixed* returns it
  to stock; *Scrapped* retires it.
- **Gate passes**: an OUT pass stays open until it is closed or an IN pass is
  recorded for the same asset; overdue passes are highlighted.
- **Kits** group assets; assigning or returning a kit moves its contents too.
- Every step is written to **Movements** (the ledger) with who did it.

## Data tools

- **Import** (Staff, Departments, Assets, Suppliers… — administrators): CSV or
  `.xlsx` with a header row named like the export. Rows with an `id` update the
  existing record, rows without one are created; unknown columns are ignored
  and reported.
- **Export**: CSV per list, limited to what the role may see.
- **Audit Log**: who created, changed, approved, paid or deleted what.
- **Backup / Restore / Factory reset**: Settings. Factory reset asks for your
  password and deletes all operational data but keeps settings, licence, roles
  and lists.
