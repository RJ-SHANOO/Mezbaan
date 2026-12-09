import { z } from "zod";

const MINOR_UNITS_PATTERN = /^-?\d+$/;
const MinorUnitsSchema = z.string().regex(MINOR_UNITS_PATTERN, "must be an integer string");
const BusinessDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "must be YYYY-MM-DD");

export const DailyReportQuerySchema = z.object({
  branchId: z.string().uuid(),
  businessDate: BusinessDateSchema,
});
export type DailyReportQuery = z.infer<typeof DailyReportQuerySchema>;

export const DailySalesSummarySchema = z.object({
  businessDate: BusinessDateSchema,
  currency: z.string(),
  orderCount: z.number().int(),
  subtotalMinor: MinorUnitsSchema,
  taxMinor: MinorUnitsSchema,
  serviceChargeMinor: MinorUnitsSchema,
  grossSalesMinor: MinorUnitsSchema,
});
export type DailySalesSummary = z.infer<typeof DailySalesSummarySchema>;

export const PaymentBreakdownSchema = z.object({
  businessDate: BusinessDateSchema,
  currency: z.string(),
  byMethod: z.object({
    cash: MinorUnitsSchema,
    card: MinorUnitsSchema,
    bank_transfer: MinorUnitsSchema,
    wallet: MinorUnitsSchema,
  }),
  tipsMinor: MinorUnitsSchema,
  totalMinor: MinorUnitsSchema,
});
export type PaymentBreakdown = z.infer<typeof PaymentBreakdownSchema>;

export const VoidReportEntrySchema = z.object({
  itemId: z.string().uuid(),
  orderId: z.string().uuid(),
  productId: z.string().uuid().nullable(),
  variantId: z.string().uuid().nullable(),
  quantity: z.number().int(),
  valueMinor: MinorUnitsSchema,
  reasonCode: z.string().nullable(),
  voidedByUserId: z.string().uuid(),
  voidApprovedByUserId: z.string().uuid().nullable(),
  voidedAt: z.string(),
});
export type VoidReportEntry = z.infer<typeof VoidReportEntrySchema>;

export const VoidReportSchema = z.object({
  businessDate: BusinessDateSchema,
  currency: z.string(),
  entries: z.array(VoidReportEntrySchema),
  totalValueMinor: MinorUnitsSchema,
  countByReasonCode: z.record(z.string(), z.number().int()),
});
export type VoidReport = z.infer<typeof VoidReportSchema>;

export const DiscountReportEntrySchema = z.object({
  itemId: z.string().uuid(),
  orderId: z.string().uuid(),
  discountMinor: MinorUnitsSchema,
  reasonCode: z.string().nullable(),
  approvedByUserId: z.string().uuid().nullable(),
});
export type DiscountReportEntry = z.infer<typeof DiscountReportEntrySchema>;

export const DiscountReportSchema = z.object({
  businessDate: BusinessDateSchema,
  currency: z.string(),
  entries: z.array(DiscountReportEntrySchema),
  totalDiscountMinor: MinorUnitsSchema,
  countByReasonCode: z.record(z.string(), z.number().int()),
});
export type DiscountReport = z.infer<typeof DiscountReportSchema>;

export const RefundReportEntrySchema = z.object({
  refundId: z.string().uuid(),
  invoiceId: z.string().uuid(),
  amountMinor: MinorUnitsSchema,
  reasonCode: z.string(),
  approvedByUserId: z.string().uuid(),
  createdAt: z.string(),
});
export type RefundReportEntry = z.infer<typeof RefundReportEntrySchema>;

export const RefundReportSchema = z.object({
  businessDate: BusinessDateSchema,
  currency: z.string(),
  entries: z.array(RefundReportEntrySchema),
  totalRefundedMinor: MinorUnitsSchema,
  countByReasonCode: z.record(z.string(), z.number().int()),
});
export type RefundReport = z.infer<typeof RefundReportSchema>;

