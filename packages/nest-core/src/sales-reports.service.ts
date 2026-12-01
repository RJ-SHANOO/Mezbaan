import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import { and, eq, gte, inArray, isNotNull, isNull, lt, lte } from "drizzle-orm";
import { add, applyFixedDiscount, applyPercentageDiscount, money, multiply, scaleMoneyByQuantity, sum } from "@mezbaan/domain";
import { schema, withTenant, type Database } from "@mezbaan/db";
import { businessDateRangeToUtc, localHourOf } from "./business-date-range.js";
import { DATABASE } from "./db.module.js";
import type { PaymentMethod } from "./payment-method-settings.service.js";

export interface DailySalesSummary {
  businessDate: string;
  currency: string;
  orderCount: number;
  subtotalMinor: bigint;
  taxMinor: bigint;
  serviceChargeMinor: bigint;
  grossSalesMinor: bigint;
}

export interface PaymentBreakdown {
  businessDate: string;
  currency: string;
  byMethod: Record<PaymentMethod, bigint>;
  tipsMinor: bigint;
  totalMinor: bigint;
}

export interface VoidReportEntry {
  itemId: string;
  orderId: string;
  productId: string | null;
  variantId: string | null;
  quantity: number;
  valueMinor: bigint;
  reasonCode: string | null;
  voidedByUserId: string;
  voidApprovedByUserId: string | null;
  voidedAt: Date;
}

export interface VoidReport {
  businessDate: string;
  currency: string;
  entries: VoidReportEntry[];
  totalValueMinor: bigint;
  countByReasonCode: Record<string, number>;
}

export interface DiscountReportEntry {
  itemId: string;
  orderId: string;
  discountMinor: bigint;
  reasonCode: string | null;
  approvedByUserId: string | null;
}

export interface DiscountReport {
  businessDate: string;
  currency: string;
  entries: DiscountReportEntry[];
  totalDiscountMinor: bigint;
  countByReasonCode: Record<string, number>;
}

export interface RefundReportEntry {
  refundId: string;
  invoiceId: string;
  amountMinor: bigint;
  reasonCode: string;
  approvedByUserId: string;
  createdAt: Date;
}

export interface RefundReport {
  businessDate: string;
  currency: string;
  entries: RefundReportEntry[];
  totalRefundedMinor: bigint;
  countByReasonCode: Record<string, number>;
}

export interface HourlySalesBucket {
  /** 0-23, local to the branch's own timezone — same reasoning `businessDateRangeToUtc` already uses: a human reading "busiest hour" means their own local clock, not server UTC. */
  hour: number;
  orderCount: number;
  grossSalesMinor: bigint;
}

export interface HourlySalesReport {
  branchId: string;
  fromBusinessDate: string;
  toBusinessDate: string;
  currency: string;
  buckets: HourlySalesBucket[];
}

export interface ProductSalesEntry {
  productId: string | null;
  variantId: string | null;
  quantitySold: number;
  netSalesMinor: bigint;
}

export interface ProductSalesReport {
  branchId: string;
  fromBusinessDate: string;
  toBusinessDate: string;
  currency: string;
  entries: ProductSalesEntry[];
}

export interface CategorySalesEntry {
  /** null when an item's product/variant can't be resolved back to a category — contributes nothing to a total rather than guessing, same reasoning InventoryReportsService's own "an uncosted item contributes nothing" rule uses. */
  categoryId: string | null;
  quantitySold: number;
  netSalesMinor: bigint;
}

export interface CategorySalesReport {
  branchId: string;
  fromBusinessDate: string;
  toBusinessDate: string;
  currency: string;
  entries: CategorySalesEntry[];
}

export interface StaffSalesEntry {
  userId: string;
  orderCount: number;
  grossSalesMinor: bigint;
}

export interface StaffSalesReport {
  branchId: string;
  fromBusinessDate: string;
  toBusinessDate: string;
  currency: string;
  entries: StaffSalesEntry[];
}

export type OrderTypeValue = "dine_in" | "takeaway" | "delivery";

export interface OrderTypeSalesEntry {
  orderType: OrderTypeValue;
  orderCount: number;
  grossSalesMinor: bigint;
}

export interface OrderTypeSalesReport {
  branchId: string;
  fromBusinessDate: string;
  toBusinessDate: string;
  currency: string;
  entries: OrderTypeSalesEntry[];
}

export interface BranchSalesEntry {
  branchId: string;
  branchName: string;
  currency: string;
  orderCount: number;
  grossSalesMinor: bigint;
}

export interface BranchSalesReport {
  fromBusinessDate: string;
  toBusinessDate: string;
  entries: BranchSalesEntry[];
}

export interface TaxReportRateEntry {
  /** The invoice's own stored, already-combined rate — not a single tax rule's rate (see this file's own P4-08 docs for why a true per-rule split isn't attempted). */
  effectiveRateBasisPoints: number;
  /** The tax rule name(s) seen on an invoice at this rate, for context/labeling only — not used to split taxCollectedMinor among them. */
  ruleNames: string[];
  invoiceCount: number;
  taxableSalesMinor: bigint;
  taxCollectedMinor: bigint;
}

