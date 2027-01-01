#!/usr/bin/env bash
# Runs an installer for real: from scratch, a second time, from another folder,
# with a new version that does not start, with keys that only the owner can make,
# from the ZIP file of a customer (new, on trial, and as an update), and over an
# early version.
#   tests/install/docker.sh            install.sh, over version 1.1
#   tests/install/docker.sh windows    install.ps1 in PowerShell 7, over the very first version
# Needs Docker, git (with all commits) and Node, no special rights. It leaves nothing behind.
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd)
kind=${1:-linux}
if [ -n "$(docker volume ls -q --filter label=com.docker.compose.volume=mariadb_data)" ]; then echo "There is an installation on this computer, and this test would touch it."; exit 1; fi

T=$(mktemp -d)
clean() {
  local p
  for p in $(docker ps -a --format '{{.Label "com.docker.compose.project"}}' | grep '^xplotest' | sort -u); do docker ps -aq --filter "label=com.docker.compose.project=$p" | xargs docker rm -f > /dev/null; done
  docker volume ls -q | grep '^xplotest' | xargs -r docker volume rm > /dev/null
  docker network ls -q --filter name=xplotest | xargs -r docker network rm > /dev/null || true
}
leave() { local code=$?; [ $code = 0 ] || { echo "FAILED"; tail -n 60 "$T/out" 2>/dev/null; docker logs --tail 40 xplocore-app 2>&1 || true; }; clean; inside . 'rm -rf /x/*' || true; rm -rf "$T"; exit $code; }
trap leave EXIT

# Backups belong to the program's own user, so a container looks at them.
inside() { docker run --rm --network none --entrypoint sh -v "$T/$1:/x" xplocore:latest -c "$2"; }
files() { inside "$1" "ls /x | grep -c '$2'" || true; }

say() { printf '\n== %s\n' "$*"; }
is()  { [ "$2" = "$3" ] || { printf '%s: got [%s], wanted [%s]\n' "$1" "$2" "$3"; exit 1; }; echo "  ok  $1"; }
copy() { mkdir -p "$T/$1"; (cd "$root"; git ls-files -co --exclude-standard | while read -r f; do [ ! -e "$f" ] || printf '%s\n' "$f"; done | tar -T - -cf -) | tar -xf - -C "$T/$1"; : > "$T/$1/server/owner-key.txt"; }
run() { (cd "$T/$1"; if [ "$kind" = windows ]; then pwsh -NoProfile -File ./install.ps1 -Yes; else ./install.sh --yes; fi) > "$T/out" 2>&1; }
B=http://127.0.0.1:3000
json() { node -p "const d = JSON.parse(require('fs').readFileSync(0)); $1"; }
post() { curl -s "$B/api$1" -H 'Content-Type: application/json' ${3:+-H "Authorization: Bearer $3"} -d "$2"; }
get()  { curl -s "$B/api$1" -H "Authorization: Bearer $2"; }
login() { post /login "{\"username\":\"admin\",\"password\":\"$1\",\"token\":true}" | json 'd.token || ""'; }
wait_for() { for _ in $(seq 1 60); do curl -sf "$B/health" > /dev/null && return 0; sleep 1; done; return 1; }
db() { docker exec -i "$1" mariadb -uinventory_user -p"$2" smartstock -N; }
# The person signs in with a password that has to be changed, and chooses an own one.
own_password() {
  local t
  t=$(login "$1"); is 'signing in' "$([ -n "$t" ] && echo yes)" yes
  is 'nothing works before the password is changed' "$(get /employees "$t" | json d.code)" PASSWORD_CHANGE_REQUIRED
  is 'choosing a password' "$(post /users/change-password "{\"currentPassword\":\"$1\",\"newPassword\":\"Harbour#12345\"}" "$t" | json d.success)" true
}

