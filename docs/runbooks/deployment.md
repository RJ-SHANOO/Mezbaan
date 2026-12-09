# Deployment runbook

P4-25. Two genuinely different deployment stories exist today — the desktop
app has a real, automated pipeline; the server processes (`api-*`/`worker`)
do not, because no task has built one yet. This documents both honestly,
including the gap, rather than describing infrastructure that doesn't exist.

## Desktop app (real, automated)

Built by P1-21/P1-22, already running in CI.

1. Bump the version in `apps/desktop/src-tauri/tauri.conf.json`.
2. Push `main` to origin **first** — not just the tag. `tauri-action`'s
   release call passes the triggering commit SHA as `target_commitish`
   explicitly, and `GITHUB_TOKEN` gets a flat 403 if that commit isn't
   reachable from a branch that exists on the remote (see the comment
   block at the top of `.github/workflows/release.yml` for the full
   debugging trail behind this rule — it is not optional).
3. Tag and push: `git tag desktop-v<version> && git push origin desktop-v<version>`.
4. `.github/workflows/release.yml` builds signed bundles for all 4
   platform targets (Windows, macOS arm64/x64, Linux) and creates a draft
   GitHub Release with the updater manifest + signatures attached.
5. Register the release for staged rollout:
   ```sh
   DATABASE_URL=<admin url> node packages/db/dist/register-release-cli.js \
     --platform windows-x86_64 --version <version> --url <updater-asset-url> \
     --signature <sig> --rollout 10
   ```
   (repeat per platform). `--rollout` defaults to 10 if omitted —
   `app_releases.rolloutPercentage`, bucketed deterministically per device
   from a hash of its id (`ReleasesService`). There is no Super Admin UI
   for this yet (P3-39's own documented gap) — widening the rollout later
   is the same command with a higher `--rollout`, run by hand.
6. Watch for rollback signals (see `rollback.md`) before widening further.
   A device confirms a version healthy only once its window has actually
   rendered (`confirm_boot_successful` in `update_health.rs`) — a boot
   that never gets that far counts against `MAX_BOOT_ATTEMPTS` (3) before
   the terminal's own watchdog rolls it back on its own, with no server
   involvement.
7. Once confident, widen to 100%.

## Server processes (`api-pos`, `api-admin`, `api-public`, `api-reports`, `worker`)

**No deployment pipeline exists for these today** — no Dockerfile, no
container registry, no orchestrator, no deploy workflow. `.github/workflows/ci.yml`
only lints/typechecks/tests/builds on every PR; nothing in this repo ships
a built server process anywhere. Section 5's "each process runs at least
two instances... uses rolling deployments" is this project's stated
*intent*, not yet a reality — building that pipeline (choosing a target
platform, writing Dockerfiles, standing up an orchestrator or a process
manager) is real infrastructure work nobody has asked for yet and is out
of this runbook's scope (section 1 rule 8 — don't add infrastructure
without being asked). What follows is the realistic **manual** procedure
given what actually exists today.

1. `git pull`, `pnpm install`, `pnpm build` (Turborepo builds only what
   changed downstream of the diff).
2. Run `pnpm --filter @mezbaan/db migrate:run` against the target
   `DATABASE_URL` **before** restarting any process that depends on the
   new schema — migrations must land first, same as CI's own check
   (P1-03's "migrations checked on every pull request").
3. Every process exposes `GET /health` (liveness) and `GET /health/ready`
   (readiness — currently identical to liveness; see `health.ts`'s own
   comment that this is deliberately left to grow dependency checks
   later) and `GET /metrics` (Prometheus). If and when multiple instances
   of a process exist behind a load balancer, use these exactly the way
   `infra/fault-test/run.mjs`'s own health-polling does: stop sending new
   traffic to an instance, confirm in-flight requests have drained, kill
   it, start the new build, wait for `/health` to return `200`, confirm
   it before moving to the next instance. One instance at a time, never
   all at once — section 5's "no module may crash another" extends to
   "a bad deploy of one process type must never take down every instance
   of it simultaneously."
4. Restart order matters less than it might seem, because every process
   already tolerates its peers being briefly unavailable (that's exactly
   what `infra/fault-test/run.mjs`'s scenarios check for) — but `worker`
   last is still the safer default, since it's the one process whose job
   (draining the outbox, running scheduled jobs) can genuinely wait
   without losing anything (section 5: "worker fails → jobs wait in queue
   and resume with no loss").
5. Confirm Grafana (`infra/grafana/dashboards/mezbaan-performance.json`,
   P1-32) and Sentry (configured per-process via `SENTRY_DSN`, disabled
   with a log line if unset — see `sentry.ts`) show the new version
   behaving normally before considering the deploy done.

### What's missing for this to be a real rolling deployment

- A place to actually run more than one instance of each process (today
  everything in this repo runs on a single developer machine or, at most,
  this session's own fault-test harness spinning up a second throwaway
  instance for a specific test).
- A load balancer / reverse proxy that can drain one instance before
  killing it — nothing in this repo serves that role yet (the same gap
  P2-44 already noted: "no Dockerfile/reverse-proxy exists anywhere in
  this repo yet").
- A real CD workflow that builds, migrates, and rolls each process
  forward automatically, the deploy-side counterpart to `ci.yml`.

Building any of these is real new infrastructure and needs the owner's
sign-off (section 1 rule 8), not something to add silently while writing
a runbook for infrastructure that doesn't exist yet.
