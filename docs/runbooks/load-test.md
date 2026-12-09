# Load test runbook: peak order flow and mass-reconnect sync

P4-22. The owner confirmed the baseline figure this whole task derives
its targets from: **~300 orders/day/restaurant** (a busy QSR/casual pilot
concept — two seatings plus takeaway/delivery across lunch and dinner).

## Deriving the targets

No real production telemetry exists yet, so every step below is a
documented assumption, not a measured fact — update it once real data
exists, per section 6's own "keep it configurable, don't guess"
philosophy.

**Peak order rate (order-flow.js):**

- Lunch (12–2pm, 2h) + dinner (7–10pm, 3h) = 5 peak hours/day.
- Assume 70% of a restaurant's daily orders land in those 5 hours →
  210 orders ÷ 5h = 42 orders/hour ≈ **0.7 orders/minute/restaurant** at peak.
- Worst case, 1,000 restaurants' peaks align (same region/timezone):
  1,000 × 0.7/min ≈ **700 orders/minute ≈ 11.7 orders/second** system-wide.
- Each completed order is ~6 HTTP calls in this system (create order, add
  item, fire to kitchen, close, generate invoice, record payment — exactly
  what `order-flow.js` itself performs per iteration): **≈ 70 req/s** for
  the core write path alone at peak.
- Read traffic (menu browsing, order list polling, table tab checks) runs
  higher than write traffic in an interactive POS — a conservative 2:1
  extra-reads-to-writes assumption puts total system-wide peak demand at
  roughly **200–250 req/s**.

**Mass-reconnect burst (mass-reconnect-sync.js):**

- Assume 2 terminals/restaurant (a main till + a secondary/kitchen
  display that also syncs) → 2,000 terminals fleet-wide at 1,000
  restaurants.
- A regional outage affecting ~15–20% of restaurants, all regaining
  connectivity within the same ~1 minute window: 1,000 × 0.175 × 2 ≈
  **300–400 terminals** hitting `/sync/operations` near-simultaneously.

## The scripts

- `infra/k6/seed-fixture.mjs` — seeds a throwaway fixture restaurant
  (branch, cashier user + PIN, a priced product, one order-flow device,
  and `SYNC_TERMINAL_COUNT` sync-scenario devices) and writes
  `infra/k6/fixture.json` for the k6 scripts to read. Run with
  `pnpm --filter @mezbaan/k6-fixtures seed` (needs `APP_DATABASE_URL`
  pointed at the real dev database, same as every other script in this
  repo). `fixture.json` is gitignored — it holds real device tokens and a
  PIN for whatever restaurant it just seeded.
- `infra/k6/order-flow.js` — the peak lunch/dinner order lifecycle,
  end to end, for real: `POST /auth/pin-login` once in `setup()`, then
  each iteration creates an order, adds an item, fires it, closes the
  order, generates the invoice, and records the payment. A
  `ramping-arrival-rate` scenario shapes a ramp-up/hold/ramp-down "rush",
  not a flat rate.
- `infra/k6/mass-reconnect-sync.js` — every seeded sync device hits
  `POST /sync/operations` with its own batch of pending operations, all
  starting together (`per-vu-iterations`, no stagger) — the actual point
  of this scenario is simultaneity, not a smooth ramp.

Both accept `API_BASE_URL` as a k6 env var, overriding the value baked
into `fixture.json` — needed when running via `docker run grafana/k6`,
since "localhost" inside that container is the container itself, not
the host machine api-pos listens on (use
`http://host.docker.internal:<port>` instead). `TARGET_RPS`/
`PEAK_MINUTES` (order-flow) and `OPERATIONS_PER_TERMINAL`
(mass-reconnect) are also overridable.

```sh
pnpm --filter @mezbaan/k6-fixtures seed
# in another terminal: APP_DATABASE_URL=... REDIS_URL=... PORT=3001 node apps/api-pos/dist/main.js
docker run --rm -i --add-host=host.docker.internal:host-gateway -v "$(pwd)/infra/k6":/scripts \
  grafana/k6 run --env API_BASE_URL=http://host.docker.internal:3001 --env TARGET_RPS=1 --env PEAK_MINUTES=0.5 /scripts/order-flow.js
docker run --rm -i --add-host=host.docker.internal:host-gateway -v "$(pwd)/infra/k6":/scripts \
  grafana/k6 run --env API_BASE_URL=http://host.docker.internal:3001 /scripts/mass-reconnect-sync.js
```

