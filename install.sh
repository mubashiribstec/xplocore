#!/usr/bin/env bash
# XploCore: install it, update it, or continue an earlier installation.
#
#   curl -fsSL https://raw.githubusercontent.com/mubashiribstec/xplocore/main/install.sh | bash
#   ./install.sh              in the downloaded folder
#   ./install.sh --help       all options
#
# It looks for an earlier installation first and goes on with its data and its
# passwords. A backup is made before anything changes, no data is ever deleted,
# and if the new version does not start, the previous one is put back.
set -euo pipefail

REPO=mubashiribstec/xplocore
BRANCH=main
YES=0 CHECK=0 UPDATE=0 PORT='' DOMAIN='' DIR='' FROM='' PROJECT=''

usage() {
  cat <<'E'
Usage: ./install.sh [options]

  (none)            install, or bring the installation up to this version
  --update          get the newest version first (same as ./update.sh)
  --check           only look: what is installed, and is it all right?
  --yes             ask nothing

  --port NUMBER     port for the browser (default 3000, or the next free one)
  --domain NAME     open it as https://NAME with a certificate of its own; the
                    name must lead to this computer, ports 80 and 443 be free
                    (--domain off  goes back to http)
  --dir FOLDER      where to install when there is no earlier installation
  --from FOLDER     folder of the earlier installation, if it is not found
  --project NAME    which one to continue, if there are several
  --branch NAME     version to get (default main)
E
}

# ------------------------------------------------------------------ talking
if [ -t 1 ]; then BOLD=$'\033[1m' DIM=$'\033[2m' RED=$'\033[31m' OFF=$'\033[0m'; else BOLD='' DIM='' RED='' OFF=''; fi
say()  { printf '%s\n' "$*"; }
tell() { [ -n "${XPLOCORE_AGAIN:-}" ] || say "$@"; }        # only once, not again after fetching a newer version
step() { printf '\n%s%s%s\n' "$BOLD" "$*" "$OFF"; }
stop() { printf '\n%sStopped.%s %s\n' "$RED$BOLD" "$OFF" "$*" >&2; exit 1; }
ask()  {
  [ $YES = 1 ] && return 0
  (: < /dev/tty) 2>/dev/null || stop "Nobody can answer here: $1  Run it again with --yes to agree."
  local answer
  printf '%s [Y/n] ' "$1" > /dev/tty
  read -r answer < /dev/tty
  case "$answer" in '' | [Yy]*) return 0 ;; *) return 1 ;; esac
}
# Runs something long and shows that it goes on; "output" shows what it wrote.
quietly() {
  local pid
  "$@" > "$TMP/log" 2>&1 &
  pid=$!
  while kill -0 $pid 2>/dev/null; do [ -t 1 ] && printf '.'; sleep 2; done
  [ -t 1 ] && printf '\n'
  wait $pid
}
output() { tail -n 40 "$TMP/log" >&2; }

# ------------------------------------------------------------------ .env
# Value of KEY in FILE, without quotes and remarks.
val() {
  [ -f "$2" ] || return 0
  sed -n "s/^[[:space:]]*$1=//p" "$2" | tail -n 1 | tr -d '\r' |
    sed -e "/^['\"]/!s/[[:space:]]#.*\$//" -e 's/[[:space:]]*$//' -e "s/^'\(.*\)'\$/\1/" -e '/^".*"$/{s/^"\(.*\)"$/\1/;s/\\\([\\"$]\)/\1/g;}'
}
# Writes KEY=VALUE into .env, in place of the line that is there.
put() {
  local v=$2
  case "$v" in
    *\'*) v="\"$(printf '%s' "$v" | sed 's/[\\"$]/\\&/g')\"" ;;
    *[!A-Za-z0-9_./:@%+,-]*) v="'$v'" ;;
  esac
  K=$1 V=$v awk 'BEGIN { k = ENVIRON["K"] "="; v = ENVIRON["V"] } index($0, k) == 1 { if (!done) print k v; done = 1; next } { print } END { if (!done) print k v }' .env > "$TMP/env"
  cat "$TMP/env" > .env
}
random() { od -An -N32 -tx1 /dev/urandom | tr -d ' \n'; }

# ------------------------------------------------------------------ Docker
D=docker SUDO=''
[ "$(id -u)" = 0 ] || ! command -v sudo > /dev/null || SUDO=sudo
dc() { $D compose "$@"; }

