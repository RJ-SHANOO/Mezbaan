import { Injectable } from "@nestjs/common";
import type { Database } from "@mezbaan/db";
import type { CartLineVoidedPayload } from "@mezbaan/contracts";
import { AuditLogService } from "./audit-log.service.js";

export interface ProcessCartLineVoidedParams {
  restaurantId: string;
  branchId: string;
  deviceId: string;
  operationId: string;
  payload: CartLineVoidedPayload;
}

/**
 * P1-13: the server-side half of an offline pre-checkout void
 * (cart_void.rs/void_cache.rs). Unlike VoidsService (P2-23), which voids a real,
 * persisted `order_items` row, a cart line voided before checkout was
 * never a database row anywhere — the offline cart is pure client state
 * until complete_sale commits (see offline_sales.rs's own docs) — so there
 * is nothing to mark voided and no stock effect to record (nothing was
 * ever deducted for an item that was never billed). This exists purely to
 * satisfy rule 6 ("always recorded... visible in reports"): a plain
 * audit-log row is the record.
 */
@Injectable()
export class CartVoidSyncService {
  constructor(private readonly auditLogService: AuditLogService) {}

  /** Caller (SyncService) must run this inside the same transaction as the
   * sync_operations row insert — same convention as
   * OfflineSaleSyncService.process. */
  async process(tx: Database, params: ProcessCartLineVoidedParams): Promise<void> {
    await this.auditLogService.record(
      {
        restaurantId: params.restaurantId,
        branchId: params.branchId,
        actorUserId: params.payload.actorUserId,
        deviceId: params.deviceId,
        action: "pos.cart_line.voided",
        targetType: "cart_line",
        targetId: params.operationId,
        metadata: {
          productName: params.payload.productName,
          quantity: params.payload.quantity,
          fired: params.payload.fired,
          reasonCode: params.payload.reasonCode,
          approvedByUserId: params.payload.approvedByUserId,
          source: "offline_sync",
        },
      },
      tx,
    );
  }
}
