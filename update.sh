#!/bin/bash
# Update a Docker deployment to the latest code on the current branch.
# The database migrates itself when the new version starts; take a backup first
# (Settings → Backup) before a major update.
set -euo pipefail

echo "Pulling latest code ($(git rev-parse --abbrev-ref HEAD))..."
git pull --ff-only

echo "Building and restarting..."
docker compose up -d --build

echo "Waiting for the app to become healthy..."
for _ in $(seq 1 30); do
  status=$(docker inspect -f '{{.State.Health.Status}}' smartstock-app 2>/dev/null || echo starting)
  [ "$status" = "healthy" ] && { echo "Update complete."; exit 0; }
  sleep 3
done
echo "The app did not report healthy in time. Check: docker compose logs app" >&2
exit 1
