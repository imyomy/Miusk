#!/usr/bin/env bash
set -euo pipefail

# Isolated real-browser acceptance against a temporary Ktor server and Web dist.
# Modes:
#   (default)                 same-origin: Ktor serves apps/web/dist via MIUSK_WEB_DIR
#   --cross-origin            local cross-origin: separate static server for dist + CORS
#   --web-url <url>           custom Web origin (for example a local Workers dev server)
# All runtime files live under a temporary directory (TMPDIR or system temp);
# credentials are generated in memory and never printed.

repo_root=$(cd "$(dirname "$0")/.." && pwd)
mode=same-origin
web_url=${MIUSK_BROWSER_SMOKE_WEB_URL:-}
skip_build=${MIUSK_BROWSER_SMOKE_SKIP_BUILD:-0}

usage() {
  cat <<'EOF'
Usage: bash scripts/browser-smoke.sh [--cross-origin | --web-url <url>] [--skip-build]

Environment:
  CHROME_BIN                         Chromium/Chrome/Helium executable
  MIUSK_BROWSER_SMOKE_BACKEND_PORT   Fixed backend port (default: random free port)
  MIUSK_BROWSER_SMOKE_PAGE_PORT      Fixed static page port for --cross-origin
  MIUSK_BROWSER_SMOKE_SKIP_BUILD=1   Reuse existing dist and build/libs/miusk.jar
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --cross-origin) mode=cross-origin; shift ;;
    --web-url)
      [[ $# -ge 2 ]] || { usage >&2; exit 2; }
      web_url=$2; mode=custom; shift 2 ;;
    --skip-build) skip_build=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown argument: $1" >&2; usage >&2; exit 2 ;;
  esac
done
if [[ -n "$web_url" && "$mode" == same-origin ]]; then
  mode=custom
fi

free_port() {
  bun -e 'const s = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("ok") }); console.log(s.port); s.stop(true)'
}

port_is_free() {
  bun -e '
const port = Number(process.argv[1])
try {
  const s = Bun.serve({ hostname: "127.0.0.1", port, fetch: () => new Response("ok") })
  s.stop(true)
} catch {
  process.exit(1)
}
' "$1" >/dev/null 2>&1
}

validate_fixed_port() {
  local name=$1 value=$2
  case "$value" in
    ''|*[!0-9]*) echo "${name} must be an integer port" >&2; exit 2 ;;
  esac
  if (( value < 1 || value > 65535 )); then
    echo "${name} must be between 1 and 65535" >&2; exit 2
  fi
  if ! port_is_free "$value"; then
    echo "${name} ${value} is already in use; refusing to reuse an existing server" >&2
    exit 1
  fi
}

if [[ "$mode" == custom ]]; then
  web_url=$(bun -e '
const raw = process.argv[1]
let url
try {
  url = new URL(raw)
} catch {
  process.exit(1)
}
if (url.protocol !== "http:" && url.protocol !== "https:") process.exit(1)
if (url.username || url.password) process.exit(1)
if (url.search || url.hash) process.exit(1)
if (url.pathname !== "/") process.exit(1)
const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "")
const octets = host.split(".").map(Number)
const loopback = host === "localhost" || host === "::1" ||
  (octets.length === 4 && octets[0] === 127 &&
    octets.every((octet) => Number.isInteger(octet) && octet >= 0 && octet <= 255))
if (!loopback) process.exit(1)
console.log(url.origin)
' "$web_url") || {
    echo "--web-url must be a loopback HTTP(S) origin without credentials, query or path" >&2
    exit 2
  }
fi

if [[ -n "${MIUSK_BROWSER_SMOKE_BACKEND_PORT:-}" ]]; then
  validate_fixed_port MIUSK_BROWSER_SMOKE_BACKEND_PORT "$MIUSK_BROWSER_SMOKE_BACKEND_PORT"
fi
if [[ "$mode" == cross-origin && -n "${MIUSK_BROWSER_SMOKE_PAGE_PORT:-}" ]]; then
  validate_fixed_port MIUSK_BROWSER_SMOKE_PAGE_PORT "$MIUSK_BROWSER_SMOKE_PAGE_PORT"
fi
if [[ -n "${MIUSK_BROWSER_SMOKE_BACKEND_PORT:-}" && -n "${MIUSK_BROWSER_SMOKE_PAGE_PORT:-}" && "$MIUSK_BROWSER_SMOKE_BACKEND_PORT" == "$MIUSK_BROWSER_SMOKE_PAGE_PORT" ]]; then
  echo "Backend and page ports must differ" >&2
  exit 2
