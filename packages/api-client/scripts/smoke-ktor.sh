#!/usr/bin/env bash
set -euo pipefail

# Isolated end-to-end smoke test: builds the real Ktor server, runs it on a
# random localhost port with a throwaway data directory and test-only auth
# settings, then exercises @miusk/api-client against it over HTTP.
repo_root=$(cd "$(dirname "$0")/../../.." && pwd)
cd "$repo_root"

port=$(bun -e 'const s = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("ok") }); console.log(s.port); s.stop(true)')
tmp_dir=$(mktemp -d "${TMPDIR:-/tmp}/miusk-api-smoke.XXXXXX")
server_pid=""

cleanup() {
  if [[ -n "$server_pid" ]]; then
    kill "$server_pid" 2>/dev/null || true
    wait "$server_pid" 2>/dev/null || true
  fi
  rm -rf "$tmp_dir"
}
trap cleanup EXIT

mkdir -p \
  "$tmp_dir/data" \
  "$tmp_dir/music" \
  "$tmp_dir/music/smoke-secondary" \
  "$tmp_dir/music/smoke-secondary-updated" \
  "$tmp_dir/plugins" \
  "$tmp_dir/cache"

# Prepare one temporary track and sidecar cover for media, artwork, ticket and scan tests.
SMOKE_MUSIC_DIR="$tmp_dir/music" bun -e '
import { writeFileSync } from "node:fs"
const dir = process.env.SMOKE_MUSIC_DIR
function chunk(id, payload) {
  const pad = payload.length & 1
  const buf = Buffer.alloc(8 + payload.length + pad)
  buf.write(id, 0, 4, "ascii")
  buf.writeUInt32LE(payload.length, 4)
  payload.copy(buf, 8)
  return buf
}
const fmt = Buffer.alloc(16)
fmt.writeUInt16LE(1, 0)
fmt.writeUInt16LE(2, 2)
fmt.writeUInt32LE(44100, 4)
fmt.writeUInt32LE(44100 * 4, 8)
fmt.writeUInt16LE(4, 12)
fmt.writeUInt16LE(16, 14)
const pcm = Buffer.alloc(400)
const info = Buffer.concat([
  Buffer.from("INFO", "ascii"),
  chunk("INAM", Buffer.from("Smoke Song", "utf8")),
  chunk("IART", Buffer.from("Smoke Artist", "utf8")),
  chunk("IPRD", Buffer.from("Smoke Album", "utf8")),
  chunk("ICRD", Buffer.from("2024", "utf8")),
  chunk("IGNR", Buffer.from("Pop", "utf8")),
])
const body = Buffer.concat([
  Buffer.from("WAVE", "ascii"),
  chunk("fmt ", fmt),
  chunk("data", pcm),
  chunk("LIST", info),
])
writeFileSync(`${dir}/smoke.wav`, chunk("RIFF", body))
writeFileSync(
  `${dir}/cover.png`,
  Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64"),
)
'

echo "Building Ktor server..."
sh ./gradlew buildFatJar --no-daemon -q

echo "Starting isolated Ktor server on 127.0.0.1:$port..."
MIUSK_HOST=127.0.0.1 \
PORT="$port" \
MIUSK_DATA_DIR="$tmp_dir/data" \
MIUSK_DB_URL="jdbc:sqlite:$tmp_dir/smoke.db" \
MIUSK_MUSIC_DIR="$tmp_dir/music" \
MIUSK_PLUGINS_DIR="$tmp_dir/plugins" \
MIUSK_CACHE_DIR="$tmp_dir/cache" \
MIUSK_JWT_SECRET="miusk-smoke-jwt-secret-at-least-32-bytes-long" \
MIUSK_AUTH_BCRYPT_COST=4 \
MIUSK_AUTH_RATE_LIMIT_ENABLED=false \
MIUSK_AUTH_ALLOW_REGISTRATION=true \
MIUSK_JWT_TTL_SECONDS=60 \
MIUSK_OPENAPI_ENABLED=false \
LOG_LEVEL=WARN \
java -jar build/libs/miusk.jar >"$tmp_dir/server.log" 2>&1 &
server_pid=$!

health_url="http://127.0.0.1:$port/health"
ready=0
for _ in $(seq 1 150); do
  if HEALTH_URL="$health_url" bun -e 'const r = await fetch(process.env.HEALTH_URL); if (!r.ok) process.exit(1)' >/dev/null 2>&1; then
    ready=1
    break
  fi
  if ! kill -0 "$server_pid" 2>/dev/null; then
    echo "Ktor server exited before becoming healthy" >&2
    tail -n 80 "$tmp_dir/server.log" >&2 || true
    exit 1
  fi
  sleep 0.2
done

if [[ "$ready" != "1" ]]; then
  echo "Ktor server did not become healthy in time" >&2
  tail -n 80 "$tmp_dir/server.log" >&2 || true
  exit 1
fi

MIUSK_SMOKE_ISOLATED=1 \
MIUSK_SMOKE_URL="http://127.0.0.1:$port" \
MIUSK_SMOKE_MUSIC_DIR="$tmp_dir/music" \
  bun test packages/api-client/smoke/ktor.test.ts