need_docker() {
  if ! command -v docker > /dev/null; then
    [ "$(uname -s)" = Linux ] || stop "Docker is needed. Install Docker Desktop (https://www.docker.com/products/docker-desktop/), start it, and run this again."
    ask "Docker is needed and not installed here. Install it now with the official script from get.docker.com?" || stop "Docker is needed. See https://docs.docker.com/engine/install/"
    curl -fsSL https://get.docker.com -o "$TMP/get-docker.sh"
    step "Installing Docker"
    quietly $SUDO sh "$TMP/get-docker.sh" || { output; stop "Docker could not be installed. See https://docs.docker.com/engine/install/"; }
  fi
  if ! docker info > /dev/null 2>&1; then
    if docker info 2>&1 | grep -qi 'permission denied' && [ -n "$SUDO" ]; then D='sudo docker'
    else
      $SUDO systemctl start docker 2>/dev/null || $SUDO service docker start 2>/dev/null || true
      sleep 2
      docker info > /dev/null 2>&1 || { [ -n "$SUDO" ] && $SUDO docker info > /dev/null 2>&1 && D='sudo docker'; } || stop "Docker is installed but not running. Start it (Docker Desktop, or: sudo systemctl start docker) and run this again."
    fi
  fi
  dc version > /dev/null 2>&1 || stop "This Docker has no \"docker compose\". Install the package docker-compose-plugin, or a current Docker."
}
label()     { $D inspect -f "{{index .Config.Labels \"com.docker.compose.$2\"}}" "$1" 2>/dev/null || true; }
# Container of a service (db, app …) in a compose project.
container() { $D ps -a --filter "label=com.docker.compose.project=$1" --filter "label=com.docker.compose.service=$2" --format '{{.Names}}' | head -n 1; }
cenv()      { [ -z "$1" ] || $D inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$1" 2>/dev/null | sed -n "s/^$2=//p" | head -n 1; }
running()   { [ -n "$1" ] && [ "$($D inspect -f '{{.State.Running}}' "$1" 2>/dev/null)" = true ]; }

# ------------------------------------------------------------------ what is there already?
# The compose project that belongs to a folder (its name, or what .env says).
project_of() {
  (cd "$1" && DB_ROOT_PASSWORD=x DB_PASSWORD=x JWT_SECRET=x LICENSE_SECRET=x docker compose config 2>/dev/null | sed -n 's/^name: *//p' | tr -d '"')
}
# Is this database volume ours? Other software may use the same names, so look closely.
ours() {
  local c
  c=$(container "$1" db)
  case "$c" in xplocore-* | smartstock-*) return 0 ;; esac
  $D run --rm --network none --entrypoint ls -v "$2:/data:ro" mariadb:lts /data 2>/dev/null | grep -qx smartstock
}
# Every installation in Docker on this computer: names of the compose projects.
projects() {
  local v p
  $D volume ls -q --filter label=com.docker.compose.volume=mariadb_data | while read -r v; do
    p=$($D volume inspect -f '{{index .Labels "com.docker.compose.project"}}' "$v")
    ours "$p" "$v" < /dev/null && say "$p"
  done
  return 0
}
folder_of() {
  local c
  c=$(container "$1" app); [ -n "$c" ] || c=$(container "$1" db)
  [ -z "$c" ] || label "$c" project.working_dir
}
version_of() {                       # of the software in a container
  [ -n "$1" ] && $D cp "$1:/app/package.json" "$TMP/package.json" > /dev/null 2>&1 && sed -n 's/^ *"version": *"\(.*\)".*/\1/p' "$TMP/package.json" | head -n 1
  return 0
}
describe() {
  local app dir ver state
  app=$(container "$1" app) dir=$(folder_of "$1") ver=$(version_of "$app")
  if running "$app"; then state='running'; elif [ -n "$app" ]; then state='not running'; else state='only its data is left'; fi
  say "  ${ver:+version $ver, }$state${dir:+, in $dir} ${DIM}(Docker project $1)$OFF"
}

