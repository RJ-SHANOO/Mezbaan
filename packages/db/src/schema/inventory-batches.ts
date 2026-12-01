import { bigint, date, index, numeric, pgPolicy, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { branches } from "./branches.js";
import { goodsReceivedNotes } from "./goods-received-notes.js";
import { inventoryItems } from "./inventory-items.js";
import { restaurants } from "./restaurants.js";
import { tenantMatch } from "./rls.js";
import { storageLocations } from "./storage-locations.js";
import { users } from "./users.js";

/**
 * P4-11: one row per batch/lot of an item with `tracksExpiry` set,
 * received at a specific location. Unlike stock_ledger this is a mutable
 * cache, not append-only — `remainingQuantity` is decremented in the same
 * transaction as whatever stock_ledger movement consumes from it
 * (StockLedgerService.recordMovementInTx's own `batchId` param), the same
 * "cache updated alongside its ledger, never recomputed by summing"
 * reasoning stock_levels.ts already uses. `receivedQuantity` never
 * changes after creation — it's the original delivery size, kept so a
 * caller can always see how much of a batch has actually been consumed.
 *
 * `goodsReceivedNoteId` is set when InventoryBatchesService.receiveBatch
 * was called from a real purchase receipt (the overwhelmingly common
 * case); null for a manually created batch (e.g. an initial stock load
 * with no purchase order behind it, or a production run — P3-16's own
 * production batches don't create a row here yet, a documented gap, see
 * docs/task-log.md#p4-11).
 *
 * `expiryDate` is nullable even though every row here belongs to a
 * tracksExpiry item — a caller can still record a batch with no known
 * expiry (e.g. a supplier delivery note that genuinely doesn't state
 * one); FEFO ordering treats a null expiry as "consume last," never as
 * "consume first," since there's no urgency to a date that isn't there.
 */
export const inventoryBatches = pgTable(
  "inventory_batches",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id),
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id),
    storageLocationId: uuid("storage_location_id")
      .notNull()
      .references(() => storageLocations.id),
    itemId: uuid("item_id")
      .notNull()
      .references(() => inventoryItems.id),
    batchNumber: text("batch_number"),
    expiryDate: date("expiry_date"),
    receivedQuantity: numeric("received_quantity", { mode: "number", precision: 18, scale: 6 }).notNull(),
    remainingQuantity: numeric("remaining_quantity", { mode: "number", precision: 18, scale: 6 }).notNull(),
    unitCostMinor: bigint("unit_cost_minor", { mode: "bigint" }),
    currency: text("currency"),
    goodsReceivedNoteId: uuid("goods_received_note_id").references(() => goodsReceivedNotes.id),
    receivedByUserId: uuid("received_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    // FEFO ordering (InventoryBatchesService.suggestFefoConsumption) and
    // the "what's on hand" list both filter by this pair and order by
    // expiry.
    index("inventory_batches_location_item_expiry_idx").on(table.storageLocationId, table.itemId, table.expiryDate),
    // Expiry alerts filter by branch and an expiry-date window.
    index("inventory_batches_branch_expiry_idx").on(table.branchId, table.expiryDate),
    pgPolicy("inventory_batches_tenant_isolation", {
      for: "all",
      using: tenantMatch,
      withCheck: tenantMatch,
    }),
  ],
).enableRLS();
