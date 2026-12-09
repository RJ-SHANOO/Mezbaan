#!/bin/sh
# One-shot: generates a self-signed TLS cert/key into a shared volume if one
# doesn't already exist, then fixes ownership/permissions for whichever
# service will read it - mirrors the postgres-wal-archive-init pattern in
# infra/docker-compose.yml. Reused for both cert volumes this stack needs
# (Patroni's own Postgres listener, and PgBouncer's public-facing listener)
# since the two consumers just need different ownership, not different logic.
#
# Self-signed is a deliberate, documented starting point for the pilot - see
# README.md for upgrading to a real cert (e.g. Let's Encrypt) once a domain
# points at the VM.
set -eu

: "${CERT_DIR:=/certs}"
: "${CERT_CN:=mezbaan}"
: "${OWNER:=0:0}"
: "${KEY_MODE:=600}"
: "${CERT_MODE:=644}"
: "${DAYS:=3650}"

if [ -f "$CERT_DIR/server.crt" ] && [ -f "$CERT_DIR/server.key" ]; then
  echo "TLS cert already present in $CERT_DIR, leaving it alone."
else
  echo "Generating a self-signed TLS cert (CN=$CERT_CN) into $CERT_DIR..."
  apk add --no-cache openssl >/dev/null
  openssl req -new -x509 -days "$DAYS" -nodes -text \
    -subj "/CN=$CERT_CN" \
    -keyout "$CERT_DIR/server.key" -out "$CERT_DIR/server.crt"
fi

chown "$OWNER" "$CERT_DIR/server.crt" "$CERT_DIR/server.key"
chmod "$CERT_MODE" "$CERT_DIR/server.crt"
chmod "$KEY_MODE" "$CERT_DIR/server.key"
echo "Cert ready: $CERT_DIR/server.crt / server.key (owner $OWNER, key mode $KEY_MODE)"