OLD='' OLD_DIR='' OLD_APP='' OLD_DB='' OLD_VERSION='' OTHERS=''
find_docker() {
  local own='' all n p dir
  [ -z "$HERE" ] || own=$(project_of "$HERE")
  all=$(projects)
  n=$(printf '%s' "$all" | grep -c . || true)
  if [ -n "$own" ] && $D volume inspect "${own}_mariadb_data" > /dev/null 2>&1; then
    dir=$(folder_of "$own")
    # It was started in this folder; or its containers are gone, and it can only be this one.
    if [ "$dir" = "$HERE" ] || { [ -z "$dir" ] && { [ "$n" = 0 ] || [ "$all" = "$own" ] || [ -f "$HERE/.env" ]; }; }; then OLD=$own; fi
  fi
  if [ -n "$PROJECT" ]; then
    printf '%s\n' "$all" | grep -qxF "$PROJECT" || stop "There is no installation \"$PROJECT\" here.${all:+ There is: $(printf '%s' "$all" | tr '\n' ' ')}"
    OLD=$PROJECT
  elif [ -n "$OLD" ]; then :
  elif [ "$n" -gt 1 ]; then
    say "There are several installations on this computer:"
    for p in $all; do describe "$p"; done
    [ $CHECK = 0 ] || exit 0
    { [ $YES = 0 ] && (: < /dev/tty) 2>/dev/null; } || stop "Say which one to continue, for example:  --project $(printf '%s\n' "$all" | head -n 1)"
    for p in $all; do ask "Continue \"$p\"?" && { OLD=$p; break; }; done
    [ -n "$OLD" ] || stop "Nothing was changed."
  else OLD=$all; fi
  for p in $all; do [ -z "$OLD" ] || [ "$p" = "$OLD" ] || OTHERS="$OTHERS $p"; done
  [ -n "$OLD" ] || return 0
  OLD_APP=$(container "$OLD" app) OLD_DB=$(container "$OLD" db) OLD_VERSION=$(version_of "$OLD_APP")
  OLD_DIR=${FROM:-$(folder_of "$OLD")}
  [ -n "$OLD_DIR" ] || [ "$OLD" != "$own" ] || OLD_DIR=$HERE
}

# An installation without Docker: a system service, or a .env that names a database server.
NATIVE='' SERVICE=''
find_native() {
  local s d
  for s in xplocore smartstock; do
    d=$(systemctl show -p WorkingDirectory --value "$s.service" 2>/dev/null || true)
    if [ -n "$d" ] && [ -f "$d/package.json" ]; then NATIVE=$d SERVICE=$s; return; fi
  done
  if [ -n "$HERE" ] && [ -n "$(val DB_HOST "$HERE/.env")" ]; then NATIVE=$HERE; fi
}
# Both kinds are here: which one is meant?
means_native() {
  [ -n "$NATIVE" ] || return 1
  [ -n "$OLD" ] || return 0
  [ -z "$PROJECT" ] && [ "$OLD_DIR" != "$HERE" ] || return 1       # the one in Docker was asked for, or this is its folder
  [ "$NATIVE" = "$HERE" ] || ! running "$OLD_APP"
}

# ------------------------------------------------------------------ the code
is_source() { [ -f "$1/docker-compose.yml" ] && [ -f "$1/package.json" ]; }
g() { git -c "safe.directory=$PWD" "$@"; }
# The newest version is in $1: put it into this folder. Left-over program files of the old version must not mix with it.
renew() {
  local aside="old-program-$(date +%Y%m%d-%H%M%S)" f
  if is_source .; then
    mkdir "$aside"
    for f in server src public tests tools docs server.js; do [ ! -e "$f" ] || mv "$f" "$aside/"; done
    cp package.json package-lock.json "$aside/" 2>/dev/null || true
    say "  The program files of the old version are in $PWD/$aside"
  fi
  (cd "$1" && tar -cf - --exclude=./.env --exclude=./.git --exclude=./node_modules --exclude=./dist --exclude=./uploads --exclude=./backups .) | tar -xof -
}
# Brings the code in a folder to the newest version, or gets it.
newest() {
  [ -n "$REPO" ] || stop "Files are missing next to install.sh. Unpack the whole ZIP file, and start install.sh in the new folder."
  step "Getting the newest version"
  mkdir -p "$1"; cd "$1"
  if [ -e .git ] && command -v git > /dev/null; then
    if [ -n "$(g status --porcelain --untracked-files=no)" ]; then
      g -c user.name=installer -c user.email=installer@localhost stash push -q -m "Own changes before the update of $(date +%F)"
      say "  Program files that you had changed were put aside. To see them:  git stash show -p"
    fi
    g fetch -q origin "$BRANCH" && g merge -q --ff-only FETCH_HEAD || stop "The newest version could not be fetched into $1. If you have made commits of your own there, merge by hand: git pull"
  elif ! is_source . && [ -z "$(ls -A .)" ] && command -v git > /dev/null; then
    git clone -q --branch "$BRANCH" "https://github.com/$REPO.git" .
  else
    is_source . || [ -z "$(ls -A .)" ] || stop "$1 holds something else. Choose another folder with --dir"
    mkdir "$TMP/code"
    curl -fsSL "https://github.com/$REPO/archive/refs/heads/$BRANCH.tar.gz" | tar -xzf - -C "$TMP/code" --strip-components=1
    is_source "$TMP/code" || stop "The download did not work."
    renew "$TMP/code"
  fi
  say "  Version $(sed -n 's/^ *"version": *"\(.*\)".*/\1/p' package.json | head -n 1), in $1"
}

