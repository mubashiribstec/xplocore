# SmartStock HR Enterprise

Full-stack HR + asset management system with a React 19 frontend, Node/Express API,
MariaDB persistence, and an optional Gemini-powered assistant.

For the long-form walkthrough see [`GUIDE.md`](./GUIDE.md). Linux deployment
notes live in [`INSTALL_LINUX.md`](./INSTALL_LINUX.md).

## Quick start (Docker)

Prerequisite: Docker Desktop (or Docker Engine + Compose plugin).

```bash
# create a .env file at the repo root, then:
docker compose up --build
```

Open <http://localhost:3000>. phpMyAdmin is available at <http://localhost:8080>.

### `.env`

```
API_KEY=your_gemini_api_key
JWT_SECRET=change_me_in_production
LICENSE_SECRET=change_me_in_production
DB_HOST=db
DB_USER=inventory_user
DB_PASSWORD=inventory_password
DB_NAME=smartstock
```

## Local development (without Docker)

```bash
npm install
npm run dev      # Vite dev server on http://localhost:5173 (proxies /api to :3000)
node server.js   # Express API + serves built frontend on :3000
```

Use `npm run build` to produce the production bundle in `dist/`, which
`server.js` serves directly when no Vite dev server is running.

## Default credentials

`admin / admin` — change immediately on first login via the user menu.

## License keys

The activation gate is signed with `LICENSE_SECRET`. To generate a key for a
running instance, copy the `System ID` shown on the activation screen and run:

```bash
LICENSE_SECRET=<same_value_as_server> node generate_license.js <SYSTEM_ID>
```

Paste the printed key into the activation form.