export interface TaxReport {
  branchId: string;
  fromBusinessDate: string;
  toBusinessDate: string;
  currency: string;
  byRate: TaxReportRateEntry[];
  totalTaxableSalesMinor: bigint;
  totalTaxCollectedMinor: bigint;
}

export interface ProfitEstimate {
  branchId: string;
  fromBusinessDate: string;
  toBusinessDate: string;
  currency: string;
  revenueMinor: bigint;
  foodCostMinor: bigint;
  wastageCostMinor: bigint;
  refundsMinor: bigint;
  approvedExpensesMinor: bigint;
  estimatedProfitMinor: bigint;
}

export interface OwnerDashboardBranchEntry {
  branchId: string;
  branchName: string;
  currency: string;
  revenueMinor: bigint;
  estimatedProfitMinor: bigint;
  taxCollectedMinor: bigint;
}

export interface OwnerDashboard {
  fromBusinessDate: string;
  toBusinessDate: string;
  branches: OwnerDashboardBranchEntry[];
  totalRevenueMinor: bigint;
  totalEstimatedProfitMinor: bigint;
  totalTaxCollectedMinor: bigint;
}

const BRANCH_NOT_FOUND = "Branch not found";
const ALL_METHODS: PaymentMethod[] = ["cash", "card", "bank_transfer", "wallet"];
const FALLBACK_CURRENCY = "PKR";

/**
 * P2-40: basic, pilot-grade daily reports — a daily sales summary, a
 * payment-method breakdown, and void/discount/refund detail reports, each
 * scoped to one branch's business day (same branch-local-timezone
 * "business day" concept P2-30 introduced, not server UTC). Lives in
 * `api-reports`, its own separately deployable process (rule: "api-reports
 * fails → selling and stock continue; reports are delayed").
 *
 * Deliberately basic, matching this section's own heading — Phase 4's
 * P4-07/08 build the real comprehensive reporting (by hour/product/
 * category/staff/branch, tax/profit dashboards); this task only needs to
 * prove the pilot branch's day balances.
 *
 * **Scope decision, documented rather than silently skipped**: the
 * discount report covers item-level discounts only. A bill-level
 * (order-level) discount's minor-unit effect can only be recovered by
 * recomputing the order's entire non-voided, already-item-discounted
 * subtotal (the same calculation `DiscountsService.applyBillDiscount`
 * does at apply time) and re-applying the stored discount config against
 * it — real money math, but meaningfully more involved than every other
 * figure in this "basic" report, which are all either already-stored
 * totals or a single self-contained per-item calculation. Left for
 * whichever later reporting task actually needs it.
 *
 * **A second documented approximation**: the discount report windows by
 * `order_items.updatedAt`, since there's no dedicated "discount applied
 * at" timestamp on that row (unlike voids, which do have their own
 * `voidedAt`) — an item updated for an unrelated reason on a different day
 * after being discounted could in principle land in the wrong day's
 * report. Acceptable for a pilot report, not for a financial reconciliation.
 *
 * P4-07: the six breakdowns this section's own heading names — by hour,
 * product, category, staff, order type and branch — over a `[from, to]`
 * business-date range (`businessDateRangeToUtc` already supports a real
 * range, not just one day; P2-40 just never needed more than one). The
 * first five take a required `branchId`, same shape as every existing
 * method here; `getSalesByBranch` is the one exception, deliberately
 * restaurant-wide (comparing branches to each other only makes sense
 * across all of them), computing each branch's own business-day range in
 * its own timezone rather than assuming they share one.
 *
 * By-hour/staff/order-type sum `invoices.totalMinor` directly — already
 * the authoritative, fully-discounted figure TaxCalculationService
 * produced at invoice-generation time, same source `getDailySummary`
 * already trusts. By-product/category can't do that (no per-item
 * apportionment of a bill-level discount exists — the same gap this file's
 * own discount-report docs already name), so they compute each item's own
 * line value net of its own item-level discount only, labeled
 * `netSalesMinor` rather than `grossSalesMinor` to be honest about the
 * difference — a bill-level discount on an order with several items still
 * won't show up split across them here.
 *
 * P4-08: the tax report, profit estimate and owner dashboard this
 * section's own heading names. **A real limit, documented rather than
 * faked**: `invoices.appliedTaxRules` stores each stacked tax rule's name
 * and rate, but never its own dollar contribution — only the invoice's
 * one combined `taxMinor` is ever persisted. Reconstructing a true
 * per-rule split would mean re-deriving `packages/domain`'s stacking
 * calculation from scratch outside the one place (TaxCalculationService)
 * that's supposed to own it, for a number this report would then be
 * trusting itself to have gotten right a second time. `getTaxReport`
 * instead groups by each invoice's own already-stored, already-combined
 * `taxRateBasisPoints` — genuinely useful (a rate change over the period
 * shows up as two groups) without pretending to split tax between rules
 * that were never individually priced.
 *
 * `getProfitEstimate` is named "estimate" on purpose: revenue
 * (`invoices.totalMinor`) minus theoretical food cost
 * (`order_item_food_costs.costMinor`, P3-19's own snapshot) minus
 * ledger-valued wastage (`stock_ledger`'s "wastage" rows, same
 * `scaleMoneyByQuantity` convention `InventoryReportsService.getWastageReport`
 * already uses) minus refunds minus approved branch expenses (P4-06).
 * Commission/platform fees, rent, payroll and anything else never
 * recorded as a `branch_expenses` row are all out of scope — this is a
 * top-line operating estimate from what this system already tracks, not
 * a P&L statement.
 *
 * `getOwnerDashboard` is restaurant-wide by construction (same reasoning
 * as `getSalesByBranch`) — it calls `getProfitEstimate`/`getTaxReport`
 * once per branch and sums the restaurant-wide totals itself, rather than
 * re-deriving either calculation a third time.
 */
