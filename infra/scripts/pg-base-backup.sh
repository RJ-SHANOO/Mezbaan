#!/bin/sh
# P4-21: takes a fresh pg_basebackup of the live `postgres` container,
# written to a timestamped directory inside the same `postgres_backups`
# volume the restore drill (pg-restore.sh) reads from. Run from inside
# the container itself (docker exec), not from the host, so the client
# and server are always the exact same Postgres build -- no version-skew
# risk between whatever client happens to be on a given machine and the
# server actually being backed up.
#
# A base backup alone can only restore to the exact moment it was taken;
# it's useless for point-in-time recovery without the WAL archive
# (archive_mode/archive_command, enabled on the postgres service itself)
# to replay forward from. See docs/runbooks/restore.md for the full
# picture and the restore procedure this feeds.
set -eu

# Git Bash (MSYS) rewrites a leading "/path" into a Windows path when it
# looks like a filesystem argument -- including inside `-v host:/container`
# docker flags, which silently breaks the container-side mount target.
# Harmless on every other shell this script might run under.
export MSYS_NO_PATHCONV=1

CONTAINER="${POSTGRES_CONTAINER:-mezbaan-postgres-1}"
PG_USER="${POSTGRES_USER:-mezbaan}"
PG_PASSWORD="${POSTGRES_PASSWORD:-mezbaan_dev_password}"
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
BACKUP_DIR="/backups/base-${STAMP}"

echo "Taking base backup ${BACKUP_DIR} from ${CONTAINER}..."
docker exec -e PGPASSWORD="${PG_PASSWORD}" "${CONTAINER}" \
  pg_basebackup -h 127.0.0.1 -U "${PG_USER}" -D "${BACKUP_DIR}" -Fp -Xs -P

echo "Base backup complete: ${BACKUP_DIR} (inside the postgres_backups volume)"
