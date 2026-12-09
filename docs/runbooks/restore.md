# Restore runbook: point-in-time recovery

P4-21. Covers the main PostgreSQL database only (`postgres` in
`infra/docker-compose.yml`) — this is the system of record; everything
else (ClickHouse, Redpanda) is derived from it and is rebuilt by replaying
Kafka, not restored from a backup (see `docs/task-log.md#p4-18` and
`#p4-16`).

## How this works

Point-in-time recovery (PITR) needs two things together — neither is
useful alone:

1. **A base backup** — a full copy of the data directory at some past
   moment, taken with `pg_basebackup`. Restoring only a base backup gets
   you back to exactly the moment it was taken, nothing more recent.
2. **The archived WAL** since that base backup — PostgreSQL's own
   built-in `archive_mode`/`archive_command` (enabled on the `postgres`
   service itself, no extra tool) continuously copies completed WAL
   segments to a separate volume (`postgres_wal_archive`, mounted at
   `/archive`). Replaying those forward from a base backup is what lets
   recovery stop at an arbitrary point in time, not just "the backup
   moment" or "the latest".

Both the WAL archive and every base backup (`postgres_backups`, mounted
at `/backups`) live in named Docker volumes separate from `postgres_data`
itself — losing the live database's own volume doesn't take either of
them down with it.

## Taking a base backup

```sh
infra/scripts/pg-base-backup.sh
```

Runs `pg_basebackup` **inside** the live `postgres` container (via
`docker exec`), never from the host — this guarantees the client and
server are always the exact same PostgreSQL build, with no version-skew
risk between whatever happens to be installed on a given operator's
machine and the server actually being backed up. Writes to a timestamped
directory under the `postgres_backups` volume, e.g. `base-20261203T073008Z`.

There is no scheduled/automatic base backup yet — this is a manual,
on-demand script. Running it regularly (e.g. daily) and pruning backups
and WAL older than your actual retention need is an operational decision
for whoever runs this in production, not something this task automates.

## Restoring to a point in time

```sh
infra/scripts/pg-restore.sh <base_backup_name> "<recovery_target_time>" [target_name]
```

Example:

```sh
infra/scripts/pg-restore.sh base-20261203T073008Z "2026-12-03 07:33:35+00"
```

This **never touches the live `postgres` service or its real data**. It:

1. Creates a brand-new, disposable Docker volume for the restore target's
   own data directory.
2. Copies the named base backup into it (reading `postgres_backups`
   read-only).
3. Writes `recovery.signal` plus `restore_command`/`recovery_target_time`/
   `recovery_target_action = 'promote'` into the copied data directory.
4. Starts a fresh `postgres:16-alpine` container on that volume, with the
   WAL archive mounted read-only — PostgreSQL itself replays WAL forward
   from the base backup, stops at the target time, and promotes to a
   writable instance on a new timeline.

Default port `5436` (override with `RESTORE_DRILL_PORT`). Watch progress
with `docker logs -f <target_name>`; tear down afterward with
`docker rm -f <target_name> && docker volume rm <target_name>-data` (the
script prints both commands when it starts).

If recovery exits with `FATAL: recovery ended before configured recovery
target was reached`, the WAL archive doesn't yet contain anything at or
past the requested target time — `pg_switch_wal()` (or just waiting for
the next natural segment switch) and retrying is the fix; PostgreSQL
needs genuine evidence it has passed the target, not just evidence it ran
out of available WAL.

## The drill actually run for this task (2026-12-03)

Proving PITR restores to an arbitrary point, not just "the most recent
thing available", needs two real writes on either side of a chosen
target time:

