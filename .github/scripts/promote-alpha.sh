#!/usr/bin/env bash
# The release workflow serializes promotions across all versions.
set -euo pipefail
version=${RELEASE_TAG#v}
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+-alpha(\.[0-9]+)?$ ]] || exit 0
backend=ghcr.io/imyomy/miusk

# Read existing multi-arch index before changing it. Fail closed if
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
newest=$(printf '%s\n' "${old_backend%% *}" "$version" | sort -V | tail -1)
if [[ $version != "$newest" ]]; then
  echo "Keeping newer alpha $newest"
  exit 0
fi

docker buildx imagetools create --tag "$backend:alpha" "$backend@$BACKEND_DIGEST"