@Injectable()
export class SalesReportsService {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async getDailySummary(params: { restaurantId: string; branchId: string; businessDate: string }): Promise<DailySalesSummary> {
    return withTenant(this.db, { restaurantId: params.restaurantId }, async (tx) => {
      const { start, end } = await this.businessDayRange(tx, params.branchId, params.businessDate);

      const rows = await tx
        .select()
        .from(schema.invoices)
        .where(and(eq(schema.invoices.branchId, params.branchId), gte(schema.invoices.createdAt, start), lt(schema.invoices.createdAt, end)));

      const currency = rows[0]?.currency ?? FALLBACK_CURRENCY;
      const totals = rows.reduce(
        (acc, row) => ({
          subtotalMinor: acc.subtotalMinor + row.subtotalMinor,
          taxMinor: acc.taxMinor + row.taxMinor,
          serviceChargeMinor: acc.serviceChargeMinor + row.serviceChargeMinor,
          grossSalesMinor: acc.grossSalesMinor + row.totalMinor,
        }),
        { subtotalMinor: 0n, taxMinor: 0n, serviceChargeMinor: 0n, grossSalesMinor: 0n },
      );

      return { businessDate: params.businessDate, currency, orderCount: rows.length, ...totals };
    });
  }

  async getPaymentBreakdown(params: { restaurantId: string; branchId: string; businessDate: string }): Promise<PaymentBreakdown> {
    return withTenant(this.db, { restaurantId: params.restaurantId }, async (tx) => {
      const { start, end } = await this.businessDayRange(tx, params.branchId, params.businessDate);

      const rows = await tx
        .select()
        .from(schema.payments)
        .where(and(eq(schema.payments.branchId, params.branchId), gte(schema.payments.createdAt, start), lt(schema.payments.createdAt, end)));

      const currency = rows[0]?.currency ?? FALLBACK_CURRENCY;
      const byMethod = Object.fromEntries(ALL_METHODS.map((method) => [method, 0n])) as Record<PaymentMethod, bigint>;
      let tipsMinor = 0n;
      let totalMinor = 0n;
      for (const row of rows) {
        byMethod[row.method] += row.amountMinor;
        tipsMinor += row.tipMinor;
        totalMinor += row.amountMinor;
      }

      return { businessDate: params.businessDate, currency, byMethod, tipsMinor, totalMinor };
    });
  }

  async getVoidReport(params: { restaurantId: string; branchId: string; businessDate: string }): Promise<VoidReport> {
    return withTenant(this.db, { restaurantId: params.restaurantId }, async (tx) => {
      const { start, end } = await this.businessDayRange(tx, params.branchId, params.businessDate);

      const orderIdsInBranch = await this.orderIdsForBranch(tx, params.branchId);
      if (orderIdsInBranch.length === 0) return { businessDate: params.businessDate, currency: FALLBACK_CURRENCY, entries: [], totalValueMinor: 0n, countByReasonCode: {} };

      const itemRows = await tx
        .select()
        .from(schema.orderItems)
        .where(and(inArray(schema.orderItems.orderId, orderIdsInBranch), isNotNull(schema.orderItems.voidedAt), gte(schema.orderItems.voidedAt, start), lt(schema.orderItems.voidedAt, end)));

      const currency = itemRows[0]?.currency ?? FALLBACK_CURRENCY;
      const modifierRows = itemRows.length > 0 ? await tx.select().from(schema.orderItemModifiers).where(inArray(schema.orderItemModifiers.orderItemId, itemRows.map((i) => i.id))) : [];

      const entries: VoidReportEntry[] = itemRows.map((item) => {
        const base = multiply(money(item.unitPriceMinor, item.currency), item.quantity);
        const itemModifiers = modifierRows.filter((m) => m.orderItemId === item.id);
        const modifiersTotal = itemModifiers.length > 0 ? sum(itemModifiers.map((m) => multiply(money(m.unitPriceMinor, m.currency), m.quantity))) : money(0n, item.currency);
        const value = add(base, modifiersTotal);
        return {
          itemId: item.id,
          orderId: item.orderId,
          productId: item.productId,
          variantId: item.variantId,
          quantity: item.quantity,
          valueMinor: value.amountMinor,
          reasonCode: item.voidReasonCode,
          voidedByUserId: item.voidedByUserId!,
          voidApprovedByUserId: item.voidApprovedByUserId,
          voidedAt: item.voidedAt!,
        };
      });

      const countByReasonCode: Record<string, number> = {};
      let totalValueMinor = 0n;
      for (const entry of entries) {
        totalValueMinor += entry.valueMinor;
        const key = entry.reasonCode ?? "unspecified";
        countByReasonCode[key] = (countByReasonCode[key] ?? 0) + 1;
      }

      return { businessDate: params.businessDate, currency, entries, totalValueMinor, countByReasonCode };
    });
  }

