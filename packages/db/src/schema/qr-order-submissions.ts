import { pgPolicy, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { branches } from "./branches.js";
import { orders } from "./orders.js";
import { restaurants } from "./restaurants.js";
import { tenantMatch } from "./rls.js";
import { users } from "./users.js";

/**
 * P4-02: one row per `POST /qr/orders` call — a customer's cart review unit,
 * the same "approve/reject the whole batch together" shape a kitchen
 * ticket already uses (P3-02/P3-03), not per-item. `order_items.
 * qrOrderSubmissionId` (that table's own column) is what ties a
 * submission to exactly the items it added, so approving fires only
 * those and rejecting removes only those — never touching an item that
 * belonged to an earlier, already-approved submission on the same table.
 *
 * `status` starts `"pending"` unless the branch's own `branch_qr_settings.
 * requireCashierApproval` is false, in which case `QrOrderingService`
 * writes it as already `"approved"` (attributed to the branch's own
 * `qrOrderActorUserId`, since there's no real cashier in that path either) —
 * this table always exists for a QR order, whether or not a human actually
 * reviewed it, so a restaurant's QR-order history reads consistently
 * either way.
 */
export const qrOrderSubmissions = pgTable(
  "qr_order_submissions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id),
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id),
    status: text("status", { enum: ["pending", "approved", "rejected"] })
      .notNull()
      .default("pending"),
    submittedAt: timestamp("submitted_at", { withTimezone: true }).notNull().defaultNow(),
    approvedByUserId: uuid("approved_by_user_id").references(() => users.id),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    rejectedByUserId: uuid("rejected_by_user_id").references(() => users.id),
    rejectedAt: timestamp("rejected_at", { withTimezone: true }),
    rejectionReason: text("rejection_reason"),
  },
  (table) => [
    pgPolicy("qr_order_submissions_tenant_isolation", {
      for: "all",
      using: tenantMatch,
      withCheck: tenantMatch,
    }),
  ],
).enableRLS();
