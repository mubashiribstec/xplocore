#!/bin/bash
# SmartStock HR Enterprise — quick diagnosis for a deployment that will not load.
# Works for Docker (docker compose) and native (node server/index.js) installs.

GREEN='\033[0;32m'; RED='\033[0;31m'; YELLOW='\033[1;33m'; NC='\033[0m'
ok()   { echo -e "  [${GREEN}OK${NC}]   $1"; }
bad()  { echo -e "  [${RED}FAIL${NC}] $1"; }
note() { echo -e "  [${YELLOW}INFO${NC}] $1"; }

PORT="${APP_PORT:-3000}"
envval() { grep -E "^$1=" .env 2>/dev/null | head -1 | cut -d'=' -f2-; }

echo "1. Configuration (.env)"
if [ -f .env ]; then
  ok ".env exists"
  for key in JWT_SECRET LICENSE_SECRET DB_PASSWORD; do
    val="$(envval "$key")"
    if [ -z "$val" ]; then bad "$key is empty — the server refuses to start in production without it"
    elif [ "${#val}" -lt 16 ] && [ "$key" != "DB_PASSWORD" ]; then bad "$key is shorter than 16 characters"
    else ok "$key is set"; fi
  done
  [ -n "$(envval APP_PORT)" ] && PORT="$(envval APP_PORT)"
else
  bad ".env is missing — copy .env.example to .env and fill it in"
fi

echo "2. Runtime"
if command -v docker >/dev/null 2>&1 && docker compose ps >/dev/null 2>&1; then
  note "Docker mode"
  for c in smartstock-db smartstock-app; do
    state="$(docker inspect -f '{{.State.Status}} / {{if .State.Health}}{{.State.Health.Status}}{{else}}no healthcheck{{end}}' "$c" 2>/dev/null)"
    if [ -z "$state" ]; then bad "$c is not created (run: docker compose up -d --build)"
    elif echo "$state" | grep -q "running / healthy"; then ok "$c: $state"
    else bad "$c: $state  (see: docker compose logs --tail=50 ${c#smartstock-})"; fi
  done
else
  note "Native mode (no running compose project found)"
  if command -v node >/dev/null 2>&1; then
    major="$(node -p 'process.versions.node.split(".")[0]')"
    [ "$major" -ge 22 ] && ok "Node $(node -v)" || bad "Node $(node -v) is too old — version 22 or newer is required"
  else bad "node is not installed"; fi
  [ -d node_modules ] && ok "dependencies installed" || bad "run: npm ci"
  [ -f dist/index.html ] && ok "frontend built" || bad "run: npm run build"
fi

echo "3. Application (http://127.0.0.1:${PORT})"
health="$(curl -s -m 5 "http://127.0.0.1:${PORT}/health")"
if echo "$health" | grep -q '"status":"ok"'; then ok "health: $health"
elif [ -n "$health" ]; then bad "health: $health  (the app is up but the database is not ready)"
else bad "no answer on port ${PORT} — is the server running? is the port right?"; fi

code="$(curl -s -m 5 -o /dev/null -w '%{http_code}' "http://127.0.0.1:${PORT}/")"
[ "$code" = "200" ] && ok "web page is served" || bad "web page returned HTTP ${code:-000}"

lic="$(curl -s -m 5 "http://127.0.0.1:${PORT}/api/settings")"
if echo "$lic" | grep -q '"license_valid":true'; then ok "licence is active"
elif [ -n "$lic" ]; then note "licence is not active — sign in as an administrator to see the System ID and activate"; fi

echo "Done. For details: docker compose logs --tail=100 app   (or the terminal running node server/index.js)"
