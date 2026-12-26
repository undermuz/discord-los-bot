#!/usr/bin/env bash
# Runs on the deploy host via ssh. Usage: remote-deploy.sh <image-tar> <compose-file>
# Loads the pre-built image and starts the bot with docker compose
# (no build, no pull — the image comes from the uploaded tar).
set -euo pipefail

TAR_FILE="${1:?Usage: remote-deploy.sh <image-tar> <compose-file>}"
COMPOSE_FILE="${2:?Usage: remote-deploy.sh <image-tar> <compose-file>}"

COMPOSE_DIR="$(cd "$(dirname "$COMPOSE_FILE")" && pwd)"

echo "Loading image from $TAR_FILE..."
docker load -i "$TAR_FILE"

mkdir -p "$COMPOSE_DIR/data"

echo "Starting bot..."
cd "$COMPOSE_DIR"
docker compose -f "$COMPOSE_FILE" up -d --no-build --pull never
docker compose -f "$COMPOSE_FILE" ps

echo "Removing uploaded image archive..."
rm -f "$TAR_FILE"

echo "Deploy finished."
