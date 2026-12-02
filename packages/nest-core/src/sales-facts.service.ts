import { Inject, Injectable, Logger, NotFoundException } from "@nestjs/common";
import { eq, inArray } from "drizzle-orm";
import { add, applyFixedDiscount, applyPercentageDiscount, money, multiply, sum } from "@mezbaan/domain";
import { schema, withTenant, type Database } from "@mezbaan/db";
import type { ClickHouseClient } from "@clickhouse/client";
import { CLICKHOUSE_CLIENT } from "./clickhouse.module.js";
import { DATABASE } from "./db.module.js";
import { localBusinessDateOf } from "./business-date-range.js";
import type { CategorySalesEntry, ProductSalesEntry } from "./sales-reports.service.js";

const FALLBACK_CURRENCY = "PKR";
const BRANCH_NOT_FOUND = "Branch not found";

export interface IngestInvoiceParams {
  restaurantId: string;
  invoiceId: string;
}

interface InvoiceLineItemFactRow {
  restaurant_id: string;
  branch_id: string;
  invoice_id: string;
  order_item_id: string;
  product_id: string | null;
  variant_id: string | null;
  category_id: string | null;
  quantity: number;
  net_line_minor: string;
  currency: string;
  business_date: string;
  created_at: string;
}

/**
 * P4-18: owns `invoice_line_item_facts`, the one ClickHouse fact table
 * this task builds — one row per billed, non-voided order item, with its
 * category already resolved (variant -> product -> category, done ONCE
 * here at ingestion time rather than on every report call, which is the
 * actual performance win over the old per-request Postgres joins this
 * replaces). `ingestInvoice` is called from `KafkaIngestHandlerProvider`
 * for every "invoice.generated" event, same trigger P4-17's own
 * `KafkaIngestService` already uses — deliberately NOT gated on "was the
 * Postgres kafka_consumed_events insert fresh," since that would make a
 * transient ClickHouse failure permanently skip this invoice on retry
 * (the Postgres gate is for P4-17's own sink, not for this one). Safe to
 * call more than once for the same invoice regardless: the table's
 * `ReplacingMergeTree(ingested_at)` engine, keyed by
 * `(restaurant_id, branch_id, business_date, invoice_id, order_item_id)`,
 * collapses duplicate re-ingestions during a background merge — every
 * read query below uses `FINAL` so a read before that merge happens is
 * still correct, not just eventually correct.
 */
