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

## Known gaps, documented rather than silently dropped

- No real 1,000-restaurant-scale run — needs real multi-instance staging
  infrastructure (P4-23's own "fix what load tests reveal... Citus or Go
  only if measurements show it's needed" presumes exactly this kind of
  environment, which this task couldn't build).
- The connection-pool finding above is reported, not fixed — P4-27's job.
- `order-flow.js`'s JWT is fetched once in `setup()` and reused for the
  whole run — fine for a short smoke test, but a longer soak test
  (hours) would need per-VU token refresh once the access token's own
  expiry is reached.
- The "peak orders align across all 1,000 restaurants simultaneously"
  assumption is a deliberate worst case, not a prediction — real
  restaurants span time zones and don't all hit lunch at the exact same
  minute; the real number is almost certainly lower, which is the right
  direction to be wrong in for a capacity target.
