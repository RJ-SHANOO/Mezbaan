import { sql } from "drizzle-orm";
import { check, index, numeric, pgPolicy, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { branchStockTransfers } from "./branch-stock-transfers.js";
import { inventoryItems } from "./inventory-items.js";
import { restaurants } from "./restaurants.js";
import { tenantMatch } from "./rls.js";

/**
 * P4-12: one item line on a branch stock transfer. `requestedQuantity` is
 * set once, at request time; `dispatchedQuantity`/`receivedQuantity` each
 * start null and are filled in by their own step — same "this line's own
 * data, written by a later step" convention purchase_order_items.ts's
 * `receivedQuantity` already uses.
 *
 * There's no separate discrepancy table or compensating stock_ledger row
 * for a shortfall in transit: the source already decreased by exactly
 * `dispatchedQuantity` (BranchStockTransfersService.dispatch) and the
 * destination only ever increases by `receivedQuantity`
 * (.receive) — if the two differ, that gap is *already* the correct net
 * effect on total system-wide stock, with no extra "wastage" row needed
 * to explain it a second time. `discrepancyReasonCode` exists purely to
 * say *why* the two differ, required whenever they do.
 *
 * `transferGroupId` links this line's two stock_ledger rows (the
 * dispatch decrease and the receive increase) — generated once, at
 * dispatch time, and reused at receive time; null until dispatched.
 */
export const branchStockTransferItems = pgTable(
  "branch_stock_transfer_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id),
    branchStockTransferId: uuid("branch_stock_transfer_id")
      .notNull()
      .references(() => branchStockTransfers.id),
    itemId: uuid("item_id")
      .notNull()
      .references(() => inventoryItems.id),
    requestedQuantity: numeric("requested_quantity", { mode: "number", precision: 18, scale: 6 }).notNull(),
    dispatchedQuantity: numeric("dispatched_quantity", { mode: "number", precision: 18, scale: 6 }),
    receivedQuantity: numeric("received_quantity", { mode: "number", precision: 18, scale: 6 }),
    discrepancyReasonCode: text("discrepancy_reason_code"),
    transferGroupId: uuid("transfer_group_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("branch_stock_transfer_items_requested_positive", sql`${table.requestedQuantity} > 0`),
    check("branch_stock_transfer_items_dispatched_non_negative", sql`${table.dispatchedQuantity} IS NULL OR ${table.dispatchedQuantity} >= 0`),
    check("branch_stock_transfer_items_received_non_negative", sql`${table.receivedQuantity} IS NULL OR ${table.receivedQuantity} >= 0`),
    check(
      "branch_stock_transfer_items_received_not_more_than_dispatched",
      sql`${table.receivedQuantity} IS NULL OR ${table.dispatchedQuantity} IS NULL OR ${table.receivedQuantity} <= ${table.dispatchedQuantity}`,
    ),
    // P3-41 convention: every caller fetches "this transfer's lines" by
    // branchStockTransferId alone.
    index("branch_stock_transfer_items_transfer_idx").on(table.branchStockTransferId),
    pgPolicy("branch_stock_transfer_items_tenant_isolation", {
      for: "all",
      using: tenantMatch,
      withCheck: tenantMatch,
    }),
  ],
).enableRLS();