@Injectable()
export class SalesFactsService {
  private readonly logger = new Logger(SalesFactsService.name);

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(CLICKHOUSE_CLIENT) private readonly clickhouse: ClickHouseClient,
  ) {}

  async ingestInvoice(params: IngestInvoiceParams): Promise<void> {
    const rows = await withTenant(this.db, { restaurantId: params.restaurantId }, (tx) => this.buildFactRows(tx, params.invoiceId));
    if (rows.length === 0) return;

    await this.clickhouse.insert({ table: "invoice_line_item_facts", values: rows, format: "JSONEachRow" });
  }

  async queryByProduct(params: { restaurantId: string; branchId: string; fromBusinessDate: string; toBusinessDate: string }): Promise<{ currency: string; entries: ProductSalesEntry[] }> {
    const resultSet = await this.clickhouse.query({
      query: `
        SELECT product_id, variant_id, sum(quantity) AS quantitySold, sum(net_line_minor) AS netSalesMinor, any(currency) AS currency
        FROM invoice_line_item_facts FINAL
        WHERE restaurant_id = {restaurantId:String} AND branch_id = {branchId:String} AND business_date >= {from:Date} AND business_date <= {to:Date}
        GROUP BY product_id, variant_id
      `,
      query_params: { restaurantId: params.restaurantId, branchId: params.branchId, from: params.fromBusinessDate, to: params.toBusinessDate },
      format: "JSONEachRow",
    });
    const rows = await resultSet.json<{ product_id: string | null; variant_id: string | null; quantitySold: string; netSalesMinor: string; currency: string }>();

    const entries: ProductSalesEntry[] = rows.map((row) => ({ productId: row.product_id, variantId: row.variant_id, quantitySold: Number(row.quantitySold), netSalesMinor: BigInt(row.netSalesMinor) }));
    return { currency: rows[0]?.currency ?? FALLBACK_CURRENCY, entries };
  }

  async queryByCategory(params: { restaurantId: string; branchId: string; fromBusinessDate: string; toBusinessDate: string }): Promise<{ currency: string; entries: CategorySalesEntry[] }> {
    const resultSet = await this.clickhouse.query({
      query: `
        SELECT category_id, sum(quantity) AS quantitySold, sum(net_line_minor) AS netSalesMinor, any(currency) AS currency
        FROM invoice_line_item_facts FINAL
        WHERE restaurant_id = {restaurantId:String} AND branch_id = {branchId:String} AND business_date >= {from:Date} AND business_date <= {to:Date}
        GROUP BY category_id
      `,
      query_params: { restaurantId: params.restaurantId, branchId: params.branchId, from: params.fromBusinessDate, to: params.toBusinessDate },
      format: "JSONEachRow",
    });
    const rows = await resultSet.json<{ category_id: string | null; quantitySold: string; netSalesMinor: string; currency: string }>();

    const entries: CategorySalesEntry[] = rows.map((row) => ({ categoryId: row.category_id, quantitySold: Number(row.quantitySold), netSalesMinor: BigInt(row.netSalesMinor) }));
    return { currency: rows[0]?.currency ?? FALLBACK_CURRENCY, entries };
  }

  private async buildFactRows(tx: Database, invoiceId: string): Promise<InvoiceLineItemFactRow[]> {
    const [invoice] = await tx.select().from(schema.invoices).where(eq(schema.invoices.id, invoiceId));
    if (!invoice) {
      this.logger.warn(`ingestInvoice: invoice ${invoiceId} not found -- skipping (nothing to ingest)`);
      return [];
    }

    const [branch] = await tx.select({ id: schema.branches.id, timezone: schema.branches.timezone }).from(schema.branches).where(eq(schema.branches.id, invoice.branchId));
    if (!branch) throw new NotFoundException(BRANCH_NOT_FOUND);

    const itemRows = await tx.select().from(schema.orderItems).where(eq(schema.orderItems.invoiceId, invoiceId));
    const billedItems = itemRows.filter((item) => item.voidedAt === null);
    if (billedItems.length === 0) return [];

    const modifierRows = await tx.select().from(schema.orderItemModifiers).where(inArray(schema.orderItemModifiers.orderItemId, billedItems.map((i) => i.id)));

    const variantIds = billedItems.filter((i) => i.variantId !== null).map((i) => i.variantId!);
    const variantRows = variantIds.length > 0 ? await tx.select({ id: schema.productVariants.id, productId: schema.productVariants.productId }).from(schema.productVariants).where(inArray(schema.productVariants.id, variantIds)) : [];
    const productIdByVariantId = new Map(variantRows.map((v) => [v.id, v.productId]));

    const productIds = new Set<string>();
    for (const item of billedItems) {
      if (item.productId) productIds.add(item.productId);
      else if (item.variantId) {
        const pid = productIdByVariantId.get(item.variantId);
        if (pid) productIds.add(pid);
      }
    }
    const productRows = productIds.size > 0 ? await tx.select({ id: schema.products.id, categoryId: schema.products.categoryId }).from(schema.products).where(inArray(schema.products.id, Array.from(productIds))) : [];
    const categoryIdByProductId = new Map(productRows.map((p) => [p.id, p.categoryId]));

    const businessDate = localBusinessDateOf(invoice.createdAt, branch.timezone);

    return billedItems.map((item) => {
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

      const resolvedProductId = item.productId ?? (item.variantId ? productIdByVariantId.get(item.variantId) : undefined) ?? null;
      const categoryId = resolvedProductId ? (categoryIdByProductId.get(resolvedProductId) ?? null) : null;

      return {
        restaurant_id: invoice.restaurantId,
        branch_id: invoice.branchId,
        invoice_id: invoice.id,
        order_item_id: item.id,
        product_id: item.productId,
        variant_id: item.variantId,
        category_id: categoryId,
        quantity: item.quantity,
        net_line_minor: (lineTotal.amountMinor - discountMinor).toString(),
        currency: item.currency,
        business_date: businessDate,
        created_at: toClickHouseDateTime(invoice.createdAt),
      };
    });
  }
}

/** ClickHouse's JSONEachRow DateTime64 parser expects `YYYY-MM-DD
 * HH:MM:SS.sss` — a bare ISO 8601 string's `T` separator and trailing
 * `Z` both fail to parse (`CANNOT_PARSE_INPUT_ASSERTION_FAILED`). */
function toClickHouseDateTime(date: Date): string {
  return date.toISOString().replace("T", " ").replace("Z", "");
}
