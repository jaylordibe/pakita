#!/usr/bin/env bash
# Backs up the database and uploaded files to backups/<date-time>/, with
# checksums. The server keeps answering meanwhile. Only the worker pauses: it
# alone deletes stored files, so every file the database copy names is still
# there when the files are copied after it. Copy the folder off this machine.
# .env (the secrets) is not included: keep your own copy of it somewhere safe.
source "$(dirname "$0")/lib.sh"
umask 077

require_docker
[ -n "$(compose ps -q postgres 2>/dev/null)" ] || fail "the database is not running."

name="$(date -u +%Y%m%d-%H%M%S)"
target="backups/$name"
# Under another name until it is complete, so a folder in backups/ with a
# date for a name is always a whole backup.
partial="backups/.partial-$name"
image="$(postgres_image)"
worker_was_running="$(compose ps -q --status running worker 2>/dev/null)"
if [ -z "$worker_was_running" ] && [ -n "$(compose ps -q --status running api 2>/dev/null)" ]; then
  echo "Warning: the worker is not running, so files are not being deleted: run 'docker compose up -d'." >&2
fi

finish() {
  rm -rf "$partial"
  [ -z "$worker_was_running" ] || compose start worker >/dev/null 2>&1 ||
    echo "Warning: the worker did not start again: run 'docker compose up -d'." >&2
}
trap finish EXIT
mkdir -p "$partial"
# What a backup cut short by a power loss left behind. A day old, so never
# one that is still being written.
find backups -mindepth 1 -maxdepth 1 -name '.partial-*' -mmin +1440 -exec rm -rf {} +

# Room for both copies, before anything is written. Uncompressed sizes, so
# this asks for a little more than the backup takes.
database_kilobytes="$(compose exec -T postgres psql -U pakita -d pakita -Atc \
  "SELECT pg_database_size('pakita') / 1024" </dev/null)"
free_kilobytes="$(df -Pk "$partial" | awk 'NR == 2 { print $4 }')"
require_room "$((database_kilobytes + $(stored_files_kilobytes)))" "$free_kilobytes" "a backup"

[ -z "$worker_was_running" ] || compose stop worker >/dev/null

compose exec -T postgres pg_dump -U pakita --format=custom pakita \
  </dev/null >"$partial/database.dump"
# Not compressed: videos and images already are. tar's status 1 only says a
# file changed while it was read, which is an upload still arriving; no row in
# the database copy points at it.
tar_status=0
docker run --rm -v "$STORAGE_VOLUME:/data:ro" "$image" \
  tar -cf - -C /data . >"$partial/storage.tar" || tar_status=$?
[ "$tar_status" -le 1 ] || fail "could not copy the uploaded files."
env_value PAKITA_VERSION >"$partial/version"
# The dump is compressed; restore.sh needs to know how large it becomes.
echo "$database_kilobytes" >"$partial/database-kilobytes"
(cd "$partial" && sha256sum database.dump database-kilobytes storage.tar version >SHA256SUMS)
mv "$partial" "$target"

echo "Backup written to $DEPLOY_DIRECTORY/$target"
