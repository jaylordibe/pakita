#!/usr/bin/env bash
# Updates the server to a release: ./update.sh 0.3.2
#
# A release is its images and the files in this folder (compose.yaml, the
# Caddyfile, these scripts), so the two always move together: this checks out
# the release's tag first, then hands over to that release's own update.sh,
# which downloads the images, takes a backup, migrates the database before the
# new API starts, and starts it. To go back, restore that backup: restore.sh
# brings back the version that made it.
source "$(dirname "$0")/lib.sh"

require_docker
[ -f .env ] || fail "no .env here: run install.sh first."
version="${1:-}"
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || fail "usage: ./update.sh <version>, e.g. ./update.sh 0.3.2"

# This folder's files at the release's tag, then that release's update.sh
# carries on (never this one: a script must not run on after replacing
# itself). The hand-over is marked so it happens once.
if [ "${PAKITA_CHECKED_OUT:-}" != "$version" ]; then
  fetch_release "$version"
  # Where the files were, to return to if the update cannot start.
  files_before="$(git -C .. rev-parse HEAD)"
  use_release_files "$version"
  PAKITA_CHECKED_OUT="$version" PAKITA_FILES_BEFORE="$files_before" \
    exec "$DEPLOY_DIRECTORY/update.sh" "$version"
fi

# Until the new version starts, any failure puts the files back.
return_files() {
  [ -z "${PAKITA_FILES_BEFORE:-}" ] || git -C .. checkout --quiet "$PAKITA_FILES_BEFORE" || true
}
trap return_files EXIT

previous="$(env_value PAKITA_VERSION)"
# Downloaded first, so a release that cannot be had costs nothing. The backup
# comes before .env changes: it records the version that made it.
PAKITA_VERSION="$version" compose pull ||
  fail "could not download release $version; still on $previous."
./backup.sh || fail "the backup failed, so nothing was updated; still on $previous."

trap - EXIT
set_env_value PAKITA_VERSION "$version"
compose up -d || fail "release $version did not start: 'docker compose logs migrate api' says why. To go back, restore the backup above."
wait_until_healthy
echo "Updated from $previous to $version."
