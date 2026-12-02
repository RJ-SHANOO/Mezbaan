import { sql } from "drizzle-orm";
import { bigint, check, index, numeric, pgPolicy, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { centralGoodsReceivedNotes } from "./central-goods-received-notes.js";
import { centralPurchaseOrderAllocations } from "./central-purchase-order-allocations.js";
import { inventoryItems } from "./inventory-items.js";
import { restaurants } from "./restaurants.js";
import { tenantMatch } from "./rls.js";

/**
 * P4-13: one central purchase order allocation's share of one delivery —
 * the central-purchasing counterpart to goods-received-note-items.ts.
 * Points at a central_purchase_order_allocations row (this branch's own
 * quantity for this item), not at a central_purchase_order_items row
 * directly, since "how much was this branch owed" is the allocation's
 * own number, not the order line's restaurant-wide total.
 */
export const centralGoodsReceivedNoteItems = pgTable(
  "central_goods_received_note_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id),
    centralGoodsReceivedNoteId: uuid("central_goods_received_note_id")
      .notNull()
      .references(() => centralGoodsReceivedNotes.id),
    centralPurchaseOrderAllocationId: uuid("central_purchase_order_allocation_id")
      .notNull()
      .references(() => centralPurchaseOrderAllocations.id),
    itemId: uuid("item_id")
      .notNull()
      .references(() => inventoryItems.id),
    deliveredQuantity: numeric("delivered_quantity", { mode: "number", precision: 18, scale: 6 }).notNull(),
    rejectedQuantity: numeric("rejected_quantity", { mode: "number", precision: 18, scale: 6 }).notNull().default(0),
    rejectionReasonCode: text("rejection_reason_code"),
    invoicedUnitCostMinor: bigint("invoiced_unit_cost_minor", { mode: "bigint" }).notNull(),
    currency: text("currency").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("central_goods_received_note_items_delivered_positive", sql`${table.deliveredQuantity} > 0`),
    check("central_goods_received_note_items_rejected_non_negative", sql`${table.rejectedQuantity} >= 0`),
    check("central_goods_received_note_items_rejected_not_more_than_delivered", sql`${table.rejectedQuantity} <= ${table.deliveredQuantity}`),
    check("central_goods_received_note_items_invoiced_cost_non_negative", sql`${table.invoicedUnitCostMinor} >= 0`),
    index("central_goods_received_note_items_note_idx").on(table.centralGoodsReceivedNoteId),
    pgPolicy("central_goods_received_note_items_tenant_isolation", {
      for: "all",
      using: tenantMatch,
      withCheck: tenantMatch,
    }),
  ],
).enableRLS();