# ------------------------------------------------------------------ settings of the installation
good() { [ ${#1} -ge 16 ] && [ "$1" != smartstock_jwt_2025_default ] && [ "$1" != smartstock_enterprise_master_key_2025 ]; }
port_used() { (exec 3<> "/dev/tcp/127.0.0.1/$1") 2>/dev/null; }
# What the earlier installation uses: the containers know it best, else its .env.
old() {
  local v=''
  case "$1" in
    DB_ROOT_PASSWORD) v=$(cenv "$OLD_DB" MARIADB_ROOT_PASSWORD) ;;
    APP_PORT) [ -z "$OLD_APP" ] || v=$($D inspect -f '{{range $p, $b := .HostConfig.PortBindings}}{{range $b}}{{if and .HostIp (ne .HostIp "0.0.0.0")}}{{.HostIp}}:{{end}}{{println .HostPort}}{{end}}{{end}}' "$OLD_APP" 2>/dev/null | head -n 1) ;;
    *) v=$(cenv "$OLD_APP" "$1") ;;
  esac
  [ -n "$v" ] || [ "$1" != DB_PASSWORD ] || v=$(cenv "$OLD_DB" MARIADB_PASSWORD)
  [ -n "$v" ] || [ -z "$OLD_DIR" ] || v=$(val "$1" "$OLD_DIR/.env")
  printf '%s' "$v"
}
fill_env() {
  local k v moved=0 p
  [ -z "$OLD" ] || [ "$OLD_DIR" = "$PWD" ] || moved=1
  if [ $moved = 1 ] && [ -f .env ]; then mv .env ".env.replaced-$(date +%Y%m%d-%H%M%S)"; fi       # the data needs the passwords it was made with
  if [ ! -f .env ]; then
    if [ $moved = 1 ] && [ -f "$OLD_DIR/.env" ]; then cat "$OLD_DIR/.env" > .env; else cat .env.example > .env; fi
  fi
  chmod 600 .env
  for k in DB_NAME DB_USER DB_PASSWORD DB_ROOT_PASSWORD JWT_SECRET LICENSE_SECRET APP_PORT PUBLIC_URL TRUST_PROXY CORS_ORIGIN; do
    [ -n "$(val "$k" .env)" ] && [ $moved = 0 ] && continue
    [ -z "$OLD" ] || v=$(old "$k")
    [ -z "${v:-}" ] || put "$k" "$v"
    v=''
  done
  [ -n "$(val DB_NAME .env)" ] || put DB_NAME smartstock
  [ -n "$(val DB_USER .env)" ] || put DB_USER inventory_user
  # Volumes left by a version that had no .env: it used these fixed passwords.
  [ -z "$OLD" ] || [ -n "$(val DB_PASSWORD .env)" ] || put DB_PASSWORD inventory_password
  for k in DB_PASSWORD DB_ROOT_PASSWORD; do [ -n "$(val "$k" .env)" ] || put "$k" "$(random)"; done
  good "$(val JWT_SECRET .env)" || put JWT_SECRET "$(random)"
  good "$(val LICENSE_SECRET .env)" || put LICENSE_SECRET "own-$(random)"                  # "own": made here, so nobody else can issue the key
  put COMPOSE_PROJECT_NAME "${OLD:-$(project_of "$PWD")}"                       # so that renaming the folder later does not matter

  if [ "$DOMAIN" = off ]; then
    p=$(val APP_PORT .env)
    put DOMAIN ''; put COMPOSE_PROFILES ''; put PUBLIC_URL ''; put TRUST_PROXY ''; put APP_PORT "${PORT:-${p##*:}}"
    p=$(container "$OLD" https); [ -z "$p" ] || $D rm -f "$p" > /dev/null
  elif [ -n "$DOMAIN" ]; then
    DOMAIN=${DOMAIN#https://}; DOMAIN=${DOMAIN%%/*}
    put DOMAIN "$DOMAIN"; put COMPOSE_PROFILES https; put PUBLIC_URL "https://$DOMAIN"; put TRUST_PROXY 1
    p=$(val APP_PORT .env); put APP_PORT "127.0.0.1:${PORT:-${p##*:}}"
  elif [ -n "$PORT" ]; then put APP_PORT "$PORT"; fi
  p=$(val APP_PORT .env); [ -n "$p" ] || p=3000
  if [ -z "$OLD_APP" ] && port_used "${p##*:}"; then
    [ -z "$PORT" ] || stop "Port $PORT is used by another program."
    local free=$((${p##*:} + 1))
    while port_used $free; do free=$((free + 1)); done
    say "  Port ${p##*:} is used by another program, so XploCore takes $free."
    case "$p" in *:*) p="${p%:*}:$free" ;; *) p=$free ;; esac
    put APP_PORT "$p"
  fi
}

# ------------------------------------------------------------------ database
DB=''
# mariadb and mariadb-dump in the database container. The password goes in through the pipe, so nobody can see it in the list of programs.
sql()  { { val DB_PASSWORD .env; cat; } | $D exec -i "$DB" sh -c 'read -r MYSQL_PWD; export MYSQL_PWD; exec mariadb -N -u"$1"' sh "$(val DB_USER .env)"; }
dump() { val DB_PASSWORD .env | $D exec -i "$DB" sh -c 'read -r MYSQL_PWD; export MYSQL_PWD; exec mariadb-dump --single-transaction --databases -u"$1" "$2"' sh "$(val DB_USER .env)" "$(val DB_NAME .env)"; }
open_db() {
  local i err
  DB=$OLD_DB
  if [ -n "$DB" ]; then running "$DB" || $D start "$DB" > /dev/null; else dc up -d db > /dev/null 2>&1; DB=$(container "$OLD" db); fi
  for i in $(seq 1 60); do
    err=$(echo 'SELECT 1' | sql 2>&1 > /dev/null) && return 0
    case "$err" in *'Access denied'*) stop "The database does not accept the password in $PWD/.env (DB_USER, DB_PASSWORD). Put the right one there; if the earlier installation was in another folder, its .env has it:  --from FOLDER" ;; esac
    sleep 2
  done
  stop "The database of the earlier installation does not start. See:  $D logs $DB"
}
# When the folder changes: the backups of the old one, together with the one the program has just made there.
# A container copies them, because they belong to the program's own user and nobody else may read them.
bring_backups() {
  [ -n "$OLD_DIR" ] && [ "$OLD_DIR" != "$PWD" ] && [ -d "$OLD_DIR/backups" ] || return 0
  mkdir -p backups
  $D run --rm --network none --entrypoint sh -v "$OLD_DIR/backups:/from:z" -v "$PWD/backups:/to:z" xplocore:latest \
    -c 'for f in /from/*.gz; do [ ! -e "$f" ] || cp -p "$f" /to/ || exit 1; done' > /dev/null 2>&1 || say "  The earlier backups stay in $OLD_DIR/backups"
}
SAVED=''
save_db() {
  mkdir -p before-update
  SAVED="before-update/database-$(date +%Y%m%d-%H%M%S).sql.gz"
  (umask 077; dump | gzip > "$SAVED") || true
  gzip -dc "$SAVED" | tail -n 1 | grep -q 'Dump completed' || { rm -f "$SAVED"; return 1; }
  ls -1t before-update/database-*.sql.gz | tail -n +6 | while read -r f; do rm -f "$f"; done
}

# ------------------------------------------------------------------ start
answers() { $D exec "$(container "$P" app)" node -e "fetch('http://127.0.0.1:3000/health').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))" > /dev/null 2>&1; }
wait_app() {
  local i app
  for i in $(seq 1 300); do                                     # a large database can take minutes
    answers && return 0
    app=$(container "$P" app)
    [ "$($D inspect -f '{{.RestartCount}}' "$app" 2>/dev/null || echo 9)" -lt 3 ] || return 1
    [ -t 1 ] && printf '.'
    sleep 2
  done
  return 1
}
go_back() {
  dc logs --no-color --tail 200 app > failed-update.log 2>&1 || true
  say; say "The new version does not start. Going back to the previous one."
  dc stop app > /dev/null 2>&1 || true
  DB=$(container "$P" db)                                     # it may have got a new name
  { echo "DROP DATABASE IF EXISTS \`$(val DB_NAME .env)\`;"; gzip -dc "$SAVED"; } | sql > /dev/null || stop "The database could not be put back. Its copy is safe: $PWD/$SAVED"
  $D tag xplocore:previous xplocore:latest
  dc up -d --no-build --force-recreate app > /dev/null 2>&1 || stop "The previous version could not be started either. The copy of the database: $PWD/$SAVED"
  stop "The previous version runs again, with all its data. What went wrong is written in $PWD/failed-update.log"
}

report() {
  local app p
  app=$(container "$OLD" app)
  say; dc ps --format 'table {{.Name}}\t{{.Status}}' 2>/dev/null || true
  say
  if ! running "$app"; then say "XploCore is not running. Start it with:  cd ${OLD_DIR:-${HERE:-FOLDER}} && ./install.sh"; return 1; fi
  if $D exec "$app" test -f server/cli.js; then $D exec "$app" node server/cli.js status || return 1
  elif P=$OLD answers; then say "It answers."; else say "It does not answer. See:  $D logs $app"; return 1; fi
}

finish() {
  local p ip app ver
  app=$(container "$P" app) ver=$(version_of "$app") p=$(val APP_PORT .env); p=${p:-3000}
  if [ -z "$OLD" ]; then $D exec "$app" node server/cli.js password admin > "$TMP/first" 2>/dev/null || true; fi
  case "$(val LICENSE_SECRET .env)" in own-*) $D exec "$app" node server/cli.js licence > /dev/null 2>&1 || $D exec "$app" node server/cli.js licence --create > /dev/null 2>&1 || true ;; esac

  step "XploCore $ver is running."
  say
  if [ -n "$(val DOMAIN .env)" ]; then say "  Address:        https://$(val DOMAIN .env)   (the certificate can take a minute)"
  else
    say "  On this computer:   http://localhost:${p##*:}"
    ip=$( { hostname -I 2>/dev/null || ipconfig getifaddr en0 2>/dev/null; } | awk '{print $1}' || true)
    case "$p" in 127.*) ;; *) [ -z "$ip" ] || say "  In your network:    http://$ip:${p##*:}" ;; esac
  fi
  if [ -s "$TMP/first" ]; then say; grep -E '^(Username|Password):' "$TMP/first" | sed 's/^/  /'; say "  ${DIM}Works once: you choose your own password after signing in.$OFF"; fi
  if [ -n "$SAVED" ]; then say; say "  Everything is still there${OLD_VERSION:+ (before: version $OLD_VERSION)}. A copy of the database from before: $PWD/$SAVED"; fi
  if ! $D exec "$app" node server/cli.js licence > "$TMP/licence" 2>/dev/null || grep -q '^Licence: *trial' "$TMP/licence"; then
    say; sed 's/^/  /' "$TMP/licence"
  fi
  say
  say "  Folder:   $PWD   ${DIM}(.env holds the passwords: keep a copy in a safe place)$OFF"
  say "  Backups:  every day, in $PWD/backups"
  if [ -n "$REPO" ]; then say "  Update:   $PWD/update.sh"; else say "  Update:   unpack the new ZIP file into a new folder and start install.sh there"; fi
  [ -n "$(val DOMAIN .env)" ] || say "  Use over the internet, encrypted:  $PWD/install.sh --domain hr.example.com"
}

