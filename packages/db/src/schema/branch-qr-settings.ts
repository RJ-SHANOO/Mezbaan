import { boolean, pgPolicy, pgTable, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { branches } from "./branches.js";
import { restaurants } from "./restaurants.js";
import { tenantMatch } from "./rls.js";
import { users } from "./users.js";

/**
 * P4-01: a QR-placed order needs a real `openedByUserId`/`actorUserId`
 * (rule 6 — every sensitive action is attributed to a real user), but a
 * customer scanning a table's QR code has no staff identity at all. Same
 * problem P2-45's exit-gate hardening hit for an offline terminal sale,
 * solved the same way: an admin configures which staff member a branch's
 * QR orders get attributed to, rather than guessing or inventing a
 * "system" user. A branch with none set simply can't take QR orders yet —
 * QrOrderingService rejects rather than guessing.
 *
 * A separate table rather than a column on `branches` itself: `branches.ts`
 * is imported by `users.ts` (users.branchId), so a `branches` column
 * referencing `users.id` back would be a circular import — the same reason
 * `devices.defaultActorUserId` lives on `devices`, not `branches`, even
 * though a device is always branch-scoped too.
 */
export const branchQrSettings = pgTable(
  "branch_qr_settings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id),
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id),
    qrOrderActorUserId: uuid("qr_order_actor_user_id").references(() => users.id),
    // P4-02: the safer default — a brand-new QR-ordering channel starts
    // with every order going through a cashier's eyes before it reaches
    // the kitchen, same "unconfigured means the stricter path" convention
    // discount_limit_settings/wastage_limit_settings already use. A
    // restaurant opts out explicitly, rather than opting in.
    requireCashierApproval: boolean("require_cashier_approval").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("branch_qr_settings_branch_idx").on(table.branchId),
    pgPolicy("branch_qr_settings_tenant_isolation", {
      for: "all",
      using: tenantMatch,
      withCheck: tenantMatch,
    }),
  ],
).enableRLS();
