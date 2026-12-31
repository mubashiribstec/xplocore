#!/usr/bin/env bash
# The installers must read back exactly what they write into .env, and docker
# compose must see the same: a wrong password locks a company out of its data.
set -euo pipefail
here=$(cd "$(dirname "$0")/../.." && pwd)
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
cd "$TMP"
eval "$(sed -n '/^val() {/,/^}/p; /^put() {/,/^}/p' "$here/install.sh")"
printf '%s\n' '# remark' 'PLAIN=abc # why' 'export_me=1' "SINGLE='with # hash'" 'DOUBLE="quote \" dollar \$ back \\"' 'EMPTY=' > .env
check() { [ "$2" = "$3" ] || { printf 'FAILED %s: got [%s], wanted [%s]\n' "$1" "$2" "$3"; exit 1; }; }
check PLAIN "$(val PLAIN .env)" abc
check SINGLE "$(val SINGLE .env)" 'with # hash'
check DOUBLE "$(val DOUBLE .env)" 'quote " dollar $ back \'
check EMPTY "$(val EMPTY .env)" ''
printf 'services:\n  a:\n    image: x\n    environment:\n      V: ${KEY}\n' > docker-compose.yml
for v in 'simple123' 'with space' 'hash#inside #and after' "it's" 'dollar$HOME ${X}' 'quote"s' "all ' \" \$ \\ # of them" 'back\slash' 'ünïcode=&%'; do
  put KEY "$v"; put OTHER 1
  check "[$v]" "$(val KEY .env)" "$v"
  if command -v docker > /dev/null; then check "compose [$v]" "$(docker compose config --format json | node -p 'JSON.parse(require("fs").readFileSync(0)).services.a.environment.V.replaceAll("$$", "$")')" "$v"; fi
done
[ "$(grep -c '^KEY=' .env)" = 1 ]
echo "The .env file is written and read correctly."
