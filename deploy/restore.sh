#!/usr/bin/env bash
# Restores a backup made by backup.sh, together with the Pakita version that
# made it: ./restore.sh backups/<date-time>
# REPLACES the current database and uploaded files. The backup is checked and
# loaded beside the current data while the server keeps answering. Then the
# server stops, the current data is backed up (so nothing saved until that
# moment is lost), and the backup takes its place. Until that last step a
# failure leaves the server as it was, running again.
#   --no-safety-copy   do not back up the current data first (a new machine,
#                      or a server too broken to back up)
#   --yes              do not ask
source "$(dirname "$0")/lib.sh"

source_directory=""
version=""
previous_version=""
files_before=""
safety_copy=""
running_before=()
is_replacing=false
is_restored=false

psql_in() {
  compose exec -T postgres psql -U pakita -d "$1" -v ON_ERROR_STOP=1 --quiet "${@:2}" </dev/null
}

# Free kilobytes where Docker keeps the volumes, which may be another disk
# than this folder's.
volume_free_kilobytes() {
  docker run --rm -v "$STORAGE_VOLUME:/data:ro" "$(postgres_image)" df -Pk /data | awk 'NR == 2 { print $4 }'
}

# shellcheck disable=SC2329 # invoked by the trap in main
on_exit() {
  # Not by exit status: a dropped connection can end the script with 0.
  if [ "$is_restored" = true ]; then
    return
  fi
  # Files and version go back together, also when the restore stopped
  # part-way: the scripts here are then again the ones that can finish it.
  if [ -n "$files_before" ]; then
    set_env_value PAKITA_VERSION "$previous_version"
    git -C .. checkout --quiet "$files_before" || true
  fi
  if [ "$is_replacing" = true ]; then
    echo "The restore stopped part-way and the server is not running." >&2
    echo "Once the problem above is solved, run it again with --no-safety-copy." >&2
    [ -z "$safety_copy" ] ||
      echo "The data from before is in $safety_copy; restoring that instead goes back to it." >&2
    return
  fi
  compose exec -T postgres dropdb -U pakita --if-exists pakita_restoring </dev/null >/dev/null 2>&1 || true
  if [ "${#running_before[@]}" -gt 0 ] && ! compose start "${running_before[@]}" >/dev/null 2>&1; then
    echo "Nothing was replaced, but the server did not start again: run 'docker compose up -d'." >&2
    return
  fi
  echo "Nothing was replaced; the server is as it was." >&2
}

