#!/usr/bin/env bash
# Runs a church's server from the deploy kit in this checkout and the two
# images just built, the way a church would: install, update, restore. Then
# checks that the data, files and version come back and that no sign-in from
# before the restore works.
#
#   docker build -f apps/api/Dockerfile --target runtime -t pakita-api:ci .
#   docker build -f apps/api/Dockerfile --target migrate -t pakita-migrate:ci .
#   .github/scripts/deploy-round-trip.sh
#
# Everything it starts carries its own project name and is removed at the end.
# It never touches a Pakita server or development stack on the same machine.
set -euo pipefail

repository="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
export COMPOSE_PROJECT_NAME=pakita-round-trip
# No such registry: these images exist on this machine only, and one that is
# missing here cannot be downloaded.
registry=pakita-round-trip.invalid
https_port=18443
# A name Caddy signs with its own certificate authority instead of asking
# Let's Encrypt.
domain=pakita.internal
old=9.9.1
new=9.9.2
work="$(mktemp -d)"
server="$work/server/deploy"
admin_email=admin@example.org
admin_password="$(openssl rand -hex 16)"

step() { echo "== $*"; }
die() {
  echo "FAILED: $*" >&2
  exit 1
}
expect() { # expect <what> <expected> <actual>
  [ "$2" = "$3" ] || die "$1: expected '$2', got '$3'"
  echo "   ok: $1"
}

clean_up() {
  local status=$?
  if [ "$status" -ne 0 ] && [ -d "$server" ]; then
    (cd "$server" && docker compose ps -a && docker compose logs --no-color --tail 60 migrate api worker caddy) || true
  fi
  [ ! -d "$server" ] || (cd "$server" && docker compose down --volumes --timeout 5 >/dev/null 2>&1) || true
  for version in "$old" "$new"; do
    docker rmi "$registry/pakita:$version" "$registry/pakita-migrate:$version" >/dev/null 2>&1 || true
  done
  rm -rf "$work"
  exit "$status"
}
trap clean_up EXIT

# Through Caddy, as a laptop reaches it. --insecure: its own authority signs.
request() {
  curl --silent --show-error --insecure --connect-to "$domain:443:127.0.0.1:$https_port" "$@"
}
api() { request --fail "$@"; }
status_of() { request --output /dev/null --write-out '%{http_code}' "$@"; }
sql() { (cd "$server" && docker compose exec -T postgres psql -U pakita -d pakita -Atc "$1" </dev/null); }
version_in_env() { sed -n 's/^PAKITA_VERSION=//p' "$server/.env"; }
sign_in() {
  api "https://$domain/api/auth/login" --json \
    "$(jq -n --arg identifier "$admin_email" --arg password "$admin_password" '$ARGS.named')"
}

step "Tag the images as two releases"
for version in "$old" "$new"; do
  docker tag pakita-api:ci "$registry/pakita:$version"
  docker tag pakita-migrate:ci "$registry/pakita-migrate:$version"
done

step "Tag two releases of the deploy kit in a throwaway repository"
git init --quiet --bare "$work/origin"
git init --quiet "$work/release"
commit_release() {
  git -C "$work/release" add --all
  git -C "$work/release" -c user.name=ci -c user.email=ci@example.org \
    -c commit.gpgsign=false commit --quiet --message "$1"
  git -C "$work/release" -c tag.gpgsign=false tag "v$1"
}
mkdir "$work/release/deploy"
(cd "$repository" && git ls-files -z --cached deploy | xargs -0 tar -cf -) | tar -xf - -C "$work/release"
echo "$old" >"$work/release/deploy/release-marker"
commit_release "$old"
echo "$new" >"$work/release/deploy/release-marker"
commit_release "$new"
# A release whose images do not exist.
missing=9.9.3
echo "$missing" >"$work/release/deploy/release-marker"
commit_release "$missing"
git -C "$work/release" push --quiet "$work/origin" --tags
git clone --quiet --depth 1 --branch "v$old" "file://$work/origin" "$work/server" 2>/dev/null

step "Install $old"
cd "$server"
cat >compose.override.yaml <<YAML
services:
  caddy:
    ports: !override ['127.0.0.1:$https_port:443']
  api:
    image: $registry/pakita:\${PAKITA_VERSION}
    pull_policy: missing
  worker:
    image: $registry/pakita:\${PAKITA_VERSION}
    pull_policy: missing
  migrate:
    image: $registry/pakita-migrate:\${PAKITA_VERSION}
    pull_policy: missing
YAML
sed -e "s/^PAKITA_VERSION=.*/PAKITA_VERSION=$old/" -e "s/^PAKITA_DOMAIN=.*/PAKITA_DOMAIN=$domain/" \
  .env.example >.env
./install.sh
printf '%s\n%s\n%s\n' "$admin_email" "$admin_password" "$admin_password" | ./create-admin.sh

