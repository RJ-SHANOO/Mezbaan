import { bigint, pgPolicy, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { customers } from "./customers.js";
import { invoices } from "./invoices.js";
import { restaurants } from "./restaurants.js";
import { tenantMatch } from "./rls.js";
import { users } from "./users.js";

/**
 * P4-04: a loyalty customer's points ledger — append-only (rule 4's "never
 * update or delete," same enforcement as credit_ledger_entries/stock_ledger;
 * UPDATE/DELETE revoked in app-role.ts). Unlike credit_ledger_entries
 * (magnitude + entryType, because a charge/repayment are the only two
 * directions that ever happen), `points` here is a signed delta — the same
 * convention stock_ledger already uses ("direction is a signed delta, never
 * implied by the type") — because an "adjustment" (a manual correction, or
 * goodwill points) genuinely needs to go either way, and a fourth split enum
 * value for that would be uglier than just signing the number. `entryType`
 * stays purely descriptive/audit, same role invoiceId plays on a credit
 * charge. A customer's balance is the sum of this column for their rows,
 * computed on read (LoyaltyService.computeBalance), never stored.
 */
export const loyaltyLedgerEntries = pgTable(
  "loyalty_ledger_entries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id),
    entryType: text("entry_type", { enum: ["earn", "redeem", "adjustment"] }).notNull(),
    points: bigint("points", { mode: "bigint" }).notNull(),
    invoiceId: uuid("invoice_id").references(() => invoices.id),
    note: text("note"),
    actorUserId: uuid("actor_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  () => [
    pgPolicy("loyalty_ledger_entries_tenant_isolation", {
      for: "all",
      using: tenantMatch,
      withCheck: tenantMatch,
    }),
  ],
).enableRLS();
