# XploCore

People and equipment of a company in one program: staff, attendance, leave,
payroll, announcements, asset register, purchases, repairs, stock checks and
software licences. It runs on your own computer or server and opens in any
browser, also on phones.

## Install

It needs nothing but [Docker](https://www.docker.com/products/docker-desktop/).
The installer looks for an earlier installation first and goes on with its data;
otherwise it starts a new one and shows the first password.

**Windows:** download this repository (green button *Code* → *Download ZIP*),
unpack it and double click **`install.cmd`**.

**Linux and Mac:**

```bash
curl -fsSL https://raw.githubusercontent.com/mubashiribstec/xplocore/main/install.sh | bash
```

**Update** later with `update.cmd` or `./update.sh`. A backup is made first, and
if the new version does not start, the previous one is put back.

Everything else (https, another folder, without Docker, moving to another
computer, what to do when something does not work) is in
[INSTALL.md](./INSTALL.md).

## What it does

| | |
| --- | --- |
| **For everybody** | Home page with what is to do today, check in and out, leave, own payslips, own equipment, asking for equipment, reporting problems |
| **Staff** | Records with own fields, documents with an end date, letters, org chart, joining and leaving, overview with charts |
| **Time** | Attendance by day, month and list, shifts, holidays, corrections, overtime; leave with allowances, two approvals, half days and a calendar |
| **Payroll** | Worked out from salary, attendance and leave; allowances, deductions, advances and loans, bank list, payslips |
| **Assets** | Register with labels and photos, handing out and taking back, repairs and services, stock checks with a phone camera, purchases and budgets, gate passes, kits, licences |
| **Everything together** | One search for people, assets, papers and settings (Ctrl+K), reports, import from Excel, export, alerts and e-mail |
| **For administrators** | Roles with 40 permissions, exceptions per person, features that can be switched off, own fields and lists, audit log, daily backups, system health |

Nearly everything can be changed in the program under **Settings**, **Roles** and
**Lists and fields**, without touching the code.

## Guides

- [INSTALL.md](./INSTALL.md): installing, updating, backups, moving, help when something does not work
- [GUIDE.md](./GUIDE.md): handbook for administrators, HR and the asset team
- [CHANGELOG.md](./CHANGELOG.md): what is new
- [docs/DEVELOPER.md](./docs/DEVELOPER.md): how the code is built and how to change it
- [docs/API.md](./docs/API.md): every address of the API

## For developers

| Part | Made with |
| --- | --- |
| Pages | React 19, TypeScript 6, Vite 8, Tailwind CSS 4 |
| Server | Node.js 22 or newer (26 in Docker), Express 5 |
| Database | MariaDB (current LTS) |

```bash
npm ci
cp .env.example .env     # DB_HOST=127.0.0.1, DB_PORT, DB_PASSWORD of a MariaDB
npm start                # server on :3000, creates the tables
npm run dev              # pages on :5173 while you change them
npm run check            # types, code style, tests, build
```

More in [docs/DEVELOPER.md](./docs/DEVELOPER.md).

## Licence keys

An installation made by the installer activates itself. If you give the software
to customers and want to issue the keys yourself, set `LICENSE_SECRET` in their
`.env` before the first start, and make a key for the **System ID** they see on
the activation page:

```bash
LICENSE_SECRET=<the same value> node generate_license.js <SYSTEM_ID> [YYYY-MM-DD | years]
```

Whoever can read `LICENSE_SECRET` can make keys, so this protects against
mistakes, not against a customer who runs the server alone.
