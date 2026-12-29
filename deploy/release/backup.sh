#!/bin/sh
# Run beside the release docker-compose.yml. Only /data is included.
set -eu
umask 077
mkdir -p backup
archive="backup/miusk-data-$(date +%Y%m%d-%H%M%S).tgz"
cid=$(docker compose ps -aq miusk)
[ -n "$cid" ] || { echo "No miusk container found" >&2; exit 1; }
image=$(docker inspect --format '{{.Image}}' "$cid")
running=$(docker inspect --format '{{.State.Running}}' "$cid")
tmp=$(mktemp backup/.miusk-data.XXXXXX)
cleanup() {
    status=$?
    trap - EXIT
    rm -f "$tmp" || status=1
    if [ "$running" = true ]; then
        docker compose start miusk || status=1
    fi
    exit "$status"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM
if [ "$running" = true ]; then
    docker compose stop miusk
fi
docker run --rm --volumes-from "$cid:ro" --entrypoint tar "$image" -C /data -czf - . > "$tmp"
tar -tzf "$tmp" > /dev/null
# Publish without replacing an existing backup, even on a timestamp collision.
ln "$tmp" "$archive"
echo "$archive"
