import { Body, Controller, Get, Param, Patch, Post, Query, UnauthorizedException } from "@nestjs/common";
import { z } from "zod";
import {
  CreateScheduledReportExportSchema,
  ListReportExportRunsQuerySchema,
  UpdateScheduledReportExportSchema,
  type ReportExportRun,
  type ReportExportRunPage,
  type ScheduledReportExport,
} from "@mezbaan/contracts";
import { getTenantContext } from "./tenant-context.js";
import { RequirePermission } from "./permission.decorator.js";
import { ReportExportRunnerService } from "./report-export-runner.service.js";
import { ScheduledReportExportsService, type ReportExportRunRecord, type ScheduledReportExportRecord } from "./scheduled-report-exports.service.js";
import { parseOrBadRequest } from "./validation.js";

const ScheduleIdParamSchema = z.object({ id: z.string().uuid() });

function toScheduleResponse(row: ScheduledReportExportRecord): ScheduledReportExport {
  return {
    id: row.id,
    reportType: row.reportType,
    branchId: row.branchId,
    format: row.format,
    frequency: row.frequency,
    isActive: row.isActive,
    lastRunAt: row.lastRunAt?.toISOString() ?? null,
    nextRunAt: row.nextRunAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toRunResponse(row: ReportExportRunRecord): ReportExportRun {
  return {
    id: row.id,
    scheduledExportId: row.scheduledExportId,
    periodFrom: row.periodFrom,
    periodTo: row.periodTo,
    status: row.status,
    fileUrl: row.fileUrl,
    errorMessage: row.errorMessage,
    createdAt: row.createdAt.toISOString(),
  };
}

/** P4-09: CRUD over recurring report-export schedules, their run history,
 * and a "run now" action — gated by the new reports.schedule_exports
 * permission (configuring a schedule is more than viewing a report, so
 * it doesn't reuse reports.view). Lives in api-reports, same process as
 * every other report endpoint. "Run now" calls ReportExportRunnerService
 * directly rather than through a queue, unlike P3-43's on-demand reports —
 * generating one export is a bounded, one-off admin action, not a shape
 * worth protecting the database from with a concurrency-limited queue. */
@Controller("scheduled-report-exports")
export class ScheduledReportExportsController {
  constructor(
    private readonly scheduledReportExportsService: ScheduledReportExportsService,
    private readonly reportExportRunnerService: ReportExportRunnerService,
  ) {}

  @Get()
  @RequirePermission("reports.schedule_exports")
  async list(): Promise<ScheduledReportExport[]> {
    const tenant = requireTenant();
    const schedules = await this.scheduledReportExportsService.list(tenant.restaurantId);
    return schedules.map(toScheduleResponse);
  }

  @Get(":id")
  @RequirePermission("reports.schedule_exports")
  async get(@Param() params: unknown): Promise<ScheduledReportExport> {
    const tenant = requireTenant();
    const { id } = parseOrBadRequest(ScheduleIdParamSchema, params);
    const schedule = await this.scheduledReportExportsService.get(tenant.restaurantId, id);
    return toScheduleResponse(schedule);
  }

  @Post()
  @RequirePermission("reports.schedule_exports")
  async create(@Body() body: unknown): Promise<ScheduledReportExport> {
    const tenant = requireTenant();
    const request = parseOrBadRequest(CreateScheduledReportExportSchema, body);
    const schedule = await this.scheduledReportExportsService.create({ restaurantId: tenant.restaurantId, actorUserId: tenant.userId, ...request });
    return toScheduleResponse(schedule);
  }

  @Patch(":id")
  @RequirePermission("reports.schedule_exports")
  async update(@Param() params: unknown, @Body() body: unknown): Promise<ScheduledReportExport> {
    const tenant = requireTenant();
    const { id } = parseOrBadRequest(ScheduleIdParamSchema, params);
    const request = parseOrBadRequest(UpdateScheduledReportExportSchema, body);
    const schedule = await this.scheduledReportExportsService.update({ restaurantId: tenant.restaurantId, actorUserId: tenant.userId, scheduledExportId: id, ...request });
    return toScheduleResponse(schedule);
  }

  @Post(":id/run-now")
  @RequirePermission("reports.schedule_exports")
  async runNow(@Param() params: unknown): Promise<ReportExportRun> {
    const tenant = requireTenant();
    const { id } = parseOrBadRequest(ScheduleIdParamSchema, params);
    const schedule = await this.reportExportRunnerService.requireSchedule(tenant.restaurantId, id);
    const run = await this.reportExportRunnerService.runOne(tenant.restaurantId, schedule, new Date(), tenant.userId);
    return toRunResponse(run);
  }

  @Get(":id/runs")
  @RequirePermission("reports.schedule_exports")
  async listRuns(@Param() params: unknown, @Query() query: unknown): Promise<ReportExportRunPage> {
    const tenant = requireTenant();
    const { id } = parseOrBadRequest(ScheduleIdParamSchema, params);
    const request = parseOrBadRequest(ListReportExportRunsQuerySchema, query);
    const page = await this.scheduledReportExportsService.listRuns({ restaurantId: tenant.restaurantId, scheduledExportId: id, cursor: request.cursor, limit: request.limit });
    return { items: page.items.map(toRunResponse), nextCursor: page.nextCursor };
  }
}

function requireTenant(): { restaurantId: string; userId: string } {
  const tenant = getTenantContext();
  if (!tenant.authenticated || !tenant.restaurantId || !tenant.userId) {
    throw new UnauthorizedException("Authentication required");
  }
  return { restaurantId: tenant.restaurantId, userId: tenant.userId };
}
