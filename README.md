# XploCore

People and equipment of a company in one program: staff, attendance, leave,
payroll, announcements, asset register, purchases, repairs, stock checks and
software licences. It runs on your own computer or server and opens in any
browser, also on phones.

## Install

It needs nothing but [Docker](https://www.docker.com/products/docker-desktop/).
The installer looks for an earlier installation first and goes on with its data;
otherwise it starts a new one and shows the first password.

<!-- repository only -->
**Windows:** download this repository (green button *Code* → *Download ZIP*),
unpack it and double click **`install.cmd`**.

**Linux and Mac:**

```bash
curl -fsSL https://raw.githubusercontent.com/mubashiribstec/xplocore/main/install.sh | bash
```

**Update** later with `update.cmd` or `./update.sh`. A backup is made first, and
if the new version does not start, the previous one is put back.
<!-- /repository only -->
<!-- download only
**Windows:** unpack the whole ZIP file and double click **`install.cmd`** in the new folder.

**Linux and Mac:** unpack the ZIP file and run `./install.sh` in the new folder.

**Update** later: unpack the new ZIP file into a new folder and start the installer
there. It finds your installation, makes a backup and goes on with all your data. If
the new version does not start, the previous one is put back.

While installing, the computer needs the internet: Docker gets the database and other
free software from their makers. Afterwards XploCore works without.

## Trial and licence

A new installation works for 30 days without a key. Administrators see how many days are
left. For a licence, send the **System ID** under **Settings → Licence** to your vendor
and enter the key you receive there. When the trial ends, nothing you entered is lost.

What you may do with the program is in [LICENCE-TERMS.md](./LICENCE-TERMS.md), the
software from others that it uses in [THIRD-PARTY.md](./THIRD-PARTY.md).
-->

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
```
<!-- repository only -->

`npm run check` checks types and code style, runs the tests and builds.
<!-- /repository only -->

More in [docs/DEVELOPER.md](./docs/DEVELOPER.md).

<!-- repository only -->
## Selling it

`npm run download` makes the ZIP file a customer gets: without tests, tools and the
notes for you, and without any need for this repository, which may then be private. It
goes into the folder `download`. Its name ends in `-test` as long as the owner key (next
chapter) or finished licence terms (`tools/LICENCE-TERMS.md`) are missing.

1. Raise the version, describe it in `CHANGELOG.md`, commit.
2. `npm run download`, and try the ZIP: a new installation, and an update of an older one.
3. Give it to your customers. They start the installer in the new folder.

## Licence keys

As delivered, an installation activates itself. If you give the software to
customers and want to decide who may use it, make an **owner key**: from then on
only licence keys that you made count. The program holds the public half of it,
which can check your keys but cannot make any.

**Once:**

1. Open `tools/licence-maker.html` with a double click. It is a page that works
   without internet and sends nothing.
2. Choose a password and click **Make my key file**. The file
   `xplocore-owner-key.json` lands in your downloads. Keep it and the password safe,
   with a copy somewhere else, and never put it on GitHub or give it to a customer:
   whoever has both can make licences.
3. The page now shows a short text. Add it at the end of `server/owner-key.txt` in
   your repository (on GitHub: open the file, click the pencil, **Commit changes**).
   This text is not secret.

**For each customer:** they send you the System ID from their activation page. Open
the licence maker with your key file, enter System ID, name and end date, and send
back the key. It fits only that installation. For more time, make a new key.

**Trial:** a new installation works for 30 days without a key. Administrators see how
many days are left. After that everybody gets the activation page until a key is
entered; nothing that was entered is lost. Restoring a backup on a new installation
does not start the trial again. To give somebody more time, make a key for a month.

**Installations that exist already** get the change with their next update. The key
they made for themselves counts until the day in `old-keys-until`; administrators see
it under **Settings → Licence** and on the health page. Your own installation needs a
key from you too.

If the key file is lost or stolen, make a new one and add its line. As long as both
lines are there, both count; remove the old line when all customers have new keys.

What this cannot do: the program runs on the customer's own computer and its files can
be read and changed, so somebody with technical knowledge can switch the check off,
for example by removing your key from their copy. The owner key stops self-made keys,
not a changed program or a trial started again with empty data, and earlier versions
still activate themselves. Put the terms of use into your contract. A private
repository helps too: then customers get the ZIP file, because the one-line install and
`update` need a public one.
<!-- /repository only -->