1. Took a base backup (`base-20261203T073008Z`).
2. Inserted a "before" row at `07:33:29`, forced a WAL switch.
3. Ten seconds later, inserted an "after" row at `07:33:54`, forced
   another WAL switch, then generated one more harmless transaction and
   switch afterward purely to give recovery unambiguous WAL evidence past
   the target (see the troubleshooting note above — without this,
   recovery can't distinguish "reached the target" from "ran out of
   archive").
4. Ran `pg-restore.sh base-20261203T073008Z "2026-12-03 07:33:35+00"` —
   a target squarely between the two rows.
5. Confirmed on the restored instance (port `5436`): the `07:33:29` row
   was present, the `07:33:54` row was not, and the instance had fully
   promoted (`pg_is_in_recovery()` returned `false`) and accepted new
   writes.
6. Confirmed the live database (port `5433`) still had **both** rows,
   completely undisturbed by the drill.
7. Tore down the disposable container and volume; dropped the two
   scratch tables the drill created on the live database.

## Restoring the live database during a real incident (P4-25)

Everything above proves the mechanism works — it restores into a brand
new, disposable container and volume, deliberately never touching the
live `postgres` service. That's the right way to *drill* this safely,
but an actual incident (the live database is corrupted, or a bad write
needs undoing at the storage level rather than a compensating row) needs
to end with the *real* service running on the restored data, not a
side-by-side copy. This section is that procedure — written, not
re-drilled against the live service here, since doing that destructively
as part of writing a runbook would be exactly the kind of irreversible
action section "Executing actions with care" warns against taking
without a real incident actually in progress.

1. **Stop writes first.** Every `api-*`/`worker` process talks to
   `postgres` directly — stop them (same health-check-aware shutdown as
   `deployment.md`, just without waiting for a new build afterward).
   Branches fall back to offline selling automatically (rule 14) for the
   duration; this is expected, not a second incident.
2. **Preserve the damaged volume — don't delete it.** Rename it aside
   (`docker volume create postgres_data_damaged_<timestamp>` isn't a
   rename; actually use `docker run --rm -v postgres_data:/from -v
   postgres_data_damaged_<timestamp>:/to alpine cp -a /from/. /to/` to
   copy it, or simpler: stop `postgres`, then `docker volume` has no
   rename, so keep the original container/volume stopped-but-present
   under its current name and bring the restored data up as a
   *replacement* `postgres` service pointed at a *new* volume instead of
   reusing the name immediately). The goal is the same as the git-safety
   protocol's own spirit: never destroy the evidence of what went wrong
   until you're certain you don't need it for forensics.
3. **Run the restore**, same script and mechanics as the drill above,
   but target a volume name you intend to actually put into service
   rather than `<target_name>-data`'s disposable default — e.g.
   `infra/scripts/pg-restore.sh <base_backup_name> "<recovery_target_time>" postgres-restored`.
4. **Verify before cutting over**: connect to the restored instance
   directly (its own port, same as the drill), confirm the data looks
   right for the chosen target time, and specifically check whatever
   triggered the incident is actually gone/fixed in the restored copy.
   Do not skip this step under time pressure — cutting over to a restore
   that doesn't actually fix the problem just means doing this twice.
5. **Cut over**: update `infra/docker-compose.yml`'s `postgres` service
   (or whichever process actually owns the real deployment once one
   exists — see `deployment.md`'s own gap) to point at the restored
   volume instead of the damaged one, or simpler on a single-host setup
   like this one: stop the damaged `postgres` container, rename the
   restored container to take over the `postgres` service's name/ports,
   and restart.
6. **Restart app processes** one at a time, health-check gated, same as
   a normal deploy (`deployment.md`).
7. **Reconcile what happened between the restore point and now.** Any
   sale, payment, or stock movement that happened *after* the restore
   target but before the restore completed is gone from this database —
   but may still exist on an offline terminal that hasn't synced it yet
   (rule 11: "financial events merge by appending"). Once terminals
   reconnect and sync, those operations replay forward via the normal
   sync path (P1-26) rather than needing manual re-entry — this is
   exactly the scenario the operation log's idempotency (rule 9) exists
   for. Terminals that already synced those operations *before* the
   incident, and whose data is now missing from the restored database,
   are the real gap: there is no mechanism today to detect "a terminal
   thinks this synced, but the restored database doesn't have it" and
   re-request it — this is a genuine, documented limitation of restoring
   backward in time on a system where terminals keep their own
   already-synced state. In practice this means: after any real
   in-place restore, cross-check recent terminal activity logs against
   what landed in the restored database, not just trust the restore and
   move on.

## Known gaps, documented rather than silently dropped

- No scheduled base-backup job — this is a manual runbook today, not an
  automated daily job. Section 6 of `CLAUDE.md` has no agreed backup
  cadence yet; building a scheduler around a number nobody has confirmed
  would be guessing.
- No retention/pruning of old backups or archived WAL — both volumes
  grow without bound today. A real deployment needs a pruning policy
  (keep N days of WAL beyond the oldest base backup still needed, keep M
  base backups) once a real retention requirement exists.
- The in-place procedure above (P4-25) is **written, not drilled** —
  doing a real cutover against this repo's own live `postgres` service
  just to prove the runbook would itself be the kind of destructive,
  hard-to-reverse action this project's safety rules exist to avoid
  taking without an actual incident. It reuses the already-drilled
  mechanism above, so the restore step itself is proven; only the
  cutover/reconcile steps are new and unverified in practice.
- No mechanism exists to detect a terminal whose already-synced
  operations are missing from a restored (backward-in-time) database —
  see the in-place procedure's step 7. Closing this would need the
  sync protocol itself to support a terminal re-asserting operations the
  server claims never arrived, which is new design work, not a runbook.
