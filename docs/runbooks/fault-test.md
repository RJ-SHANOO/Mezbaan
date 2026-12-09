# Fault-injection runbook: killing processes, the broker and the DB primary

P4-24. Builds the real fault-injection harness section 8's own "fault
injection: kill a process or the app mid-sale; billing continues and no
data is lost" row asks for, going one level beyond P1-31's sync-level
fault tests (which exercise the operation log / sync client in-process,
not real OS-level process kills) to actually starting real processes and
killing them while live traffic is in flight.

## What this does NOT cover

- **The hub (P2-36..39).** It only exists as a Tauri/Rust binary, and this
  environment has never been able to compile the desktop app locally (the
  recurring OpenSSL/Perl build issue noted throughout this session — see
  P2-11/P2-12/P2-31 etc.). Its resilience is verified only at the Rust
  unit-test level already done in P2-38/P2-39, not re-tested here.
- **The real, shared dev database** (native Windows Postgres, port 5432,
  what every other task this session verified against). It has no replica
  at all, so "kill the primary" against it would just be an outage with
  nothing to observe, and it's shared state every other task depends on.
  The DB-primary-kill scenario instead runs against P4-19's own
  purpose-built Patroni/etcd/HAProxy cluster (ports 5434 write / 5435
  read), with its own throwaway `mezbaan` database — see
  `infra/fault-test/setup-patroni-db.mjs`. Nothing had ever pointed a real
  app process at that cluster before this task.

## The harness (`infra/fault-test/`)

- `setup-patroni-db.mjs` — idempotently creates the `mezbaan` role +
  database on the Patroni cluster and runs the project's own
  `migrate:run`/`db:seed` against it through HAProxy's write port, exactly
  like a fresh real deployment would.
- `infra/k6/seed-minimal-fixture.mjs` — minimal fixture (restaurant,
  branch, cashier + PIN, priced product, device token), parameterized by
  `APP_DATABASE_URL`/`FIXTURE_OUTPUT` so the same script seeds either the
  real dev docker Postgres (process-kill scenarios, port 5433) or the
  throwaway Patroni database (DB-primary-kill scenario, port 5434) — also
  reused as-is by P4-26's critical-path perf CI job. Lives
  under `infra/k6/` rather than `infra/fault-test/` because pnpm's strict
  linking means only `infra/k6` (a declared workspace package) actually
  has `drizzle-orm` resolvable — `infra/fault-test/`'s other scripts avoid
  needing it at all by reusing `@mezbaan/db`'s own `createPool`.