# In a function, so bash has read all of it before the release's files (this
# script among them) are replaced underneath it.
main() {
  local is_confirmed=false is_safety_copy_wanted=true argument answer image archive compression
  local database_kilobytes archive_kilobytes growth_kilobytes service services=()
  for argument in "$@"; do
    case "$argument" in
      --yes) is_confirmed=true ;;
      --no-safety-copy) is_safety_copy_wanted=false ;;
      -*) fail "unknown option $argument" ;;
      *) source_directory="$argument" ;;
    esac
  done
  require_docker
  [ -f .env ] || fail "no .env here: run install.sh first."
  [ -f "$source_directory/SHA256SUMS" ] ||
    fail "usage: ./restore.sh backups/<date-time> [--no-safety-copy] [--yes] (no SHA256SUMS there)"
  trap on_exit EXIT

  # 1. The backup is whole and readable.
  (cd "$source_directory" && sha256sum --check --quiet SHA256SUMS) ||
    fail "$source_directory does not match its checksums; it is damaged or incomplete."
  version="$(cat "$source_directory/version")"
  [[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || fail "$source_directory/version does not name a Pakita version."
  # Older backups are compressed.
  archive="$source_directory/storage.tar"
  compression=""
  if [ -f "$archive" ]; then
    archive_kilobytes="$(($(wc -c <"$archive") / 1024))"
  else
    archive="$source_directory/storage.tar.gz"
    compression="-z"
    archive_kilobytes="$(($(gzip -dc "$archive" | wc -c) / 1024))"
  fi
  tar -tf "$archive" >/dev/null || fail "$archive is unreadable."
  if [ -f "$source_directory/database-kilobytes" ]; then
    database_kilobytes="$(cat "$source_directory/database-kilobytes")"
    [[ "$database_kilobytes" =~ ^[0-9]+$ ]] || fail "$source_directory/database-kilobytes is not a number."
  else
    # Older backups do not say; a compressed dump of text grows about this much.
    database_kilobytes="$(($(wc -c <"$source_directory/database.dump") * 8 / 1024))"
  fi

  previous_version="$(env_value PAKITA_VERSION)"
  if [ "$is_confirmed" = false ]; then
    echo "This replaces the current database and files with $source_directory."
    [ "$version" = "$previous_version" ] ||
      echo "It was made by Pakita $version, so this server goes from $previous_version back to $version."
    read -r -p "Type RESTORE to continue: " answer
    [ "$answer" = "RESTORE" ] || fail "cancelled."
  fi

  # 2. That version can be had, before anything else is done.
  if [ "$version" != "$previous_version" ]; then
    fetch_release "$version"
    PAKITA_VERSION="$version" compose pull api migrate ||
      fail "could not download release $version."
  fi

  # 3. The backup's database, loaded beside the current one. Loading writes
  # about as much again to PostgreSQL's log. The files need only what they
  # take beyond the current ones, which are deleted first.
  compose up -d --wait postgres
  growth_kilobytes=$((archive_kilobytes - $(stored_files_kilobytes)))
  [ "$growth_kilobytes" -gt 0 ] || growth_kilobytes=0
  require_room "$((database_kilobytes * 2 + growth_kilobytes))" "$(volume_free_kilobytes)" "this restore"
  psql_in postgres -c 'DROP DATABASE IF EXISTS pakita_restoring' -c 'CREATE DATABASE pakita_restoring'
  compose exec -T postgres pg_restore -U pakita --dbname=pakita_restoring \
    --no-owner --exit-on-error <"$source_directory/database.dump" ||
    fail "$source_directory/database.dump could not be loaded."

  # 4. Nothing is saved from here on, so the safety copy holds everything.
  # Its room is checked by backup.sh; the files' room again after it, as it
  # may be on the same disk.
  while read -r service; do
    running_before+=("$service")
  done < <(compose ps --services --status running | grep -vx -e postgres -e redis)
  while read -r service; do
    services+=("$service")
  done < <(compose config --services | grep -vx -e postgres -e redis)
  compose stop "${services[@]}"
  if [ "$is_safety_copy_wanted" = true ]; then
    ./backup.sh
    safety_copy="$(find backups -mindepth 1 -maxdepth 1 -name '[0-9]*' | sort | tail -n 1)"
  fi
  require_room "$growth_kilobytes" "$(volume_free_kilobytes)" "restoring the uploaded files"

  # Laptops hold copies newer than this backup: a new sync epoch makes each
  # download its church's content again (keeping its copy until done). And no
  # sign-in from before the restore survives it, an access token included: one
  # revoked after the backup was taken must not come back. With the API
  # stopped, none is issued after this cutoff. Connected assistants (MCP) keep
  # their registration and sign in again.
  psql_in pakita_restoring --single-transaction \
    -c 'UPDATE workspace_sync_states SET epoch = gen_random_uuid()' \
    -c 'UPDATE refresh_tokens SET revoked_at = now() WHERE revoked_at IS NULL' \
    -c "UPDATE users SET password_changed_at = date_trunc('second', now()) + interval '1 second'" \
    -c "DELETE FROM oauth_payloads WHERE model <> 'Client'"

  # 5. The version that made the backup: its files, then its images.
  if [ "$version" != "$previous_version" ]; then
    files_before="$(git -C .. rev-parse HEAD)"
    use_release_files "$version"
    set_env_value PAKITA_VERSION "$version"
    compose pull || fail "could not download release $version."
  fi

  # 6. Replace.
  is_replacing=true
  image="$(postgres_image)"
  docker run --rm -i -v "$STORAGE_VOLUME:/data" "$image" \
    sh -c "find /data -mindepth 1 -delete && tar -x $compression -f - -C /data" <"$archive"
  compose exec -T postgres dropdb -U pakita --if-exists --force pakita </dev/null
  psql_in postgres -c 'ALTER DATABASE pakita_restoring RENAME TO pakita'

  compose up -d
  is_restored=true
  wait_until_healthy
  echo "Restored $source_directory (Pakita $version). Everyone signs in again; passwords are as they were when the backup was taken."
  [ "$version" = "$previous_version" ] ||
    echo "To move forward again: ./update.sh $previous_version. Do that first if you want to restore any backup again, this one included: Pakita $version may not read it."
}

main "$@"
exit
