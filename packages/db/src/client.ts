import { sql } from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema/index.js";

export type Database = NodePgDatabase<typeof schema>;

// P4-27: `pg.Pool`'s own implicit default (10, unset) was the real cause
// behind P4-22's mass-reconnect-sync finding (http_req_duration p(95) =
// 1.89s, ~17x the normal-traffic figure) -- 30 simultaneous device-
// authenticated requests queuing hard against a pool sized for nobody in
// particular. Each app process now passes its own explicit, sized `max`
// via DbModule/AdminDbModule's own `poolMax` option (see each
// apps/*/src/app.module.ts and docs/runbooks/load-test.md's tuning
// section) instead of leaving it implicit.
//
// Deliberately NOT changed into a blanket higher default here: `pg`'s own
// implicit 10 stays the fallback for any caller that doesn't pass `max`
// explicitly -- that's every one of this package's own ~80 test files,
// each opening its own pool, often running with real vitest concurrency.
// Raising the *implicit* default would silently multiply every test
// file's own connection footprint at once, risking exhausting Postgres's
// own `max_connections` (100 by default, confirmed against the real dev
// database) under CI's parallelism rather than the single, deliberate
// per-process tuning this task actually asks for.
export interface CreatePoolOptions {
  max?: number;
}

export function createPool(connectionString: string, options?: CreatePoolOptions): Pool {
  return new Pool({ connectionString, max: options?.max });
}

export function createDb(pool: Pool): Database {
  return drizzle(pool, { schema });
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface TenantContext {
  /** null for a super-admin session not acting as any specific restaurant. */
  restaurantId: string | null;
  isSuperAdmin?: boolean;
}

/**
 * Runs `fn` inside a transaction with the tenant context set via SET LOCAL, which every
 * RLS policy in ./schema reads. SET LOCAL is scoped to the transaction (not the
 * connection), which is exactly what PgBouncer transaction-pooling mode needs (section 5).
 *
 * Always sets both variables explicitly, even when there's no tenant — a pooled
 * connection's custom GUCs revert to '' (not NULL) after an earlier transaction set them,
 * so relying on "just don't set it" would silently inherit a stale value from whatever
 * ran on this connection before. The RLS policies compare these as plain text for the
 * same reason — see ./schema/rls.ts.
 *
 * This is the only place that should ever set these session variables — getting it
 * wrong here means every tenant table's "second barrier" is gone.
 */
export async function withTenant<T>(
  db: Database,
  context: TenantContext,
  fn: (tx: Database) => Promise<T>,
): Promise<T> {
  if (context.restaurantId !== null && !UUID_PATTERN.test(context.restaurantId)) {
    throw new Error(`withTenant: restaurantId is not a valid UUID: ${context.restaurantId}`);
  }

  return db.transaction(async (tx) => {
    await tx.execute(sql.raw(`SET LOCAL app.restaurant_id = '${context.restaurantId ?? ""}'`));
    await tx.execute(sql.raw(`SET LOCAL app.is_super_admin = '${context.isSuperAdmin === true ? "true" : "false"}'`));
    return fn(tx);
  });
}
