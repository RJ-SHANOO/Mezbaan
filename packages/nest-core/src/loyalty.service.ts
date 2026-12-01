import { BadRequestException, Inject, Injectable, Logger, NotFoundException } from "@nestjs/common";
import { and, desc, eq } from "drizzle-orm";
import { schema, withTenant, type Database } from "@mezbaan/db";
import { AuditLogService } from "./audit-log.service.js";
import { decodeCursor, seekCondition, toPage, type CursorFields, type Page } from "./cursor-pagination.js";
import { DATABASE } from "./db.module.js";
import { LoyaltySettingsService } from "./loyalty-settings.service.js";

const DEFAULT_LIST_LIMIT = 20;

export interface LoyaltyLedgerEntryRecord {
  id: string;
  customerId: string;
  entryType: "earn" | "redeem" | "adjustment";
  points: bigint;
  invoiceId: string | null;
  note: string | null;
  actorUserId: string;
  createdAt: Date;
}

export interface GetLoyaltyBalanceParams {
  restaurantId: string;
  customerId: string;
}

export interface ListLoyaltyLedgerParams {
  restaurantId: string;
  customerId: string;
  cursor?: string;
  limit?: number;
}

export interface RedeemLoyaltyPointsParams {
  restaurantId: string;
  actorUserId: string;
  customerId: string;
  points: bigint;
  note?: string;
}

export interface EarnForInvoiceParams {
  restaurantId: string;
  invoiceId: string;
}

const CUSTOMER_NOT_FOUND = "Customer not found";
const INVOICE_NOT_FOUND = "Invoice not found";
const POINTS_MUST_BE_POSITIVE = "points must be greater than zero";
const INSUFFICIENT_POINTS = "this customer doesn't have enough points for that redemption";
const PROGRAM_NOT_ENABLED = "the loyalty program isn't enabled for this restaurant";

/** Plain JS/bigint sum, same reasoning as CreditCustomersService's own sumAmounts — row count per customer is always small. */
function sumPoints(rows: Array<{ points: bigint }>): bigint {
  return rows.reduce((total, row) => total + row.points, 0n);
}

/**
 * P4-04: the optional loyalty program's points ledger. `redeemPoints` is an
 * ordinary POS action (no manager-PIN escalation, same reasoning as a
 * credit sale within limit) — a customer spending their own already-earned
 * points isn't a sensitive override of anything. It records the
 * redemption only; turning the redeemed points into an actual discount on
 * the current sale is left to the caller (same "documented gap, not
 * dropped" scope cut this codebase uses elsewhere) — `redemptionValueMinorPerPoint`
 * tells the caller what those points were worth.
 *
 * `earnForInvoice` is the outbox handler's entry point (apps/worker's
 * LoyaltyEarnHandlerProvider, against the "invoice.loyalty_earn" event both
 * InvoicesService.generate and OfflineSaleSyncService enqueue) — idempotent
 * the same way SalesStockDeductionService is: checks for an existing "earn"
 * row for this invoiceId before writing anything. A disabled program, an
 * order with no customer attached, or a sale too small to earn a whole
 * point are all normal no-ops, never errors (rule 14 — a non-applicable
 * feature must never retry/dead-letter forever).
 */
