import { randomUUID } from "node:crypto";
import { Inject, Injectable, Logger, NotFoundException } from "@nestjs/common";
import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { and, eq, lte } from "drizzle-orm";
import { schema, withTenant, type Database } from "@mezbaan/db";
import { AuditLogService } from "./audit-log.service.js";
import { DATABASE } from "./db.module.js";
import { contentTypeFor, fileExtensionFor, renderTable, type ExportTable } from "./report-export-rendering.js";
import { dailySummaryToTable, ownerDashboardToTable, profitEstimateToTable, taxReportToTable } from "./report-export-table-mapping.js";
import { SalesReportsService } from "./sales-reports.service.js";
import { S3_CLIENT, STORAGE_OPTIONS, type StorageModuleOptions } from "./storage.module.js";
import type { ReportExportRunRecord, ScheduledReportExportFrequency, ScheduledReportExportRecord } from "./scheduled-report-exports.service.js";

const SCHEDULE_NOT_FOUND = "Scheduled report export not found";

function toBusinessDateString(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** The `[periodFrom, periodTo]` (inclusive, both business-date strings) a given frequency covers, ending the day before `asOf` — the schedule's own `nextRunAt` already tells the sweep "this is due," so the period it reports is always the one that just finished. */
function computePeriod(frequency: ScheduledReportExportFrequency, asOf: Date): { periodFrom: string; periodTo: string } {
  const periodTo = new Date(asOf);
  periodTo.setUTCDate(periodTo.getUTCDate() - 1);
  const periodFrom = new Date(periodTo);
  if (frequency === "daily") {
    // periodFrom === periodTo already.
  } else if (frequency === "weekly") {
    periodFrom.setUTCDate(periodFrom.getUTCDate() - 6);
  } else {
    periodFrom.setUTCMonth(periodFrom.getUTCMonth() - 1);
    periodFrom.setUTCDate(periodFrom.getUTCDate() + 1);
  }
  return { periodFrom: toBusinessDateString(periodFrom), periodTo: toBusinessDateString(periodTo) };
}

function computeNextRunAt(frequency: ScheduledReportExportFrequency, asOf: Date): Date {
  const next = new Date(asOf);
  if (frequency === "daily") next.setUTCDate(next.getUTCDate() + 1);
  else if (frequency === "weekly") next.setUTCDate(next.getUTCDate() + 7);
  else next.setUTCMonth(next.getUTCMonth() + 1);
  return next;
}

/**
 * P4-09: the actual work a sweep (or a manual "run now") performs for one
 * due schedule — compute the report via the exact same SalesReportsService
 * methods every on-demand report endpoint already uses (no re-derivation),
 * map its result to a table, render it to the schedule's chosen format,
 * upload it (same S3 client `ImageUploadService`/`ExpenseAttachmentsService`
 * already share, stored as-is like a receipt — this is a generated
 * document, not an image), and record exactly one `report_export_runs`
 * row either way. A failed attempt still advances `nextRunAt` — the same
 * "a background job failure must never crash or block anything else, and
 * must never retry-storm forever" reasoning rule 14 asks for everywhere
 * else in this codebase.
 */
@Injectable()
export class ReportExportRunnerService {
  private readonly logger = new Logger(ReportExportRunnerService.name);

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(S3_CLIENT) private readonly s3: S3Client,
    @Inject(STORAGE_OPTIONS) private readonly storageOptions: StorageModuleOptions,
    private readonly salesReportsService: SalesReportsService,
    private readonly auditLogService: AuditLogService,
  ) {}

  /** The BullMQ sweep's own entry point — every active restaurant, every schedule whose `nextRunAt` has arrived. */
  async runDueExports(asOf: Date = new Date()): Promise<void> {
    const restaurantIds = await this.listActiveRestaurantIds();
    for (const restaurantId of restaurantIds) {
      try {
        await this.runDueExportsForRestaurant(restaurantId, asOf);
      } catch (error) {
        this.logger.error(`scheduled report export sweep failed for restaurant ${restaurantId}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  async runDueExportsForRestaurant(restaurantId: string, asOf: Date = new Date()): Promise<void> {
    const due = await withTenant(this.db, { restaurantId }, (tx) =>
      tx
        .select()
        .from(schema.scheduledReportExports)
        .where(and(eq(schema.scheduledReportExports.restaurantId, restaurantId), eq(schema.scheduledReportExports.isActive, true), lte(schema.scheduledReportExports.nextRunAt, asOf))),
    );
    for (const schedule of due) {
      try {
        await this.runOne(restaurantId, schedule, asOf);
      } catch (error) {
        this.logger.error(`scheduled report export ${schedule.id} failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  /** `runOne` is also the manual "run now" endpoint's entry point — same computation, same recorded run, just triggered by a person instead of the sweep. `actorUserId` is only used for the audit log; the schedule's own `nextRunAt` still advances the normal amount either way, so an ad-hoc run doesn't skip or duplicate the next automatic one. */
  async runOne(restaurantId: string, schedule: ScheduledReportExportRecord, asOf: Date = new Date(), actorUserId?: string): Promise<ReportExportRunRecord> {
    const { periodFrom, periodTo } = computePeriod(schedule.frequency, asOf);
    const nextRunAt = computeNextRunAt(schedule.frequency, schedule.nextRunAt);

    let fileUrl: string | undefined;
    let errorMessage: string | undefined;
    try {
      const table = await this.computeTable(restaurantId, schedule, periodFrom, periodTo);
      const buffer = await renderTable(table, schedule.format);
      const key = `report-exports/${restaurantId}/${schedule.id}/${randomUUID()}.${fileExtensionFor(schedule.format)}`;
      await this.s3.send(new PutObjectCommand({ Bucket: this.storageOptions.bucket, Key: key, Body: buffer, ContentType: contentTypeFor(schedule.format) }));
      fileUrl = `${this.storageOptions.publicBaseUrl.replace(/\/$/, "")}/${key}`;
    } catch (error) {
      errorMessage = error instanceof Error ? error.message : String(error);
    }

    return withTenant(this.db, { restaurantId }, async (tx) => {
      const rows = await tx
        .insert(schema.reportExportRuns)
        .values({ restaurantId, scheduledExportId: schedule.id, periodFrom, periodTo, status: fileUrl ? "completed" : "failed", fileUrl: fileUrl ?? null, errorMessage: errorMessage ?? null })
        .returning();
      const run = rows[0];
      if (!run) throw new Error("runOne: report export run insert returned no row");

      await tx.update(schema.scheduledReportExports).set({ lastRunAt: asOf, nextRunAt, updatedAt: new Date() }).where(eq(schema.scheduledReportExports.id, schedule.id));

      await this.auditLogService.record(
        { restaurantId, actorUserId: actorUserId ?? schedule.createdByUserId, action: fileUrl ? "report_export.completed" : "report_export.failed", targetType: "report_export_run", targetId: run.id, metadata: { scheduledExportId: schedule.id, periodFrom, periodTo } },
        tx,
      );
      return run;
    });
  }

  async requireSchedule(restaurantId: string, scheduledExportId: string): Promise<ScheduledReportExportRecord> {
    return withTenant(this.db, { restaurantId }, async (tx) => {
      const rows = await tx.select().from(schema.scheduledReportExports).where(and(eq(schema.scheduledReportExports.id, scheduledExportId), eq(schema.scheduledReportExports.restaurantId, restaurantId)));
      const schedule = rows[0];
      if (!schedule) throw new NotFoundException(SCHEDULE_NOT_FOUND);
      return schedule;
    });
  }

  private async computeTable(restaurantId: string, schedule: ScheduledReportExportRecord, periodFrom: string, periodTo: string): Promise<ExportTable> {
    switch (schedule.reportType) {
      case "sales_daily_summary": {
        const summary = await this.salesReportsService.getDailySummary({ restaurantId, branchId: schedule.branchId!, businessDate: periodTo });
        return dailySummaryToTable(summary);
      }
      case "sales_tax_report": {
        const report = await this.salesReportsService.getTaxReport({ restaurantId, branchId: schedule.branchId!, fromBusinessDate: periodFrom, toBusinessDate: periodTo });
        return taxReportToTable(report);
      }
      case "sales_profit_estimate": {
        const estimate = await this.salesReportsService.getProfitEstimate({ restaurantId, branchId: schedule.branchId!, fromBusinessDate: periodFrom, toBusinessDate: periodTo });
        return profitEstimateToTable(estimate);
      }
      case "sales_owner_dashboard": {
        const dashboard = await this.salesReportsService.getOwnerDashboard({ restaurantId, fromBusinessDate: periodFrom, toBusinessDate: periodTo });
        return ownerDashboardToTable(dashboard);
      }
    }
  }

  private async listActiveRestaurantIds(): Promise<string[]> {
    return withTenant(this.db, { restaurantId: null, isSuperAdmin: true }, async (tx) => {
      const rows = await tx.select({ id: schema.restaurants.id }).from(schema.restaurants).where(eq(schema.restaurants.status, "active"));
      return rows.map((row) => row.id);
    });
  }
}