  async getDiscountReport(params: { restaurantId: string; branchId: string; businessDate: string }): Promise<DiscountReport> {
    return withTenant(this.db, { restaurantId: params.restaurantId }, async (tx) => {
      const { start, end } = await this.businessDayRange(tx, params.branchId, params.businessDate);

      const orderIdsInBranch = await this.orderIdsForBranch(tx, params.branchId);
      if (orderIdsInBranch.length === 0) return { businessDate: params.businessDate, currency: FALLBACK_CURRENCY, entries: [], totalDiscountMinor: 0n, countByReasonCode: {} };

      const itemRows = await tx
        .select()
        .from(schema.orderItems)
        .where(
          and(
            inArray(schema.orderItems.orderId, orderIdsInBranch),
            isNull(schema.orderItems.voidedAt),
            gte(schema.orderItems.updatedAt, start),
            lt(schema.orderItems.updatedAt, end),
          ),
        );
      const discountedItems = itemRows.filter((item) => item.discountPercentBasisPoints !== null || item.discountAmountMinor !== null);

      const currency = discountedItems[0]?.currency ?? FALLBACK_CURRENCY;
      const modifierRows =
        discountedItems.length > 0 ? await tx.select().from(schema.orderItemModifiers).where(inArray(schema.orderItemModifiers.orderItemId, discountedItems.map((i) => i.id))) : [];

      const entries: DiscountReportEntry[] = discountedItems.map((item) => {
        const base = multiply(money(item.unitPriceMinor, item.currency), item.quantity);
        const itemModifiers = modifierRows.filter((m) => m.orderItemId === item.id);
        const modifiersTotal = itemModifiers.length > 0 ? sum(itemModifiers.map((m) => multiply(money(m.unitPriceMinor, m.currency), m.quantity))) : money(0n, item.currency);
        const lineTotal = add(base, modifiersTotal);

        const discountMinor =
          item.discountPercentBasisPoints !== null
            ? applyPercentageDiscount(lineTotal, item.discountPercentBasisPoints).discount.amountMinor
            : applyFixedDiscount(lineTotal, money(item.discountAmountMinor!, lineTotal.currency)).discount.amountMinor;

        return { itemId: item.id, orderId: item.orderId, discountMinor, reasonCode: item.discountReasonCode, approvedByUserId: item.discountApprovedByUserId };
      });

      const countByReasonCode: Record<string, number> = {};
      let totalDiscountMinor = 0n;
      for (const entry of entries) {
        totalDiscountMinor += entry.discountMinor;
        const key = entry.reasonCode ?? "unspecified";
        countByReasonCode[key] = (countByReasonCode[key] ?? 0) + 1;
      }

      return { businessDate: params.businessDate, currency, entries, totalDiscountMinor, countByReasonCode };
    });
  }

  async getRefundReport(params: { restaurantId: string; branchId: string; businessDate: string }): Promise<RefundReport> {
    return withTenant(this.db, { restaurantId: params.restaurantId }, async (tx) => {
      const { start, end } = await this.businessDayRange(tx, params.branchId, params.businessDate);

      const rows = await tx
        .select()
        .from(schema.refunds)
        .where(and(eq(schema.refunds.branchId, params.branchId), gte(schema.refunds.createdAt, start), lt(schema.refunds.createdAt, end)));

      const currency = rows[0]?.currency ?? FALLBACK_CURRENCY;
      const entries: RefundReportEntry[] = rows.map((row) => ({
        refundId: row.id,
        invoiceId: row.invoiceId,
        amountMinor: row.amountMinor,
        reasonCode: row.reasonCode,
        approvedByUserId: row.approvedByUserId,
        createdAt: row.createdAt,
      }));

      const countByReasonCode: Record<string, number> = {};
      let totalRefundedMinor = 0n;
      for (const entry of entries) {
        totalRefundedMinor += entry.amountMinor;
        countByReasonCode[entry.reasonCode] = (countByReasonCode[entry.reasonCode] ?? 0) + 1;
      }

      return { businessDate: params.businessDate, currency, entries, totalRefundedMinor, countByReasonCode };
    });
  }

