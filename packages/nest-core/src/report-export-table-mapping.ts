import type { ExportTable } from "./report-export-rendering.js";
import type { DailySalesSummary, OwnerDashboard, ProfitEstimate, TaxReport } from "./sales-reports.service.js";

export type ScheduledReportType = "sales_daily_summary" | "sales_tax_report" | "sales_profit_estimate" | "sales_owner_dashboard";

/** Reports that are restaurant-wide by their own nature — same "comparing branches only makes sense across all of them" reasoning SalesReportsService.getSalesByBranch/getOwnerDashboard already document. A schedule for any other reportType requires a branchId. */
export const RESTAURANT_WIDE_REPORT_TYPES: ReadonlySet<ScheduledReportType> = new Set(["sales_owner_dashboard"]);

/** sales_daily_summary reports exactly one calendar day — a weekly/monthly schedule reporting "the single day the period happened to end on" would be a silent mismatch, so schedules of this reportType are restricted to daily frequency at creation time (ScheduledReportExportsService.create). */
export const DAILY_ONLY_REPORT_TYPES: ReadonlySet<ScheduledReportType> = new Set(["sales_daily_summary"]);

function toTable(title: string, headers: string[], rows: Array<Array<string | number>>): ExportTable {
  return { title, headers, rows };
}

export function dailySummaryToTable(summary: DailySalesSummary): ExportTable {
  return toTable("Daily Sales Summary", ["Business Date", "Currency", "Order Count", "Subtotal", "Tax", "Service Charge", "Gross Sales"], [
    [summary.businessDate, summary.currency, summary.orderCount, summary.subtotalMinor.toString(), summary.taxMinor.toString(), summary.serviceChargeMinor.toString(), summary.grossSalesMinor.toString()],
  ]);
}

export function taxReportToTable(report: TaxReport): ExportTable {
  return toTable(
    "Tax Report",
    ["Rate (bps)", "Tax Rules", "Invoice Count", "Taxable Sales", "Tax Collected"],
    report.byRate.map((entry) => [entry.effectiveRateBasisPoints, entry.ruleNames.join("; "), entry.invoiceCount, entry.taxableSalesMinor.toString(), entry.taxCollectedMinor.toString()]),
  );
}

export function profitEstimateToTable(estimate: ProfitEstimate): ExportTable {
  return toTable(
    "Profit Estimate",
    ["Currency", "Revenue", "Food Cost", "Wastage Cost", "Refunds", "Approved Expenses", "Estimated Profit"],
    [[estimate.currency, estimate.revenueMinor.toString(), estimate.foodCostMinor.toString(), estimate.wastageCostMinor.toString(), estimate.refundsMinor.toString(), estimate.approvedExpensesMinor.toString(), estimate.estimatedProfitMinor.toString()]],
  );
}

export function ownerDashboardToTable(dashboard: OwnerDashboard): ExportTable {
  return toTable(
    "Owner Dashboard",
    ["Branch", "Currency", "Revenue", "Estimated Profit", "Tax Collected"],
    dashboard.branches.map((entry) => [entry.branchName, entry.currency, entry.revenueMinor.toString(), entry.estimatedProfitMinor.toString(), entry.taxCollectedMinor.toString()]),
  );
}