- `run.mjs` — the orchestrator. Starts all 5 `api-*`/worker processes
  against the real dev docker Postgres (5433) with the real Redpanda/
  Valkey/ClickHouse/Garage containers, logs in once, and runs a continuous
  real order lifecycle (create → add item → fire → close → invoice →
  payment — the same shape as P4-22's `order-flow.js`) against api-pos
  throughout. Against that live traffic, it in turn: kills api-admin,
  api-public, api-reports, worker and api-pos itself (one at a time,
  `child.kill()` — Node on Windows terminates unconditionally regardless
  of signal name, the same as a `kill -9`), and stops/starts the Redpanda
  container via `docker stop`/`start`. It then switches to a second,
  isolated api-pos instance pointed at the Patroni cluster and kills
  whichever node is the current leader, polling HAProxy's write port
  until a real write succeeds again, then rejoins the killed node as a
  replica (never leaving the cluster degraded). Each scenario asserts the
  actual required behavior from CLAUDE.md section 5's failure-boundary
  table — e.g. "api-admin fails → POS continues" is checked by confirming
  api-pos's own traffic had zero failures while api-admin's `/health` was
  down.

## What actually happened (2026-12-03) — not completed, two real blockers found

This run never completed a single scenario. Two real, unrelated problems
surfaced before any kill-and-recover assertion could run, and the owner's
own call (via `AskUserQuestion`) was to stop the live run and document
rather than keep pushing on a machine already showing instability:

**1. This machine cannot reliably cold-boot 5 Nest processes at once.**
Starting all 5 `api-*`/worker processes simultaneously took far longer
than one in isolation (~15s solo vs. >30s concurrent, occasionally
timing out a 30s allowance entirely) — real resource contention, not a
code regression. The harness's startup wait was widened to 60s for the
simultaneous cold start specifically (mid-scenario single-process
restarts keep the tighter 30s bound, since by then the other 4 are
already warm and idle).

**2. A reproducible `apps/worker` boot failure**, independent of any env
override this harness adds — it reproduces identically against the plain
native-Postgres defaults with zero env overrides at all:

```
{"type":"SalesReportsService","context":{"index":1,"dependencies":[null,null]}, ...}
```

`SalesReportsService`'s constructor takes `(@Inject(DATABASE), SalesFactsService)`
— both show as unresolved. Checked by hand and ruled out as the two most
likely causes: both classes ARE registered in `AppModule`'s `providers`
array, and `SalesFactsService`'s import of `sales-reports.service.js`'s
types is a TypeScript `import type` (erased at compile time — confirmed
no real circular import exists in the compiled `dist` output, unlike the
genuine circular-import bug P4-15 found and fixed elsewhere in this same
package). Root cause **not conclusively identified** — attempts to
re-diagnose it directly via `NestFactory.createApplicationContext` (to
get the exception's real `.message`/`.stack` instead of the lossy
structured line the app's own Pino logger produces) themselves crashed
silently with no output and exit code 1, at the same time free system
memory was measured at **0.52GB of 7.88GB total** (after already
stopping the non-essential grafana/prometheus/postgres-exporter
containers to try to free more — it got worse, not better, consistent
with Docker Desktop's WSL2 VM holding memory regardless of which
containers are actually running). That silent-crash signature is a
classic OOM kill, not a JS exception — so this diagnostic attempt itself
is inconclusive, and whether the *original* `SalesReportsService` error
is a genuine code bug or itself a memory-pressure artifact (e.g. a
timing-sensitive provider resolution during `ClickHouseModule.forRoot`'s
async table-creation call racing under system load) is **unresolved**,
not ruled either way.

This directly contradicts P4-17/P4-18's own task-log claims of having
"verified live" this exact worker process booting successfully with this
exact module wiring — something in this session's current state (host
memory pressure most likely, given the evidence) makes that no longer
reproducible cleanly on this machine. **Re-run this diagnosis on a
machine with real headroom (8GB+ genuinely free, not shared with a
13-container docker-compose stack) before trusting either conclusion.**

## Environment state after stopping

No application processes were left running. The three observability
containers (grafana, prometheus, postgres-exporter) that were stopped to
try to free memory were restarted afterward, restoring the stack to how
it was found. Redpanda and both Patroni nodes were never touched by this
run (the failure happened before any scenario reached them) and remain
untouched. The throwaway Patroni-cluster database created by
`setup-patroni-db.mjs` was left in place (harmless, reusable by a future
run of this same harness).

## What's needed to actually finish this task

- A machine (or a scaled-back docker-compose subset — e.g. stop
  grafana/prometheus/ClickHouse/the second Patroni replica while running
  this specific test) with enough real free memory to run 5 Node
  processes plus the existing container stack without the host itself
  becoming the bottleneck.
- A clean re-diagnosis of the `SalesReportsService`/`SalesFactsService`
  resolution failure using `NestFactory.createApplicationContext` (not
  `NestFactory.create`, which needs an HTTP adapter) with
  `import "reflect-metadata"` loaded first (omitting it produces an
  entirely different, even less informative failure) — on a run where
  free memory is confirmed healthy throughout, so an OOM kill can be
  ruled out as a confound.
- Once `apps/worker` boots reliably, re-run `infra/fault-test/run.mjs` to
  actually exercise and verify all 7 scenarios end to end.