step "The server works"
expect "liveness through Caddy" 200 "$(status_of "https://$domain/api/health/liveness")"
expect "MCP names the address clients call" "https://$domain/api/mcp" \
  "$(api "https://$domain/.well-known/oauth-protected-resource/api/mcp" | jq -r .resource)"
session="$(sign_in)"
token="$(jq -r .accessToken <<<"$session")"
refresh_token="$(jq -r .refreshToken <<<"$session")"
base64 -d >"$work/picture.png" 2>/dev/null <<<"iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAT0lEQVR42u3PQQkAAAgEsItiNKMZ1Qi+hcEKLNXzWgQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQELgui/wEPZWzwqQAAAABJRU5ErkJggg=="
file_id="$(api "https://$domain/api/files" --header "Authorization: Bearer $token" \
  --form purpose=profile_image --form "file=@$work/picture.png;type=image/png" | jq -r .id)"
api "https://$domain/api/users/me/profile-image" --request PUT \
  --header "Authorization: Bearer $token" --json "{\"fileId\":\"$file_id\"}" >/dev/null
picture_url() {
  api "https://$domain/api/users/me" --header "Authorization: Bearer $1" | jq -r '.profileImage.url'
}
expect "an uploaded picture downloads" 200 "$(status_of "$(picture_url "$token")")"
api "https://$domain/api/users" --header "Authorization: Bearer $token" --json \
  '{"email":"owner@example.org","password":"one-time-horse-battery-1","firstName":"Church","lastName":"Owner"}' >/dev/null
api "https://$domain/api/workspaces" --header "Authorization: Bearer $token" --json \
  '{"name":"Grace Church","slug":"grace-church","ownerEmail":"owner@example.org"}' >/dev/null
# As its first laptop's first synchronisation would.
sql "INSERT INTO workspace_sync_states (workspace_id, updated_at)
  SELECT id, now() FROM workspaces ON CONFLICT DO NOTHING" >/dev/null
sync_epoch() { sql "SELECT epoch FROM workspace_sync_states"; }
epoch="$(sync_epoch)"
[ -n "$epoch" ] || die "the church has no sync epoch"
sql "INSERT INTO oauth_payloads (model, id, payload) VALUES ('Client', 'ci', '{}'), ('RefreshToken', 'ci', '{}')" >/dev/null
sql "CREATE TABLE before_update (id int)" >/dev/null
worker_health=""
for _ in $(seq 1 30); do
  worker_health="$(docker inspect --format '{{.State.Health.Status}}' "$(docker compose ps -q worker)")"
  [ "$worker_health" != healthy ] || break
  sleep 5
done
expect "the worker is healthy" healthy "$worker_health"

step "What must be refused"
sed -i.bak "s/^PAKITA_VERSION=.*/PAKITA_VERSION=$new/" .env
if ./install.sh >"$work/out" 2>&1; then die "install.sh changed the version of an installed server"; fi
grep -q 'update.sh' "$work/out" || die "install.sh did not point at update.sh"
mv .env.bak .env
if ./update.sh "$missing" >"$work/out" 2>&1; then die "update.sh accepted a release with no images"; fi
expect "a failed update returns the files" "$old" "$(cat release-marker)"
expect "a failed update keeps the version" "$old" "$(version_in_env)"
expect "a failed update takes no backup" 0 "$(find backups -mindepth 1 2>/dev/null | wc -l | tr -d ' ')"
# A disk with 1 MB left, as this folder's `df` reports it.
mkdir "$work/full-disk"
printf '#!/bin/sh\necho header\necho disk 1024 0 1024 0%% /\n' >"$work/full-disk/df"
chmod +x "$work/full-disk/df"
if PATH="$work/full-disk:$PATH" ./backup.sh >"$work/out" 2>&1; then die "backup.sh ran without room"; fi
grep -q 'not enough disk space' "$work/out" || die "backup.sh did not say the disk is full"
expect "a refused backup leaves nothing" 0 "$(find backups -mindepth 1 | wc -l | tr -d ' ')"

step "Update to $new"
api_started="$(docker inspect --format '{{.State.StartedAt}}' "$(docker compose ps -q api)")"
# Left behind by a backup that a power loss cut short.
mkdir -p backups/.partial-20200101-000000
touch -t 202001010000 backups/.partial-20200101-000000
docker compose stop worker >/dev/null
./backup.sh >"$work/out" 2>&1
grep -q 'worker is not running' "$work/out" || die "backup.sh did not say the worker is stopped"
[ ! -e backups/.partial-20200101-000000 ] || die "backup.sh kept an abandoned partial backup"
docker compose start worker >/dev/null
./backup.sh
expect "a backup leaves the API running" "$api_started" \
  "$(docker inspect --format '{{.State.StartedAt}}' "$(docker compose ps -q api)")"
[ -n "$(docker compose ps -q --status running worker)" ] || die "the backup left the worker stopped"
rm -rf backups
./update.sh "$new"
backup="$(find backups -mindepth 1 -maxdepth 1)"
expect "the update's backup names the version that made it" "$old" "$(cat "$backup/version")"
expect "the files moved" "$new" "$(cat release-marker)"
expect "the version moved" "$new" "$(version_in_env)"
expect "the session survives an update" 200 \
  "$(status_of "https://$domain/api/users/me" --header "Authorization: Bearer $token")"

