#!/bin/sh
set -eu

# Caddy's static IP source expects whitespace-separated addresses.
if [ -n "${MIUSK_WEB_TRUSTED_PROXIES:-}" ]; then
	MIUSK_WEB_TRUSTED_PROXIES=$(printf '%s' "$MIUSK_WEB_TRUSTED_PROXIES" | tr ',' ' ')
	export MIUSK_WEB_TRUSTED_PROXIES
fi

exec caddy run --config /etc/caddy/Caddyfile --adapter caddyfile
