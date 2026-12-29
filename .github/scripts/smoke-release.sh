#!/usr/bin/env bash
set -euo pipefail
# Both arguments are local image references, or digest-pinned images in CI.
backend=${1:?backend image}
web=${2:?web image}
scripts=$(cd "$(dirname "$0")" && pwd)
dir=$(mktemp -d)
cp "$scripts/../../deploy/release/docker-compose.yml" "$dir/"
cd "$dir"
export COMPOSE_PROJECT_NAME=miusk-smoke-$(basename "$dir" | tr -cd '[:alnum:]' | tr '[:upper:]' '[:lower:]')
unset COMPOSE_FILE COMPOSE_ENV_FILES
cleanup() {
  docker compose down -v --timeout 5
  rm -rf "$dir"
}
trap cleanup EXIT
mkdir music
docker run --rm --entrypoint ffmpeg "$backend" -loglevel error -f lavfi -i sine=duration=1 -f wav - > music/sample.wav
export MIUSK_WEB_PORT=0 MIUSK_PORT=0 MIUSK_WEB_BIND=127.0.0.1 MIUSK_BACKEND_BIND=127.0.0.1
export HOST_MUSIC_DIR=./music MIUSK_WEB_TRUSTED_PROXIES=127.0.0.1 MIUSK_COOKIE_SECURE=auto
export MIUSK_DB_URL='' MIUSK_TRUSTED_PROXIES=''
cat > docker-compose.override.yml <<YAML
services:
  miusk:
    image: "$backend"
  miusk-web:
    image: "$web"
YAML
docker compose up -d --wait --wait-timeout 120 --pull never
web_ip=$(docker inspect --format '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$(docker compose ps -q miusk-web)")
export MIUSK_TRUSTED_PROXIES="${web_ip:?}"
docker compose up -d --wait --wait-timeout 120 --pull never --no-deps miusk
docker compose exec -T miusk-web node --input-type=module - "$web_ip" < "$scripts/smoke-release.mjs"
sh "$scripts/../../deploy/release/backup.sh"
test "$(stat -c %a backup/*.tgz)" = 600
tar -tzf backup/*.tgz > entries
grep -Fxq './.jwt-secret' entries
grep -Fxq './.subsonic-key' entries
grep -Fxq './miusk.db' entries
docker compose ps --status running --services | grep -Fxq miusk
