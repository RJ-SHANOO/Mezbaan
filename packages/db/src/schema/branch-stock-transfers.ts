import { sql } from "drizzle-orm";
import { check, pgPolicy, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { branches } from "./branches.js";
import { restaurants } from "./restaurants.js";
import { tenantMatch } from "./rls.js";
import { storageLocations } from "./storage-locations.js";
import { users } from "./users.js";

/**
 * P4-12: a branch-to-branch stock transfer — the cross-branch counterpart
 * to StockLedgerService.recordTransfer (same-branch, atomic, two rows in
 * one call). This is deliberately a multi-step document instead: a
 * request can sit unfulfilled for a while, dispatch and receipt happen at
 * different times (often different days) by staff at two different
 * branches, and what's actually received can differ from what was
 * dispatched (breakage/loss in transit) — none of which an atomic
 * same-call transfer can represent. Mutable, not append-only, same tier
 * as purchase_orders.ts — a living document moving through its own
 * lifecycle, not a completed financial fact.
 *
 * `status` walks forward through exactly what the task names: "requested"
 * (BranchStockTransfersService.request, no stock has moved yet) ->
 * "dispatched" (.dispatch — the source location's stock has already
 * decreased) -> "received" (.receive — the destination location's stock
 * increases by whatever actually arrived, which may be less than what was
 * dispatched; see branch-stock-transfer-items.ts for how that discrepancy
 * is captured). "cancelled" is only reachable from "requested" — once
 * stock has actually left the source branch, there's no clean way to
 * "un-dispatch" it, so cancellation is deliberately not offered past that
 * point (a documented limitation, not an oversight).
 */
export const branchStockTransfers = pgTable(
  "branch_stock_transfers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id),
    fromBranchId: uuid("from_branch_id")
      .notNull()
      .references(() => branches.id),
    toBranchId: uuid("to_branch_id")
      .notNull()
      .references(() => branches.id),
    fromStorageLocationId: uuid("from_storage_location_id")
      .notNull()
      .references(() => storageLocations.id),
    toStorageLocationId: uuid("to_storage_location_id")
      .notNull()
      .references(() => storageLocations.id),
    status: text("status", { enum: ["requested", "dispatched", "received", "cancelled"] })
      .notNull()
      .default("requested"),
    requestedByUserId: uuid("requested_by_user_id")
      .notNull()
      .references(() => users.id),
    dispatchedByUserId: uuid("dispatched_by_user_id").references(() => users.id),
    dispatchedAt: timestamp("dispatched_at", { withTimezone: true }),
    receivedByUserId: uuid("received_by_user_id").references(() => users.id),
    receivedAt: timestamp("received_at", { withTimezone: true }),
    cancelledByUserId: uuid("cancelled_by_user_id").references(() => users.id),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    note: text("note"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("branch_stock_transfers_different_branches", sql`${table.fromBranchId} != ${table.toBranchId}`),
    pgPolicy("branch_stock_transfers_tenant_isolation", {
      for: "all",
      using: tenantMatch,
      withCheck: tenantMatch,
    }),
  ],
).enableRLS();
