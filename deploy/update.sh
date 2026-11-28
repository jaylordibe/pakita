#!/usr/bin/env bash
# Updates the server to a release: ./update.sh 0.3.2
#
# A release is its images and the files in this folder (compose.yaml, the
# Caddyfile, these scripts), so the two always move together: this checks out
# the release's tag first, then hands over to that release's own update.sh,
# which takes a backup, downloads the images, migrates the database before the
# new API starts, and starts it. Going back is the same: ./update.sh <old version>.
source "$(dirname "$0")/lib.sh"

require_docker
[ -f .env ] || fail "no .env here: run install.sh first."
version="${1:-}"
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || fail "usage: ./update.sh <version>, e.g. ./update.sh 0.3.2"

# This folder's files at the release's tag, then that release's update.sh
# carries on (never this one: a script must not run on after replacing
# itself). The hand-over is marked so it happens once.
if [ "${PAKITA_CHECKED_OUT:-}" != "$version" ]; then
  command -v git >/dev/null 2>&1 || fail "git is not installed; it fetches the release's files."
  git -C .. fetch --quiet --depth 1 origin tag "v$version" ||
    fail "could not fetch release $version (tag v$version); nothing changed."
  # Where the files were, to return to if the images cannot be downloaded.
  files_before="$(git -C .. rev-parse HEAD)"
  git -C .. checkout --quiet "v$version" ||
    fail "could not check out release $version: a file in this folder was edited here (see 'git -C .. status'); nothing changed."
  PAKITA_CHECKED_OUT="$version" PAKITA_FILES_BEFORE="$files_before" \
    exec "$DEPLOY_DIRECTORY/update.sh" "$version"
fi

./backup.sh
previous="$(env_value PAKITA_VERSION)"
set_env_value PAKITA_VERSION "$version"
if ! compose pull; then
  set_env_value PAKITA_VERSION "$previous"
  if [ -n "${PAKITA_FILES_BEFORE:-}" ]; then
    git -C .. checkout --quiet "$PAKITA_FILES_BEFORE" || true
  fi
  fail "could not download release $version; still on $previous."
fi
compose up -d
wait_until_healthy
echo "Updated from $previous to $version."
