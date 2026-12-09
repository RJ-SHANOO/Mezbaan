# Oracle Cloud self-hosted infra

Render (see `../../render.yaml`) hosts the 5 stateless Node processes and
`apps/web`. It cannot host what's here: Postgres HA via Patroni (P4-19),
Redpanda (P4-16/17) and ClickHouse (P4-18) all need a real multi-container
host, not a PaaS. This runs them on a single Oracle Cloud **Always Free**
VM (an Ampere A1 instance — up to 4 OCPUs / 24GB RAM at $0/month) and
exposes only what Render actually needs to reach.

Verified locally end to end before being written up here (isolated compose
project, a real self-signed cert, a real TLS-only Postgres connection
through PgBouncer with plaintext confirmed rejected, the same for the read
replica, ClickHouse's password confirmed required) — not just written and
hoped to work. Several real bugs were found and fixed along the way (see
inline comments in `docker-compose.yml`): a read-only mount broke Patroni's
own TLS cert reload path with `rpk`, and `redpanda.yaml`'s rename-based
config merge doesn't work across a single-file bind mount.

## What's hardened now vs. deferred

| Service | Now | Deferred |
|---|---|---|
| Postgres (Patroni, via PgBouncer) | Real TLS (`hostssl`-only `pg_hba`, self-signed cert), SCRAM auth — **verified**: plaintext connections get a real `SSL required` rejection, TLS connections with the right password succeed on both the primary and replica endpoints | A CA-signed cert (Let's Encrypt) once a domain points here |
| Redpanda | **Nothing — no auth, same as dev.** Real attempt made (see below); not shipped because it doesn't work yet | SASL/SCRAM and TLS, once the issue below is understood |
| ClickHouse | A real, strong password — **verified**: unauthenticated and wrong-password requests both get a real `AUTHENTICATION_FAILED` | HTTPS (plain HTTP for now) |

Self-signed certs mean clients connect with `sslmode=require` (encrypted,
not verified) rather than `verify-full`. That's a real, deliberate
trade-off for the pilot, not an oversight — revisit once this has a real
domain.

### Redpanda has no auth yet — a real, found blocker, not an oversight

SASL/SCRAM was actually built and tested here, not skipped. What was
tried, in order, each a real bug found via a real local run:

1. A static `redpanda.yaml` mounted read-only — `rpk redpanda start` needs
   to write a merged temp config file next to it and chown it; read-only
   makes that fail outright.
2. The same file mounted read-write, as a single-file bind mount — the
   merge is actually a write-temp-then-`rename()`, and renaming onto a
   bind-mounted file's own mountpoint hits `EBUSY` ("device or resource
   busy"). Fixed by mounting a **directory** (`./redpanda-config`)
   instead — that's what `docker-compose.yml` ships.
3. `enable_sasl`/`kafka_enable_authorization` set only via
   `rpk cluster config set` (no static file) — authorization enforcement
   turned on (unauthenticated requests correctly got
   `TOPIC_AUTHORIZATION_FAILED`), but no client could ever complete a SASL
   handshake (`ILLEGAL_SASL_STATE` on the very first `SASLHandshake`
   request) — the listener itself never actually engaged SASL negotiation
   despite the cluster-wide flag.
4. The same flags baked into `redpanda.yaml` from boot, `developer_mode`
   toggled both ways, and explicit per-listener `authentication_method:
   sasl` added to both the internal and external `kafka_api` entries —
   **same result**, reproduced against both `rpk`'s own client and the
   real `kafkajs` library this codebase uses (`packages/nest-core`'s
   `KafkaModule` now has a `sasl` option, wired up and ready — see
   `apps/worker/src/app.module.ts`).

That's a real compatibility issue in this Redpanda version
(`v24.2.18`)'s single-node SASL path, not a config mistake — and shipping
a config that *looks* secured but silently isn't would be worse than
being honest that it's open. Mitigate by restricting Redpanda's port
(`19092`) in the Oracle Security List to known IPs until this is
revisited (e.g. a newer Redpanda version, or Redpanda Cloud instead of
self-hosting it).

## One VM, not really "HA" yet

Oracle's Always Free tier is most reliably provisioned as **one** Ampere
A1 VM (multi-VM allocation is capacity-gated and often fails). Patroni's
2-node setup here still protects against one Postgres *container* crashing
or needing a restart — Patroni promotes the other node automatically,
exactly like P4-19's own verified failover — but **not** against the VM
itself going down, since both nodes share it. Real VM-level redundancy
needs a second VM; this is a known, documented gap at pilot scale, not
something this setup pretends to solve.

## Setup

1. Provision the Oracle VM (Ampere A1, Ubuntu), install Docker + the
   Compose plugin.
2. Copy this whole repo (or at least `infra/patroni/` and
   `infra/oracle-vps/`) onto the VM.
3. `cp .env.example .env` and fill in every value — especially
   `PUBLIC_HOST` (the VM's own public IP or a hostname pointed at it) and
   every password. Generate real passwords, e.g. `openssl rand -base64 24`
   per secret — never ship the placeholder values.
4. `docker compose up -d --build`. First boot takes a few minutes (Patroni
   bootstrap, etcd leader election, cert generation — `postgres-db-init.sh`
   waits for an elected primary rather than assuming one).
5. Open these ports in the Oracle Cloud **Security List** (VCN ingress
   rules) — and only these:
   - `6432/tcp` — Postgres primary (PgBouncer, TLS)
   - `6433/tcp` — Postgres read replica (PgBouncer, TLS)
   - `19092/tcp` — Kafka (Redpanda — **no auth yet, see above**: consider
     restricting this to known IPs rather than opening it to the world)
   - `8123/tcp` — ClickHouse (HTTP, password)

   Everything else (etcd, Patroni's REST API, HAProxy's stats page,
   Redpanda's admin API, ClickHouse's native port) has no `ports:` mapping
   in `docker-compose.yml` at all — it isn't reachable from outside the VM
   regardless of the Security List, by construction, not just by firewall
   policy.
6. Run migrations once, from any machine, against the public endpoint:
   ```sh
   DATABASE_URL="postgres://postgres:<POSTGRES_SUPERUSER_PASSWORD>@<PUBLIC_HOST>:6432/mezbaan?sslmode=require" \
     pnpm --filter @mezbaan/db migrate:run
   ```
   This also runs `APP_ROLE_SQL`, which creates the `mezbaan_app` role your
   `.env`'s `APP_DB_USER`/`APP_DB_PASSWORD` must match.
7. **Set that role's actual password in Postgres** — `APP_ROLE_SQL` only
   creates `mezbaan_app` with the dev password baked into
   `packages/db/src/app-role.ts`. Connect as the superuser once and run:
   ```sql
   ALTER ROLE mezbaan_app WITH PASSWORD '<the real APP_DB_PASSWORD from .env>';
   ```

## Env vars the Render side needs (see `../../render.yaml`)

```
APP_DATABASE_URL=postgres://mezbaan_app:<APP_DB_PASSWORD>@<PUBLIC_HOST>:6432/mezbaan?sslmode=require
DATABASE_URL=postgres://postgres:<POSTGRES_SUPERUSER_PASSWORD>@<PUBLIC_HOST>:6432/mezbaan?sslmode=require   # worker only
REPORTS_READ_DATABASE_URL=postgres://mezbaan_app:<APP_DB_PASSWORD>@<PUBLIC_HOST>:6433/mezbaan?sslmode=require   # api-reports only
KAFKA_BROKERS=<PUBLIC_HOST>:19092
CLICKHOUSE_URL=http://<PUBLIC_HOST>:8123
CLICKHOUSE_USER=<CLICKHOUSE_USER from .env>
CLICKHOUSE_PASSWORD=<CLICKHOUSE_PASSWORD from .env>
```

## Known gaps (documented, not silently dropped)

- **Redpanda has no auth or TLS** — see the dedicated section above. This
  is the single biggest thing to revisit before this carries real
  restaurant data through the event pipeline.
- **ClickHouse has no TLS** — deferred this pass, as planned.
- **No backup/retention job for this cluster** — `docs/runbooks/restore.md`
  (P4-21) built real point-in-time recovery for the *dev* `postgres`
  service; nothing here runs `pg_basebackup`/WAL archiving against this
  Patroni cluster yet. Same open question P4-21/P4-28 already raised
  (backup cadence and retention), now also applying to this cluster.
- **No Prometheus/Grafana for this VM** — `infra/docker-compose.yml`'s own
  dashboard setup assumes dev's single plain `postgres` service and
  `host.docker.internal` reachability to api-*/worker; neither assumption
  holds here (Patroni, and Render-hosted apps). A real production
  observability setup for this topology is a separate, later task.
- **Single VM** — see "One VM, not really HA yet" above.