/** P4-07: every per-branch breakdown report below reuses inventory-reports.ts's own BranchDateRangeQuerySchema (branchId + a `[from, to]` business-date range) — identical shape, no need for a second definition. */

/** P4-07: getSalesByBranch alone — restaurant-wide, no branchId (see SalesReportsService's own docs for why). */
export const RestaurantDateRangeQuerySchema = z.object({
  fromBusinessDate: BusinessDateSchema,
  toBusinessDate: BusinessDateSchema,
});
export type RestaurantDateRangeQuery = z.infer<typeof RestaurantDateRangeQuerySchema>;

export const HourlySalesBucketSchema = z.object({
  hour: z.number().int().min(0).max(23),
  orderCount: z.number().int(),
  grossSalesMinor: MinorUnitsSchema,
});
export type HourlySalesBucket = z.infer<typeof HourlySalesBucketSchema>;

export const HourlySalesReportSchema = z.object({
  branchId: z.string().uuid(),
  fromBusinessDate: BusinessDateSchema,
  toBusinessDate: BusinessDateSchema,
  currency: z.string(),
  buckets: z.array(HourlySalesBucketSchema),
});
export type HourlySalesReport = z.infer<typeof HourlySalesReportSchema>;

export const ProductSalesEntrySchema = z.object({
  productId: z.string().uuid().nullable(),
  variantId: z.string().uuid().nullable(),
  quantitySold: z.number().int(),
  netSalesMinor: MinorUnitsSchema,
});
export type ProductSalesEntry = z.infer<typeof ProductSalesEntrySchema>;

export const ProductSalesReportSchema = z.object({
  branchId: z.string().uuid(),
  fromBusinessDate: BusinessDateSchema,
  toBusinessDate: BusinessDateSchema,
  currency: z.string(),
  entries: z.array(ProductSalesEntrySchema),
});
export type ProductSalesReport = z.infer<typeof ProductSalesReportSchema>;

export const CategorySalesEntrySchema = z.object({
  categoryId: z.string().uuid().nullable(),
  quantitySold: z.number().int(),
  netSalesMinor: MinorUnitsSchema,
});
export type CategorySalesEntry = z.infer<typeof CategorySalesEntrySchema>;

export const CategorySalesReportSchema = z.object({
  branchId: z.string().uuid(),
  fromBusinessDate: BusinessDateSchema,
  toBusinessDate: BusinessDateSchema,
  currency: z.string(),
  entries: z.array(CategorySalesEntrySchema),
});
export type CategorySalesReport = z.infer<typeof CategorySalesReportSchema>;

export const StaffSalesEntrySchema = z.object({
  userId: z.string().uuid(),
  orderCount: z.number().int(),
  grossSalesMinor: MinorUnitsSchema,
});
export type StaffSalesEntry = z.infer<typeof StaffSalesEntrySchema>;

export const StaffSalesReportSchema = z.object({
  branchId: z.string().uuid(),
  fromBusinessDate: BusinessDateSchema,
  toBusinessDate: BusinessDateSchema,
  currency: z.string(),
  entries: z.array(StaffSalesEntrySchema),
});
export type StaffSalesReport = z.infer<typeof StaffSalesReportSchema>;

export const OrderTypeValueSchema = z.enum(["dine_in", "takeaway", "delivery"]);
export type OrderTypeValue = z.infer<typeof OrderTypeValueSchema>;

export const OrderTypeSalesEntrySchema = z.object({
  orderType: OrderTypeValueSchema,
  orderCount: z.number().int(),
  grossSalesMinor: MinorUnitsSchema,
});
export type OrderTypeSalesEntry = z.infer<typeof OrderTypeSalesEntrySchema>;

export const OrderTypeSalesReportSchema = z.object({
  branchId: z.string().uuid(),
  fromBusinessDate: BusinessDateSchema,
  toBusinessDate: BusinessDateSchema,
  currency: z.string(),
  entries: z.array(OrderTypeSalesEntrySchema),
});
export type OrderTypeSalesReport = z.infer<typeof OrderTypeSalesReportSchema>;