step "Lose data"
sql "DROP TABLE before_update" >/dev/null
docker compose run --rm --no-deps --entrypoint aws storage-init \
  --endpoint-url http://storage:9000 s3 rm s3://pakita --recursive >/dev/null
expect "the picture is gone" 404 "$(status_of "$(picture_url "$token")")"

step "A damaged backup is refused"
cp -R "$backup" "$work/damaged"
printf 'x' >>"$work/damaged/database.dump"
if ./restore.sh "$work/damaged" --yes >"$work/out" 2>&1; then die "restore.sh accepted a damaged backup"; fi
# Whole by its checksums, but not a database.
echo "not a dump" >"$work/damaged/database.dump"
seal() { (cd "$1" && rm SHA256SUMS && sha256sum -- * >"$work/sums" && mv "$work/sums" SHA256SUMS); }
seal "$work/damaged"
if ./restore.sh "$work/damaged" --yes --no-safety-copy >"$work/out" 2>&1; then die "restore.sh accepted an unreadable database"; fi
# A sound backup whose database would not fit on any disk.
cp -R "$backup" "$work/too-large"
echo 999999999999 >"$work/too-large/database-kilobytes"
seal "$work/too-large"
if ./restore.sh "$work/too-large" --yes --no-safety-copy >"$work/out" 2>&1; then die "restore.sh ran without room"; fi
grep -q 'not enough disk space' "$work/out" || die "restore.sh did not say the disk is full"
# The server is stopped before the safety copy, which here finds no room.
api_started="$(docker inspect --format '{{.State.StartedAt}}' "$(docker compose ps -q api)")"
if PATH="$work/full-disk:$PATH" ./restore.sh "$backup" --yes >"$work/out" 2>&1; then die "restore.sh went on without its safety copy"; fi
grep -q 'Nothing was replaced; the server is as it was' "$work/out" || die "restore.sh did not start the server again"
[ "$(docker inspect --format '{{.State.StartedAt}}' "$(docker compose ps -q api)")" != "$api_started" ] ||
  die "restore.sh took its safety copy while the server was still accepting changes"
for _ in $(seq 1 30); do
  [ "$(status_of "https://$domain/api/health/liveness")" != 200 ] || break
  sleep 2
done
expect "the files stay" "$new" "$(cat release-marker)"
expect "the version stays" "$new" "$(version_in_env)"
expect "the server still answers" 200 \
  "$(status_of "https://$domain/api/users/me" --header "Authorization: Bearer $token")"

step "Restore"
./restore.sh "$backup" --yes
expect "the files went back" "$old" "$(cat release-marker)"
expect "the version went back" "$old" "$(version_in_env)"
expect "the API runs that version" "$registry/pakita:$old" "$(docker compose ps --format '{{.Image}}' api)"
expect "the table is back" 1 "$(sql "SELECT count(*) FROM pg_tables WHERE tablename = 'before_update'")"
expect "no side database is left" 0 "$(sql "SELECT count(*) FROM pg_database WHERE datname = 'pakita_restoring'")"
expect "the data from before was kept" 2 "$(find backups -mindepth 1 -maxdepth 1 | wc -l | tr -d ' ')"
expect "an old access token is refused" 401 \
  "$(status_of "https://$domain/api/users/me" --header "Authorization: Bearer $token")"
expect "an old refresh token is refused" 401 \
  "$(status_of "https://$domain/api/auth/refresh" --json "{\"refreshToken\":\"$refresh_token\"}")"
[ "$(sync_epoch)" != "$epoch" ] || die "laptops would not download their church again: the sync epoch is the same"
expect "only MCP registrations remain" Client "$(sql "SELECT string_agg(model, ',') FROM oauth_payloads")"
new_token="$(sign_in | jq -r .accessToken)"
expect "the picture is back" 200 "$(status_of "$(picture_url "$new_token")")"

step "Restore an older backup: compressed files, no database size"
cp -R "$backup" "$work/older"
gzip "$work/older/storage.tar"
rm "$work/older/database-kilobytes"
seal "$work/older"
docker compose run --rm --no-deps --entrypoint aws storage-init \
  --endpoint-url http://storage:9000 s3 rm s3://pakita --recursive >/dev/null
./restore.sh "$work/older" --yes --no-safety-copy
expect "its picture is back" 200 "$(status_of "$(picture_url "$(sign_in | jq -r .accessToken)")")"

step "Data without a server is not installed over"
docker compose down --timeout 5 >/dev/null 2>&1
if ./install.sh >"$work/out" 2>&1; then die "install.sh ran over a database of unknown version"; fi
grep -q 'already holds a Pakita database' "$work/out" || die "install.sh did not say there is data here"

echo "The deploy kit's round trip passed."
