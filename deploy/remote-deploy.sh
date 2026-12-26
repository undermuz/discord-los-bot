#!/usr/bin/env bash
# Runs on the deploy host via ssh. Usage: remote-deploy.sh <image-tar> <compose-file>
#
# Blue-green deploy:
#   1. Load the new image; keep the previously running image as a rollback tag.
#   2. Start the "next" compose project (bot-a / bot-b alternate).
#   3. Poll /health inside the new container (2s interval, 90s timeout).
#   4. Healthy   -> stop the old project (down, not stop) and write the marker.
#      Unhealthy -> stop the new project, dump its logs, exit 1 (old stays up).
#
# The current project is tracked in .deploy/current (single line: project name).
# Env overrides: BOT_PROJECT_A, BOT_PROJECT_B, ROLLBACK_TAG, HEALTH_INTERVAL,
# HEALTH_TIMEOUT.
set -euo pipefail

TAR_FILE="${1:?Usage: remote-deploy.sh <image-tar> <compose-file>}"
COMPOSE_FILE="${2:?Usage: remote-deploy.sh <image-tar> <compose-file>}"

COMPOSE_DIR="$(cd "$(dirname "$COMPOSE_FILE")" && pwd)"
MARKER="$COMPOSE_DIR/.deploy/current"
PROJECT_A="${BOT_PROJECT_A:-bot-a}"
PROJECT_B="${BOT_PROJECT_B:-bot-b}"
ROLLBACK_TAG="${ROLLBACK_TAG:-discord-los-bot:rollback}"
HEALTH_INTERVAL="${HEALTH_INTERVAL:-2}"
HEALTH_TIMEOUT="${HEALTH_TIMEOUT:-90}"

compose() {
    docker compose -p "$1" -f "$COMPOSE_FILE" "${@:2}"
}

CURRENT=""
if [ -f "$MARKER" ]; then
    read -r CURRENT _ < "$MARKER" || true
fi

if [ -n "$CURRENT" ] && [ "$CURRENT" != "$PROJECT_A" ] && [ "$CURRENT" != "$PROJECT_B" ]; then
    echo "ERROR: $MARKER contains unknown project '$CURRENT'; fix it manually" >&2
    exit 1
fi

if [ "$CURRENT" = "$PROJECT_A" ]; then
    NEXT="$PROJECT_B"
else
    NEXT="$PROJECT_A"
fi

echo "Loading image from $TAR_FILE..."
docker load -i "$TAR_FILE"
rm -f "$TAR_FILE"

# Keep the previously running image for a manual rollback.
OLD_CID=""
if [ -n "$CURRENT" ]; then
    OLD_CID="$(compose "$CURRENT" ps -q bot 2>/dev/null || true)"
fi
if [ -n "$OLD_CID" ]; then
    OLD_IMAGE_ID="$(docker inspect -f '{{.Image}}' "$OLD_CID")"
    docker tag "$OLD_IMAGE_ID" "$ROLLBACK_TAG"
    echo "Previous image kept as $ROLLBACK_TAG ($OLD_IMAGE_ID)"
fi

echo "Starting $NEXT..."
mkdir -p "$COMPOSE_DIR/data"
compose "$NEXT" up -d --no-build --pull never

NEW_CID="$(compose "$NEXT" ps -q bot)"
if [ -z "$NEW_CID" ]; then
    echo "ERROR: no container started for project $NEXT" >&2
    compose "$NEXT" down
    exit 1
fi

# Health gate: poll /health inside the container, bypassing the Docker
# HEALTHCHECK start_period. 200 means Discord logged in + DB answers.
echo "Waiting for health (up to ${HEALTH_TIMEOUT}s)..."
DEADLINE=$((SECONDS + HEALTH_TIMEOUT))
HEALTHY=0
while :; do
    if [ "$(docker inspect -f '{{.State.Running}}' "$NEW_CID" 2>/dev/null || echo false)" != "true" ]; then
        echo "ERROR: container exited before becoming healthy" >&2
        break
    fi
    if docker exec "$NEW_CID" node -e \
        "fetch('http://127.0.0.1:' + (process.env.HEALTH_PORT || 3000) + '/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))" \
        > /dev/null 2>&1; then
        HEALTHY=1
        break
    fi
    if [ "$SECONDS" -ge "$DEADLINE" ]; then
        break
    fi
    sleep "$HEALTH_INTERVAL"
done

if [ "$HEALTHY" -ne 1 ]; then
    echo "Deploy FAILED: $NEXT is not healthy. Old instance ($CURRENT) keeps running." >&2
    compose "$NEXT" logs --tail 50 || true
    compose "$NEXT" down
    exit 1
fi

# Promote: stop the old project so it cannot resurrect on a host reboot
# (restart: unless-stopped would bring a stopped-but-existing container back).
if [ -n "$CURRENT" ] && [ "$CURRENT" != "$NEXT" ]; then
    compose "$CURRENT" down
fi

mkdir -p "$(dirname "$MARKER")"
printf '%s\n' "$NEXT" > "$MARKER"

echo "Deploy finished. Current project: $NEXT"