fi

cd "$repo_root"

if [[ "$skip_build" != 1 ]]; then
  echo "Building Web dist..."
  bun run build:web >/dev/null
  echo "Building Ktor Fat JAR..."
  sh ./gradlew buildFatJar --no-daemon -q
fi
[[ -f apps/web/dist/index.html ]] || { echo "Missing apps/web/dist/index.html (run bun run build:web)" >&2; exit 1; }
[[ -f build/libs/miusk.jar ]] || { echo "Missing build/libs/miusk.jar (run sh ./gradlew buildFatJar)" >&2; exit 1; }

tmp_base=${MIUSK_BROWSER_SMOKE_TMP_BASE:-${TMPDIR:-/tmp}}
mkdir -p "$tmp_base"
tmp_dir=$(mktemp -d "${tmp_base%/}/miusk-browser-smoke.XXXXXX")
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

backend_port=${MIUSK_BROWSER_SMOKE_BACKEND_PORT:-$(free_port)}
page_port=""
if [[ "$mode" == same-origin ]]; then
  web_url="http://127.0.0.1:${backend_port}"
elif [[ "$mode" == cross-origin ]]; then
  page_port=${MIUSK_BROWSER_SMOKE_PAGE_PORT:-$(free_port)}
  [[ "$page_port" != "$backend_port" ]] || page_port=$(free_port)
  web_url="http://127.0.0.1:${page_port}"
fi
web_url=${web_url%/}
web_origin=$(bun -e 'const u = new URL(process.argv[1]); console.log(u.origin)' "$web_url")

mkdir -p "$tmp_dir/data" "$tmp_dir/music" "$tmp_dir/plugins" "$tmp_dir/cache"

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
  chunk("INAM", Buffer.from("Browser Smoke Song", "utf8")),
  chunk("IART", Buffer.from("Browser Smoke Artist", "utf8")),
  chunk("IPRD", Buffer.from("Browser Smoke Album", "utf8")),
  chunk("ICRD", Buffer.from("2024", "utf8")),
  chunk("IGNR", Buffer.from("Pop", "utf8")),
])
writeFileSync(`${dir}/browser-smoke.wav`, chunk("RIFF", Buffer.concat([
  Buffer.from("WAVE", "ascii"),
  chunk("fmt ", fmt),
  chunk("data", pcm),
  chunk("LIST", info),
])))
writeFileSync(
  `${dir}/cover.png`,
  Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64"),
)
'

if [[ "$mode" == same-origin ]]; then
  web_dir="$repo_root/apps/web/dist"
  cors_hosts="*"
else
  web_dir=""
  cors_hosts="$web_origin"
fi

echo "Starting isolated Ktor server on 127.0.0.1:${backend_port} (${mode})..."
MIUSK_HOST=127.0.0.1 \
PORT="$backend_port" \
MIUSK_DATA_DIR="$tmp_dir/data" \
MIUSK_DB_URL="jdbc:sqlite:$tmp_dir/smoke.db" \
MIUSK_MUSIC_DIR="$tmp_dir/music" \
MIUSK_PLUGINS_DIR="$tmp_dir/plugins" \
MIUSK_CACHE_DIR="$tmp_dir/cache" \
MIUSK_WEB_DIR="$web_dir" \
MIUSK_CORS_ALLOWED_HOSTS="$cors_hosts" \
MIUSK_CORS_ALLOW_CREDENTIALS=false \
MIUSK_JWT_SECRET="miusk-browser-smoke-jwt-secret-at-least-32-bytes-long" \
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
    exit 1
  fi
  sleep 0.2
done
if [[ "$ready" != "1" ]]; then
  echo "Ktor server did not become healthy in time" >&2
  exit 1
fi

SMOKE_BACKEND_URL="http://127.0.0.1:${backend_port}" \
SMOKE_WEB_URL="$web_url" \
SMOKE_MODE="$mode" \
SMOKE_DIST_DIR="$repo_root/apps/web/dist" \
SMOKE_PAGE_PORT="$page_port" \
SMOKE_RUN_DIR="$tmp_dir" \
SMOKE_MUSIC_DIR="$tmp_dir/music" \
bun "$repo_root/scripts/browser-smoke.ts"
