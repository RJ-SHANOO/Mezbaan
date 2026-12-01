import { bigint, date, pgPolicy, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { branches } from "./branches.js";
import { expenseCategories } from "./expense-categories.js";
import { restaurants } from "./restaurants.js";
import { tenantMatch } from "./rls.js";
import { users } from "./users.js";

/**
 * P4-06: a branch's operational expense — a mutable workflow row, same
 * tier as `purchase_orders`/`stock_counts` (a state machine with real
 * edits along the way), never append-only (rule 4 names invoices/payments/
 * refunds/commission entries/stock ledger rows specifically; this is an
 * expense claim working its way through approval, not a settled financial
 * movement in its own right — `BranchExpensesService.update` additionally
 * only allows edits while still `"pending"`). Every expense needs approval
 * regardless of amount — unlike discounts/wastage, this task names no
 * own-authority limit tier, so there's none here either (same reasoning
 * refunds use: always-approve, no tier).
 */
export const branchExpenses = pgTable(
  "branch_expenses",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id),
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id),
    categoryId: uuid("category_id")
      .notNull()
      .references(() => expenseCategories.id),
    amountMinor: bigint("amount_minor", { mode: "bigint" }).notNull(),
    currency: text("currency").notNull(),
    description: text("description"),
    expenseDate: date("expense_date").notNull(),
    status: text("status", { enum: ["pending", "approved", "rejected"] })
      .notNull()
      .default("pending"),
    submittedByUserId: uuid("submitted_by_user_id")
      .notNull()
      .references(() => users.id),
    submittedAt: timestamp("submitted_at", { withTimezone: true }).notNull().defaultNow(),
    approvedByUserId: uuid("approved_by_user_id").references(() => users.id),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    rejectedByUserId: uuid("rejected_by_user_id").references(() => users.id),
    rejectedAt: timestamp("rejected_at", { withTimezone: true }),
    rejectionReason: text("rejection_reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  () => [
    pgPolicy("branch_expenses_tenant_isolation", {
      for: "all",
      using: tenantMatch,
      withCheck: tenantMatch,
    }),
  ],
).enableRLS();
