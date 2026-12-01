import { sql } from "drizzle-orm";
import { boolean, pgPolicy, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { restaurants } from "./restaurants.js";
import { tenantMatch } from "./rls.js";

/**
 * P4-04: the general customer-profile concept credit-customers.ts and
 * delivery-details.ts both explicitly deferred to this task — restaurant-
 * scoped (not branch), so the same customer is recognized at any branch.
 * `phone` is the natural lookup key at the till (asked for, then searched),
 * partial-unique-per-restaurant same convention as inventory_items' sku/
 * barcode — nullable because a cashier may record a name-only walk-in with
 * no phone yet. Deliberately does NOT merge with `credit_customers` (that
 * table exists only to carry a credit limit for accounts-receivable; not
 * every loyalty/history customer buys on credit, and not every credit
 * customer wants a loyalty profile) or with `delivery_details` (still a
 * per-order free-text snapshot, now optionally also linked to a real
 * customer via `delivery_details`'s own future extension if ever needed —
 * out of scope here).
 *
 * P4-05: `isAnonymized`/`anonymizedAt` back a right-to-be-forgotten request
 * that keeps financial records intact (rule 4 — `orders.customerId` and
 * `loyalty_ledger_entries.customerId` both reference this row's `id`, so a
 * real row delete is blocked by referential integrity the moment a
 * customer has any order or ledger history anyway, which is exactly why
 * "deletion" here means CustomersService.anonymize overwriting the PII
 * columns in place, never a DELETE statement).
 */
export const customers = pgTable(
  "customers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id),
    name: text("name").notNull(),
    phone: text("phone"),
    email: text("email"),
    notes: text("notes"),
    isActive: boolean("is_active").notNull().default(true),
    isAnonymized: boolean("is_anonymized").notNull().default(false),
    anonymizedAt: timestamp("anonymized_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("customers_restaurant_phone_idx")
      .on(table.restaurantId, table.phone)
      .where(sql`${table.phone} IS NOT NULL`),
    pgPolicy("customers_tenant_isolation", {
      for: "all",
      using: tenantMatch,
      withCheck: tenantMatch,
    }),
  ],
).enableRLS();
