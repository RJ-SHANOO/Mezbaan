# Rollback runbook

P4-25. Same split as `deployment.md`: the desktop app has a real,
automated rollback mechanism; server processes have only a manual
redeploy-the-previous-build procedure, because no deployment pipeline
exists for them yet (see `deployment.md`'s own documented gap).

## Desktop app

### Automatic (already running, no action needed)

`update_health.rs`'s `record_boot_attempt`, called once at startup right
after the local database is ready:

- A boot on the already-confirmed version is a normal restart, not
  tracked.
- A boot on a *different* version (a just-applied update, or the very
  first install ever) counts as an attempt. After `MAX_BOOT_ATTEMPTS` (3)
  consecutive attempts on the same new version without the frontend ever
  confirming it rendered successfully, this reports
  `should_roll_back: true` with `rollback_target_version` set to the last
  version that *did* confirm successfully.
- A first-ever install that keeps failing never triggers this — there is
  nothing known-good to roll back to yet, so it just keeps retrying.
- P1-22's watchdog is what actually acts on `should_roll_back` — this
  module only decides, the same split P1-13's manager-PIN
  decide-vs-enforce pattern already uses.

Nothing to do here during a bad rollout except watch for it (see
"Detecting a bad rollout" below) — terminals that hit this recover
themselves.

### Manual (an operator decides to pull a release back)

1. **Stop the bleed first**: set the bad version's rollout percentage
   back to 0 (or delete its `app_releases` row) so no further devices
   pick it up:
   ```sh
   DATABASE_URL=<admin url> node packages/db/dist/register-release-cli.js \
     --platform <platform> --version <bad-version> --url <...> --signature <...> --rollout 0
   ```
   This only stops *new* adoption — it does not touch devices that
   already updated. There is no Super Admin UI for this (same gap
   `deployment.md` already notes for raising a rollout).
2. **Already-affected terminals**: if they're still boot-looping, the
   automatic mechanism above handles them without intervention within
   `MAX_BOOT_ATTEMPTS` boots. If the bad version *does* boot successfully
   but is wrong in some other way (a real functional regression, not a
   crash-on-launch), the automatic mechanism never fires — re-register
   the previous good version at 100% rollout so the updater offers it as
   the "latest," the same way any forward release is published.
3. **If a module (not the whole app) is the problem**: prefer a feature
   flag over a full app rollback — `PUT /restaurants/:restaurantId/feature-flags/:moduleKey`
   (super-admin only, P1-23) disables just that module per restaurant,
   with no new build, no update cycle, and no waiting on terminals to
   even check for an update. Section 5's own "a bad update → feature flag
   can turn off the problem module" row is this exact path. Prefer this
   whenever the regression is isolated to one module.

### Detecting a bad rollout

No dashboard watches `app_releases`/boot-attempt rates yet — this is a
real, documented gap (the natural next step once this runbook's manual
procedure above is exercised for real). Today, a bad rollout surfaces
through Sentry (crash reports tagged with the app version) or a support
report from a branch. Treat a cluster of crash reports or support
contacts all on the same new version as the real detection signal in the
meantime.

## Server processes

Same honest limitation as `deployment.md`: there is no versioned
deployment artifact system (no container registry, no tagged
images) for `api-*`/`worker` today, so "rollback" means **redeploy the
previous known-good git commit** using the exact manual procedure in
`deployment.md`'s "Server processes" section — `git checkout <previous
commit>` (or revert the bad commit on `main`), `pnpm build`, then the
same one-instance-at-a-time health-check-gated restart.

1. Identify the last good commit (the one before whatever broke things —
   `git log`, or whichever commit a prior deploy was last confirmed
   healthy at).
2. If the regression involved a **forward-only migration** (rule 1's own
   append-only philosophy extends here — this codebase has no down
   migrations by design, matching rule 4's "correct with compensating
   rows, never undo"): do not attempt to run migrations backward. Roll
   the *application code* back to the previous commit while leaving the
   schema forward — a well-written migration should be additive enough
   that the previous code version still works against the new schema
   (nullable new columns, new tables nothing old reads). If a migration
   genuinely isn't backward-compatible with the previous code, write a
   new forward migration that fixes the problem instead of rolling back
   the schema — the same reasoning rule 4 already applies to financial
   data, generalized to schema changes.
3. Rebuild and redeploy that commit through the same manual,
   health-check-gated, one-instance-at-a-time procedure as a normal
   deploy.
4. If the bad deploy is isolated to one feature/module rather than the
   whole process, prefer the feature-flag kill switch (P1-23, same as
   the desktop section above) over a full redeploy — it's faster and
   doesn't require a rebuild.
5. For `worker` specifically: because jobs wait in the outbox/queue
   rather than being lost (section 5), a worker rollback is lower-risk
   than it sounds — there's no in-flight work to reconcile, just restart
   it on the previous build and let it resume draining.

### What's missing for this to be a real rollback

Same gaps `deployment.md` names: no container registry/tagged artifacts
to roll back *to* instantly (today "rollback" always means a fresh
`pnpm build` of an old commit, which takes real time), and no load
balancer to drain traffic away from an instance before swapping its code.
