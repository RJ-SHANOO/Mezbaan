import { Controller, Get, Query, UnauthorizedException } from "@nestjs/common";
import {
  BranchDateRangeQuerySchema,
  DailyReportQuerySchema,
  RestaurantDateRangeQuerySchema,
  type BranchSalesReport,
  type CategorySalesReport,
  type DailySalesSummary,
  type DiscountReport,
  type HourlySalesReport,
  type OrderStatusSummary,
  type OrderTypeSalesReport,
  type OwnerDashboard,
  type PaymentBreakdown,
  type ProductSalesReport,
  type ProfitEstimate,
  type RefundReport,
  type StaffSalesReport,
  type TaxReport,
  type VoidReport,
} from "@mezbaan/contracts";
import { ReportJobName } from "./report-job-names.js";
import { getTenantContext } from "./tenant-context.js";
import { RequirePermission } from "./permission.decorator.js";
import { ReportsQueueService } from "./reports-queue.service.js";
import { parseOrBadRequest } from "./validation.js";

/** P2-40: basic pilot reports, each scoped to one branch's business day.
 * Lives in api-reports (rule: "api-reports fails → selling and stock
 * continue; reports are delayed") — a separate process from the ones that
 * actually record a sale, so a slow or broken report can never hold one
 * up. All five routes share the same reports.view permission (already
 * seeded, already granted to branch_manager/owner/super_admin).
 *
 * P3-43: each one now runs through ReportsQueueService (a BullMQ job with
 * its own bounded concurrency) rather than computing inline here — the
 * response shape and every error this already returned (400 from
 * `parseOrBadRequest` below, same as always; anything the report service
 * itself throws, round-tripped through the queue unchanged) are both
 * identical to before. The actual mapping from each service's own result
 * to this wire shape now lives in ReportJobHandlersProvider
 * (apps/api-reports), since that's what runs inside the job. */
@Controller("reports")
export class SalesReportsController {
  constructor(private readonly reportsQueueService: ReportsQueueService) {}

  @Get("daily-summary")
  @RequirePermission("reports.view")
  async getDailySummary(@Query() query: unknown): Promise<DailySalesSummary> {
    const tenant = requireTenant();
    const { branchId, businessDate } = parseOrBadRequest(DailyReportQuerySchema, query);
    return this.reportsQueueService.run(ReportJobName.SalesDailySummary, { restaurantId: tenant.restaurantId, branchId, businessDate });
  }

  @Get("payment-breakdown")
  @RequirePermission("reports.view")
  async getPaymentBreakdown(@Query() query: unknown): Promise<PaymentBreakdown> {
    const tenant = requireTenant();
    const { branchId, businessDate } = parseOrBadRequest(DailyReportQuerySchema, query);
    return this.reportsQueueService.run(ReportJobName.SalesPaymentBreakdown, { restaurantId: tenant.restaurantId, branchId, businessDate });
  }

  @Get("voids")
  @RequirePermission("reports.view")
  async getVoidReport(@Query() query: unknown): Promise<VoidReport> {
    const tenant = requireTenant();
    const { branchId, businessDate } = parseOrBadRequest(DailyReportQuerySchema, query);
    return this.reportsQueueService.run(ReportJobName.SalesVoidReport, { restaurantId: tenant.restaurantId, branchId, businessDate });
  }

  @Get("discounts")
  @RequirePermission("reports.view")
  async getDiscountReport(@Query() query: unknown): Promise<DiscountReport> {
    const tenant = requireTenant();
    const { branchId, businessDate } = parseOrBadRequest(DailyReportQuerySchema, query);
    return this.reportsQueueService.run(ReportJobName.SalesDiscountReport, { restaurantId: tenant.restaurantId, branchId, businessDate });
  }

  @Get("refunds")
  @RequirePermission("reports.view")
  async getRefundReport(@Query() query: unknown): Promise<RefundReport> {
    const tenant = requireTenant();
    const { branchId, businessDate } = parseOrBadRequest(DailyReportQuerySchema, query);
    return this.reportsQueueService.run(ReportJobName.SalesRefundReport, { restaurantId: tenant.restaurantId, branchId, businessDate });
  }

  /** P4-07: the six breakdowns below — by hour/product/category/staff/order-type (per branch) and by branch (restaurant-wide). */
  @Get("by-hour")
  @RequirePermission("reports.view")
  async getSalesByHour(@Query() query: unknown): Promise<HourlySalesReport> {
    const tenant = requireTenant();
    const { branchId, fromBusinessDate, toBusinessDate } = parseOrBadRequest(BranchDateRangeQuerySchema, query);
    return this.reportsQueueService.run(ReportJobName.SalesByHour, { restaurantId: tenant.restaurantId, branchId, fromBusinessDate, toBusinessDate });
  }

