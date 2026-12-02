import { sql } from "drizzle-orm";
import { bigint, check, index, pgPolicy, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { centralPurchaseOrders } from "./central-purchase-orders.js";
import { inventoryItems } from "./inventory-items.js";
import { restaurants } from "./restaurants.js";
import { tenantMatch } from "./rls.js";
import { units } from "./units.js";

/**
 * P4-13: one item on a central purchase order — what's ordered and at
 * what cost, same shape as purchase_order_items.ts. Deliberately carries
 * no `quantity` of its own: how much of this item each branch needs is
 * central_purchase_order_allocations' own job, since the whole point of
 * this table existing separately from purchase_order_items.ts is that one
 * line here can split unevenly across several branches.
 */
export const centralPurchaseOrderItems = pgTable(
  "central_purchase_order_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id),
    centralPurchaseOrderId: uuid("central_purchase_order_id")
      .notNull()
      .references(() => centralPurchaseOrders.id),
    itemId: uuid("item_id")
      .notNull()
      .references(() => inventoryItems.id),
    unitId: uuid("unit_id")
      .notNull()
      .references(() => units.id),
    unitCostMinor: bigint("unit_cost_minor", { mode: "bigint" }).notNull(),
    currency: text("currency").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("central_purchase_order_items_unit_cost_non_negative", sql`${table.unitCostMinor} >= 0`),
    index("central_purchase_order_items_order_idx").on(table.centralPurchaseOrderId),
    pgPolicy("central_purchase_order_items_tenant_isolation", {
      for: "all",
      using: tenantMatch,
      withCheck: tenantMatch,
    }),
  ],
).enableRLS();
