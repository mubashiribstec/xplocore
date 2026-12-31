#!/bin/sh
# Starts as root only to make the folders for uploads and backups writable
# (volumes of older versions and new folders belong to root), then runs the app
# as the unprivileged "node" user.
set -e
if [ "$(id -u)" = "0" ]; then
  for dir in "${UPLOAD_DIR:-/app/uploads}" "${BACKUP_DIR:-/app/backups}"; do
    mkdir -p "$dir"
    find "$dir" ! -user node -exec chown node:node {} +
  done
  exec su node -c 'exec "$0" "$@"' -- "$@"
fi
exec "$@"