  @Get("by-product")
  @RequirePermission("reports.view")
  async getSalesByProduct(@Query() query: unknown): Promise<ProductSalesReport> {
    const tenant = requireTenant();
    const { branchId, fromBusinessDate, toBusinessDate } = parseOrBadRequest(BranchDateRangeQuerySchema, query);
    return this.reportsQueueService.run(ReportJobName.SalesByProduct, { restaurantId: tenant.restaurantId, branchId, fromBusinessDate, toBusinessDate });
  }

  @Get("by-category")
  @RequirePermission("reports.view")
  async getSalesByCategory(@Query() query: unknown): Promise<CategorySalesReport> {
    const tenant = requireTenant();
    const { branchId, fromBusinessDate, toBusinessDate } = parseOrBadRequest(BranchDateRangeQuerySchema, query);
    return this.reportsQueueService.run(ReportJobName.SalesByCategory, { restaurantId: tenant.restaurantId, branchId, fromBusinessDate, toBusinessDate });
  }

  @Get("by-staff")
  @RequirePermission("reports.view")
  async getSalesByStaff(@Query() query: unknown): Promise<StaffSalesReport> {
    const tenant = requireTenant();
    const { branchId, fromBusinessDate, toBusinessDate } = parseOrBadRequest(BranchDateRangeQuerySchema, query);
    return this.reportsQueueService.run(ReportJobName.SalesByStaff, { restaurantId: tenant.restaurantId, branchId, fromBusinessDate, toBusinessDate });
  }

  @Get("by-order-type")
  @RequirePermission("reports.view")
  async getSalesByOrderType(@Query() query: unknown): Promise<OrderTypeSalesReport> {
    const tenant = requireTenant();
    const { branchId, fromBusinessDate, toBusinessDate } = parseOrBadRequest(BranchDateRangeQuerySchema, query);
    return this.reportsQueueService.run(ReportJobName.SalesByOrderType, { restaurantId: tenant.restaurantId, branchId, fromBusinessDate, toBusinessDate });
  }

  @Get("by-branch")
  @RequirePermission("reports.view")
  async getSalesByBranch(@Query() query: unknown): Promise<BranchSalesReport> {
    const tenant = requireTenant();
    const { fromBusinessDate, toBusinessDate } = parseOrBadRequest(RestaurantDateRangeQuerySchema, query);
    return this.reportsQueueService.run(ReportJobName.SalesByBranch, { restaurantId: tenant.restaurantId, fromBusinessDate, toBusinessDate });
  }

  /** P4-08: tax report and profit estimate (per branch) and the owner dashboard (restaurant-wide). */
  @Get("tax")
  @RequirePermission("reports.view")
  async getTaxReport(@Query() query: unknown): Promise<TaxReport> {
    const tenant = requireTenant();
    const { branchId, fromBusinessDate, toBusinessDate } = parseOrBadRequest(BranchDateRangeQuerySchema, query);
    return this.reportsQueueService.run(ReportJobName.SalesTaxReport, { restaurantId: tenant.restaurantId, branchId, fromBusinessDate, toBusinessDate });
  }

  @Get("profit-estimate")
  @RequirePermission("reports.view")
  async getProfitEstimate(@Query() query: unknown): Promise<ProfitEstimate> {
    const tenant = requireTenant();
    const { branchId, fromBusinessDate, toBusinessDate } = parseOrBadRequest(BranchDateRangeQuerySchema, query);
    return this.reportsQueueService.run(ReportJobName.SalesProfitEstimate, { restaurantId: tenant.restaurantId, branchId, fromBusinessDate, toBusinessDate });
  }

  @Get("owner-dashboard")
  @RequirePermission("reports.view")
  async getOwnerDashboard(@Query() query: unknown): Promise<OwnerDashboard> {
    const tenant = requireTenant();
    const { fromBusinessDate, toBusinessDate } = parseOrBadRequest(RestaurantDateRangeQuerySchema, query);
    return this.reportsQueueService.run(ReportJobName.SalesOwnerDashboard, { restaurantId: tenant.restaurantId, fromBusinessDate, toBusinessDate });
  }

  /** The orders screen's own summary: how many orders came in, how many are
   * still pending (open/held) and how many are completed (closed), for one
   * branch over a `[from, to]` business-date range. */
  @Get("order-status-summary")
  @RequirePermission("reports.view")
  async getOrderStatusSummary(@Query() query: unknown): Promise<OrderStatusSummary> {
    const tenant = requireTenant();
    const { branchId, fromBusinessDate, toBusinessDate } = parseOrBadRequest(BranchDateRangeQuerySchema, query);
    return this.reportsQueueService.run(ReportJobName.SalesOrderStatusSummary, { restaurantId: tenant.restaurantId, branchId, fromBusinessDate, toBusinessDate });
  }
}

function requireTenant(): { restaurantId: string; userId: string } {
  const tenant = getTenantContext();
  if (!tenant.authenticated || !tenant.restaurantId || !tenant.userId) {
    throw new UnauthorizedException("Authentication required");
  }
  return { restaurantId: tenant.restaurantId, userId: tenant.userId };
}
