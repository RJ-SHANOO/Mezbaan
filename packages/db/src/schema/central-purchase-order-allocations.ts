import { sql } from "drizzle-orm";
import { check, index, numeric, pgPolicy, pgTable, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { branches } from "./branches.js";
import { centralPurchaseOrderItems } from "./central-purchase-order-items.js";
import { restaurants } from "./restaurants.js";
import { tenantMatch } from "./rls.js";

/**
 * P4-13: one branch's share of one central purchase order line — this is
 * what actually makes "central purchasing across branches" central
 * rather than just another per-branch order: a single negotiated line
 * (e.g. "flour, 90 PKR/kg") split across however many branches need it,
 * in however much each one needs.
 *
 * `receivedQuantity` is the same "this line's own data, written by a
 * later step" convention purchase_order_items.ts's own column already
 * uses — incremented by CentralGoodsReceivedNotesService as that branch's
 * own delivery actually arrives, independently of every other branch's
 * allocation on the same item. The order's own status
 * (CentralPurchaseOrdersService.recomputeStatus) is decided by comparing
 * every allocation's receivedQuantity against its quantity, the same way
 * purchase_orders.ts's status already aggregates across its own lines —
 * just one level deeper here.
 */
export const centralPurchaseOrderAllocations = pgTable(
  "central_purchase_order_allocations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id),
    centralPurchaseOrderItemId: uuid("central_purchase_order_item_id")
      .notNull()
      .references(() => centralPurchaseOrderItems.id),
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id),
    quantity: numeric("quantity", { mode: "number", precision: 18, scale: 6 }).notNull(),
    receivedQuantity: numeric("received_quantity", { mode: "number", precision: 18, scale: 6 }).notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("central_purchase_order_allocations_quantity_positive", sql`${table.quantity} > 0`),
    check("central_purchase_order_allocations_received_non_negative", sql`${table.receivedQuantity} >= 0`),
    // One branch can't appear twice against the same line — its need for this
    // item on this order is exactly one number, not several to sum by hand.
    uniqueIndex("central_purchase_order_allocations_item_branch_idx").on(table.centralPurchaseOrderItemId, table.branchId),
    index("central_purchase_order_allocations_branch_idx").on(table.branchId),
    pgPolicy("central_purchase_order_allocations_tenant_isolation", {
      for: "all",
      using: tenantMatch,
      withCheck: tenantMatch,
    }),
  ],
).enableRLS();
