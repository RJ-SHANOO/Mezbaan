import { boolean, jsonb, pgPolicy, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { restaurants } from "./restaurants.js";
import { tenantMatch } from "./rls.js";

/**
 * An append-only audit log (bootstrapped by P1-13 to record manager-PIN approvals,
 * completed by P1-14: DB-level enforcement plus coverage of every sensitive action
 * built so far). "Append-only" is enforced twice, same as rule 4's financial tables:
 * AuditLogService exposes only record(), never update/delete, and app-role.ts REVOKEs
 * UPDATE/DELETE on this table from the app role at the database level.
 *
 * P3-40: `actingAsSuperAdmin` is stamped automatically by AuditLogService.record
 * itself (read from the current request's own tenant context), not something any
 * individual call site passes — that's what makes this "full" rather than
 * "logged wherever someone remembered to flag it": every entry this table has
 * ever recorded, going forward, is unambiguously marked as platform-ops acting
 * on a restaurant's data or not, with no call site able to get it wrong or
 * forget it. Defaults to false for a system/background job (no request, no
 * tenant context to read).
 *
 * P4-20: partitioned by month on `createdAt` (section 5), with a
 * 7-year retention policy `PartitionMaintenanceService` (apps/worker)
 * enforces by dropping whole partitions once they age out — safe here
 * (unlike stock_ledger/orders) only because nothing else in this schema
 * holds a foreign key into this table, so a dropped partition can never
 * orphan another row. PostgreSQL requires the partition key in every
 * unique/primary-key constraint, so the primary key is `(id, createdAt)`
 * rather than `id` alone. The `PARTITION BY RANGE` + per-month
 * partitions live in a hand-written migration, since drizzle-kit can't
 * express partitioning.
 */
export const auditLogs = pgTable(
  "audit_logs",
  {
    id: uuid("id").notNull().defaultRandom(),
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id),
    // Nullable: not every audited action is scoped to one branch (e.g. restaurant-wide
    // settings changes).
    branchId: uuid("branch_id"),
    // Nullable: a system/background job can also write an audit entry with no human actor.
    actorUserId: uuid("actor_user_id"),
    deviceId: uuid("device_id"),
    action: text("action").notNull(),
    targetType: text("target_type"),
    targetId: text("target_id"),
    metadata: jsonb("metadata"),
    actingAsSuperAdmin: boolean("acting_as_super_admin").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.id, table.createdAt] }),
    pgPolicy("audit_logs_tenant_isolation", {
      for: "all",
      using: tenantMatch,
      withCheck: tenantMatch,
    }),
  ],
).enableRLS();
