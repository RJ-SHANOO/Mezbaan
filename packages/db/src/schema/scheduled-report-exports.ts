import { boolean, pgPolicy, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { branches } from "./branches.js";
import { restaurants } from "./restaurants.js";
import { tenantMatch } from "./rls.js";
import { users } from "./users.js";

/**
 * P4-09: a recurring report export configuration — restaurant-scoped, one
 * row per schedule. `branchId` is nullable because `sales_owner_dashboard`
 * is restaurant-wide by its own nature (same reasoning SalesReportsService's
 * getOwnerDashboard already documents); every other supported reportType
 * requires one. `nextRunAt` is read and advanced by
 * ScheduledReportExportRunnerService on each BullMQ-driven sweep — not
 * derived on the fly from `frequency` each time, so a manual "run now"
 * still pushes the next scheduled run out correctly without special-casing.
 */
export const scheduledReportExports = pgTable(
  "scheduled_report_exports",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id),
    reportType: text("report_type", {
      enum: ["sales_daily_summary", "sales_tax_report", "sales_profit_estimate", "sales_owner_dashboard"],
    }).notNull(),
    branchId: uuid("branch_id").references(() => branches.id),
    format: text("format", { enum: ["csv", "excel", "pdf"] }).notNull(),
    frequency: text("frequency", { enum: ["daily", "weekly", "monthly"] }).notNull(),
    isActive: boolean("is_active").notNull().default(true),
    lastRunAt: timestamp("last_run_at", { withTimezone: true }),
    nextRunAt: timestamp("next_run_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  () => [
    pgPolicy("scheduled_report_exports_tenant_isolation", {
      for: "all",
      using: tenantMatch,
      withCheck: tenantMatch,
    }),
  ],
).enableRLS();
