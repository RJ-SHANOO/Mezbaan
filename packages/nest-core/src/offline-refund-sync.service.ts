import { BadRequestException, Injectable, NotFoundException, Optional } from "@nestjs/common";
import { and, eq } from "drizzle-orm";
import { schema, type Database } from "@mezbaan/db";
import type { OfflineRefundIssuedPayload } from "@mezbaan/contracts";
import { AuditLogService } from "./audit-log.service.js";
import { OutboxService } from "./outbox.service.js";

export interface ProcessOfflineRefundParams {
  restaurantId: string;
  deviceId: string;
  payload: OfflineRefundIssuedPayload;
}

const INVOICE_NOT_SYNCED_YET =
  "no invoice found yet for this document number — the sale this refund targets hasn't synced yet";
const REASON_CODE_NOT_FOUND = "this refund reason code doesn't exist or is no longer active";
const AMOUNT_EXCEEDS_REFUNDABLE = "amountMinor cannot exceed what's left to refund on this invoice";

/**
 * P1-13: turns a synced `offline_refund.issued` operation into a real
 * compensating `refunds` row — the refund counterpart to
 * OfflineSaleSyncService (P2-45). Deliberately NOT built on
 * RefundsService.issue: that method re-verifies the manager's PIN via
 * ManagerPinService.approve, which needs a live plaintext PIN this
 * terminal never transmits (rule 20) — the approval already happened
 * offline (manager_pin_offline.rs's verify_pin_for_refund_approval, at the
 * moment the cashier's terminal issued this refund), so this trusts that
 * decision and only re-checks the things that can still have changed
 * server-side since then (the reason code's active status, the invoice's
 * real refundable balance) — same "don't re-decide an already-made
 * approval" reasoning OfflineSaleSyncService itself uses for discounts.
 *
 * Also deliberately scoped to a bare amount-based refund — no
 * itemIds/stockDisposition, matching OfflineRefundIssuedPayloadSchema's
 * own documented gap (the offline terminal has no local recipe/stock-ledger
 * access to make that choice).
 */
@Injectable()
export class OfflineRefundSyncService {
  constructor(
    private readonly auditLogService: AuditLogService,
    @Optional() private readonly outboxService?: OutboxService,
  ) {}

  /** Caller (SyncService) must run this inside the same transaction as the
   * sync_operations row insert — same convention as
   * OfflineSaleSyncService.process. Throwing here (invoice not found yet,
   * stale reason code, balance exceeded) rolls that insert back too, so
   * the Rust sync client sees this operation rejected and retries it later
   * (rule 9) rather than losing it. */
  async process(tx: Database, params: ProcessOfflineRefundParams): Promise<void> {
    const invoiceRows = await tx
      .select()
      .from(schema.invoices)
      .where(and(eq(schema.invoices.restaurantId, params.restaurantId), eq(schema.invoices.documentNumber, params.payload.documentNumber)));
    const invoice = invoiceRows[0];
    if (!invoice) throw new NotFoundException(INVOICE_NOT_SYNCED_YET);

    const reasonCodeRows = await tx.select({ isActive: schema.refundReasonCodes.isActive }).from(schema.refundReasonCodes).where(eq(schema.refundReasonCodes.code, params.payload.reasonCode));
    if (!reasonCodeRows[0] || !reasonCodeRows[0].isActive) throw new BadRequestException(REASON_CODE_NOT_FOUND);

    const paymentRows = await tx.select({ amountMinor: schema.payments.amountMinor }).from(schema.payments).where(eq(schema.payments.invoiceId, invoice.id));
    const refundRows = await tx.select({ amountMinor: schema.refunds.amountMinor }).from(schema.refunds).where(eq(schema.refunds.invoiceId, invoice.id));
    const paidMinor = paymentRows.reduce((total, row) => total + row.amountMinor, 0n);
    const refundedMinor = refundRows.reduce((total, row) => total + row.amountMinor, 0n);
    const amountMinor = BigInt(params.payload.amountMinor);
    if (amountMinor > paidMinor - refundedMinor) throw new BadRequestException(AMOUNT_EXCEEDS_REFUNDABLE);

    const rows = await tx
      .insert(schema.refunds)
      .values({
        restaurantId: params.restaurantId,
        branchId: invoice.branchId,
        invoiceId: invoice.id,
        amountMinor,
        currency: invoice.currency,
        reasonCode: params.payload.reasonCode,
        actorUserId: params.payload.actorUserId,
        approvedByUserId: params.payload.approvedByUserId,
      })
      .returning();
    const refund = rows[0];
    if (!refund) throw new Error("process: refund insert returned no row");

    await this.auditLogService.record(
      {
        restaurantId: params.restaurantId,
        branchId: invoice.branchId,
        actorUserId: params.payload.actorUserId,
        deviceId: params.deviceId,
        action: "invoice.refunded",
        targetType: "refund",
        targetId: refund.id,
        metadata: {
          invoiceId: invoice.id,
          amountMinor: refund.amountMinor.toString(),
          reasonCode: params.payload.reasonCode,
          approvedByUserId: params.payload.approvedByUserId,
          source: "offline_sync",
        },
      },
      tx,
    );

    // P3-35: same event RefundsService.issue already enqueues — its
    // commission-reversal handler needs no change to also cover a
    // synced offline refund.
    await this.outboxService?.record(
      { restaurantId: params.restaurantId, aggregateType: "refund", aggregateId: refund.id, eventType: "refund.issued", payload: { refundId: refund.id } },
      tx,
    );
  }
}
