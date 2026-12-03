#!/bin/sh
# P4-21: restores a chosen base backup, replayed forward through the
# archived WAL up to an arbitrary point in time, into a brand-new,
# disposable container and volume -- never the live `postgres` service
# or its real data. See docs/runbooks/restore.md for the full procedure
# this automates and the live drill this was proven against.
#
# Usage: pg-restore.sh <base_backup_name> <recovery_target_time> [target_name]
#   base_backup_name:     e.g. base-20261203T072433Z (a directory under
#                          the postgres_backups volume, from pg-base-backup.sh)
#   recovery_target_time: any format Postgres' recovery_target_time accepts,
#                          e.g. "2026-12-03 07:30:00+00"
#   target_name:          defaults to mezbaan-postgres-restore-drill
set -eu

# Git Bash (MSYS) rewrites a leading "/path" into a Windows path when it
# looks like a filesystem argument -- including inside `-v host:/container`
# docker flags, which silently breaks the container-side mount target.
# Harmless on every other shell this script might run under.
export MSYS_NO_PATHCONV=1

BACKUP_NAME="$1"
TARGET_TIME="$2"
TARGET_NAME="${3:-mezbaan-postgres-restore-drill}"
DATA_VOLUME="${TARGET_NAME}-data"

echo "Restoring ${BACKUP_NAME} into disposable target '${TARGET_NAME}', recovering to ${TARGET_TIME}..."

docker volume rm -f "${DATA_VOLUME}" >/dev/null 2>&1 || true
docker volume create "${DATA_VOLUME}" >/dev/null

# Copy the chosen base backup into the fresh volume -- the source
# (postgres_backups) is mounted read-only, so this can never disturb a
# real backup.
docker run --rm \
  -v mezbaan_postgres_backups:/backups:ro \
  -v "${DATA_VOLUME}":/pgdata \
  alpine:3.20 \
  sh -c "cp -a /backups/${BACKUP_NAME}/. /pgdata/ && chown -R 70:70 /pgdata && chmod 700 /pgdata"

# Write the recovery configuration directly into the copied data
# directory -- recovery.signal is what tells Postgres 12+ to start in
# recovery mode at all; restore_command is how it pulls WAL segments
# the base backup itself doesn't have.
docker run --rm \
  -v "${DATA_VOLUME}":/pgdata \
  alpine:3.20 \
  sh -c "touch /pgdata/recovery.signal && \
    { echo \"restore_command = 'cp /archive/%f %p'\"; echo \"recovery_target_time = '${TARGET_TIME}'\"; echo \"recovery_target_action = 'promote'\"; } >> /pgdata/postgresql.auto.conf && \
    chown 70:70 /pgdata/recovery.signal /pgdata/postgresql.auto.conf"

docker rm -f "${TARGET_NAME}" >/dev/null 2>&1 || true
docker run -d --name "${TARGET_NAME}" \
  -p "${RESTORE_DRILL_PORT:-5436}:5432" \
  -v "${DATA_VOLUME}":/var/lib/postgresql/data \
  -v mezbaan_postgres_wal_archive:/archive:ro \
  postgres:16-alpine >/dev/null

echo "Restore target '${TARGET_NAME}' started on port ${RESTORE_DRILL_PORT:-5436} -- recovering to ${TARGET_TIME}."
echo "Watch progress: docker logs -f ${TARGET_NAME}"
echo "Tear down afterward: docker rm -f ${TARGET_NAME} && docker volume rm ${DATA_VOLUME}"
