# P4-19: a plain PostgreSQL 16 image (Debian-based, not the alpine image the
# rest of this stack uses — psycopg2-binary ships prebuilt manylinux wheels
# for glibc, not musl, so Debian avoids a from-source compile here) with
# Patroni layered on top to manage this node's lifecycle (start/stop/
# promote/follow) under etcd's leader election.
FROM postgres:16

RUN apt-get update \
  && apt-get install -y --no-install-recommends python3-pip curl \
  && pip3 install --break-system-packages --no-cache-dir "patroni[etcd3]==3.3.6" psycopg2-binary \
  && rm -rf /var/lib/apt/lists/* /root/.cache

USER postgres
ENTRYPOINT ["patroni"]
