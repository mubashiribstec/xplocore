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
   Each section of Settings has its own **Save**.
3. **Lists** (Settings → Lists & calendar): leave types, asset categories, issue
   types, document types, holiday types. An `UNPAID` leave type is included.
4. **Shifts and holidays** (Settings): working days and start time per shift
   decide "late" and which days count as absences; holidays are never absences. Tick *Every year* for
   holidays on a fixed date.
5. **Departments**, then **Roles & Permissions** (see below), then **Accounts**.

## Home

Everyone starts on **Home**: check in / out, own leave balance, announcements,
equipment they hold and coming holidays. People who approve see waiting leave
and attendance requests and can decide them there; asset staff see low stock,
overdue gate passes and warranties that are ending. **My Payslips** shows every
person their own payslips.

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
- **Leaving**: edit the staff record and enter the *last working day*. The staff
  details then list the assets to collect, the last salary covers the days up to
  that date, and the login stops working after it.
- The e-mail of a person with a login decides where password resets go, so
  changing it also needs *Manage accounts*. Only an administrator can change an
  administrator's details.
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
roles that contain no more permissions than they hold themselves, and can only
change the sign-in details of accounts with no more access than their own.

## Attendance

- Staff press **Check In / Check Out**. One record per day; "late" is measured
  against their shift start plus the grace period. Night shifts are supported.
- A forgotten check-out from an earlier day does not block today; people with
  *Manage attendance* see it under "check-ins without a check-out" and fix it.
- Staff cannot edit records. They can **request removal**; the request appears
  in a review box for people who manage attendance.
- Nobody but an administrator can record or change **their own** attendance.
- The calendar is computed on the server: absences consider joining and leaving dates,
  the shift's working days, holidays and approved leave.

## Leave

- A request counts **working days only** and is checked against the balance for
  that leave type and year (pending requests are reserved). Overlapping requests
  are refused. `UNPAID` leave has no balance limit. Leave across New Year is
  charged to each year for its own days.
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
- Someone who joined or left during the month is paid for the days employed:
  salary ÷ working days of the month × working days employed.
- "No attendance recorded" means there is not a single record for the month. No
  deduction is suggested then; check whether attendance is kept for this person.
- Only an administrator can change their own salary, increment or bonus.
- One payslip per person per month. Staff without a base salary are flagged
  "Not set" and cannot be paid until one is entered.
- During probation no provident fund is deducted. "Increment due" appears 12
  months after joining or the last increment and can be applied once a year.

## Assets

Life cycle: **On order** → *Receive* → **Available** → *Assign* → **Assigned**
→ *Return* → **Available** … → *Sell / Scrap*.

- **Procurement**: record a purchase (optionally charged to a budget; the
  budget's "spent" updates automatically and warns when it is exceeded). When
  the goods arrive press **Receive**. *Procurement* alone covers orders only;
  changing assets in stock needs *Manage assets*.
- **Asset Register**: add existing items directly, assign to a staff member,
  return to stock, sell or scrap. Asset tags are numbered by the server
  (`PREFIX-AST-000123`).
- **Maintenance**: opening a ticket marks the asset *Faulty*; *Fixed* returns it
  to stock once no other ticket is open; *Scrapped* retires it.
- **Gate passes**: an OUT pass stays open until it is closed or an IN pass is
  recorded for the same asset; overdue passes are highlighted.
- **Kits** group assets; assigning or returning a kit moves its contents too.
- Every step is written to **Movements** (the ledger) with who did it.

## Reports

Attendance, leave, payroll, assets and asset movements for any period of up to a
year and any department, on screen, printed or as CSV. Each person sees only the
reports and the people their role allows.

## Data tools

- **Import** (Staff, Departments, Assets, Suppliers… — administrators): CSV or
  `.xlsx` with a header row named like the export. Rows with an `id` (for
  accounts also a known `username`) update the existing record under the same
  rules as the screens, rows without one are created; unknown columns are ignored
  and reported.
- **Export**: CSV per list, limited to what the role may see.
- **Audit Log**: who created, changed, approved, paid or deleted what.
- **Backup / Restore / Delete all data**: Settings → Data. Backups of older
  versions are upgraded while restoring. Uploaded files are not in the backup
  file; copy the uploads folder as well. The same page sets how long the audit log
  and read alerts are kept. Deleting all data asks for your
  password and deletes all operational data but keeps settings, licence, roles
  and lists.
