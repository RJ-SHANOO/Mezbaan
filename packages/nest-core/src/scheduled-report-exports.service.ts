import { BadRequestException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { and, desc, eq } from "drizzle-orm";
import { schema, withTenant, type Database } from "@mezbaan/db";
import { AuditLogService } from "./audit-log.service.js";
import { decodeCursor, seekCondition, toPage, type CursorFields, type Page } from "./cursor-pagination.js";
import { DATABASE } from "./db.module.js";
import { DAILY_ONLY_REPORT_TYPES, RESTAURANT_WIDE_REPORT_TYPES, type ScheduledReportType } from "./report-export-table-mapping.js";
import type { ReportExportFormat } from "./report-export-rendering.js";

const DEFAULT_LIST_LIMIT = 20;

export type ScheduledReportExportFrequency = "daily" | "weekly" | "monthly";

export interface ScheduledReportExportRecord {
  id: string;
  createdByUserId: string;
  reportType: ScheduledReportType;
  branchId: string | null;
  format: ReportExportFormat;
  frequency: ScheduledReportExportFrequency;
  isActive: boolean;
  lastRunAt: Date | null;
  nextRunAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateScheduledReportExportParams {
  restaurantId: string;
  actorUserId: string;
  reportType: ScheduledReportType;
  branchId?: string;
  format: ReportExportFormat;
  frequency: ScheduledReportExportFrequency;
}

export interface UpdateScheduledReportExportParams {
  restaurantId: string;
  actorUserId: string;
  scheduledExportId: string;
  branchId?: string | null;
  format?: ReportExportFormat;
  frequency?: ScheduledReportExportFrequency;
  isActive?: boolean;
}

export interface ReportExportRunRecord {
  id: string;
  scheduledExportId: string;
  periodFrom: string;
  periodTo: string;
  status: "completed" | "failed";
  fileUrl: string | null;
  errorMessage: string | null;
  createdAt: Date;
}

export interface ListReportExportRunsParams {
  restaurantId: string;
  scheduledExportId: string;
  cursor?: string;
  limit?: number;
}

const SCHEDULE_NOT_FOUND = "Scheduled report export not found";
const BRANCH_ID_REQUIRED = "this report type requires a branchId";
const BRANCH_ID_NOT_ALLOWED = "this report type is restaurant-wide and does not accept a branchId";
const DAILY_FREQUENCY_ONLY = "sales_daily_summary reports exactly one calendar day — only a daily schedule makes sense for it";

function validateReportTypeCombination(reportType: ScheduledReportType, branchId: string | null | undefined, frequency: ScheduledReportExportFrequency): void {
  const isRestaurantWide = RESTAURANT_WIDE_REPORT_TYPES.has(reportType);
  if (isRestaurantWide && branchId) throw new BadRequestException(BRANCH_ID_NOT_ALLOWED);
  if (!isRestaurantWide && !branchId) throw new BadRequestException(BRANCH_ID_REQUIRED);
  if (DAILY_ONLY_REPORT_TYPES.has(reportType) && frequency !== "daily") throw new BadRequestException(DAILY_FREQUENCY_ONLY);
}

/**
 * P4-09: CRUD for a recurring report-export schedule, plus its run
 * history. There is no real delete — a schedule a restaurant no longer
 * wants is deactivated (`isActive: false`) via `update`, never removed,
 * both because `report_export_runs.scheduledExportId` is a NOT NULL FK
 * (a real delete would be rejected by the database the moment any run
 * exists anyway — the exact same reasoning P4-05's customer anonymization
 * already documents) and because the run history itself is worth keeping.
 */
@Injectable()
export class ScheduledReportExportsService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly auditLogService: AuditLogService,
  ) {}

  async create(params: CreateScheduledReportExportParams): Promise<ScheduledReportExportRecord> {
    validateReportTypeCombination(params.reportType, params.branchId, params.frequency);

    return withTenant(this.db, { restaurantId: params.restaurantId }, async (tx) => {
      // Same "first run fires right away rather than waiting a full cycle"
      // reasoning CommissionRunScheduler already documents — lets a newly
      // created schedule be picked up by the very next sweep.
      const nextRunAt = new Date();
      const rows = await tx
        .insert(schema.scheduledReportExports)
        .values({
          restaurantId: params.restaurantId,
          createdByUserId: params.actorUserId,
          reportType: params.reportType,
          branchId: params.branchId ?? null,
          format: params.format,
          frequency: params.frequency,
          nextRunAt,
        })
        .returning();
      const schedule = rows[0];
      if (!schedule) throw new Error("create: scheduled report export insert returned no row");

      await this.auditLogService.record(
        { restaurantId: params.restaurantId, actorUserId: params.actorUserId, action: "scheduled_report_export.created", targetType: "scheduled_report_export", targetId: schedule.id },
        tx,
      );
      return schedule;
    });
  }

  async list(restaurantId: string): Promise<ScheduledReportExportRecord[]> {
    return withTenant(this.db, { restaurantId }, (tx) => tx.select().from(schema.scheduledReportExports).where(eq(schema.scheduledReportExports.restaurantId, restaurantId)).orderBy(desc(schema.scheduledReportExports.createdAt)));
  }

  async get(restaurantId: string, scheduledExportId: string): Promise<ScheduledReportExportRecord> {
    return withTenant(this.db, { restaurantId }, (tx) => this.requireSchedule(tx, restaurantId, scheduledExportId));
  }

  async update(params: UpdateScheduledReportExportParams): Promise<ScheduledReportExportRecord> {
    return withTenant(this.db, { restaurantId: params.restaurantId }, async (tx) => {
      const existing = await this.requireSchedule(tx, params.restaurantId, params.scheduledExportId);
      const nextBranchId = params.branchId !== undefined ? params.branchId : existing.branchId;
      const nextFrequency = params.frequency ?? existing.frequency;
      validateReportTypeCombination(existing.reportType, nextBranchId, nextFrequency);

      const rows = await tx
        .update(schema.scheduledReportExports)
        .set({
          ...(params.branchId !== undefined && { branchId: params.branchId }),
          ...(params.format !== undefined && { format: params.format }),
          ...(params.frequency !== undefined && { frequency: params.frequency }),
          ...(params.isActive !== undefined && { isActive: params.isActive }),
          updatedAt: new Date(),
        })
        .where(eq(schema.scheduledReportExports.id, params.scheduledExportId))
        .returning();
      const schedule = rows[0];
      if (!schedule) throw new NotFoundException(SCHEDULE_NOT_FOUND);

      await this.auditLogService.record(
        { restaurantId: params.restaurantId, actorUserId: params.actorUserId, action: "scheduled_report_export.updated", targetType: "scheduled_report_export", targetId: schedule.id },
        tx,
      );
      return schedule;
    });
  }

  async listRuns(params: ListReportExportRunsParams): Promise<Page<ReportExportRunRecord>> {
    const limit = params.limit ?? DEFAULT_LIST_LIMIT;
    const after: CursorFields | undefined = params.cursor !== undefined ? decodeCursor(params.cursor) : undefined;
    return withTenant(this.db, { restaurantId: params.restaurantId }, async (tx) => {
      await this.requireSchedule(tx, params.restaurantId, params.scheduledExportId);
      const rows = await tx
        .select()
        .from(schema.reportExportRuns)
        .where(and(eq(schema.reportExportRuns.restaurantId, params.restaurantId), eq(schema.reportExportRuns.scheduledExportId, params.scheduledExportId), seekCondition(schema.reportExportRuns.createdAt, schema.reportExportRuns.id, after)))
        .orderBy(desc(schema.reportExportRuns.createdAt), desc(schema.reportExportRuns.id))
        .limit(limit + 1);
      return toPage(rows, limit, (row) => ({ createdAt: row.createdAt, id: row.id }));
    });
  }

  private async requireSchedule(tx: Database, restaurantId: string, scheduledExportId: string): Promise<ScheduledReportExportRecord> {
    const rows = await tx.select().from(schema.scheduledReportExports).where(and(eq(schema.scheduledReportExports.id, scheduledExportId), eq(schema.scheduledReportExports.restaurantId, restaurantId)));
    const schedule = rows[0];
    if (!schedule) throw new NotFoundException(SCHEDULE_NOT_FOUND);
    return schedule;
  }
}
