#!/usr/bin/env bash
# Shared by the scripts in this folder. Not run on its own.
set -euo pipefail

DEPLOY_DIRECTORY="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$DEPLOY_DIRECTORY"

fail() {
  echo "Error: $*" >&2
  exit 1
}

compose() {
  docker compose --project-directory "$DEPLOY_DIRECTORY" "$@"
}

require_docker() {
  command -v docker >/dev/null 2>&1 || fail "Docker is not installed (https://docs.docker.com/engine/install/)."
  docker compose version >/dev/null 2>&1 || fail "Docker Compose v2 is not available ('docker compose')."
  docker info >/dev/null 2>&1 || fail "Docker is not running, or this user may not use it."
}

# The value of KEY in .env, or nothing.
env_value() {
  sed -n "s/^$1=//p" .env | tail -n 1
}

# Sets KEY=VALUE in .env, replacing an existing line.
set_env_value() {
  local key="$1" value="$2" temporary
  temporary="$(mktemp "$DEPLOY_DIRECTORY/.env.XXXXXX")"
  grep -v "^$key=" .env >"$temporary" || true
  printf '%s=%s\n' "$key" "$value" >>"$temporary"
  chmod 600 "$temporary"
  mv "$temporary" .env
}

# The volume holding uploaded files, and an image already on this machine to
# read and write it through: the database's, which carries tar.
# shellcheck disable=SC2034 # used by backup.sh and restore.sh
STORAGE_VOLUME="${COMPOSE_PROJECT_NAME:-pakita}_storage-data"
# shellcheck disable=SC2034 # used by install.sh
POSTGRES_VOLUME="${COMPOSE_PROJECT_NAME:-pakita}_postgres-data"
postgres_image() {
  compose config --images postgres
}

# Kilobytes of uploaded files. A file removed while it is counted (the server
# is running) is no error.
stored_files_kilobytes() {
  docker run --rm -v "$STORAGE_VOLUME:/data:ro" "$(postgres_image)" \
    sh -c 'du -sk /data 2>/dev/null || true' | cut -f1
}

# Refuses to go on without room for what comes next, and 100 MB to spare: a
# full disk would stop the database too.
require_room() { # require_room <kilobytes needed> <kilobytes free> <what needs it>
  local needed=$(($1 + 102400))
  [ "$2" -ge "$needed" ] ||
    fail "not enough disk space: $3 needs about $((needed / 1024)) MB and $(($2 / 1024)) MB is free. Move old folders in backups/ to another machine first."
}

# Fetches a release's files without using them yet.
fetch_release() {
  command -v git >/dev/null 2>&1 || fail "git is not installed; it fetches the release's files."
  git -C .. fetch --quiet --depth 1 origin tag "v$1" ||
    fail "could not fetch release $1 (tag v$1); nothing changed."
}

# Puts a fetched release's files in place of this folder's. .env, backups/ and
# compose.override.yaml are not part of a release and stay as they are.
use_release_files() {
  git -C .. checkout --quiet "v$1" ||
    fail "could not check out release $1: a file in this folder was edited here (see 'git -C .. status'); nothing changed."
}

# Waits until the API answers its health check (up to five minutes).
wait_until_healthy() {
  for _ in $(seq 1 60); do
    if [ "$(docker inspect --format '{{.State.Health.Status}}' "$(compose ps -q api)" 2>/dev/null)" = "healthy" ]; then
      return 0
    fi
    sleep 5
  done
  compose logs --tail 50 migrate api >&2 || true
  fail "the API did not become healthy; its last log lines are above."
}