say 'From scratch'
copy xplotest-new; run xplotest-new
is 'the program answers' "$(curl -s $B/health | json d.status)" ok
is 'the pages are served' "$(curl -s $B/ | grep -c '<div id="root">')" 1
is 'strangers see nothing' "$(curl -s -o /dev/null -w '%{http_code}' $B/api/employees)" 401
own_password "$(sed -n 's/^ *Password: *//p' "$T/out")"
is 'the licence is active, records can be saved' "$(post /departments '{"name":"Kitchen"}' "$(login Harbour#12345)" | json d.success)" true
is 'the program does not run as root' "$(docker exec xplocore-app sh -c 'stat -c %U /proc/$(pgrep -o node)' 2>/dev/null || docker top xplocore-app -o user | tail -n 1)" node

kitchen() { get /departments "$(login Harbour#12345)" | json 'd.map(x => x.name).join()'; }
say 'A second time'
before=$(md5sum < "$T/xplotest-new/.env"); run xplotest-new
is 'the settings file is unchanged' "$(md5sum < "$T/xplotest-new/.env")" "$before"
is 'the records are there' "$(kitchen)" Kitchen
is 'a copy of the database was made' "$(files xplotest-new/before-update '^database-.*gz$')" 1
is 'a full backup was made' "$(files xplotest-new/backups '^xplocore-.*-update.tar.gz$')" 1

say 'From another folder'
copy xplotest-moved; run xplotest-moved
is 'the records are there' "$(kitchen)" Kitchen
is 'the program runs from the new folder' "$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project.working_dir"}}' xplocore-app)" "$T/xplotest-moved"
is 'the earlier backups came along' "$(files xplotest-moved/backups '.gz$')" "$(files xplotest-new/backups '.gz$')"
is 'among them the one made just before' "$(files xplotest-moved/backups '^xplocore-.*-update.tar.gz$')" 2

say 'A new version that does not start'
copy xplotest-broken
cat > "$T/xplotest-broken/server/migrations/999_broken.js" <<'J'
'use strict';
module.exports = { version: 999, name: 'broken on purpose', async up(conn) { await conn.query('DROP TABLE departments'); throw new Error('broken on purpose'); } };
J
if run xplotest-broken; then echo 'it should have failed'; exit 1; fi
wait_for; is 'the previous version runs again, with its records' "$(kitchen)" Kitchen