  async getSalesByHour(params: { restaurantId: string; branchId: string; fromBusinessDate: string; toBusinessDate: string }): Promise<HourlySalesReport> {
    return withTenant(this.db, { restaurantId: params.restaurantId }, async (tx) => {
      const branch = await this.requireBranch(tx, params.branchId);
      const { start, end } = businessDateRangeToUtc(params.fromBusinessDate, params.toBusinessDate, branch.timezone);

      const rows = await tx
        .select({ createdAt: schema.invoices.createdAt, totalMinor: schema.invoices.totalMinor, currency: schema.invoices.currency })
        .from(schema.invoices)
        .where(and(eq(schema.invoices.branchId, params.branchId), gte(schema.invoices.createdAt, start), lt(schema.invoices.createdAt, end)));

      const currency = rows[0]?.currency ?? FALLBACK_CURRENCY;
      const byHour = new Map<number, { orderCount: number; grossSalesMinor: bigint }>();
      for (const row of rows) {
        const hour = localHourOf(row.createdAt, branch.timezone);
        const bucket = byHour.get(hour) ?? { orderCount: 0, grossSalesMinor: 0n };
        bucket.orderCount += 1;
        bucket.grossSalesMinor += row.totalMinor;
        byHour.set(hour, bucket);
      }
      const buckets: HourlySalesBucket[] = Array.from({ length: 24 }, (_, hour) => ({ hour, ...(byHour.get(hour) ?? { orderCount: 0, grossSalesMinor: 0n }) }));

      return { branchId: params.branchId, fromBusinessDate: params.fromBusinessDate, toBusinessDate: params.toBusinessDate, currency, buckets };
    });
  }

  async getSalesByProduct(params: { restaurantId: string; branchId: string; fromBusinessDate: string; toBusinessDate: string }): Promise<ProductSalesReport> {
    return withTenant(this.db, { restaurantId: params.restaurantId }, async (tx) => {
      const branch = await this.requireBranch(tx, params.branchId);
      const { start, end } = businessDateRangeToUtc(params.fromBusinessDate, params.toBusinessDate, branch.timezone);
      const { itemRows, currency } = await this.billedItemsInRange(tx, params.branchId, start, end);

      const byKey = new Map<string, ProductSalesEntry>();
      for (const item of itemRows) {
        const key = `${item.productId ?? ""}:${item.variantId ?? ""}`;
        const entry = byKey.get(key) ?? { productId: item.productId, variantId: item.variantId, quantitySold: 0, netSalesMinor: 0n };
        entry.quantitySold += item.quantity;
        entry.netSalesMinor += item.netLineMinor;
        byKey.set(key, entry);
      }

      return { branchId: params.branchId, fromBusinessDate: params.fromBusinessDate, toBusinessDate: params.toBusinessDate, currency, entries: Array.from(byKey.values()) };
    });
  }

  async getSalesByCategory(params: { restaurantId: string; branchId: string; fromBusinessDate: string; toBusinessDate: string }): Promise<CategorySalesReport> {
    return withTenant(this.db, { restaurantId: params.restaurantId }, async (tx) => {
      const branch = await this.requireBranch(tx, params.branchId);
      const { start, end } = businessDateRangeToUtc(params.fromBusinessDate, params.toBusinessDate, branch.timezone);
      const { itemRows, currency } = await this.billedItemsInRange(tx, params.branchId, start, end);

      const variantIds = itemRows.filter((i) => i.variantId !== null).map((i) => i.variantId!);
      const variantRows = variantIds.length > 0 ? await tx.select({ id: schema.productVariants.id, productId: schema.productVariants.productId }).from(schema.productVariants).where(inArray(schema.productVariants.id, variantIds)) : [];
      const productIdByVariantId = new Map(variantRows.map((v) => [v.id, v.productId]));

      const productIds = new Set<string>();
      for (const item of itemRows) {
        if (item.productId) productIds.add(item.productId);
        else if (item.variantId) {
          const pid = productIdByVariantId.get(item.variantId);
          if (pid) productIds.add(pid);
        }
      }
      const productRows = productIds.size > 0 ? await tx.select({ id: schema.products.id, categoryId: schema.products.categoryId }).from(schema.products).where(inArray(schema.products.id, Array.from(productIds))) : [];
      const categoryIdByProductId = new Map(productRows.map((p) => [p.id, p.categoryId]));

      const byCategory = new Map<string, { categoryId: string | null; quantitySold: number; netSalesMinor: bigint }>();
      for (const item of itemRows) {
        const resolvedProductId = item.productId ?? (item.variantId ? productIdByVariantId.get(item.variantId) : undefined) ?? null;
        const categoryId = resolvedProductId ? (categoryIdByProductId.get(resolvedProductId) ?? null) : null;
        const key = categoryId ?? "unresolved";
        const entry = byCategory.get(key) ?? { categoryId, quantitySold: 0, netSalesMinor: 0n };
        entry.quantitySold += item.quantity;
        entry.netSalesMinor += item.netLineMinor;
        byCategory.set(key, entry);
      }

      return { branchId: params.branchId, fromBusinessDate: params.fromBusinessDate, toBusinessDate: params.toBusinessDate, currency, entries: Array.from(byCategory.values()) };
    });
  }