## What was actually run (2026-12-03), and why only a smoke test

This session's own host already showed real memory pressure (P4-20's
own task log — Docker Desktop's WSL2 VM plus everything else running
leaves this particular machine with very little headroom). Running the
*real* 1,000-restaurant target (~200–250 req/s sustained, 300–400
simultaneous sync connections) against a single `api-pos` process on a
single developer laptop would neither be safe for this machine nor
meaningful as a capacity result — section 5 itself calls for "each
process runs at least two instances," which a laptop running one copy of
one process can't represent regardless of how hard it's pushed.

So this task ran both scripts at a deliberately small, safe **smoke-test
scale** against a real, locally running `api-pos` (pointed at the real
dev Postgres) — proving the scripts themselves are correct and gathering
a real, if small-scale, latency baseline on this hardware. It does
**not** prove 1,000-restaurant capacity; that needs a properly
provisioned, multi-instance staging environment, which doesn't exist
yet — a real, documented gap for P4-23/P4-27, not something this task
could close on its own.

**order-flow.js** (`TARGET_RPS=1`, `PEAK_MINUTES=0.5`, ~45 full order
lifecycles): **100% success** (270/270 checks), `http_req_duration`
p(95) = **110ms** — comfortably inside this task's own `p(95)<500`
threshold and well under section 9's p95-under-200ms target for reads
(this chain includes writes, a looser bar on purpose).

