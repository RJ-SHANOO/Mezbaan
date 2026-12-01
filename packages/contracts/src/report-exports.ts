import { z } from "zod";
import { pageResponseSchema } from "./pagination.js";

export const ScheduledReportTypeSchema = z.enum(["sales_daily_summary", "sales_tax_report", "sales_profit_estimate", "sales_owner_dashboard"]);
export type ScheduledReportType = z.infer<typeof ScheduledReportTypeSchema>;

export const ReportExportFormatSchema = z.enum(["csv", "excel", "pdf"]);
export type ReportExportFormat = z.infer<typeof ReportExportFormatSchema>;

export const ScheduledReportExportFrequencySchema = z.enum(["daily", "weekly", "monthly"]);
export type ScheduledReportExportFrequency = z.infer<typeof ScheduledReportExportFrequencySchema>;

export const CreateScheduledReportExportSchema = z.object({
  reportType: ScheduledReportTypeSchema,
  /** Required for every reportType except sales_owner_dashboard, which is restaurant-wide — the server, not this schema, enforces the combination (see ScheduledReportExportsService's own validation). */
  branchId: z.string().uuid().optional(),
  format: ReportExportFormatSchema,
  frequency: ScheduledReportExportFrequencySchema,
});
export type CreateScheduledReportExport = z.infer<typeof CreateScheduledReportExportSchema>;

export const UpdateScheduledReportExportSchema = z.object({
  branchId: z.string().uuid().nullable().optional(),
  format: ReportExportFormatSchema.optional(),
  frequency: ScheduledReportExportFrequencySchema.optional(),
  isActive: z.boolean().optional(),
});
export type UpdateScheduledReportExport = z.infer<typeof UpdateScheduledReportExportSchema>;

export const ScheduledReportExportSchema = z.object({
  id: z.string().uuid(),
  reportType: ScheduledReportTypeSchema,
  branchId: z.string().uuid().nullable(),
  format: ReportExportFormatSchema,
  frequency: ScheduledReportExportFrequencySchema,
  isActive: z.boolean(),
  lastRunAt: z.string().nullable(),
  nextRunAt: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ScheduledReportExport = z.infer<typeof ScheduledReportExportSchema>;

export const ReportExportRunSchema = z.object({
  id: z.string().uuid(),
  scheduledExportId: z.string().uuid(),
  periodFrom: z.string(),
  periodTo: z.string(),
  status: z.enum(["completed", "failed"]),
  fileUrl: z.string().nullable(),
  errorMessage: z.string().nullable(),
  createdAt: z.string(),
});
export type ReportExportRun = z.infer<typeof ReportExportRunSchema>;

export const ListReportExportRunsQuerySchema = z.object({
  cursor: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});
export type ListReportExportRunsQuery = z.infer<typeof ListReportExportRunsQuerySchema>;

export const ReportExportRunPageSchema = pageResponseSchema(ReportExportRunSchema);
export type ReportExportRunPage = z.infer<typeof ReportExportRunPageSchema>;
