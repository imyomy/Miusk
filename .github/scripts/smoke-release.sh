#!/usr/bin/env bash
set -euo pipefail
# Argument is a local backend image reference or digest-pinned image in CI.
backend=${1:?backend image}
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
export MIUSK_PORT=0 MIUSK_BACKEND_BIND=127.0.0.1
export HOST_MUSIC_DIR=./music MIUSK_DB_URL='' MIUSK_TRUSTED_PROXIES=''
cat > docker-compose.override.yml <<YAML
services:
  miusk:
    image: "$backend"
YAML

docker compose up -d --wait --wait-timeout 120 --pull never --no-deps miusk
addr=$(docker compose port miusk 8080 | tail -n 1)
base="http://${addr}"

# Basic health, info, auth register/refresh/me, library scan, playback ticket Range, logout
curl -fsS "${base}/health" >/dev/null
info=$(curl -fsS "${base}/api/info")
echo "$info" | grep -Fq '"service":"miusk"'

device_id=$(cat /proc/sys/kernel/random/uuid)
password=$(cat /proc/sys/kernel/random/uuid)
reg=$(curl -fsS -X POST "${base}/api/v1/auth/register" \
  -H 'Content-Type: application/json' \
  -d "{\"username\":\"smoke\",\"password\":\"${password}\",\"deviceId\":\"${device_id}\"}")

token=$(printf '%s' "$reg" | sed -n 's/.*"accessToken":"\([^"]*\)".*/\1/p')
refresh=$(printf '%s' "$reg" | sed -n 's/.*"refreshToken":"\([^"]*\)".*/\1/p')
test -n "$token"
test -n "$refresh"

refreshed=$(curl -fsS -X POST "${base}/api/v1/auth/refresh" \
  -H 'Content-Type: application/json' \
  -d "{\"refreshToken\":\"${refresh}\"}")
token=$(printf '%s' "$refreshed" | sed -n 's/.*"accessToken":"\([^"]*\)".*/\1/p')
refresh=$(printf '%s' "$refreshed" | sed -n 's/.*"refreshToken":"\([^"]*\)".*/\1/p')
test -n "$token"

curl -fsS "${base}/api/v1/auth/me" -H "Authorization: Bearer ${token}" | grep -Fq '"role":"ADMIN"'

libs=$(curl -fsS "${base}/api/v1/libraries" -H "Authorization: Bearer ${token}")
lib_id=$(printf '%s' "$libs" | sed -n 's/.*"id":"\([^"]*\)".*/\1/p')
test -n "$lib_id"

curl -fsS -X POST "${base}/api/v1/libraries/${lib_id}/scan" \
  -H "Authorization: Bearer ${token}" \
  -H 'Content-Type: application/json' \
  -d '{"scanType":"FULL"}' >/dev/null

track_id=""
for _ in $(seq 1 60); do
  tracks=$(curl -fsS "${base}/api/v1/tracks?limit=10&offset=0" -H "Authorization: Bearer ${token}")
  track_id=$(printf '%s' "$tracks" | sed -n 's/.*"id":"\([^"]*\)".*/\1/p')
  if [[ -n "$track_id" ]]; then
    break
  fi
  sleep 0.5
done
test -n "$track_id"

ticket_json=$(curl -fsS -X POST "${base}/api/v1/tracks/${track_id}/playback-ticket" \
  -H "Authorization: Bearer ${token}")
ticket=$(printf '%s' "$ticket_json" | sed -n 's/.*"ticket":"\([^"]*\)".*/\1/p')
test -n "$ticket"

riff=$(curl -fsS -H 'Range: bytes=0-3' "${base}/api/v1/playback/${ticket}")
test "$riff" = "RIFF"

backend_logs=$(docker compose logs --no-color miusk)
! printf '%s' "$backend_logs" | grep -Fq "$ticket"

curl -fsS -X POST "${base}/api/v1/auth/logout" -H "Authorization: Bearer ${token}" >/dev/null
status_after=$(curl -s -o /dev/null -w '%{http_code}' "${base}/api/v1/auth/me" -H "Authorization: Bearer ${token}")
test "$status_after" = "401"

sh "$scripts/../../deploy/release/backup.sh"
test "$(stat -c %a backup/*.tgz)" = 600
tar -tzf backup/*.tgz > entries
grep -Fxq './.jwt-secret' entries
grep -Fxq './.subsonic-key' entries
grep -Fxq './miusk.db' entries
docker compose ps --status running --services | grep -Fxq miusk
echo "Backend release smoke passed"
