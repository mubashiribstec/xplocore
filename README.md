# XploCore

HR and asset management in one application: staff directory, attendance, leave,
payroll, announcements, asset register, procurement, budgets, maintenance, gate
passes and software licences — with role-based permissions and an audit log.

| Layer    | Technology                                             |
| -------- | ------------------------------------------------------ |
| Frontend | React 19, TypeScript 6, Vite 8, Tailwind CSS 4         |
| Backend  | Node.js 22+ (24 in Docker), Express 5                  |
| Database | MariaDB (current LTS)                                  |
| Auth     | bcrypt, JWT (12 h, revocable), role permissions + data scope |

Guides: [`INSTALL_LINUX.md`](./INSTALL_LINUX.md) (server setup) · [`CHANGELOG.md`](./CHANGELOG.md) (what changed in 2.0) ·
[`GUIDE.md`](./GUIDE.md) (administrator handbook) ·
[`docs/DEVELOPER.md`](./docs/DEVELOPER.md) (developer guide: how to change and extend the code) ·
[`docs/API.md`](./docs/API.md) (endpoint reference).

## Quick start (Docker)

```bash
cp .env.example .env
# fill in JWT_SECRET, LICENSE_SECRET, DB_ROOT_PASSWORD, DB_PASSWORD
#   openssl rand -hex 32     ← run once per secret
docker compose up -d --build
```

Open <http://localhost:3000> and sign in with **admin / admin**. The first login
forces a new password, then asks for a licence key (see below).

The server refuses to start in production while a secret is missing or still a
default. The database is not published to the host; the optional phpMyAdmin
container starts only with `docker compose --profile tools up -d phpmyadmin`
and listens on `127.0.0.1:8080`.

## Local development

```bash
npm ci
cp .env.example .env          # set DB_HOST / DB_PORT / DB_PASSWORD for your MariaDB
npm start                     # API on :3000 (creates / migrates the schema)
npm run dev                   # Vite dev server on :5173, proxies /api to :3000
```

| Command              | What it does                                              |
| -------------------- | --------------------------------------------------------- |
| `npm run build`      | Production frontend into `dist/` (served by the API)      |
| `npm run typecheck`  | TypeScript check                                          |
| `npm run lint`       | ESLint (backend + frontend)                               |
| `npm test`           | Unit tests; API tests too when `TEST_DB_HOST` is set      |
| `npm run test:e2e`   | Browser smoke test against a running server (Playwright)  |
| `npm run check`      | typecheck + lint + test + build                           |

API tests need an empty MariaDB database **that they are allowed to wipe**:

```bash
TEST_DB_HOST=127.0.0.1 TEST_DB_PORT=3306 TEST_DB_NAME=smartstock_test \
TEST_DB_USER=... TEST_DB_PASSWORD=... npm test
```

## Configuration

Environment variables (`.env` for native runs and for Docker Compose):

| Variable            | Required | Purpose                                                        |
| ------------------- | -------- | -------------------------------------------------------------- |
| `JWT_SECRET`        | yes      | Signs login sessions (16+ characters)                          |
| `LICENSE_SECRET`    | yes      | Verifies licence keys; must match the one used to generate them |
| `DB_PASSWORD`       | yes      | Password of the application's database user                    |
| `DB_ROOT_PASSWORD`  | Docker   | MariaDB root password (first start of the volume)              |
| `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER` | no | Default `127.0.0.1`, `3306`, `smartstock`, `inventory_user` |
| `PORT` / `APP_PORT` | no       | API port (native) / published port (Docker). Default 3000      |
| `PUBLIC_URL`        | no       | Public address, used in password-reset e-mails                 |
| `TRUST_PROXY`       | no       | Number of reverse proxies in front of the app (usually `1`)    |
| `CORS_ORIGIN`       | no       | Only for a separately hosted frontend; leave empty otherwise   |
| `UPLOAD_DIR`        | no       | Where documents and asset images are stored                    |
| `DB_POOL_SIZE`      | no       | Database connections (default 10)                              |

Everything else — branding, theme colour, time zone, working hours, leave
defaults, payroll rules, SMTP, asset tag prefix — is changed at runtime in
**Settings**, without touching code or restarting.

## Licence keys

A licence key is bound to one installation's **System ID** (shown on the
activation screen and in Settings):

```bash
LICENSE_SECRET=<same value as the server> node generate_license.js <SYSTEM_ID> [YYYY-MM-DD | years]
```

Paste the printed key into the activation screen. Restoring a backup keeps the
installation's own System ID and licence.

## Roles, permissions and data scope

Access is decided on the server by the role's **permission list**, not by the
role's name, so roles you create yourself work exactly like the built-in ones.
Each role also has a **data scope** for HR records:

| Scope          | Sees and manages                                  |
| -------------- | ------------------------------------------------- |
| Everyone       | all staff                                          |
| Own department | people in the same department                      |
| Own team       | people who report to them (team lead or manager)   |
| Self only      | their own attendance, leave and profile            |

"Open the screen" and "change other people's records" are separate permissions
(for example *Leave* vs *Approve leave*, *Attendance* vs *Manage attendance*).
The `ADMIN` role always has full access and cannot be deleted; nobody can
approve their own leave except an administrator.

## Backup and restore

**Settings → Backup** downloads one JSON file with every table (it contains
password hashes and the SMTP password — store it safely). **Restore** replaces
all data inside a single transaction: if any row is invalid nothing changes.
Uploaded files (`uploads/` or the `uploads_data` volume) and the database volume
should also be included in your normal server backups.

## Project layout

```
server/            Express API
  index.js           start-up: connect (with retry) → migrate → listen
  app.js             middleware and route wiring
  migrations/        versioned, idempotent schema migrations
  authz/             permissions and data-scope filters
  services/          leave, attendance, payroll, inventory rules (transactions)
  routes/            auth, settings, users, HR, inventory, admin, generic CRUD
src/               React frontend (components/, lib/, styles/)
tests/             server unit + API tests, frontend unit tests, e2e smoke test
```

## Upgrading from 1.x

XploCore was previously called SmartStock HR Enterprise. The database name
(`smartstock`) and database user are unchanged, so existing data is picked up
as is; only an untouched default software name is switched to XploCore.

1. Take a backup (Settings → Backup) and keep a copy of the database volume.
2. Add to `.env`: `DB_PASSWORD` and `DB_ROOT_PASSWORD` (the values you already
   use — the old defaults were `inventory_password` / `root_password`), plus
   `JWT_SECRET` and `LICENSE_SECRET` if they were missing.
3. `./update.sh` (or `docker compose up -d --build`). The schema migrates itself
   on start; existing data is kept and linked (accounts ↔ staff records, leave
   days, balances).
4. Sign in again (old sessions are ended), then as an administrator:
   - confirm the organisation **time zone** when prompted, so check-in times are
     stamped by the server;
   - review **Roles & Permissions**: built-in roles received the new
     manage / approve permissions and a data scope matching their old behaviour;
     custom roles start with scope *Self only*.
5. Passwords must now be at least 8 characters (existing ones keep working);
   pending password-reset links issued before the upgrade are cancelled.