say 'When only the owner makes licence keys'
owner() { node -e "const c = require('crypto'), fs = require('fs'), [file, sid] = process.argv.slice(1); $1" "$T/owner.pem" "${2:-}"; }
copy xplotest-owner
owner "const k = c.generateKeyPairSync('ed25519'); fs.writeFileSync(file, k.privateKey.export({ type: 'pkcs8', format: 'pem' })); console.log('key ' + k.publicKey.export({ format: 'jwk' }).x)" > "$T/xplotest-owner/server/owner-key.txt"
run xplotest-owner
is 'the licence it made for itself does not count any more' "$(get /departments "$(login Harbour#12345)" | json d.code)" LICENSE_REQUIRED
is 'the installer says what to do' "$(grep -c 'Send the System ID to your vendor' "$T/out")" 1
is 'it cannot make another one' "$(docker exec xplocore-app node server/cli.js licence --create > /dev/null 2>&1; echo $?)" 1
activate() {
  docker exec xplocore-app node server/cli.js licence "$(owner "const d = 'XPC1.' + Buffer.from(JSON.stringify({ sid, expiry: '2099-12-31' })).toString('base64url'); console.log(d + '.' + c.sign(null, Buffer.from(d), fs.readFileSync(file)).toString('base64url'))" "$(sed -n 's/^ *System ID: *//p' "$T/out")")" > /dev/null
  sleep 1.1      # the server looks for a new key at most once a second
}
activate
is 'with a key from the owner everything is there again' "$(kitchen)" Kitchen

say 'With only the ZIP file a customer gets, on trial'
clean; copy xplotest-vendor; cp "$T/xplotest-owner/server/owner-key.txt" "$T/xplotest-vendor/server/"; git -C "$T/xplotest-vendor" init -q
zip() {       # makes the ZIP file of a version, and unpacks it into a folder
  (cd "$T/xplotest-vendor" && npm version --no-git-tag-version --allow-same-version "$2" && git add -A && git -c user.name=test -c user.email=test@localhost commit -q --allow-empty -m "$2" && node tools/make-download.mjs "$T/zip-$2") > "$T/out" 2>&1
  mkdir "$T/$1-zip"
  if [ "$kind" = windows ]; then pwsh -NoProfile -Command "Expand-Archive -LiteralPath (Get-Item $T/zip-$2/*.zip).FullName -DestinationPath $T/$1-zip"; else unzip -q "$T/zip-$2/*.zip" -d "$T/$1-zip"; fi
  mv "$T/$1-zip/xplocore-$2" "$T/$1"; rmdir "$T/$1-zip"
}
trial() { sed -n 's/^ *Licence: *trial until \(20[0-9-]*\).*/\1/p' "$T/out"; }
zip xplotest-zip 9.0.0
is 'nothing in it leads to the repository' "$(grep -rliE 'mubashiribstec|raw\.githubusercontent' "$T/xplotest-zip" | wc -l)" 0
is 'tests and tools are not in it' "$(cd "$T/xplotest-zip" && ls -d tests tools .github .git 2>/dev/null | wc -l)" 0
run xplotest-zip
own_password "$(sed -n 's/^ *Password: *//p' "$T/out")"
is 'it works without a key' "$(post /departments '{"name":"Kitchen"}' "$(login Harbour#12345)" | json d.success)" true
until=$(trial); is 'the installer says until when' "$(node -p "Math.round((Date.parse('$until') - Date.now()) / 864e5) >= 29")" true
is 'update says what to do' "$( (cd "$T/xplotest-zip"; if [ "$kind" = windows ]; then pwsh -NoProfile -File ./install.ps1 -Update; else ./update.sh; fi) 2>&1 | grep -c 'Get the new ZIP file')" 1

say 'An update with only the next ZIP file'
zip xplotest-next 9.1.0; run xplotest-next
is 'the new version runs' "$(docker exec xplocore-app node -p "require('./package.json').version")" 9.1.0
is 'from the new folder' "$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project.working_dir"}}' xplocore-app)" "$T/xplotest-next"
is 'the records are there' "$(kitchen)" Kitchen
is 'a backup was made and came along' "$(files xplotest-next/backups '^xplocore-.*-update.tar.gz$')" 1
is 'the trial ends on the same day' "$(trial)" "$until"
echo "UPDATE settings SET trial_from = trial_from - INTERVAL 40 DAY" | db xplocore-db "$(sed -n 's/^DB_PASSWORD=//p' "$T/xplotest-next/.env")"
docker restart xplocore-app > /dev/null; wait_for
is 'after the trial it needs a key' "$(get /departments "$(login Harbour#12345)" | json d.code)" LICENSE_REQUIRED
activate; is 'and goes on with it' "$(kitchen)" Kitchen

say 'Over an early version'
clean; old=e55909d; [ "$kind" != windows ] || old=c67d9e3
mkdir "$T/xplotest-old"; git -C "$root" archive $old | tar -x -C "$T/xplotest-old"
[ "$kind" = windows ] || printf 'JWT_SECRET=an-earlier-secret-of-this-company\nLICENSE_SECRET=an-earlier-licence-secret\n' > "$T/xplotest-old/.env"
(cd "$T/xplotest-old" && docker compose up -d --build) > "$T/out" 2>&1; wait_for || true
for _ in $(seq 1 60); do echo 'SELECT COUNT(*) FROM users' | db smartstock-db inventory_password 2>/dev/null | grep -q 1 && break; sleep 1; done
echo "INSERT INTO employees (id, name, department, joining_date, is_active) VALUES ('EMP-5', 'Asif Cook', 'Kitchen', '2024-03-05', 1); INSERT INTO items (id, name, category, status) VALUES ('IT-9', 'Old Laptop', 'Computers', 'AVAILABLE')" | db smartstock-db inventory_password
[ "$kind" = windows ] || docker exec smartstock-app sh -c 'mkdir -p uploads/employee-docs/EMP-5 && echo contract > uploads/employee-docs/EMP-5/contract.pdf'
copy xplotest-take; run xplotest-take
own_password admin
docker exec xplocore-app node server/cli.js licence --create > /dev/null
t=$(login Harbour#12345)
is 'the people are there' "$(get /employees "$t" | json 'd.filter(x => x.id === "EMP-5").map(x => x.name + " " + x.joining_date).join()')" 'Asif Cook 2024-03-05'
is 'the assets are there' "$(get /items "$t" | json 'd.map(x => x.name).join()')" 'Old Laptop'
[ "$kind" = windows ] || is 'the files are there' "$(docker exec xplocore-app cat uploads/employee-docs/EMP-5/contract.pdf)" contract
is 'the old containers are gone' "$(docker ps -a --format '{{.Names}}' | grep -c smartstock || true)" 0
say "All installer checks passed ($kind)."
