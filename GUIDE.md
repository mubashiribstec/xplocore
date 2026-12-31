# Handbook

For administrators, HR and the people who look after equipment. For installing,
updating and backups see [INSTALL.md](./INSTALL.md).

- [First steps](#first-steps)
- [Finding your way](#finding-your-way)
- [Staff and accounts](#staff-and-accounts)
- [Roles and permissions](#roles-and-permissions)
- [Attendance](#attendance)
- [Leave](#leave)
- [Payroll](#payroll)
- [Assets](#assets)
- [Announcements, alerts and messages](#announcements-alerts-and-messages)
- [Reports, import and export](#reports-import-and-export)
- [Changing the program without code](#changing-the-program-without-code)
- [Security](#security)
- [Looking after the system](#looking-after-the-system)

## First steps

The **Home** page shows administrators which of these are still open.

1. **Company:** Settings → Company. Name, address and logo are printed on
   payslips, letters and gate passes.
2. **Time zone and currency:** Settings → Region and format. All times and "today"
   follow the time zone of the company, also on a phone or computer abroad.
3. **Departments**, then **Staff**: one by one, or all at once from your Excel list
   (*More → Import*). The file is checked first; nothing is saved before you agree.
4. **Holidays and shifts:** Lists and fields. Working days and hours of everybody
   else are under Settings → Attendance.
5. **Leave types** with their days per year: Lists and fields → Leave types.
6. **E-mail:** Settings → E-mail. Without it people cannot reset a password
   themselves; everything else works.
7. **Accounts** for those who sign in, each with a role.
8. Switch off what you do not use: Settings → Features. Nothing is deleted.

You can start in the middle of a month. Days before a person's first entry never
count as absence; Settings → Attendance → *Absences count from* sets a fixed date.

## Finding your way

- **Search** at the top (Ctrl+K, or `/`) finds people, assets, requests, papers,
  reports, single settings and pages, and starts things: *apply for leave*, *order
  something*, *scan a label*. Everybody only finds what they may see. A scanned
  asset tag followed by Enter opens the asset.
- **Home** shows what is waiting for you: requests to decide, stock that runs low,
  papers that expire.
- Click the head of a column to sort. *More* at the top right of a page holds
  import, export and printing.
- On a phone choose *Add to home screen* in the browser: the program then opens like
  an app.
- **My account** (top right): own phone and address, password, two-step sign-in,
  signed-in devices, light or dark background.

## Staff and accounts

- Everybody has a **staff record**. Only those who sign in also have an **account**.
  Creating an account creates the staff record as well, or connects an existing one.
  Name, department, manager and e-mail stay the same in both.
- People without a login (drivers, office assistants…) are added under **Staff**.
  HR records their attendance and leave, and they are paid like everybody else.
- The window of a person holds details, documents, assets, attendance, leave, pay and
  letters. Who sees what is a matter of permissions: *Private details*, *Staff
  documents* and *See salaries* are separate.
- **Documents** can have an end date. You are reminded before a passport or contract
  expires.
- **Letters** (salary certificate, experience letter…) are filled from the staff
  record. Change the texts, or add your own, under Lists and fields → Letters.
- **Leaving:** *Leaves the company* in the window of the person. Enter the last
  working day and the reason. You see which assets must come back, the last salary
  covers the days up to then, and the login stops working afterwards.
- *Delete login* only removes the account. Record and history stay.

## Roles and permissions

A role says **what** somebody may do and **whose** data they see.

- **What:** 40 permissions, each with an explanation, on the page **Roles**. "Open
  the page" and "change things" are separate, for example *Leave* and *Approve
  leave*. A permission brings along what it needs.
- **Whose:** for staff data everyone, their department, their team (people whose
  manager or team lead they are) or only themselves; for assets all, those of their
  department, or only their own.

| Role at the start | Sees | In short |
| --- | --- | --- |
| Administrator | everyone | everything, always |
| Human Resources | everyone | staff, attendance, leave, payroll, accounts |
| Manager | own department | approves leave, records attendance, looks after assets |
| Team Lead | own team | approves leave of the team, hands out assets |
| Employee | only themselves | checks in, asks for leave, own pay and equipment |

- Change these roles, copy them, or make your own.
- **Exceptions for one person:** in the account, give or take single permissions, or
  let somebody look after several departments, without making a role for it.
- Nobody can give a role or change an account that can do more than they can
  themselves. To let HR appoint managers, open the role *Manager* as administrator
  and tick *People who manage accounts may give this role*.
- Nobody decides their own leave, or changes their own attendance or salary, except
  an administrator.

## Attendance

- Staff press **Check in** and **Check out**, on Home or under Attendance. Who comes
  after the start of the shift plus the minutes under *Late after* is late. Night
  shifts are supported.
- For people who do not check in themselves use the view **Day**: *Mark the rest
  present*, correct the exceptions, save once.
- **Month** shows everybody on one page, with days, hours and absences. **List**
  shows single entries.
- Something wrong? Staff ask for a **correction** (change, add or remove a day);
  whoever records attendance decides it.
- Forgotten check-outs are listed, or closed by themselves at the end of the shift.
- Under Settings → Attendance: working days, breaks, half days, how many times late
  cost half a day, from which networks people can check in, or that they do not
  check in themselves at all.
- Days off, holidays and approved leave are never absence. Once a month is paid, its
  attendance is locked (this can be switched off under Settings → Payroll).

## Leave

- Before a request is sent it says how many days it takes and how many are left.
  Only working days count, unless you change that. **Half a day** is possible when
  first and last day are the same.
- One approval is enough, or the manager first and then HR (Settings → Leave).
- When you decline, write the reason; the person reads it.
- **Calendar** shows who is away. How much staff see of each other is a setting.
- **Days left** shows and changes the allowance of each person. Days per year, days
  that may be taken into the next year, notice, and whether a type is paid are set
  per leave type.
- New staff can get a share of the year. A holiday that is added later gives the
  day back.

## Payroll

1. Open **Payroll** and choose the month. Everything is worked out from salary,
   attendance, leave, allowances, deductions and running loans.
2. *Needs attention* lists people without a salary or with more taken off than earned.
3. Open a person to add a bonus, change a deduction or write a note. That is kept as a
   draft until you pay.
4. **Pay everyone**, or single people. *More → Bank list* gives the file for the bank.
   Everybody finds the payslip under **My pay**.
5. Wrong? *Undo the payslip*, correct it, pay again.

- Who joined or left during the month is paid for the days employed.
- No attendance at all in a month means "not recorded", not "absent": nothing is
  taken off, and you are told.
- If you pay before the month is over, unpaid absence of the remaining days is
  settled with the next salary.
- **Salary** and its history, allowances and deductions belong to the person (Staff →
  person → Pay). A raise can begin in any month.
- **Advances and loans:** staff ask, HR decides, the instalments are taken from the
  salary by themselves.
- Settings → Payroll: value of a day, rounding, overtime, provident fund, probation.

## Assets

An asset is **on order**, **in stock**, **with somebody**, **out of order**, or gone
(sold, scrapped, lost). It changes only through these actions, and every step is
kept under **Movements**.

- **New asset** for what is already there, **New order** for what is still coming. For
  several identical things enter the quantity; each gets its own tag. When a part of
  a delivery arrives, receive that part.
- **Assign** and **Take back**, for one or for many ticked assets at once. Print the
  handover form for the signature, or let people confirm it on their page. What comes
  back damaged opens a repair by itself.
- **Labels:** *Print label*, or *More → Print labels of this list*, makes sheets with a
  code. Any phone camera opens the asset from it; **Scan** does the same inside the
  program.
- **My assets:** staff see what they have, ask for equipment, report a problem, give
  something back or say that it is lost. This arrives under **Staff requests**.
- **Maintenance:** repairs with cost and workshop. After the repair the asset goes back
  to the person who had it. Regular services are planned per asset and remind you.
- **Stock checks:** the program makes a list, for example of one room. Walk around, scan
  or tick, finish. You see what is missing and what does not belong there.
- **Purchases → To buy** lists categories that are running low (the number is set per
  category). **Budgets** count per month, per year or once, and warn, or refuse, when a
  purchase goes over them.
- **Gate passes** for things that leave the building; late ones are marked.
- **Kits** are handed out in one go, for example laptop, dock and bag.
- **Software licences** with seats, names and end date. Keys stay hidden until you
  press the eye.

## Announcements, alerts and messages

- **Announcements** go to everybody, a role or a department, with an end date if you
  like. With *Ask for a confirmation* you see who has not read it yet.
- **Alerts** open the page they are about. What is sent, and whether also by e-mail, is
  set under Settings → Notifications.
- *Send a message* in the window of a person sends an alert to one person.

## Reports, import and export

- **Reports** cover staff, attendance, leave, pay and assets for any period up to a year,
  on the screen, printed or as CSV. Everybody sees only the people they may see.
- **Import** (*More → Import from Excel or CSV*) for staff, assets, accounts,
  departments, suppliers, budgets, licences and holidays. It takes your own list with
  usual headings (*Employee Name*, *Designation*, *Date of Joining*, *CNIC*…), dates such
  as `15/07/2022` and amounts such as `145,000`. First it shows what will happen, row by
  row. Who is already there is skipped; rows with an ID change the existing record.
- **Export** gives a CSV of what you see. It needs its own permission.

## Changing the program without code

- **Settings:** some 95 of them, each with an explanation; there is a search at the
  top. *Discard* takes back what is not saved.
- **Lists and fields:** leave types, holidays, shifts, job titles, kinds of document,
  letters, allowances and deductions, ways to pay, asset categories, locations and
  more. Renaming an entry also changes the records that use it.
- **Own fields** for staff and assets (text, number, date, list, yes or no). They
  appear in forms, search, import and export, and can be made private.
- **Look:** name, logo, colour, light or dark background, message on the sign-in page.

## Security

- Settings → Security: length and kind of passwords, when they expire, how many wrong
  ones block an account, when an unused device is signed out.
- Switch on **two-step sign-in** at least for administrators, and keep the recovery
  codes on paper.
- **Accounts** marks who never signed in, is blocked, or has no second step. Whoever
  leaves loses access by themselves after the last day.
- Have two administrators, in case one is ill.

## Looking after the system

- **System health** says in plain words whether everything is all right.
- **Backups** are made every day (Settings → Backup and storage). Copy them to another
  place, see [Backups](./INSTALL.md#backups).
- **Audit log:** who created, changed, approved, paid or deleted what, with old and new
  values, and who signed in from where.
- **Delete all data** (Settings → Backup and storage) empties the program for a fresh
  start. It needs your password, makes a backup first, and keeps settings, roles, lists and licence.
