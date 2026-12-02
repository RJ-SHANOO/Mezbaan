import { index, pgPolicy, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { branches } from "./branches.js";
import { centralPurchaseOrders } from "./central-purchase-orders.js";
import { restaurants } from "./restaurants.js";
import { tenantMatch } from "./rls.js";
import { storageLocations } from "./storage-locations.js";
import { users } from "./users.js";

/**
 * P4-13: one branch's own delivery against a central purchase order — the
 * central-purchasing counterpart to goods-received-notes.ts, same
 * append-only tier (rule 4, UPDATE/DELETE revoked in app-role.ts) and same
 * reasoning: this documents something that already physically happened.
 * Always scoped to exactly one `branchId` — even though the order itself
 * spans several branches, any single delivery only ever arrives at one of
 * them, received into one of that branch's own storage locations.
 */
export const centralGoodsReceivedNotes = pgTable(
  "central_goods_received_notes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id),
    centralPurchaseOrderId: uuid("central_purchase_order_id")
      .notNull()
      .references(() => centralPurchaseOrders.id),
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id),
    storageLocationId: uuid("storage_location_id")
      .notNull()
      .references(() => storageLocations.id),
    receivedByUserId: uuid("received_by_user_id")
      .notNull()
      .references(() => users.id),
    note: text("note"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("central_goods_received_notes_order_created_idx").on(table.centralPurchaseOrderId, table.createdAt),
    index("central_goods_received_notes_branch_created_idx").on(table.branchId, table.createdAt),
    pgPolicy("central_goods_received_notes_tenant_isolation", {
      for: "all",
      using: tenantMatch,
      withCheck: tenantMatch,
    }),
  ],
).enableRLS();
