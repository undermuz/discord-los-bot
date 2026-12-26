#!/usr/bin/env bash
# Local rehearsal of deploy/remote-deploy.sh with stub images.
# Runs entirely against local Docker inside a temp dir — never touches prod.
#
# Scenario A: healthy stub  -> deploy succeeds, project promoted, marker updated.
# Scenario B: broken stub   -> deploy exits 1, previous instance keeps running,
#                              marker untouched.
#
# All docker invocations use paths relative to the work dir: on Windows the
# docker CLI cannot resolve MSYS paths like /tmp/....
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEPLOY_SCRIPT="$SCRIPT_DIR/remote-deploy.sh"

PROJECT_A="bot-a-rehearse"
PROJECT_B="bot-b-rehearse"
IMAGE_HEALTHY="discord-los-bot-rehearsal:healthy"
IMAGE_BROKEN="discord-los-bot-rehearsal:broken"
ROLLBACK_TAG="discord-los-bot-rehearsal:rollback"

WORK_DIR="$(mktemp -d)"
cd "$WORK_DIR"

cleanup() {
    docker compose -p "$PROJECT_A" -f docker-compose.yml down > /dev/null 2>&1 || true
    docker compose -p "$PROJECT_B" -f docker-compose.yml down > /dev/null 2>&1 || true
    docker rmi "$ROLLBACK_TAG" > /dev/null 2>&1 || true
    docker rmi "$IMAGE_HEALTHY" "$IMAGE_BROKEN" > /dev/null 2>&1 || true
    cd / && rm -rf "$WORK_DIR"
}
trap cleanup EXIT

export BOT_PROJECT_A="$PROJECT_A"
export BOT_PROJECT_B="$PROJECT_B"
export ROLLBACK_TAG

fail() {
    echo "REHEARSAL FAILED: $*" >&2
    exit 1
}

# --- stub images ------------------------------------------------------------

mkdir -p healthy
cat > healthy/Dockerfile <<'EOF'
FROM node:22-bookworm-slim
CMD ["node", "-e", "require('node:http').createServer((_req, res) => { res.writeHead(200); res.end('ok'); }).listen(3000, '127.0.0.1')"]
EOF
docker build -q -t "$IMAGE_HEALTHY" healthy > /dev/null
docker save "$IMAGE_HEALTHY" | gzip > healthy.tar.gz

mkdir -p broken
cat > broken/Dockerfile <<'EOF'
FROM node:22-bookworm-slim
CMD ["node", "-e", "process.exit(1)"]
EOF
docker build -q -t "$IMAGE_BROKEN" broken > /dev/null
docker save "$IMAGE_BROKEN" | gzip > broken.tar.gz

cat > compose.template.yml <<'EOF'
services:
  bot:
    image: IMAGE_PLACEHOLDER
    restart: unless-stopped
    env_file:
      - .env
    environment:
      DB_PATH: /app/data/bot.sqlite
    volumes:
      - ./data:/app/data
EOF
touch .env

# --- helpers ----------------------------------------------------------------

deploy_scenario() {
    local image="$1" tar="$2"
    sed "s|IMAGE_PLACEHOLDER|$image|" \
        compose.template.yml > docker-compose.yml
    cp "$tar" run.tar
    bash "$DEPLOY_SCRIPT" run.tar docker-compose.yml
}

assert_running() {
    local project="$1" cid
    cid="$(docker compose -p "$project" -f docker-compose.yml ps -q bot)"
    [ -n "$cid" ] || fail "$project has no container"
    [ "$(docker inspect -f '{{.State.Running}}' "$cid")" = "true" ] \
        || fail "$project is not running"
}

assert_absent() {
    local project="$1" cid
    cid="$(docker compose -p "$project" -f docker-compose.yml ps -q bot)"
    [ -z "$cid" ] || fail "$project still has a container"
}

assert_marker() {
    [ "$(cat .deploy/current)" = "$1" ] \
        || fail "marker is '$(cat .deploy/current)', expected '$1'"
}

# --- scenario A: healthy deploys promote and alternate -----------------------

echo "== Scenario A: healthy deploy (first, no marker) =="
deploy_scenario "$IMAGE_HEALTHY" healthy.tar.gz
assert_marker "$PROJECT_A"
assert_running "$PROJECT_A"
assert_absent "$PROJECT_B"

echo "== Scenario A: healthy deploy (second, alternates project) =="
deploy_scenario "$IMAGE_HEALTHY" healthy.tar.gz
assert_marker "$PROJECT_B"
assert_running "$PROJECT_B"
assert_absent "$PROJECT_A"

# --- scenario B: broken deploy fails, old instance survives ------------------

echo "== Scenario B: broken deploy (must fail, old survives) =="
set +e
deploy_scenario "$IMAGE_BROKEN" broken.tar.gz
rc=$?
set -e
[ "$rc" -ne 0 ] || fail "broken deploy exited 0"
assert_marker "$PROJECT_B"
assert_running "$PROJECT_B"
assert_absent "$PROJECT_A"

echo "Rehearsal OK: promotion, alternation and rollback gate all behave."