# ------------------------------------------------------------------ without Docker
native() {
  local before sudo_node='' v url
  cd "$NATIVE"
  v=$(sed -n 's/^ *"version": *"\(.*\)".*/\1/p' package.json | head -n 1)
  say "Found an installation without Docker: version $v, in $NATIVE${SERVICE:+ (service $SERVICE)}"
  command -v node > /dev/null || stop "Node.js is missing."
  if [ $CHECK = 1 ]; then
    [ "$(node -p 'process.versions.node.split(".")[0]')" -ge 22 ] || say "  Node $(node -v) is too old: version 22 or newer is needed."
    [ -f dist/index.html ] || say "  The pages are not built. Run ./install.sh"
    if [ ! -d node_modules ]; then say "  The packages are missing. Run ./install.sh"; exit 1; fi
    [ ! -f server/cli.js ] || NODE_ENV=production node server/cli.js status
    return
  fi
  [ "$(node -p 'process.versions.node.split(".")[0]')" -ge 22 ] || stop "Node $(node -v) is too old: version 22 or newer is needed."
  ask "Update it? A backup is made first, and it is not reachable for a few minutes." || exit 0
  step "Making a backup"
  mkdir -p backups uploads
  if [ -f server/cli.js ] && [ ! -d node_modules ]; then quietly npm ci --no-audit --no-fund || { output; stop "The packages could not be fetched."; }; fi
  if [ -f server/cli.js ]; then NODE_ENV=production node server/cli.js backup update
  else
    command -v mariadb-dump > /dev/null || stop "The program mariadb-dump is needed for the backup. Install the package mariadb-client."
    mkdir -p before-update; SAVED="before-update/database-$(date +%Y%m%d-%H%M%S).sql.gz"
    v=$(val DB_PORT .env)
    (umask 077; MYSQL_PWD=$(val DB_PASSWORD .env) mariadb-dump --single-transaction -h "$(val DB_HOST .env)" -P "${v:-3306}" -u "$(val DB_USER .env)" "$(val DB_NAME .env)" | gzip > "$SAVED")
    say "  $NATIVE/$SAVED"
  fi
  chown --reference=uploads backups backups/* 2>/dev/null || true
  before=$(g rev-parse --short HEAD 2>/dev/null || true)
  [ -z "$SERVICE" ] || $SUDO systemctl stop "$SERVICE"
  if [ $UPDATE = 1 ] || [ -z "$HERE" ]; then newest "$NATIVE"
  elif [ "$HERE" != "$NATIVE" ] && { [ ! -e .git ] || [ -z "$REPO" ]; }; then step "Taking the new version from $HERE"; renew "$HERE"; fi
  step "Building"
  { quietly npm ci --no-audit --no-fund && quietly npm run build; } || { output; stop "It could not be built. ${before:+To go back:  cd $NATIVE && git checkout $before && npm ci && npm run build${SERVICE:+ && sudo systemctl start $SERVICE}}"; }
  if [ -z "$SERVICE" ]; then say; say "Done. Start it again:  cd $NATIVE && NODE_ENV=production npm start"; return; fi
  $SUDO systemctl start "$SERVICE"
  v=$(val PORT .env); url="http://127.0.0.1:${v:-3000}/health"
  for _ in $(seq 1 60); do node -e "fetch('$url').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))" && { step "Done. XploCore $(sed -n 's/^ *"version": *"\(.*\)".*/\1/p' package.json | head -n 1) is running."; return; }; sleep 2; done
  stop "It does not answer. See:  journalctl -u $SERVICE -n 50"
}

