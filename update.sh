#!/bin/bash

set -e

echo "Pulling latest code..."
git pull origin main

echo "Stopping containers..."
docker-compose down

echo "Building & starting..."
docker-compose up -d --build

echo "Update complete ✔"