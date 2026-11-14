#!/bin/sh
# Starts as root only to make the uploads volume writable (volumes created by
# older versions are owned by root), then runs the app as the unprivileged
# "node" user.
set -e
UPLOADS="${UPLOAD_DIR:-/app/uploads}"
if [ "$(id -u)" = "0" ]; then
  mkdir -p "$UPLOADS"
  chown -R node:node "$UPLOADS"
  exec su-exec node "$@"
fi
exec "$@"
