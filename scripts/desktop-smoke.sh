#!/usr/bin/env bash
set -euo pipefail

# Isolated real-Electron acceptance against a temporary Ktor server with restricted CORS.
# Verifies desktop first-launch, strict-CORS network adaptation, admin registration,
# encrypted session persistence across full Electron restarts, native history navigation,
# SSE library scan, metadata edit, real audio playback, NATIVE play source & device label,
# desktop shortcuts, settings persistence, immersive window controls, and logout cleanup.

repo_root=$(cd "$(dirname "$0")/.." && pwd)
skip_build=${MIUSK_DESKTOP_SMOKE_SKIP_BUILD:-0}

usage() {
  cat <<'EOF'
Usage: bash scripts/desktop-smoke.sh [--skip-build]

Environment:
  MIUSK_DESKTOP_SMOKE_SKIP_BUILD=1   Reuse existing apps/desktop/dist and build/libs/miusk.jar
  SMOKE_SCREENSHOT_DIR=<dir>         Optional directory to write real Electron screenshots
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --skip-build) skip_build=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown argument: $1" >&2; usage >&2; exit 2 ;;
  esac
done

free_port() {
  bun -e 'const s = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("ok") }); console.log(s.port); s.stop(true)'
}

cd "$repo_root"

if [[ "$skip_build" != 1 ]]; then
  echo "Building Desktop bundle (Web + Electron)..."
  bun run build:desktop >/dev/null
  echo "Building Ktor Fat JAR..."
  sh ./gradlew buildFatJar --no-daemon -q
fi
[[ -f apps/desktop/dist/main/index.cjs ]] || { echo "Missing apps/desktop/dist/main/index.cjs (run bun run build:desktop)" >&2; exit 1; }
[[ -f apps/desktop/dist/renderer/index.html ]] || { echo "Missing apps/desktop/dist/renderer/index.html (run bun run build:desktop)" >&2; exit 1; }
[[ -f build/libs/miusk.jar ]] || { echo "Missing build/libs/miusk.jar (run sh ./gradlew buildFatJar)" >&2; exit 1; }

tmp_base=${MIUSK_DESKTOP_SMOKE_TMP_BASE:-${TMPDIR:-/tmp}}
mkdir -p "$tmp_base"
tmp_dir=$(mktemp -d "${tmp_base%/}/miusk-desktop-smoke.XXXXXX")
chmod 700 "$tmp_dir"
backend_pid=""

cleanup() {
  trap - EXIT INT TERM
  if [[ -n "$backend_pid" ]]; then
    kill "$backend_pid" 2>/dev/null || true
    wait "$backend_pid" 2>/dev/null || true
  fi
  rm -rf "$tmp_dir"
}
on_signal() { cleanup; exit 130; }
trap cleanup EXIT
trap on_signal INT TERM

backend_port=$(free_port)
mkdir -p "$tmp_dir/data" "$tmp_dir/music" "$tmp_dir/plugins" "$tmp_dir/cache" "$tmp_dir/user-data"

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
const sampleRate = 44100
const seconds = 5
const channels = 2
const bits = 16
const bytesPerSample = bits / 8
const dataSize = sampleRate * seconds * channels * bytesPerSample
const fmt = Buffer.alloc(16)
fmt.writeUInt16LE(1, 0)
fmt.writeUInt16LE(channels, 2)
fmt.writeUInt32LE(sampleRate, 4)
fmt.writeUInt32LE(sampleRate * channels * bytesPerSample, 8)
fmt.writeUInt16LE(channels * bytesPerSample, 12)
fmt.writeUInt16LE(bits, 14)
const pcm = Buffer.alloc(dataSize)
for (let i = 0; i < sampleRate * seconds; i++) {
  const value = Math.round(Math.sin((2 * Math.PI * 220 * i) / sampleRate) * 1500)
  pcm.writeInt16LE(value, i * 4)
  pcm.writeInt16LE(value, i * 4 + 2)
}
const info = Buffer.concat([
  Buffer.from("INFO", "ascii"),
  chunk("INAM", Buffer.from("Desktop Smoke Song", "utf8")),
  chunk("IART", Buffer.from("Desktop Smoke Artist", "utf8")),
  chunk("IPRD", Buffer.from("Desktop Smoke Album", "utf8")),
  chunk("ICRD", Buffer.from("2025", "utf8")),
  chunk("IGNR", Buffer.from("Electronic", "utf8")),
])
writeFileSync(`${dir}/desktop-smoke.wav`, chunk("RIFF", Buffer.concat([
  Buffer.from("WAVE", "ascii"),
  chunk("fmt ", fmt),
  chunk("data", pcm),
  chunk("LIST", info),
])))
writeFileSync(
  `${dir}/desktop-smoke.lrc`,
  "[00:00.00]Desktop Smoke Line One\n[00:02.00]Desktop Smoke Line Two\n",
)
'
cp "$repo_root/apps/web/public/icon-192.png" "$tmp_dir/music/cover.png"

echo "Starting isolated Ktor server on 127.0.0.1:${backend_port} (strict CORS)..."
MIUSK_HOST=127.0.0.1 \
PORT="$backend_port" \
MIUSK_DATA_DIR="$tmp_dir/data" \
MIUSK_DB_URL="jdbc:sqlite:$tmp_dir/smoke.db" \
MIUSK_MUSIC_DIR="$tmp_dir/music" \
MIUSK_PLUGINS_DIR="$tmp_dir/plugins" \
MIUSK_CACHE_DIR="$tmp_dir/cache" \
MIUSK_WEB_DIR="" \
MIUSK_CORS_ALLOWED_HOSTS="https://blocked.example.invalid" \
MIUSK_CORS_ALLOW_CREDENTIALS=false \
MIUSK_JWT_SECRET="miusk-desktop-smoke-jwt-secret-at-least-32-bytes-long" \
MIUSK_AUTH_BCRYPT_COST=4 \
MIUSK_AUTH_RATE_LIMIT_ENABLED=false \
MIUSK_AUTH_ALLOW_REGISTRATION=true \
MIUSK_JWT_TTL_SECONDS=600 \
MIUSK_OPENAPI_ENABLED=false \
LOG_LEVEL=WARN \
java -jar build/libs/miusk.jar >"$tmp_dir/server.log" 2>&1 &
backend_pid=$!

health_url="http://127.0.0.1:${backend_port}/health"
ready=0
for _ in $(seq 1 150); do
  if HEALTH_URL="$health_url" bun -e 'const r = await fetch(process.env.HEALTH_URL); if (!r.ok) process.exit(1)' >/dev/null 2>&1; then
    ready=1
    break
  fi
  if ! kill -0 "$backend_pid" 2>/dev/null; then
    echo "Ktor server exited before becoming healthy" >&2
    cat "$tmp_dir/server.log" >&2 || true
    exit 1
  fi
  sleep 0.2
done
if [[ "$ready" != "1" ]]; then
  echo "Ktor server did not become healthy in time" >&2
  exit 1
fi

SMOKE_BACKEND_URL="http://127.0.0.1:${backend_port}" \
SMOKE_USER_DATA_DIR="$tmp_dir/user-data" \
SMOKE_DESKTOP_DIR="$repo_root/apps/desktop" \
SMOKE_SCREENSHOT_DIR="${SMOKE_SCREENSHOT_DIR:-}" \
bun "$repo_root/scripts/desktop-smoke.ts"
