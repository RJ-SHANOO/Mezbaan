# Incident response runbook

P4-25. A general triage guide — not a replacement for `deployment.md`,
`rollback.md` or `restore.md`, which this links out to once an incident
is identified as needing one of those specific procedures.

## First question: is this actually an incident?

CLAUDE.md section 5's failure-boundary table is the reference for what's
*expected* degraded behavior, not a bug:

| Symptom | Expected? |
|---|---|
| `api-admin`/`api-public`/`api-reports` unreachable | Yes — POS keeps selling, sync continues. Not an incident on its own; fix the process, no customer-facing urgency. |
| `worker` unreachable | Yes — jobs queue (outbox, scheduled reports, commission runs) and drain once it's back. Check queue depth isn't growing *unbounded* (see "Queues to check" below) — a backlog that never shrinks once the worker is healthy again is the real incident, not the outage itself. |
| A branch loses internet | Yes — the branch keeps selling locally and syncs later (rule 14). Only escalate if a branch reports it can't sell *at all*, which points at something local (printer, hardware, SQLite corruption), not the network. |
| The hub goes down at a multi-terminal branch | Yes — terminals keep billing/printing locally and catch up when the hub returns (P2-38/P2-39). |
| `api-pos` itself is down | **Real incident.** Branches fall back to offline selling (same as an internet outage, from their point of view), but sync stops system-wide until it's back — escalate. |
| The database primary is unreachable | **Real incident.** No automatic failover exists for the real server database today (see "The database" below) — branches keep selling offline, but nothing online works until it's restored. |
| A sale was lost or silently changed | **Always a real incident**, regardless of cause — this breaks rule 1-6's core guarantees. Stop and investigate before anything else; do not let "it's just one sale" normalize into acceptable loss. |

## Where to look first

- **Sentry** — crash reports and unhandled exceptions, tagged by
  `serviceName`. Disabled with a log line if `SENTRY_DSN` isn't set
  (`sentry.ts`) — confirm it's actually configured in whatever
  environment you're triaging, or you're flying blind.
- **Grafana** (`infra/grafana/dashboards/mezbaan-performance.json`,
  P1-32) — query latency, connection counts, cache hit ratio, slow-query
  log (`log_min_duration_statement`). This is where a P4-22-style
  connection-pool-exhaustion symptom (high latency under load, not
  errors) actually shows up.
- **`GET /health` and `GET /health/ready`** on each process — confirm
  which processes are actually up before assuming the problem is
  elsewhere.
- **`GET /metrics`** on each process — includes `KafkaLagMonitorService`'s
  per-topic consumer lag (P4-17) on `worker` specifically; a lag that
  keeps growing (not just nonzero) means the ingest consumer is stuck,
  not just momentarily behind.

## Queues and review tables to check

These are the places a *contained* failure (rule 13) leaves a visible
trace instead of silently disappearing — check them whenever something
feels like it should have happened but you're not sure it did.

| Queue / table | What a growing backlog means |
|---|---|
| `outbox` (`status = 'pending'`, growing `attempts`) | A business handler (stock deduction, reconciliation, loyalty, tax submission) is failing — check `last_error`. `status = 'dead_letter'` rows need a human; nothing retries them automatically. |
| `outbox` (`published_at IS NULL`, growing `broker_attempts`) | The Kafka relay can't reach Redpanda — business handling above is unaffected (rule 14, this is the whole point of the two disjoint column sets — see `outbox.ts`'s own docs), but analytics (ClickHouse facts, P4-18) falls behind until the broker's back. |
| `<topic>.dlq` on Redpanda | A consumer message poisoned the ingest pipeline after exhausting retries (P4-17) — the real failure reason is on the dead-lettered message itself. |
| `tax_authority_invoice_submissions` | **Expected to be all dead-letters today** (P4-10 — no real `TaxAuthorityClient` exists for any provincial authority yet; every submission throws by design). Don't treat this as an incident until a real client ships. |
| `print_jobs` (desktop SQLite, `status = 'dead_letter'`) | A specific printer is failing repeatedly — P2-32's own queue, capped retries with backoff before landing here. Check the printer, not the software, first. |
| `negative_stock_flags`, `invoice_reconciliation_flags`, `supplier_invoice_match_flags` | Not failures — these are *designed* review queues for conditions the system allows but flags (offline negative stock, a sale that doesn't recompute to its recorded total, a supplier invoice that doesn't match its PO/GRN). A growing count here is a process/training issue at a branch, not a software incident. |

## Known real findings from this session's own fault testing

Two genuine issues surfaced while building the fault-injection harness
(P4-24, `docs/runbooks/fault-test.md`) — recorded here as the first real
entries in this runbook, not hypotheticals:

- **Connection-pool exhaustion under a burst of simultaneous requests**
  (P4-22): `packages/db/src/client.ts`'s `createPool` sets no explicit
  `max`, so `pg.Pool` defaults to 10 — a mass-reconnect-style burst
  queues badly. Mitigation is PgBouncer tuning (P4-27's own scope,
  not yet done) — if you see high `p(95)` latency with no errors under
  a burst of concurrent requests, this is the known cause until P4-27
  lands.
- **An unresolved `apps/worker` boot failure under low host memory**
  (P4-24): `SalesReportsService`'s dependencies reported unresolved on a
  machine with well under 1GB of free memory. Root cause not confirmed
  (code bug vs. memory-pressure artifact) — if `worker` won't start, check
  free system memory first before assuming a code regression; see
  `fault-test.md` for the full diagnosis attempt and what's still needed
  to close it out.

## Escalation paths by component

- **A specific `api-*` process or `worker` won't start or keeps
  crashing** → `deployment.md` (redeploy procedure) and `rollback.md` if
  the last deploy is the suspect.
- **The database is damaged, corrupted, or needs restoring to a point in
  time** → `restore.md`.
- **A bad desktop release is rolling out** → `rollback.md`'s desktop
  section — pull the rollout percentage back first, investigate second.
- **One module/feature is misbehaving but the rest of the restaurant's
  service is fine** → the feature-flag kill switch (P1-23,
  `PUT /restaurants/:restaurantId/feature-flags/:moduleKey`, super-admin
  only) — fastest mitigation, no deploy needed.
- **A branch reports it can't sell at all** (not just "offline, syncing
  later") → this is the one scenario rule 14 doesn't cover automatically;
  it points at the terminal itself (desktop app crashed, SQLite
  integrity check failed at startup, hardware) — P1-22's watchdog should
  already be restarting a crashed app; if it isn't, that's the incident.