  async getSalesByStaff(params: { restaurantId: string; branchId: string; fromBusinessDate: string; toBusinessDate: string }): Promise<StaffSalesReport> {
    return withTenant(this.db, { restaurantId: params.restaurantId }, async (tx) => {
      const branch = await this.requireBranch(tx, params.branchId);
      const { start, end } = businessDateRangeToUtc(params.fromBusinessDate, params.toBusinessDate, branch.timezone);

      const rows = await tx
        .select({ actorUserId: schema.invoices.actorUserId, totalMinor: schema.invoices.totalMinor, currency: schema.invoices.currency })
        .from(schema.invoices)
        .where(and(eq(schema.invoices.branchId, params.branchId), gte(schema.invoices.createdAt, start), lt(schema.invoices.createdAt, end)));

      const currency = rows[0]?.currency ?? FALLBACK_CURRENCY;
      const byStaff = new Map<string, StaffSalesEntry>();
      for (const row of rows) {
        const entry = byStaff.get(row.actorUserId) ?? { userId: row.actorUserId, orderCount: 0, grossSalesMinor: 0n };
        entry.orderCount += 1;
        entry.grossSalesMinor += row.totalMinor;
        byStaff.set(row.actorUserId, entry);
      }

      return { branchId: params.branchId, fromBusinessDate: params.fromBusinessDate, toBusinessDate: params.toBusinessDate, currency, entries: Array.from(byStaff.values()) };
    });
  }

  async getSalesByOrderType(params: { restaurantId: string; branchId: string; fromBusinessDate: string; toBusinessDate: string }): Promise<OrderTypeSalesReport> {
    return withTenant(this.db, { restaurantId: params.restaurantId }, async (tx) => {
      const branch = await this.requireBranch(tx, params.branchId);
      const { start, end } = businessDateRangeToUtc(params.fromBusinessDate, params.toBusinessDate, branch.timezone);

      const rows = await tx
        .select({ orderType: schema.orders.orderType, totalMinor: schema.invoices.totalMinor, currency: schema.invoices.currency })
        .from(schema.invoices)
        .innerJoin(schema.orders, eq(schema.invoices.orderId, schema.orders.id))
        .where(and(eq(schema.invoices.branchId, params.branchId), gte(schema.invoices.createdAt, start), lt(schema.invoices.createdAt, end)));

      const currency = rows[0]?.currency ?? FALLBACK_CURRENCY;
      const byType = new Map<OrderTypeValue, OrderTypeSalesEntry>();
      for (const row of rows) {
        const entry = byType.get(row.orderType) ?? { orderType: row.orderType, orderCount: 0, grossSalesMinor: 0n };
        entry.orderCount += 1;
        entry.grossSalesMinor += row.totalMinor;
        byType.set(row.orderType, entry);
      }

      return { branchId: params.branchId, fromBusinessDate: params.fromBusinessDate, toBusinessDate: params.toBusinessDate, currency, entries: Array.from(byType.values()) };
    });
  }

  /** Restaurant-wide, unlike every other report in this file — see this file's own docs for why. */
  async getSalesByBranch(params: { restaurantId: string; fromBusinessDate: string; toBusinessDate: string }): Promise<BranchSalesReport> {
    return withTenant(this.db, { restaurantId: params.restaurantId }, async (tx) => {
      const branches = await tx.select({ id: schema.branches.id, name: schema.branches.name, timezone: schema.branches.timezone }).from(schema.branches).where(eq(schema.branches.restaurantId, params.restaurantId));

      const entries: BranchSalesEntry[] = [];
      for (const branch of branches) {
        const { start, end } = businessDateRangeToUtc(params.fromBusinessDate, params.toBusinessDate, branch.timezone);
        const rows = await tx
          .select({ totalMinor: schema.invoices.totalMinor, currency: schema.invoices.currency })
          .from(schema.invoices)
          .where(and(eq(schema.invoices.branchId, branch.id), gte(schema.invoices.createdAt, start), lt(schema.invoices.createdAt, end)));
        const currency = rows[0]?.currency ?? FALLBACK_CURRENCY;
        const grossSalesMinor = rows.reduce((total, row) => total + row.totalMinor, 0n);
        entries.push({ branchId: branch.id, branchName: branch.name, currency, orderCount: rows.length, grossSalesMinor });
      }

      return { fromBusinessDate: params.fromBusinessDate, toBusinessDate: params.toBusinessDate, entries };
    });
  }

  async getTaxReport(params: { restaurantId: string; branchId: string; fromBusinessDate: string; toBusinessDate: string }): Promise<TaxReport> {
    return withTenant(this.db, { restaurantId: params.restaurantId }, async (tx) => {
      const branch = await this.requireBranch(tx, params.branchId);
      const { start, end } = businessDateRangeToUtc(params.fromBusinessDate, params.toBusinessDate, branch.timezone);

      const rows = await tx
        .select({ subtotalMinor: schema.invoices.subtotalMinor, taxMinor: schema.invoices.taxMinor, taxRateBasisPoints: schema.invoices.taxRateBasisPoints, appliedTaxRules: schema.invoices.appliedTaxRules, currency: schema.invoices.currency })
        .from(schema.invoices)
        .where(and(eq(schema.invoices.branchId, params.branchId), gte(schema.invoices.createdAt, start), lt(schema.invoices.createdAt, end)));

      const currency = rows[0]?.currency ?? FALLBACK_CURRENCY;
      const byRate = new Map<number, TaxReportRateEntry>();
      for (const row of rows) {
        const entry = byRate.get(row.taxRateBasisPoints) ?? { effectiveRateBasisPoints: row.taxRateBasisPoints, ruleNames: [], invoiceCount: 0, taxableSalesMinor: 0n, taxCollectedMinor: 0n };
        const ruleNames = (row.appliedTaxRules as Array<{ name: string }>).map((rule) => rule.name);
        for (const name of ruleNames) if (!entry.ruleNames.includes(name)) entry.ruleNames.push(name);
        entry.invoiceCount += 1;
        entry.taxableSalesMinor += row.subtotalMinor;
        entry.taxCollectedMinor += row.taxMinor;
        byRate.set(row.taxRateBasisPoints, entry);
      }

      const byRateList = Array.from(byRate.values());
      const totalTaxableSalesMinor = byRateList.reduce((total, entry) => total + entry.taxableSalesMinor, 0n);
      const totalTaxCollectedMinor = byRateList.reduce((total, entry) => total + entry.taxCollectedMinor, 0n);

      return { branchId: params.branchId, fromBusinessDate: params.fromBusinessDate, toBusinessDate: params.toBusinessDate, currency, byRate: byRateList, totalTaxableSalesMinor, totalTaxCollectedMinor };
    });
  }

