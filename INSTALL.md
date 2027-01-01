# Installing and looking after XploCore

- [Windows](#windows)
- [Linux and Mac](#linux-and-mac)
- [The first sign-in](#the-first-sign-in)
- [Updating](#updating)
- [Continuing an earlier installation](#continuing-an-earlier-installation)
- [Opening it over the internet (https)](#opening-it-over-the-internet-https)
- [Backups](#backups)
- [Moving to another computer](#moving-to-another-computer)
- [Help from the command line](#help-from-the-command-line)
- [When something does not work](#when-something-does-not-work)
- [The .env file](#the-env-file)
- [Without Docker](#without-docker)
- [Removing it](#removing-it)

It needs a computer that stays on, with 2 GB of memory and 5 GB of free disk
space. The others open it in their browser, over the network.

The installer never deletes data. It first looks for an earlier installation; if
there is one it makes a backup, brings it up to date and keeps the passwords. To
see what is there without changing anything, use `--check` (Windows: `-Check`).

## Windows

1. Install [Docker Desktop](https://www.docker.com/products/docker-desktop/) and
   start it once. (If it is missing, the installer offers to get it.) In its
   settings switch on *Start Docker Desktop when you sign in*.
2. Unpack the whole ZIP file, for example to `C:\XploCore`. The program stays in this folder.
3. Double click **`install.cmd`** there. If Windows warns about a downloaded file, choose
   *More info* → *Run anyway*.

<!-- repository only -->
The ZIP file is on GitHub under *Code* → *Download ZIP*.

Or in one line, in PowerShell:

```powershell
irm https://raw.githubusercontent.com/mubashiribstec/xplocore/main/install.ps1 | iex
```
<!-- /repository only -->

## Linux and Mac

<!-- repository only -->
```bash
curl -fsSL https://raw.githubusercontent.com/mubashiribstec/xplocore/main/install.sh | bash
```

The program goes to `/opt/xplocore` when you are root, else to `~/xplocore`.
In a folder you have already downloaded, run `./install.sh`.
<!-- /repository only -->
<!-- download only
Unpack the ZIP file where the program is to stay, and start the installer in it:

```bash
unzip xplocore-*.zip
cd xplocore-*/
./install.sh
```

If it says "permission denied", use `bash install.sh`.
-->

On Linux it installs Docker if you agree; on a Mac install Docker Desktop first. While
it installs, the computer needs the internet: Docker gets the database and other free
software from their makers.

| Option | Windows | |
| --- | --- | --- |
| `--check` | `-Check` | only look: what is installed, and is it all right? |
| `--update` | `-Update` | get the newest version first <!-- repository only --> |
| `--yes` | `-Yes` | ask nothing |
| `--port 8080` | `-Port 8080` | port in the browser; without it 3000, or the next free one |
| `--domain hr.example.com` | `-Domain` | open it over https, see below |
| `--dir FOLDER` | `-Dir` | where to install |
| `--from FOLDER` | `-From` | folder of the earlier installation, if it is not found |
| `--project NAME` | `-Project` | which one to continue, if there are several |

<!-- repository only -->
With the one line, options go behind `-s --`:
`curl -fsSL … | bash -s -- --port 8080`
<!-- /repository only -->

## The first sign-in

At the end the installer shows the address, the user name `admin` and a password
that works once. You choose your own when you sign in. Then follow
[First steps](./GUIDE.md#first-steps) in the handbook.

Password lost? `docker compose exec app node server/cli.js password admin`, in the
folder of the program, makes a new one.

## Updating

<!-- repository only -->
Windows: double click `update.cmd`. Linux and Mac: `./update.sh`. It gets the newest version.

If you have the program as a ZIP file instead, unpack the new one into a new folder and
start the installer there.
<!-- /repository only -->
<!-- download only
1. Unpack the new ZIP file into a **new** folder, not over the old one.
2. Start the installer there: `install.cmd` on Windows, `./install.sh` on Linux and Mac.

It finds your installation and goes on with its data, files, passwords, backups and
licence. From then on the program runs from the new folder. Keep the old one until you
have seen that everything works.
-->

It makes a backup, builds the program and starts it. The
old version keeps running until the new one is built. If the new one does not
start, the old version and its data are put back, and `failed-update.log` says why.

## Continuing an earlier installation

Versions 1 and 2 (also under the old name SmartStock) are found and brought up to
date in one step. Database, files, passwords, port and licence stay as they are.

- **It was started from another folder:** run the installer in the new folder. The
  data is taken over, together with the backups; the old folder is not used any more.
- **There are several:** you are asked which one to continue, or name it with
  `--project`. The others are left alone.
- **It is not found:** say where it is with `--from FOLDER`. The passwords are read
  from the `.env` file there.

After an update from version 1 or 2 everybody signs in again, and a weak password
has to be changed. Roles keep what they could do; the new permissions are listed
under **Roles**.

## Opening it over the internet (https)

Never open port 3000 to the internet: passwords would travel unprotected.

**The simple way.** Point a name to your computer (an A record at your domain
provider), let ports 80 and 443 through, and run

```bash
./install.sh --domain hr.example.com
```

The certificate is fetched and renewed automatically. `--domain off` goes back to
http.

**With a web server you already have** (nginx, Apache, Caddy…): forward to
`127.0.0.1:3000` and set in `.env`

```
APP_PORT=127.0.0.1:3000
PUBLIC_URL=https://hr.example.com
TRUST_PROXY=1
```

then `docker compose up -d`. The web server must allow uploads as large as your
backups (nginx: `client_max_body_size 0;`) and pass on `X-Forwarded-For`,
`X-Forwarded-Proto` and `Host`.

After that switch on **two-step sign-in** for administrators under Settings →
Security.

## Backups

- Every day the program writes a full backup, with all records and all files, to the
  folder `backups`. Time and number are under Settings → Backup and storage. There
  you can also make one now, download it, or go back to one.
- **Copy them to another place** (another disk, a cloud folder). A backup on the same
  disk does not help when the disk breaks. They hold salaries and private details,
  so keep them safe.
- Before every update a copy of the database is also kept in `before-update` (the
  last five).
- Keep a copy of the file `.env`. The passwords and `LICENSE_SECRET` in it are not in
  the backup.

Going back to a backup replaces everything, asks for your password, and saves the
present state first. If anything in the file is wrong, nothing is changed. From the
command line:

```bash
docker compose exec app node server/cli.js backups
docker compose exec app node server/cli.js restore xplocore-20261231-020000-daily.tar.gz --yes
```

## Moving to another computer

1. Make a backup and download it.
2. Install XploCore on the new computer. Before the first start copy the old `.env`
   there: this keeps the mail password and two-step sign-in working. Without it the
   mail password must be typed in again, and two-step sign-in be set up again.
3. Sign in, go to Settings → Backup and storage, and restore the backup.
4. The licence belongs to an installation. If yours activates itself, the new one has
   done so already; otherwise ask your vendor for a key for the new System ID. If you
   had a licence, the new computer works for 30 days without one.

## Help from the command line

In the folder of the program; it may go on running meanwhile. (Without Docker leave
out `docker compose exec app`.)

```bash
docker compose exec app node server/cli.js status             # is everything all right?
docker compose exec app node server/cli.js password anna      # new one-time password, also unblocks
docker compose exec app node server/cli.js backup             # make a backup now
docker compose exec app node server/cli.js licence            # System ID and licence
```

## When something does not work

Start with `./install.sh --check` (Windows: `install.cmd -Check`). It says what is
installed, whether it runs, and what is wrong. The same is in the program under
**System health**.

| What you see | What to do |
| --- | --- |
| The page does not open | Is Docker running? Then `docker compose up -d` in the folder of the program, and look at `docker compose logs --tail 50 app` |
| It opens here, but not on other computers | Allow the port (3000) in the firewall of this computer |
| *Refusing to start with insecure defaults* | A password in `.env` is empty or too short. `./install.sh` fills it in |
| *Access denied* in the log | The database has another password than `.env`, see below |
| The build stops, or the computer hangs | Too little memory: add swap space, see below |
| *No space left on device* | `docker builder prune` removes left-overs of earlier builds, no data |
| E-mails do not arrive | Settings → E-mail → *Send a test e-mail* says why |
| Check-in times are wrong | Settings → Region and format → Time zone |
| Everybody is blocked at the same time | Behind a web server of your own, `TRUST_PROXY=1` is missing in `.env` |

**Swap space** for a small Linux server (2 GB):

```bash
sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

**The password of the database** is fixed when the database is first started;
changing `.env` later does not change it. To set another one:

```bash
docker compose exec db mariadb -uroot -p -e "ALTER USER 'inventory_user'@'%' IDENTIFIED BY 'the new password'"
```

(it asks for `DB_ROOT_PASSWORD`), put the same into `.env` as `DB_PASSWORD`, then
`docker compose up -d`.

To look into the database: `docker compose --profile tools up -d phpmyadmin`, then
<http://127.0.0.1:8080> on the same computer. Switch it off afterwards with
`docker compose --profile tools stop phpmyadmin`.

## The .env file

The installer writes it. Changes take effect with `docker compose up -d`.

| Name | |
| --- | --- |
| `JWT_SECRET` | Protects signed-in devices. Another value signs everybody out |
| `LICENSE_SECRET` | Encrypts the mail password and two-step sign-in, and signs the licence of an installation that activates itself. Never change it |
| `DB_PASSWORD`, `DB_ROOT_PASSWORD` | Passwords of the database |
| `DB_NAME`, `DB_USER` | `smartstock` and `inventory_user`, the names from the first version |
| `DB_HOST`, `DB_PORT` | Only without Docker |
| `APP_PORT` | Port in the browser. `127.0.0.1:3000` = only from this computer. Without Docker the name is `PORT` |
| `PUBLIC_URL` | The address people type, used in e-mails |
| `TRUST_PROXY` | How many web servers stand in front of the program, usually 1 or empty |
| `DOMAIN`, `COMPOSE_PROFILES` | Set by `--domain` |
| `COMPOSE_PROJECT_NAME` | Name of the installation in Docker. Never change it: the data belongs to this name |
| `CORS_ORIGIN` | Leave empty. Only for pages on another address that use the API |
| `UPLOAD_DIR`, `BACKUP_DIR`, `DB_POOL_SIZE` | Only without Docker: folders for files and backups, connections to the database (10) |

## Without Docker

For servers where Docker cannot be used. You need Node.js 22 or newer, MariaDB
10.11 or newer.

```bash
sudo mariadb -e "CREATE DATABASE smartstock CHARACTER SET utf8mb4;
  CREATE USER 'inventory_user'@'localhost' IDENTIFIED BY 'a password';
  CREATE USER 'inventory_user'@'127.0.0.1' IDENTIFIED BY 'a password';
  GRANT ALL ON smartstock.* TO 'inventory_user'@'localhost', 'inventory_user'@'127.0.0.1';"

sudo useradd --system --home /opt/xplocore --shell /usr/sbin/nologin xplocore
```

<!-- repository only -->
```bash
sudo apt-get install git
sudo git clone https://github.com/mubashiribstec/xplocore.git /opt/xplocore
```
<!-- /repository only -->
<!-- download only
```bash
sudo unzip xplocore-*.zip -d /opt && sudo mv /opt/xplocore-*/ /opt/xplocore
```
-->

```bash
cd /opt/xplocore
sudo cp .env.example .env     # fill in DB_HOST=127.0.0.1, DB_PASSWORD, JWT_SECRET, LICENSE_SECRET
sudo npm ci && sudo npm run build
sudo mkdir -p uploads backups && sudo chown xplocore uploads backups .env && sudo chmod 600 .env
```

`/etc/systemd/system/xplocore.service`:

```ini
[Unit]
Description=XploCore
After=network.target mariadb.service

[Service]
WorkingDirectory=/opt/xplocore
Environment=NODE_ENV=production
ExecStart=/usr/bin/node server/index.js
Restart=on-failure
User=xplocore

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl enable --now xplocore
sudo NODE_ENV=production node server/cli.js password admin
```

<!-- repository only -->
If the software has no owner key, activate it: `sudo NODE_ENV=production node server/cli.js
licence --create`. Later `sudo ./update.sh` finds the service and updates it, with a backup first.
<!-- /repository only -->
<!-- download only
To update, unpack the new ZIP file into another folder and start `sudo ./install.sh` there.
It finds the service, makes a backup, and puts the new version into `/opt/xplocore`.
-->

## Removing it

`docker compose down` in the folder of the program stops it and keeps all data.
`docker compose down --volumes` **deletes all data**; only the folder `backups`
stays.
