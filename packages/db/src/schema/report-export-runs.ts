import { date, pgPolicy, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { restaurants } from "./restaurants.js";
import { tenantMatch } from "./rls.js";
import { scheduledReportExports } from "./scheduled-report-exports.js";

/**
 * P4-09: one row per actual export attempt — append-only (rule 4's
 * "never update or delete" convention; UPDATE/DELETE revoked in
 * app-role.ts), same as every other historical-record table in this
 * codebase. Written exactly once, after the attempt already succeeded or
 * failed — there's no "pending" row left behind mid-generation, since
 * ScheduledReportExportRunnerService's own sweep is synchronous per export.
 */
export const reportExportRuns = pgTable(
  "report_export_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id),
    scheduledExportId: uuid("scheduled_export_id")
      .notNull()
      .references(() => scheduledReportExports.id),
    periodFrom: date("period_from").notNull(),
    periodTo: date("period_to").notNull(),
    status: text("status", { enum: ["completed", "failed"] }).notNull(),
    fileUrl: text("file_url"),
    errorMessage: text("error_message"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  () => [
    pgPolicy("report_export_runs_tenant_isolation", {
      for: "all",
      using: tenantMatch,
      withCheck: tenantMatch,
    }),
  ],
).enableRLS();
