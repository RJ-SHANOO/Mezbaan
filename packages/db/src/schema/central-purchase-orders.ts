import { pgPolicy, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { restaurants } from "./restaurants.js";
import { tenantMatch } from "./rls.js";
import { suppliers } from "./suppliers.js";
import { users } from "./users.js";

/**
 * P4-13: one order placed centrally with a supplier, covering several
 * branches' own needs at once — the restaurant-wide counterpart to
 * purchase_orders.ts, which purchase-orders.ts's own docs explicitly
 * deferred this concept to ("central purchasing across branches is its
 * own, later task (P4-13), not this one"). Deliberately has no
 * `branchId` of its own — the per-branch breakdown lives one level down,
 * on central_purchase_order_allocations, since a single line here (e.g.
 * "50kg flour") can split across several branches in different amounts.
 *
 * Same status lifecycle and mutability tier as purchase_orders.ts (a
 * living document, not an append-only financial fact) and reuses its own
 * permission tiers (`purchasing.manage`/`purchasing.po.approve`/
 * `purchasing.receive`) rather than minting new ones — this is the same
 * underlying concern, just a different document shape, not a new kind of
 * access to gate.
 */
export const centralPurchaseOrders = pgTable(
  "central_purchase_orders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id),
    supplierId: uuid("supplier_id")
      .notNull()
      .references(() => suppliers.id),
    status: text("status", { enum: ["draft", "approved", "sent", "partly_received", "closed"] })
      .notNull()
      .default("draft"),
    currency: text("currency").notNull(),
    note: text("note"),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id),
    approvedByUserId: uuid("approved_by_user_id").references(() => users.id),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  () => [
    pgPolicy("central_purchase_orders_tenant_isolation", {
      for: "all",
      using: tenantMatch,
      withCheck: tenantMatch,
    }),
  ],
).enableRLS();
