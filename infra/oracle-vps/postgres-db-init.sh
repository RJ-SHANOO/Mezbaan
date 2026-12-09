#!/bin/sh
# One-shot: Patroni's own bootstrap only runs initdb (creates the default
# "postgres" database) - unlike the official postgres image's entrypoint,
# Patroni has no POSTGRES_DB env var to auto-create a named database, since
# its own ENTRYPOINT replaces that entrypoint entirely. This creates the
# real "mezbaan" database once HAProxy is actually routing to an elected
# primary, idempotently (safe to re-run on every compose restart).
set -eu

export PGSSLMODE=require
export PGPASSWORD="$POSTGRES_SUPERUSER_PASSWORD"

echo "Waiting for an elected Postgres primary via haproxy-postgres..."
until psql -h haproxy-postgres -p 5432 -U postgres -d postgres -c "SELECT 1" >/dev/null 2>&1; do
  sleep 2
done

EXISTS=$(psql -h haproxy-postgres -p 5432 -U postgres -d postgres -tAc \
  "SELECT 1 FROM pg_database WHERE datname = '$POSTGRES_DB'")

if [ "$EXISTS" = "1" ]; then
  echo "Database '$POSTGRES_DB' already exists, leaving it alone."
else
  echo "Creating database '$POSTGRES_DB'..."
  psql -h haproxy-postgres -p 5432 -U postgres -d postgres -c "CREATE DATABASE \"$POSTGRES_DB\""
fi