@Injectable()
export class LoyaltyService {
  private readonly logger = new Logger(LoyaltyService.name);

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly auditLogService: AuditLogService,
    private readonly loyaltySettingsService: LoyaltySettingsService,
  ) {}

  async getBalance(params: GetLoyaltyBalanceParams): Promise<bigint> {
    return withTenant(this.db, { restaurantId: params.restaurantId }, async (tx) => {
      await this.requireCustomer(tx, params.restaurantId, params.customerId);
      return this.computeBalance(tx, params.customerId);
    });
  }

  async listLedger(params: ListLoyaltyLedgerParams): Promise<Page<LoyaltyLedgerEntryRecord>> {
    const limit = params.limit ?? DEFAULT_LIST_LIMIT;
    const after: CursorFields | undefined = params.cursor !== undefined ? decodeCursor(params.cursor) : undefined;
    const rows = await withTenant(this.db, { restaurantId: params.restaurantId }, (tx) =>
      tx
        .select()
        .from(schema.loyaltyLedgerEntries)
        .where(
          and(
            eq(schema.loyaltyLedgerEntries.customerId, params.customerId),
            eq(schema.loyaltyLedgerEntries.restaurantId, params.restaurantId),
            seekCondition(schema.loyaltyLedgerEntries.createdAt, schema.loyaltyLedgerEntries.id, after),
          ),
        )
        .orderBy(desc(schema.loyaltyLedgerEntries.createdAt), desc(schema.loyaltyLedgerEntries.id))
        .limit(limit + 1),
    );
    return toPage(rows, limit, (row) => ({ createdAt: row.createdAt, id: row.id }));
  }

  async redeemPoints(params: RedeemLoyaltyPointsParams): Promise<LoyaltyLedgerEntryRecord> {
    if (params.points <= 0n) throw new BadRequestException(POINTS_MUST_BE_POSITIVE);

    // Fetched before opening the main transaction, same reasoning as
    // QrOrderingService.placeOrder reading BranchQrSettingsService first —
    // LoyaltySettingsService.get runs its own withTenant internally, so
    // calling it from inside this method's own withTenant below would nest
    // two transactions on two different pool connections for no benefit.
    const settings = await this.loyaltySettingsService.get(params.restaurantId);
    if (!settings.isEnabled) throw new BadRequestException(PROGRAM_NOT_ENABLED);

    return withTenant(this.db, { restaurantId: params.restaurantId }, async (tx) => {
      // Row-locked so two concurrent redemptions against the same customer
      // can't both read the same balance and both pass the sufficiency
      // check — same SELECT ... FOR UPDATE convention as CreditCustomersService.chargeInvoice.
      await this.requireCustomer(tx, params.restaurantId, params.customerId, true);
      const balance = await this.computeBalance(tx, params.customerId);
      if (params.points > balance) throw new BadRequestException(INSUFFICIENT_POINTS);

      return this.insertEntry(tx, params.restaurantId, params.actorUserId, {
        customerId: params.customerId,
        entryType: "redeem",
        points: -params.points,
        invoiceId: null,
        note: params.note ?? null,
      });
    });
  }

  async earnForInvoice(params: EarnForInvoiceParams): Promise<LoyaltyLedgerEntryRecord | null> {
    // Fetched before opening the main transaction — same nested-transaction
    // reasoning as redeemPoints above. A disabled program is the common
    // case for most restaurants and skips opening a transaction at all.
    const settings = await this.loyaltySettingsService.get(params.restaurantId);
    if (!settings.isEnabled || settings.earnRateMinorPerPoint <= 0n) {
      this.logger.log(`loyalty program not enabled for restaurant ${params.restaurantId} — nothing to earn`);
      return null;
    }

    return withTenant(this.db, { restaurantId: params.restaurantId }, async (tx) => {
      const existing = await tx
        .select({ id: schema.loyaltyLedgerEntries.id })
        .from(schema.loyaltyLedgerEntries)
        .where(and(eq(schema.loyaltyLedgerEntries.invoiceId, params.invoiceId), eq(schema.loyaltyLedgerEntries.entryType, "earn")));
      if (existing.length > 0) {
        this.logger.log(`invoice ${params.invoiceId} already has a loyalty earn entry — skipping`);
        return null;
      }

      const invoiceRows = await tx.select().from(schema.invoices).where(and(eq(schema.invoices.id, params.invoiceId), eq(schema.invoices.restaurantId, params.restaurantId)));
      const invoice = invoiceRows[0];
      if (!invoice) throw new NotFoundException(INVOICE_NOT_FOUND);

      const orderRows = await tx.select({ customerId: schema.orders.customerId }).from(schema.orders).where(eq(schema.orders.id, invoice.orderId));
      const customerId = orderRows[0]?.customerId ?? null;
      if (!customerId) {
        this.logger.log(`invoice ${params.invoiceId}'s order has no customer attached — nothing to earn`);
        return null;
      }

      const points = invoice.totalMinor / settings.earnRateMinorPerPoint;
      if (points <= 0n) {
        this.logger.log(`invoice ${params.invoiceId}'s total earns fewer than one point — nothing to record`);
        return null;
      }

      return this.insertEntry(tx, params.restaurantId, invoice.actorUserId, {
        customerId,
        entryType: "earn",
        points,
        invoiceId: invoice.id,
        note: null,
      });
    });
  }

  private async insertEntry(
    tx: Database,
    restaurantId: string,
    actorUserId: string,
    entry: { customerId: string; entryType: "earn" | "redeem" | "adjustment"; points: bigint; invoiceId: string | null; note: string | null },
  ): Promise<LoyaltyLedgerEntryRecord> {
    const rows = await tx
      .insert(schema.loyaltyLedgerEntries)
      .values({ restaurantId, actorUserId, ...entry })
      .returning();
    const row = rows[0];
    if (!row) throw new Error("insertEntry: loyalty ledger insert returned no row");

    await this.auditLogService.record(
      {
        restaurantId,
        actorUserId,
        action: entry.entryType === "earn" ? "loyalty.earned" : entry.entryType === "redeem" ? "loyalty.redeemed" : "loyalty.adjusted",
        targetType: "loyalty_ledger_entry",
        targetId: row.id,
        metadata: { customerId: entry.customerId, points: entry.points.toString(), invoiceId: entry.invoiceId },
      },
      tx,
    );
    return row;
  }

  private async computeBalance(tx: Database, customerId: string): Promise<bigint> {
    const rows = await tx.select({ points: schema.loyaltyLedgerEntries.points }).from(schema.loyaltyLedgerEntries).where(eq(schema.loyaltyLedgerEntries.customerId, customerId));
    return sumPoints(rows);
  }

  private async requireCustomer(tx: Database, restaurantId: string, customerId: string, forUpdate = false): Promise<void> {
    const condition = and(eq(schema.customers.id, customerId), eq(schema.customers.restaurantId, restaurantId));
    const rows = forUpdate ? await tx.select({ id: schema.customers.id }).from(schema.customers).where(condition).for("update") : await tx.select({ id: schema.customers.id }).from(schema.customers).where(condition);
    if (!rows[0]) throw new NotFoundException(CUSTOMER_NOT_FOUND);
  }
}