  async getProfitEstimate(params: { restaurantId: string; branchId: string; fromBusinessDate: string; toBusinessDate: string }): Promise<ProfitEstimate> {
    return withTenant(this.db, { restaurantId: params.restaurantId }, async (tx) => {
      const branch = await this.requireBranch(tx, params.branchId);
      const { start, end } = businessDateRangeToUtc(params.fromBusinessDate, params.toBusinessDate, branch.timezone);

      const invoiceRows = await tx.select({ totalMinor: schema.invoices.totalMinor, currency: schema.invoices.currency }).from(schema.invoices).where(and(eq(schema.invoices.branchId, params.branchId), gte(schema.invoices.createdAt, start), lt(schema.invoices.createdAt, end)));
      const currency = invoiceRows[0]?.currency ?? FALLBACK_CURRENCY;
      const revenueMinor = invoiceRows.reduce((total, row) => total + row.totalMinor, 0n);

      const foodCostRows = await tx
        .select({ costMinor: schema.orderItemFoodCosts.costMinor })
        .from(schema.orderItemFoodCosts)
        .where(and(eq(schema.orderItemFoodCosts.branchId, params.branchId), gte(schema.orderItemFoodCosts.createdAt, start), lt(schema.orderItemFoodCosts.createdAt, end)));
      const foodCostMinor = foodCostRows.reduce((total, row) => total + (row.costMinor ?? 0n), 0n);

      const wastageRows = await tx
        .select({ quantityDelta: schema.stockLedger.quantityDelta, unitCostMinor: schema.stockLedger.unitCostMinor, currency: schema.stockLedger.currency })
        .from(schema.stockLedger)
        .where(and(eq(schema.stockLedger.branchId, params.branchId), eq(schema.stockLedger.movementType, "wastage"), gte(schema.stockLedger.createdAt, start), lt(schema.stockLedger.createdAt, end)));
      let wastageCostMinor = 0n;
      for (const row of wastageRows) {
        if (row.quantityDelta >= 0 || row.unitCostMinor === null || row.currency === null) continue;
        wastageCostMinor += scaleMoneyByQuantity(money(row.unitCostMinor, row.currency), -row.quantityDelta).amountMinor;
      }

      const refundRows = await tx.select({ amountMinor: schema.refunds.amountMinor }).from(schema.refunds).where(and(eq(schema.refunds.branchId, params.branchId), gte(schema.refunds.createdAt, start), lt(schema.refunds.createdAt, end)));
      const refundsMinor = refundRows.reduce((total, row) => total + row.amountMinor, 0n);

      // expenseDate is a plain calendar date (no time/timezone of its own), and toBusinessDate is inclusive
      // (same convention businessDateRangeToUtc's own callers use for the from/to pair) — compared directly
      // against the business-date range's own strings, not the UTC instant range the other sums above use.
      const expenseRows = await tx
        .select({ amountMinor: schema.branchExpenses.amountMinor })
        .from(schema.branchExpenses)
        .where(
          and(
            eq(schema.branchExpenses.branchId, params.branchId),
            eq(schema.branchExpenses.status, "approved"),
            gte(schema.branchExpenses.expenseDate, params.fromBusinessDate),
            lte(schema.branchExpenses.expenseDate, params.toBusinessDate),
          ),
        );
      const approvedExpensesMinor = expenseRows.reduce((total, row) => total + row.amountMinor, 0n);

      const estimatedProfitMinor = revenueMinor - foodCostMinor - wastageCostMinor - refundsMinor - approvedExpensesMinor;

      return { branchId: params.branchId, fromBusinessDate: params.fromBusinessDate, toBusinessDate: params.toBusinessDate, currency, revenueMinor, foodCostMinor, wastageCostMinor, refundsMinor, approvedExpensesMinor, estimatedProfitMinor };
    });
  }