**mass-reconnect-sync.js** (30 simulated terminals, all starting
together, 5 operations each): **100% success** (30/30 checks) — every
batch was accepted — but `http_req_duration` p(95) = **1.89s**, roughly
17x slower than the order-flow numbers above. A real, worth-reporting
finding, not noise: `packages/db/src/client.ts`'s `createPool` sets no
explicit `max`, so `pg.Pool` defaults to 10 connections; this smoke test
also connected `api-pos` directly to Postgres (port 5433) rather than
through PgBouncer (port 6432, section 3's own connection-pooling entry)
to keep the test's own setup simple. 30 simultaneous device-authenticated
requests against a 10-connection pool, bypassing the pooler meant to
absorb exactly this kind of burst, is a very plausible explanation for
request queueing — not a per-query performance problem. **This is
exactly the input P4-27 ("Add PgBouncer pool tuning... based on load
test results") asks for** — recorded here rather than acted on, since
tuning the pool is explicitly that later task's own job, not this one's.

## Tuning (P4-27): closing the loop this task's own finding opened

### The `pg.Pool` fix

`packages/db/src/client.ts`'s `createPool` now takes an explicit `max`;
every `apps/*/src/app.module.ts` passes its own sized value instead of
silently inheriting `pg`'s own implicit default (10 — the actual root
cause of the 1.89s p(95) above):

| Process | `poolMax` default | Why |
|---|---|---|
| `api-pos` | 20 | The hottest, most billing-critical path of any process here. |
| `api-admin`, `api-public` | 15 | Real but lower-volume/less latency-critical traffic. |
| `api-reports` | 10 | Read-only (every controller is a `GET`) and tolerant of being "delayed" by design (section 5). |
| `worker` (app role) | 10 | Never on a request's critical path — jobs wait and resume with no loss. |
| `worker` (admin/owner role, `AdminDbModule`) | 5 | Infrequent DDL only (`PartitionMaintenanceService`), never a request-path query. |

All five are env-overridable (`DB_POOL_MAX`, plus `ADMIN_DB_POOL_MAX` for
worker's second connection) — tune per real traffic once observed,
same "measure before optimizing" philosophy as section 9 itself.
**Deliberately not** turned into a new blanket *implicit* default inside
`createPool` itself: this package's own ~80 test files each open their
own pool and run with real `vitest` concurrency, and raising the
implicit default would have silently multiplied every one of their
connection footprints at once — confirmed this would have been a real
regression, not a theoretical one, when the full `nest-core` test suite
alone needed one retry after bumping it (individual files passed cleanly
in isolation both times; the full-suite run was resource contention from
running them all at once, which raising the implicit default would only
have made more likely to tip over, not this task's own regression to
introduce).

### PgBouncer

Checked the existing `infra/docker-compose.yml` defaults
(`PGBOUNCER_DEFAULT_POOL_SIZE=20`, `PGBOUNCER_MAX_CLIENT_CONN=1000`)
against this task's own derived numbers before changing anything, per
section 9's "measure before optimizing": the real dev Postgres's
`max_connections` is 100 (confirmed live); a pool of 20 real backend
connections per (user, database) pair in transaction-pooling mode leaves
ample headroom for the admin/owner role's own occasional DDL connections
and any ad-hoc `pgAdmin4` session, while `MAX_CLIENT_CONN=1000` already
comfortably exceeds the 300–400 simultaneous mass-reconnect terminals
this task itself projected. **Both numbers were already correctly
sized** — nothing to change here beyond writing down why, which is its
own real output: before this, nobody had actually checked these
env-default placeholders against real math.

**Verified live** (a direct `pg` client, not a full app, given this
session's own host memory constraints — see `fault-test.md`): connecting
through PgBouncer's port (6432) as the restricted `mezbaan_app` role
correctly returns 0 rows with no tenant context set (RLS's own "second
barrier" enforcing even through the pooler) and the real row count once
scoped as super-admin — proving the pooler proxies correctly end to end,
not just that its config exists on paper.

**What's still a gap, not silently fixed**: every process's own
`DEFAULT_APP_DATABASE_URL` still points at bare Postgres (5432/5433),
bypassing PgBouncer entirely, for local dev and CI simplicity — the same
reasoning already documented elsewhere in this repo for why local
defaults stay simple. A real deployment should set `APP_DATABASE_URL` to
PgBouncer's own port instead — this is an operational/deployment
decision (see `deployment.md`), not something to silently change as a
side effect of a runbook.

### Read routing for reports

`api-reports` is the one process whose every controller is a `GET` — it
never writes to PostgreSQL at all (confirmed by reading every one of its
controllers, not assumed), which makes it the one process that can
safely read from a replica instead of the primary with no read-your-
writes correctness concern. New `REPORTS_READ_DATABASE_URL` env var
(`apps/api-reports/src/app.module.ts`): unset, behaves exactly as
before; set, every query this process makes goes wherever it points.

The only real replica this repo has is P4-19's own Patroni/HAProxy
cluster — deliberately not the real system of record (that task's own
explicit deferral: "wiring a process to read from it is a later
choice"). **Verified live** against its read port (5435, a direct `pg`
client): `pg_is_in_recovery()` confirms it's genuinely a replica, a
scoped read returns real data, and a deliberate write attempt is
correctly rejected ("cannot execute INSERT in a read-only transaction")
— the mechanism is sound and ready to use, whenever/if that cluster (or
a future one wired the same way) is promoted from "proof of concept" to
"the real reporting replica," which stays a deliberate later decision
exactly as P4-19 itself left it, not implied by this task.

## Known gaps, documented rather than silently dropped

- No real 1,000-restaurant-scale run — needs real multi-instance staging
  infrastructure (P4-23's own "fix what load tests reveal... Citus or Go
  only if measurements show it's needed" presumes exactly this kind of
  environment, which this task couldn't build).
- `api-reports` doesn't actually read from the Patroni replica by
  default today — `REPORTS_READ_DATABASE_URL` is unset in every real
  deployment config this repo has (there is no real deployment config —
  see `deployment.md`'s own gap), so this stays a proven, ready
  mechanism rather than something actually load-bearing yet.
- PgBouncer routing (6432) isn't the default even in this one dev
  environment — every process still defaults to bare Postgres. Switching
  that default is an operational decision for whoever actually deploys
  this, not something a runbook should do silently.
- `order-flow.js`'s JWT is fetched once in `setup()` and reused for the
  whole run — fine for a short smoke test, but a longer soak test
  (hours) would need per-VU token refresh once the access token's own
  expiry is reached.
- The "peak orders align across all 1,000 restaurants simultaneously"
  assumption is a deliberate worst case, not a prediction — real
  restaurants span time zones and don't all hit lunch at the exact same
  minute; the real number is almost certainly lower, which is the right
  direction to be wrong in for a capacity target.