# ------------------------------------------------------------------
# However it ends: the earlier version is not left switched off.
STOPPED=''
leave() {
  local code=$?
  [ -z "$STOPPED" ] || { $D start "$STOPPED" > /dev/null 2>&1 && say "The earlier version was started again." >&2; }
  rm -rf "$TMP"
  exit $code
}
main() {
  local c
  while [ $# -gt 0 ]; do
    case "$1" in
      --yes | -y) YES=1 ;; --check) CHECK=1 ;; --update) UPDATE=1 ;; --help | -h) usage; exit 0 ;;
      --port | --domain | --dir | --from | --project | --branch)
        [ -n "${2:-}" ] || stop "$1 needs a value. See --help"
        case "$1" in --port) PORT=$2 ;; --domain) DOMAIN=$2 ;; --dir) DIR=$2 ;; --from) FROM=${2%/} ;; --project) PROJECT=$2 ;; --branch) BRANCH=$2 ;; esac
        shift ;;
      *) stop "Unknown option $1. See --help" ;;
    esac
    shift
  done
  case "$PORT" in *[!0-9]*) stop "--port must be a number" ;; esac
  case "$DIR" in '' | /*) ;; *) DIR=$PWD/$DIR ;; esac
  case "$FROM" in '' | /*) ;; *) FROM=$PWD/$FROM ;; esac
  if [ $UPDATE = 1 ] && [ -z "$REPO" ]; then
    say "To update XploCore:"
    say "  1. Get the new ZIP file from your vendor and unpack it into a new folder."
    say "  2. Start install.sh in that folder. It finds this installation, makes a backup,"
    say "     and goes on with all data, files, passwords and the licence."
    exit 1
  fi
  TMP=$(mktemp -d); trap leave EXIT
  HERE=''
  if [ -f "${BASH_SOURCE[0]:-}" ]; then HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd); is_source "$HERE" || HERE=''; fi

  tell; tell "${BOLD}Looking for an earlier installation$OFF"
  find_native
  # With an installation without Docker it does not matter whether Docker works.
  if [ -z "$NATIVE" ] || docker info > /dev/null 2>&1; then
    if [ $CHECK = 1 ] && ! command -v docker > /dev/null; then say "  None found: there is no Docker here."; exit 0; fi
    need_docker; find_docker
  fi
  if means_native; then native; exit 0; fi
  if [ -n "$OLD" ]; then tell "Found:"; tell "$(describe "$OLD")"; else tell "  None found."; fi
  for c in $OTHERS; do tell "Another installation, which is left alone:"; tell "$(describe "$c")"; done
  if [ $CHECK = 1 ]; then
    [ -n "$OLD" ] || exit 0
    [ -d "$OLD_DIR" ] && cd "$OLD_DIR"
    report || exit 1
    exit 0
  fi

  # Where the program is, or goes to.
  if [ -n "$HERE" ]; then DIR=$HERE
  elif [ -n "$OLD_DIR" ] && is_source "$OLD_DIR"; then DIR=$OLD_DIR
  elif [ -z "$DIR" ]; then if [ "$(id -u)" = 0 ]; then DIR=/opt/xplocore; else DIR=$HOME/xplocore; fi; fi

  if [ -n "$OLD" ]; then
    tell; tell "It is brought up to date${OLD_VERSION:+ from version $OLD_VERSION}. All data, files and passwords stay; a backup is made first."
    [ "$OLD_DIR" = "$DIR" ] || tell "From now on the program is in $DIR${OLD_DIR:+; the old folder $OLD_DIR is no longer used}."
  else tell; tell "XploCore is installed in $DIR"; fi
  ask "Go on?" || exit 0

  if [ $UPDATE = 1 ] || [ -z "$HERE" ]; then
    newest "$DIR"
    rm -rf "$TMP"
    XPLOCORE_AGAIN=1 exec bash "$DIR/install.sh" --yes ${PORT:+--port "$PORT"} ${DOMAIN:+--domain "$DOMAIN"} ${OLD:+--project "$OLD"} ${OLD_DIR:+--from "$OLD_DIR"}
  fi
  cd "$DIR"

  local free other
  free=$(df -Pk . | awk 'NR == 2 { print int($4 / 1024) }')
  [ "${free:-9999}" -ge 3000 ] || ask "Only $free MB are free on this disk; about 3000 MB are needed. Try anyway?" || exit 1
  if [ -r /proc/meminfo ] && [ "$(awk '/^(MemTotal|SwapTotal)/ { s += $2 } END { print int(s / 1024) }' /proc/meminfo)" -lt 1700 ]; then
    say "  This computer has little memory. If building stops in the middle, add swap space (see INSTALL.md)."
  fi

  if [ -n "$DOMAIN" ] && [ "$DOMAIN" != off ] && ! running "$(container "$OLD" https)"; then
    for c in 80 443; do ! port_used $c || stop "--domain needs port $c, and another program uses it (a web server?). Stop that one, or let it pass requests on to XploCore: see INSTALL.md"; done
  fi
  fill_env
  P=$(val COMPOSE_PROJECT_NAME .env)
  for c in xplocore-app xplocore-db; do
    other=$(label $c project)
    [ -n "$other" ] && [ "$other" != "$P" ] || continue
    ! running $c || stop "Another installation, \"$other\" in $(label $c project.working_dir), is running under the same names. Stop it first (cd there, docker compose down), or continue that one with  --project $other"
    ask "The stopped installation \"$other\" holds the name $c. Remove this container? Its data stays." || stop "Nothing was changed."
    $D rm "$c" > /dev/null
  done

  step "Building the program (a few minutes)"
  [ -z "$OLD_APP" ] || $D tag "$($D inspect -f '{{.Image}}' "$OLD_APP")" xplocore:previous
  $D pull -q mariadb:lts > /dev/null 2>&1 || true
  quietly $D compose build --pull app || quietly $D compose build app || { output; stop "The program could not be built.${OLD_APP:+ The earlier version is still running and unchanged.}"; }

  if [ -n "$OLD" ]; then
    step "Making a backup"
    open_db
    if running "$OLD_APP" && $D exec "$OLD_APP" test -f server/cli.js; then $D exec "$OLD_APP" node server/cli.js backup update > /dev/null || say "  The program could not make its own backup; going on with a copy of the database."; fi
    ! running "$OLD_APP" || { $D stop "$OLD_APP" > /dev/null; STOPPED=$OLD_APP; }          # nothing may be saved between the copy and the change
    bring_backups
    save_db || stop "The backup of the database did not work, so nothing was changed."
    say "  $PWD/$SAVED"
  fi

  step "Starting"
  STOPPED=''
  if ! dc up -d > "$TMP/up" 2>&1 || ! wait_app; then
    tail -n 20 "$TMP/up" >&2
    [ -z "$OLD_APP" ] || go_back
    dc logs --no-color --tail 40 >&2 || true
    stop "XploCore does not start. The lines above say why."
  fi
  # Early versions left a database browser open to the whole network, signed in as root.
  c=$(container "$P" phpmyadmin)
  if [ "$c" = smartstock-phpmyadmin ]; then $D rm -f "$c" > /dev/null; say "  The database browser of the old version was open to everybody in the network; it was removed."; fi
  finish
}
main "$@"; exit $?
