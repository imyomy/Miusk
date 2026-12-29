#!/usr/bin/env bash
# The release workflow serializes promotions across all versions.
set -euo pipefail
version=${RELEASE_TAG#v}
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+-alpha(\.[0-9]+)?$ ]] || exit 0
backend=ghcr.io/iyoumy/miusk
web=ghcr.io/iyoumy/miusk-web

# Read both existing multi-arch indexes before changing either. Fail closed if
# the registry is unavailable or the current alpha cannot be identified.
previous_alpha() {
  local repo=$1 digest current
  digest=$(docker buildx imagetools inspect "$repo:alpha" --format '{{.Manifest.Digest}}')
  [[ $digest =~ ^sha256:[0-9a-f]{64}$ ]] || return 1
  docker pull "$repo@$digest" >&2
  current=$(docker image inspect "$repo@$digest" --format '{{index .Config.Labels "org.opencontainers.image.version"}}')
  [[ $current =~ ^[0-9]+\.[0-9]+\.[0-9]+-alpha(\.[0-9]+)?$ ]] || return 1
  printf '%s %s\n' "$current" "$digest"
}
old_backend=$(previous_alpha "$backend")
old_web=$(previous_alpha "$web")
newest=$(printf '%s\n' "${old_backend%% *}" "${old_web%% *}" "$version" | sort -V | tail -1)
if [[ $version != "$newest" ]]; then
  echo "Keeping newer alpha $newest"
  exit 0
fi

# GHCR has no cross-package transaction. Restore both tags on a failed push,
# including a timeout where the registry might already have applied the change.
tag_alpha() {
  docker buildx imagetools create --tag "$1:alpha" "$1@$2"
}
if ! tag_alpha "$backend" "$BACKEND_DIGEST" || ! tag_alpha "$web" "$WEB_DIGEST"; then
  tag_alpha "$backend" "${old_backend#* }" || echo "::error::Backend alpha rollback failed"
  tag_alpha "$web" "${old_web#* }" || echo "::error::Web alpha rollback failed"
  exit 1
fi
