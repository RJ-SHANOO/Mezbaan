import { boolean, pgPolicy, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { restaurants } from "./restaurants.js";
import { tenantMatch } from "./rls.js";

/**
 * P4-12: the fixed set of reasons a restaurant allows for a branch stock
 * transfer's dispatched-vs-received quantity mismatch (e.g. "damaged in
 * transit," "miscounted at dispatch") — same inclusion-list convention as
 * every other reason-code table in this project (wastage/void/refund/
 * goods-rejection).
 */
export const transferDiscrepancyReasonCodes = pgTable(
  "transfer_discrepancy_reason_codes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id),
    code: text("code").notNull(),
    label: text("label").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("transfer_discrepancy_reason_codes_restaurant_code_idx").on(table.restaurantId, table.code),
    pgPolicy("transfer_discrepancy_reason_codes_tenant_isolation", {
      for: "all",
      using: tenantMatch,
      withCheck: tenantMatch,
    }),
  ],
).enableRLS();
