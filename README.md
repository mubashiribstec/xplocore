# SmartStock HR Enterprise

Full-stack HR + asset management system. **React 19 + Vite 8** frontend,
**Node 22 / Express 5** API, **MariaDB 11 LTS** persistence, optional
SMTP for email + password reset.

For the long-form walkthrough see [`GUIDE.md`](./GUIDE.md). Linux deployment
notes live in [`INSTALL_LINUX.md`](./INSTALL_LINUX.md).

## Stack at a glance

| Layer        | Version              |
| ------------ | -------------------- |
| Node runtime | 22 LTS               |
| npm          | ≥ 10                 |
| Database     | MariaDB 11 LTS       |
| Frontend     | React 19, Vite 8     |
| TypeScript   | 5.9                  |
| Backend      | Express 5            |
| Mailer       | nodemailer 8         |
| Auth         | bcrypt 6, JWT (12h refreshable) |

## Quick start (Docker)

Prerequisite: Docker Desktop (or Docker Engine + Compose plugin).

```bash
# create a .env file at the repo root (see below), then:
docker compose up --build
```

Open <http://localhost:3000>. phpMyAdmin is available at <http://localhost:8080>.

### `.env`

```
JWT_SECRET=change_me_in_production
LICENSE_SECRET=change_me_in_production
CORS_ORIGIN=                 # leave blank for same-origin in production
DB_ROOT_PASSWORD=root_password
DB_NAME=smartstock
DB_USER=inventory_user
DB_PASSWORD=inventory_password
```

In **production** (`NODE_ENV=production`) the server refuses to start
if `JWT_SECRET`, `LICENSE_SECRET`, or `DB_PASSWORD` are still defaults.

## Local development (without Docker)

```bash
npm install              # Node 22, npm 10+
npm run dev              # Vite dev server on :5173 (proxies /api to :3000)
node server.js           # Express 5 API + serves the built frontend on :3000
```

Use `npm run build` to produce the production bundle in `dist/`, which
`server.js` serves directly when no Vite dev server is running.

## Default credentials

`admin / admin` — **forced password rotation** kicks in on first login.

## License keys

The activation gate is signed with `LICENSE_SECRET`. To generate a key for a
running instance, copy the `System ID` shown on the activation screen and run:

```bash
LICENSE_SECRET=<same_value_as_server> node generate_license.js <SYSTEM_ID>
```

Paste the printed key into the activation form.