  async getOwnerDashboard(params: { restaurantId: string; fromBusinessDate: string; toBusinessDate: string }): Promise<OwnerDashboard> {
    const branches = await withTenant(this.db, { restaurantId: params.restaurantId }, (tx) => tx.select({ id: schema.branches.id, name: schema.branches.name }).from(schema.branches).where(eq(schema.branches.restaurantId, params.restaurantId)));

    const branchEntries: OwnerDashboardBranchEntry[] = [];
    for (const branch of branches) {
      const [profit, tax] = await Promise.all([
        this.getProfitEstimate({ restaurantId: params.restaurantId, branchId: branch.id, fromBusinessDate: params.fromBusinessDate, toBusinessDate: params.toBusinessDate }),
        this.getTaxReport({ restaurantId: params.restaurantId, branchId: branch.id, fromBusinessDate: params.fromBusinessDate, toBusinessDate: params.toBusinessDate }),
      ]);
      branchEntries.push({ branchId: branch.id, branchName: branch.name, currency: profit.currency, revenueMinor: profit.revenueMinor, estimatedProfitMinor: profit.estimatedProfitMinor, taxCollectedMinor: tax.totalTaxCollectedMinor });
    }

    return {
      fromBusinessDate: params.fromBusinessDate,
      toBusinessDate: params.toBusinessDate,
      branches: branchEntries,
      totalRevenueMinor: branchEntries.reduce((total, entry) => total + entry.revenueMinor, 0n),
      totalEstimatedProfitMinor: branchEntries.reduce((total, entry) => total + entry.estimatedProfitMinor, 0n),
      totalTaxCollectedMinor: branchEntries.reduce((total, entry) => total + entry.taxCollectedMinor, 0n),
    };
  }

  /** Billed, non-voided order items in `[start, end)` for `branchId`, with each item's own net line value (base + modifiers, minus its own item-level discount only — see this file's own P4-07 docs for the bill-level-discount gap) already computed. Shared by getSalesByProduct/getSalesByCategory so the two don't each re-derive the same join. */
  private async billedItemsInRange(
    tx: Database,
    branchId: string,
    start: Date,
    end: Date,
  ): Promise<{ itemRows: Array<{ productId: string | null; variantId: string | null; quantity: number; netLineMinor: bigint }>; currency: string }> {
    const invoiceRows = await tx.select({ id: schema.invoices.id, currency: schema.invoices.currency }).from(schema.invoices).where(and(eq(schema.invoices.branchId, branchId), gte(schema.invoices.createdAt, start), lt(schema.invoices.createdAt, end)));
    if (invoiceRows.length === 0) return { itemRows: [], currency: FALLBACK_CURRENCY };
    const invoiceIds = invoiceRows.map((i) => i.id);
    const currency = invoiceRows[0]?.currency ?? FALLBACK_CURRENCY;

    const itemRows = await tx.select().from(schema.orderItems).where(and(inArray(schema.orderItems.invoiceId, invoiceIds), isNull(schema.orderItems.voidedAt)));
    if (itemRows.length === 0) return { itemRows: [], currency };

    const modifierRows = await tx.select().from(schema.orderItemModifiers).where(inArray(schema.orderItemModifiers.orderItemId, itemRows.map((i) => i.id)));

    const resolved = itemRows.map((item) => {
      const base = multiply(money(item.unitPriceMinor, item.currency), item.quantity);
      const itemModifiers = modifierRows.filter((m) => m.orderItemId === item.id);
      const modifiersTotal = itemModifiers.length > 0 ? sum(itemModifiers.map((m) => multiply(money(m.unitPriceMinor, m.currency), m.quantity))) : money(0n, item.currency);
      const lineTotal = add(base, modifiersTotal);
      const discountMinor =
        item.discountPercentBasisPoints !== null
          ? applyPercentageDiscount(lineTotal, item.discountPercentBasisPoints).discount.amountMinor
          : item.discountAmountMinor !== null
            ? applyFixedDiscount(lineTotal, money(item.discountAmountMinor, lineTotal.currency)).discount.amountMinor
            : 0n;
      return { productId: item.productId, variantId: item.variantId, quantity: item.quantity, netLineMinor: lineTotal.amountMinor - discountMinor };
    });

    return { itemRows: resolved, currency };
  }

  private async requireBranch(tx: Database, branchId: string): Promise<{ id: string; timezone: string }> {
    const rows = await tx.select({ id: schema.branches.id, timezone: schema.branches.timezone }).from(schema.branches).where(eq(schema.branches.id, branchId));
    const branch = rows[0];
    if (!branch) throw new NotFoundException(BRANCH_NOT_FOUND);
    return branch;
  }

  private async orderIdsForBranch(tx: Database, branchId: string): Promise<string[]> {
    const rows = await tx.select({ id: schema.orders.id }).from(schema.orders).where(eq(schema.orders.branchId, branchId));
    return rows.map((row) => row.id);
  }

  /** Converts a `businessDate` (YYYY-MM-DD, meaning local midnight in the
   * branch's own timezone — same "business day is local time, not server
   * UTC" concept as P2-30) into the half-open `[start, end)` UTC instant
   * range every query above filters by. */
  private async businessDayRange(tx: Database, branchId: string, businessDate: string): Promise<{ start: Date; end: Date }> {
    const rows = await tx.select({ timezone: schema.branches.timezone }).from(schema.branches).where(eq(schema.branches.id, branchId));
    const branch = rows[0];
    if (!branch) throw new NotFoundException(BRANCH_NOT_FOUND);

    return businessDateRangeToUtc(businessDate, businessDate, branch.timezone);
  }
}
