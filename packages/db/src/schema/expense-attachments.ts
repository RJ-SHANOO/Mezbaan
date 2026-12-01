import { pgPolicy, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { branchExpenses } from "./branch-expenses.js";
import { restaurants } from "./restaurants.js";
import { tenantMatch } from "./rls.js";
import { users } from "./users.js";

/**
 * P4-06: a receipt/invoice file attached to a branch expense — stored
 * as-is (no resize/re-encode, unlike ImageUploadService's product-image
 * pipeline; a receipt is evidence, not a display asset, so its bytes must
 * never be altered) via a new ExpenseAttachmentsService sharing
 * StorageModule's S3 client. `fileUrl` is a plain reference column, same
 * convention as every other `*Url` column in this schema.
 */
export const expenseAttachments = pgTable(
  "expense_attachments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id),
    branchExpenseId: uuid("branch_expense_id")
      .notNull()
      .references(() => branchExpenses.id),
    fileUrl: text("file_url").notNull(),
    fileName: text("file_name").notNull(),
    contentType: text("content_type").notNull(),
    uploadedByUserId: uuid("uploaded_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  () => [
    pgPolicy("expense_attachments_tenant_isolation", {
      for: "all",
      using: tenantMatch,
      withCheck: tenantMatch,
    }),
  ],
).enableRLS();