export const BranchSalesEntrySchema = z.object({
  branchId: z.string().uuid(),
  branchName: z.string(),
  currency: z.string(),
  orderCount: z.number().int(),
  grossSalesMinor: MinorUnitsSchema,
});
export type BranchSalesEntry = z.infer<typeof BranchSalesEntrySchema>;

export const BranchSalesReportSchema = z.object({
  fromBusinessDate: BusinessDateSchema,
  toBusinessDate: BusinessDateSchema,
  entries: z.array(BranchSalesEntrySchema),
});
export type BranchSalesReport = z.infer<typeof BranchSalesReportSchema>;

export const TaxReportRateEntrySchema = z.object({
  effectiveRateBasisPoints: z.number().int(),
  ruleNames: z.array(z.string()),
  invoiceCount: z.number().int(),
  taxableSalesMinor: MinorUnitsSchema,
  taxCollectedMinor: MinorUnitsSchema,
});
export type TaxReportRateEntry = z.infer<typeof TaxReportRateEntrySchema>;

export const TaxReportSchema = z.object({
  branchId: z.string().uuid(),
  fromBusinessDate: BusinessDateSchema,
  toBusinessDate: BusinessDateSchema,
  currency: z.string(),
  byRate: z.array(TaxReportRateEntrySchema),
  totalTaxableSalesMinor: MinorUnitsSchema,
  totalTaxCollectedMinor: MinorUnitsSchema,
});
export type TaxReport = z.infer<typeof TaxReportSchema>;

export const ProfitEstimateSchema = z.object({
  branchId: z.string().uuid(),
  fromBusinessDate: BusinessDateSchema,
  toBusinessDate: BusinessDateSchema,
  currency: z.string(),
  revenueMinor: MinorUnitsSchema,
  foodCostMinor: MinorUnitsSchema,
  wastageCostMinor: MinorUnitsSchema,
  refundsMinor: MinorUnitsSchema,
  approvedExpensesMinor: MinorUnitsSchema,
  estimatedProfitMinor: MinorUnitsSchema,
});
export type ProfitEstimate = z.infer<typeof ProfitEstimateSchema>;

export const OwnerDashboardBranchEntrySchema = z.object({
  branchId: z.string().uuid(),
  branchName: z.string(),
  currency: z.string(),
  revenueMinor: MinorUnitsSchema,
  estimatedProfitMinor: MinorUnitsSchema,
  taxCollectedMinor: MinorUnitsSchema,
});
export type OwnerDashboardBranchEntry = z.infer<typeof OwnerDashboardBranchEntrySchema>;

export const OwnerDashboardSchema = z.object({
  fromBusinessDate: BusinessDateSchema,
  toBusinessDate: BusinessDateSchema,
  branches: z.array(OwnerDashboardBranchEntrySchema),
  totalRevenueMinor: MinorUnitsSchema,
  totalEstimatedProfitMinor: MinorUnitsSchema,
  totalTaxCollectedMinor: MinorUnitsSchema,
});
export type OwnerDashboard = z.infer<typeof OwnerDashboardSchema>;

/** An order is "pending" while still open or held (not yet billed or
 * cancelled) and "completed" once closed — the same two groupings a human
 * means by "kitne pending hain, kitne complete ho gaye" on an orders
 * screen. `byStatus` keeps the raw per-status counts too so nothing is
 * hidden behind the two headline buckets. */
export const OrderStatusSummarySchema = z.object({
  branchId: z.string().uuid(),
  fromBusinessDate: BusinessDateSchema,
  toBusinessDate: BusinessDateSchema,
  totalCount: z.number().int(),
  pendingCount: z.number().int(),
  completedCount: z.number().int(),
  cancelledCount: z.number().int(),
  byStatus: z.object({
    open: z.number().int(),
    held: z.number().int(),
    closed: z.number().int(),
    cancelled: z.number().int(),
  }),
});
export type OrderStatusSummary = z.infer<typeof OrderStatusSummarySchema>;
