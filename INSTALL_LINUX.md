# Installing on Linux

Tested on Ubuntu 22.04 / 24.04 and Debian 12. Two ways to run it:
**Docker** (recommended) or **native** Node.js with your own MariaDB.

## A. Docker (recommended)

### 1. Install Docker

```bash
sudo apt update && sudo apt install -y ca-certificates curl git
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER      # log out and in again
```

### 2. Get the code and configure it

```bash
git clone <your repository url> smartstock && cd smartstock
cp .env.example .env
```

Fill in `.env`. Generate each secret with `openssl rand -hex 32`:

```
JWT_SECRET=<random>
LICENSE_SECRET=<random — keep it; licence keys are generated with it>
DB_ROOT_PASSWORD=<random>
DB_PASSWORD=<random>
PUBLIC_URL=https://hr.example.com        # the address users will type
TRUST_PROXY=1                            # if you put nginx / Caddy in front
```

### 3. Start

```bash
docker compose up -d --build
docker compose ps            # both containers should become "healthy"
```

Open `http://<server>:3000`, sign in with `admin` / `admin`, choose a new
password, then activate the licence:

```bash
# the System ID is shown on the activation screen
docker compose exec app node generate_license.js <SYSTEM_ID>
```

### 4. HTTPS

Put a reverse proxy in front and keep port 3000 private. Example with Caddy:

```
hr.example.com {
    reverse_proxy 127.0.0.1:3000
}
```

Set `TRUST_PROXY=1` and `PUBLIC_URL=https://hr.example.com` in `.env`, then
`docker compose up -d`.

### Updating

```bash
./update.sh        # git pull + rebuild + wait until healthy
```

## B. Native (without Docker)

```bash
# Node.js 22 or newer
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs mariadb-server

# database and user
sudo mariadb -e "CREATE DATABASE smartstock CHARACTER SET utf8mb4;
  CREATE USER 'inventory_user'@'localhost' IDENTIFIED BY '<DB_PASSWORD>';
  GRANT ALL PRIVILEGES ON smartstock.* TO 'inventory_user'@'localhost';"

git clone <your repository url> smartstock && cd smartstock
cp .env.example .env         # set DB_HOST=127.0.0.1, DB_PASSWORD, JWT_SECRET, LICENSE_SECRET
npm ci
npm run build
NODE_ENV=production npm start
```

Run it as a service (`/etc/systemd/system/smartstock.service`):

```ini
[Unit]
Description=SmartStock HR Enterprise
After=network.target mariadb.service

[Service]
WorkingDirectory=/opt/smartstock
Environment=NODE_ENV=production
ExecStart=/usr/bin/node server/index.js
Restart=on-failure
User=smartstock

[Install]
WantedBy=multi-user.target
```

The server reads `.env` from its working directory.

## Database credentials: where they are and how to check them

The application connects with `DB_USER` / `DB_PASSWORD` from `.env`
(defaults: user `inventory_user`, database `smartstock`).

```bash
grep '^DB_' .env                                   # what the app is configured with

# Docker: test them against the running database
docker compose exec db mariadb -u"$(grep ^DB_USER .env | cut -d= -f2)" -p smartstock -e "SELECT 1"

# Native
mariadb -h 127.0.0.1 -u inventory_user -p smartstock -e "SELECT 1"
```

If the password is wrong the server log shows `Access denied for user`. To set
a new one:

```bash
# Docker (root password is DB_ROOT_PASSWORD)
docker compose exec db mariadb -uroot -p -e "ALTER USER 'inventory_user'@'%' IDENTIFIED BY '<new password>'"
# then put the same value in .env as DB_PASSWORD and run: docker compose up -d
```

`MARIADB_*` passwords in `docker-compose.yml` are only applied the **first**
time the database volume is created; changing `.env` later does not change the
password inside an existing database — use `ALTER USER` as above.

## Troubleshooting

```bash
./diagnose.sh                         # checks .env, containers, health, licence
docker compose logs --tail=100 app    # server log
curl -s http://127.0.0.1:3000/health  # {"status":"ok","db":true} when ready
```

| Symptom | Cause / fix |
| ------- | ----------- |
| Container exits with `Refusing to start with insecure defaults` | A secret in `.env` is empty or too short |
| `/health` says `starting` for long | The database is unreachable: check `DB_*` and `docker compose ps` |
| "License Required" after restoring / moving | Licence is bound to the System ID; generate a key for the new ID |
| Password-reset e-mails are not sent | Set the public URL and SMTP in Settings and use "Send test e-mail" |
| Check-in times are off by some hours | Confirm the organisation time zone in Settings |

## Backups

- In the app: Settings → Backup (JSON of all tables) — schedule a regular download.
- On the server: back up the `mariadb_data` and `uploads_data` volumes, e.g.
  `docker compose exec db mariadb-dump -uroot -p smartstock > backup.sql`.
