import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import { sql } from "drizzle-orm";
import type { Database } from "@mezbaan/db";
import { ADMIN_DATABASE } from "./admin-db.module.js";

export const PARTITION_MAINTENANCE_OPTIONS = Symbol("PARTITION_MAINTENANCE_OPTIONS");

export interface PartitionedTableConfig {
  tableName: string;
  /** Months of retention before a partition is dropped — omit entirely
   * for a table that must never lose data (stock_ledger: rule 4 forbids
   * ever deleting a stock ledger row, and dropping its partition would
   * be exactly that under a different name). Must be set explicitly,
   * never guessed at, for any table that DOES get this — see
   * audit_logs' own 7-year default, chosen by the owner. */
  retentionMonths?: number;
}

export interface PartitionMaintenanceOptions {
  tables: readonly PartitionedTableConfig[];
  autoStart?: boolean;
  /** How many months beyond the current one always exist ahead of time —
   * matches the buffer the original partitioning migration created, so
   * this job's first run on a freshly deployed worker finds nothing
   * missing. */
  monthsAhead?: number;
  intervalMs?: number;
}

const DEFAULT_MONTHS_AHEAD = 3;
const DEFAULT_INTERVAL_MS = 24 * 60 * 60 * 1000;

/** `stock_ledger_2026_11` / `audit_logs_2026_11` — validated before ever
 * being interpolated into DDL, even though every value reaching this
 * function is internally computed (a table name from config, a date this
 * service itself derived), never user input. */
function partitionName(tableName: string, year: number, month: number): string {
  const name = `${tableName}_${year}_${String(month).padStart(2, "0")}`;
  if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new Error(`refusing to use unsafe-looking partition name "${name}"`);
  return name;
}

function monthStart(base: Date, monthsFromNow: number): Date {
  return new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + monthsFromNow, 1));
}

/**
 * P4-20: keeps `stock_ledger`/`audit_logs` (section 5 — "partition
 * orders, ledger rows and audit logs by month") supplied with future
 * partitions, and drops `audit_logs`' own expired ones once a configured
 * retention window passes. `orders` is deliberately not configured here
 * at all — the migration that introduced partitioning scoped it out as
 * a real, documented gap (7 dependent tables' foreign keys and a
 * cross-partition uniqueness guarantee would all need redesigning
 * first), not an oversight.
 *
 * Runs on `ADMIN_DATABASE` (the owner role `migrate.ts` itself connects
 * as), never the app role's own `DATABASE` — creating or dropping a
 * partition is DDL, and `mezbaan_app` was only ever granted DML.
 *
 * Idempotent by construction: `CREATE TABLE IF NOT EXISTS ... PARTITION
 * OF ...` needs no separate existence check. The retention drop is the
 * one genuinely irreversible action here (rule 16 — logged loudly,
 * never silent) and only ever runs for a table whose config explicitly
 * sets `retentionMonths`.
 */
@Injectable()
export class PartitionMaintenanceService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PartitionMaintenanceService.name);
  private readonly autoStart: boolean;
  private readonly monthsAhead: number;
  private readonly intervalMs: number;
  private timer: NodeJS.Timeout | undefined;
  private stopped = false;

  constructor(
    @Inject(ADMIN_DATABASE) private readonly db: Database,
    @Inject(PARTITION_MAINTENANCE_OPTIONS) private readonly options: PartitionMaintenanceOptions,
  ) {
    this.autoStart = options.autoStart ?? false;
    this.monthsAhead = options.monthsAhead ?? DEFAULT_MONTHS_AHEAD;
    this.intervalMs = options.intervalMs ?? DEFAULT_INTERVAL_MS;
  }

  onModuleInit(): void {
    if (!this.autoStart) return;
    this.runAndScheduleNext();
  }

  onModuleDestroy(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
  }

  private runAndScheduleNext(): void {
    this.runOnce()
      .catch((error: unknown) => {
        // Rule 14: a maintenance-job failure must never crash or block
        // anything else — log with context and keep the cycle going;
        // the next run tries again.
        this.logger.error(`partition maintenance cycle failed: ${error instanceof Error ? error.message : String(error)}`);
      })
      .finally(() => {
        if (this.stopped) return;
        this.timer = setTimeout(() => this.runAndScheduleNext(), this.intervalMs);
      });
  }

  async runOnce(now: Date = new Date()): Promise<void> {
    for (const table of this.options.tables) {
      await this.ensureFuturePartitions(table.tableName, now);
      if (table.retentionMonths !== undefined) {
        await this.dropExpiredPartitions(table.tableName, table.retentionMonths, now);
      }
    }
  }

  private async ensureFuturePartitions(tableName: string, now: Date): Promise<void> {
    for (let i = 0; i <= this.monthsAhead; i++) {
      const start = monthStart(now, i);
      const end = monthStart(now, i + 1);
      const name = partitionName(tableName, start.getUTCFullYear(), start.getUTCMonth() + 1);
      // Postgres's extended query protocol rejects bind parameters inside a
      // partition bound ("FOR VALUES FROM/TO") — the bounds must be literal
      // SQL text. Safe to embed directly: both values are ISO date strings
      // this service computed itself, never external input.
      await this.db.execute(
        sql`CREATE TABLE IF NOT EXISTS ${sql.identifier(name)} PARTITION OF ${sql.identifier(tableName)} FOR VALUES FROM (${sql.raw(`'${start.toISOString()}'`)}) TO (${sql.raw(`'${end.toISOString()}'`)})`,
      );
    }
  }

  private async dropExpiredPartitions(tableName: string, retentionMonths: number, now: Date): Promise<void> {
    const cutoff = monthStart(now, -retentionMonths);
    const result = await this.db.execute<{ relname: string }>(sql`
      SELECT child.relname
      FROM pg_inherits
      JOIN pg_class parent ON pg_inherits.inhparent = parent.oid
      JOIN pg_class child ON pg_inherits.inhrelid = child.oid
      WHERE parent.relname = ${tableName}
    `);

    for (const row of result.rows) {
      const match = /^(?<prefix>.+)_(?<year>\d{4})_(?<month>\d{2})$/.exec(row.relname);
      if (!match?.groups || match.groups.prefix !== tableName) continue;
      const partitionEnd = monthStart(new Date(Date.UTC(Number(match.groups.year), Number(match.groups.month) - 1, 1)), 1);
      if (partitionEnd > cutoff) continue;

      this.logger.warn(`dropping expired partition ${row.relname} (retention: ${retentionMonths} months, partition covers up to ${partitionEnd.toISOString()})`);
      await this.db.execute(sql`DROP TABLE IF EXISTS ${sql.identifier(row.relname)}`);
    }
  }
}
