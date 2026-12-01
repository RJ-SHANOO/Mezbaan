import { randomUUID } from "node:crypto";
import { BadRequestException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { and, desc, eq, inArray } from "drizzle-orm";
import { schema, withTenant, type Database } from "@mezbaan/db";
import { AuditLogService } from "./audit-log.service.js";
import { decodeCursor, seekCondition, toPage, type CursorFields, type Page } from "./cursor-pagination.js";
import { DATABASE } from "./db.module.js";
import { StockLedgerService } from "./stock-ledger.service.js";

export type BranchStockTransferStatus = "requested" | "dispatched" | "received" | "cancelled";

export interface TransferDiscrepancyReasonCodeRecord {
  id: string;
  code: string;
  label: string;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface SetTransferDiscrepancyReasonCodeParams {
  restaurantId: string;
  actorUserId: string;
  code: string;
  label: string;
  isActive?: boolean;
}

export interface TransferItemInput {
  itemId: string;
  quantity: number;
}

export interface RequestBranchStockTransferParams {
  restaurantId: string;
  actorUserId: string;
  fromBranchId: string;
  toBranchId: string;
  fromStorageLocationId: string;
  toStorageLocationId: string;
  note?: string;
  items: TransferItemInput[];
}

export interface DispatchItemInput {
  transferItemId: string;
  dispatchedQuantity: number;
}

export interface DispatchBranchStockTransferParams {
  restaurantId: string;
  actorUserId: string;
  transferId: string;
  items: DispatchItemInput[];
}

export interface ReceiveItemInput {
  transferItemId: string;
  receivedQuantity: number;
  discrepancyReasonCode?: string;
}

export interface ReceiveBranchStockTransferParams {
  restaurantId: string;
  actorUserId: string;
  transferId: string;
  items: ReceiveItemInput[];
}

export interface CancelBranchStockTransferParams {
  restaurantId: string;
  actorUserId: string;
  transferId: string;
}

export interface BranchStockTransferItemRecord {
  id: string;
  itemId: string;
  requestedQuantity: number;
  dispatchedQuantity: number | null;
  receivedQuantity: number | null;
  discrepancyReasonCode: string | null;
  /** Internal only (not in the public contract/toItemResponse) — the
   * stock_ledger linkage `receive` reuses from `dispatch`. */
  transferGroupId: string | null;
}

export interface BranchStockTransferRecord {
  id: string;
  fromBranchId: string;
  toBranchId: string;
  fromStorageLocationId: string;
  toStorageLocationId: string;
  status: BranchStockTransferStatus;
  requestedByUserId: string;
  dispatchedByUserId: string | null;
  dispatchedAt: Date | null;
  receivedByUserId: string | null;
  receivedAt: Date | null;
  cancelledByUserId: string | null;
  cancelledAt: Date | null;
  note: string | null;
  items: BranchStockTransferItemRecord[];
  createdAt: Date;
  updatedAt: Date;
}

export interface ListBranchStockTransfersParams {
  restaurantId: string;
  fromBranchId?: string;
  toBranchId?: string;
  status?: BranchStockTransferStatus;
  cursor?: string;
  limit?: number;
}

const DEFAULT_LIST_LIMIT = 20;
const TRANSFER_NOT_FOUND = "Branch stock transfer not found";
const BRANCH_NOT_FOUND = "Branch not found";
const LOCATION_NOT_FOUND = "Storage location not found";
const LOCATION_WRONG_BRANCH = "a storage location must belong to its own side of the transfer";
const SAME_BRANCH_TRANSFER = "fromBranchId and toBranchId must be different — use StockLedgerService.recordTransfer for a same-branch move";
const ITEMS_REQUIRED = "a branch stock transfer must have at least one item";
const ITEM_NOT_FOUND = "Inventory item not found";
const NOT_REQUESTED_FOR_DISPATCH = "only a requested transfer can be dispatched";
const NOT_DISPATCHED_FOR_RECEIVE = "only a dispatched transfer can be received";
const NOT_REQUESTED_FOR_CANCEL = "only a requested transfer can be cancelled — once dispatched, stock has already left the source branch";
const TRANSFER_ITEM_NOT_FOUND = "one or more transfer item ids don't belong to this transfer";
const DUPLICATE_TRANSFER_ITEM = "each transferItemId can only appear once per request";
const ALL_ITEMS_REQUIRED = "every item on this transfer must be included — partial dispatch/receive isn't supported, create a separate transfer for the remainder instead";
const ALREADY_DISPATCHED = "this item has already been dispatched";
const ALREADY_RECEIVED = "this item has already been received";
const RECEIVED_EXCEEDS_DISPATCHED = "receivedQuantity cannot exceed dispatchedQuantity";
const DISCREPANCY_REASON_REQUIRED = "discrepancyReasonCode is required whenever receivedQuantity differs from dispatchedQuantity";
const REASON_CODE_NOT_FOUND = "this discrepancy reason code doesn't exist or is no longer active";

/**
 * P4-12: a branch-to-branch stock transfer, walked through request,
 * dispatch, receive and (when dispatched and received quantities differ)
 * a discrepancy — see branch-stock-transfers.ts's own docs for why this
 * is a multi-step document rather than StockLedgerService.recordTransfer's
 * atomic, same-branch primitive. `dispatch` and `receive` each call
 * `StockLedgerService.recordMovementInTx` directly with movementType
 * "transfer" and a shared `transferGroupId` per item (generated at
 * dispatch, reused at receive) — the two-step counterpart to
 * `recordTransfer`'s own same-call pair.
 *
 * `dispatch`/`receive` each require every item on the transfer in one
 * call — no partial dispatch/receive (the task names request/dispatch/
 * receive/discrepancy as whole steps, not a GRN-style running tally
 * across several partial deliveries). A genuinely partial shipment is a
 * separate transfer for the remainder, not a second dispatch call against
 * the same one.
 */
@Injectable()
export class BranchStockTransfersService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly auditLogService: AuditLogService,
    private readonly stockLedgerService: StockLedgerService,
  ) {}

  async listReasonCodes(restaurantId: string): Promise<TransferDiscrepancyReasonCodeRecord[]> {
    return withTenant(this.db, { restaurantId }, (tx) => tx.select().from(schema.transferDiscrepancyReasonCodes));
  }

  async setReasonCode(params: SetTransferDiscrepancyReasonCodeParams): Promise<TransferDiscrepancyReasonCodeRecord> {
    return withTenant(this.db, { restaurantId: params.restaurantId }, async (tx) => {
      const rows = await tx
        .insert(schema.transferDiscrepancyReasonCodes)
        .values({ restaurantId: params.restaurantId, code: params.code, label: params.label, isActive: params.isActive ?? true })
        .onConflictDoUpdate({
          target: [schema.transferDiscrepancyReasonCodes.restaurantId, schema.transferDiscrepancyReasonCodes.code],
          set: { label: params.label, isActive: params.isActive ?? true, updatedAt: new Date() },
        })
        .returning();
      const reasonCode = rows[0];
      if (!reasonCode) throw new Error("setReasonCode: upsert returned no row");

      await this.auditLogService.record(
        { restaurantId: params.restaurantId, actorUserId: params.actorUserId, action: "transfer_discrepancy_reason_code.set", targetType: "transfer_discrepancy_reason_code", targetId: reasonCode.id, metadata: { code: params.code } },
        tx,
      );
      return reasonCode;
    });
  }

  async request(params: RequestBranchStockTransferParams): Promise<BranchStockTransferRecord> {
    if (params.fromBranchId === params.toBranchId) throw new BadRequestException(SAME_BRANCH_TRANSFER);
    if (params.items.length === 0) throw new BadRequestException(ITEMS_REQUIRED);

    return withTenant(this.db, { restaurantId: params.restaurantId }, async (tx) => {
      await this.requireBranch(tx, params.fromBranchId);
      await this.requireBranch(tx, params.toBranchId);
      await this.requireLocationInBranch(tx, params.fromStorageLocationId, params.fromBranchId);
      await this.requireLocationInBranch(tx, params.toStorageLocationId, params.toBranchId);
      await this.requireValidItems(tx, params.items);

      const transferRows = await tx
        .insert(schema.branchStockTransfers)
        .values({
          restaurantId: params.restaurantId,
          fromBranchId: params.fromBranchId,
          toBranchId: params.toBranchId,
          fromStorageLocationId: params.fromStorageLocationId,
          toStorageLocationId: params.toStorageLocationId,
          note: params.note ?? null,
          requestedByUserId: params.actorUserId,
        })
        .returning();
      const transfer = transferRows[0];
      if (!transfer) throw new Error("request: branch stock transfer insert returned no row");

      const itemRows = await tx
        .insert(schema.branchStockTransferItems)
        .values(params.items.map((item) => ({ restaurantId: params.restaurantId, branchStockTransferId: transfer.id, itemId: item.itemId, requestedQuantity: item.quantity })))
        .returning();

      await this.auditLogService.record(
        {
          restaurantId: params.restaurantId,
          branchId: params.fromBranchId,
          actorUserId: params.actorUserId,
          action: "branch_stock_transfer.requested",
          targetType: "branch_stock_transfer",
          targetId: transfer.id,
          metadata: { toBranchId: params.toBranchId, itemCount: itemRows.length },
        },
        tx,
      );
      return { ...transfer, items: toItemRecords(itemRows) };
    });
  }

  async dispatch(params: DispatchBranchStockTransferParams): Promise<BranchStockTransferRecord> {
    if (new Set(params.items.map((item) => item.transferItemId)).size !== params.items.length) throw new BadRequestException(DUPLICATE_TRANSFER_ITEM);

    return withTenant(this.db, { restaurantId: params.restaurantId }, async (tx) => {
      const transfer = await this.requireTransfer(tx, params.transferId);
      if (transfer.status !== "requested") throw new BadRequestException(NOT_REQUESTED_FOR_DISPATCH);

      const existingItems = await this.listItems(tx, transfer.id);
      const itemsById = new Map(existingItems.map((row) => [row.id, row]));
      if (params.items.length !== existingItems.length) throw new BadRequestException(ALL_ITEMS_REQUIRED);
      for (const input of params.items) {
        const existing = itemsById.get(input.transferItemId);
        if (!existing) throw new BadRequestException(TRANSFER_ITEM_NOT_FOUND);
        if (existing.dispatchedQuantity !== null) throw new BadRequestException(ALREADY_DISPATCHED);
      }

      for (const input of params.items) {
        const transferGroupId = randomUUID();
        const existing = itemsById.get(input.transferItemId)!;

        if (input.dispatchedQuantity > 0) {
          await this.stockLedgerService.recordMovementInTx(tx, {
            restaurantId: params.restaurantId,
            actorUserId: params.actorUserId,
            storageLocationId: transfer.fromStorageLocationId,
            itemId: existing.itemId,
            movementType: "transfer",
            quantityDelta: -input.dispatchedQuantity,
            transferGroupId,
            note: `branch stock transfer ${transfer.id}`,
          });
        }

        await tx
          .update(schema.branchStockTransferItems)
          .set({ dispatchedQuantity: input.dispatchedQuantity, transferGroupId, updatedAt: new Date() })
          .where(eq(schema.branchStockTransferItems.id, input.transferItemId));
      }

      const updatedRows = await tx
        .update(schema.branchStockTransfers)
        .set({ status: "dispatched", dispatchedByUserId: params.actorUserId, dispatchedAt: new Date(), updatedAt: new Date() })
        .where(eq(schema.branchStockTransfers.id, transfer.id))
        .returning();
      const updated = updatedRows[0]!;

      await this.auditLogService.record(
        { restaurantId: params.restaurantId, branchId: transfer.fromBranchId, actorUserId: params.actorUserId, action: "branch_stock_transfer.dispatched", targetType: "branch_stock_transfer", targetId: transfer.id },
        tx,
      );
      return { ...updated, items: await this.listItems(tx, transfer.id) };
    });
  }

  async receive(params: ReceiveBranchStockTransferParams): Promise<BranchStockTransferRecord> {
    if (new Set(params.items.map((item) => item.transferItemId)).size !== params.items.length) throw new BadRequestException(DUPLICATE_TRANSFER_ITEM);

    return withTenant(this.db, { restaurantId: params.restaurantId }, async (tx) => {
      const transfer = await this.requireTransfer(tx, params.transferId);
      if (transfer.status !== "dispatched") throw new BadRequestException(NOT_DISPATCHED_FOR_RECEIVE);

      const existingItems = await this.listItems(tx, transfer.id);
      const itemsById = new Map(existingItems.map((row) => [row.id, row]));
      if (params.items.length !== existingItems.length) throw new BadRequestException(ALL_ITEMS_REQUIRED);
      for (const input of params.items) {
        const existing = itemsById.get(input.transferItemId);
        if (!existing) throw new BadRequestException(TRANSFER_ITEM_NOT_FOUND);
        if (existing.dispatchedQuantity === null) throw new BadRequestException(NOT_DISPATCHED_FOR_RECEIVE);
        if (existing.receivedQuantity !== null) throw new BadRequestException(ALREADY_RECEIVED);
        if (input.receivedQuantity > existing.dispatchedQuantity) throw new BadRequestException(RECEIVED_EXCEEDS_DISPATCHED);
        if (input.receivedQuantity !== existing.dispatchedQuantity && !input.discrepancyReasonCode) throw new BadRequestException(DISCREPANCY_REASON_REQUIRED);
      }

      const reasonCodes = new Set(
        (await tx.select({ code: schema.transferDiscrepancyReasonCodes.code }).from(schema.transferDiscrepancyReasonCodes).where(eq(schema.transferDiscrepancyReasonCodes.isActive, true))).map(
          (row) => row.code,
        ),
      );
      for (const input of params.items) {
        if (input.discrepancyReasonCode && !reasonCodes.has(input.discrepancyReasonCode)) throw new BadRequestException(REASON_CODE_NOT_FOUND);
      }

      for (const input of params.items) {
        const existing = itemsById.get(input.transferItemId)!;

        if (input.receivedQuantity > 0) {
          await this.stockLedgerService.recordMovementInTx(tx, {
            restaurantId: params.restaurantId,
            actorUserId: params.actorUserId,
            storageLocationId: transfer.toStorageLocationId,
            itemId: existing.itemId,
            movementType: "transfer",
            quantityDelta: input.receivedQuantity,
            transferGroupId: existing.transferGroupId ?? undefined,
            note: `branch stock transfer ${transfer.id}`,
          });
        }

        await tx
          .update(schema.branchStockTransferItems)
          .set({ receivedQuantity: input.receivedQuantity, discrepancyReasonCode: input.discrepancyReasonCode ?? null, updatedAt: new Date() })
          .where(eq(schema.branchStockTransferItems.id, input.transferItemId));
      }

      const updatedRows = await tx
        .update(schema.branchStockTransfers)
        .set({ status: "received", receivedByUserId: params.actorUserId, receivedAt: new Date(), updatedAt: new Date() })
        .where(eq(schema.branchStockTransfers.id, transfer.id))
        .returning();
      const updated = updatedRows[0]!;

      await this.auditLogService.record(
        { restaurantId: params.restaurantId, branchId: transfer.toBranchId, actorUserId: params.actorUserId, action: "branch_stock_transfer.received", targetType: "branch_stock_transfer", targetId: transfer.id },
        tx,
      );
      return { ...updated, items: await this.listItems(tx, transfer.id) };
    });
  }

  async cancel(params: CancelBranchStockTransferParams): Promise<BranchStockTransferRecord> {
    return withTenant(this.db, { restaurantId: params.restaurantId }, async (tx) => {
      const transfer = await this.requireTransfer(tx, params.transferId);
      if (transfer.status !== "requested") throw new BadRequestException(NOT_REQUESTED_FOR_CANCEL);

      const updatedRows = await tx
        .update(schema.branchStockTransfers)
        .set({ status: "cancelled", cancelledByUserId: params.actorUserId, cancelledAt: new Date(), updatedAt: new Date() })
        .where(eq(schema.branchStockTransfers.id, transfer.id))
        .returning();
      const updated = updatedRows[0]!;

      await this.auditLogService.record(
        { restaurantId: params.restaurantId, branchId: transfer.fromBranchId, actorUserId: params.actorUserId, action: "branch_stock_transfer.cancelled", targetType: "branch_stock_transfer", targetId: transfer.id },
        tx,
      );
      return { ...updated, items: await this.listItems(tx, transfer.id) };
    });
  }

  async get(params: { restaurantId: string; transferId: string }): Promise<BranchStockTransferRecord> {
    return withTenant(this.db, { restaurantId: params.restaurantId }, async (tx) => {
      const transfer = await this.requireTransfer(tx, params.transferId);
      return { ...transfer, items: await this.listItems(tx, transfer.id) };
    });
  }

  async list(params: ListBranchStockTransfersParams): Promise<Page<Omit<BranchStockTransferRecord, "items">>> {
    const limit = params.limit ?? DEFAULT_LIST_LIMIT;
    const after: CursorFields | undefined = params.cursor !== undefined ? decodeCursor(params.cursor) : undefined;
    const rows = await withTenant(this.db, { restaurantId: params.restaurantId }, (tx) =>
      tx
        .select()
        .from(schema.branchStockTransfers)
        .where(
          and(
            params.fromBranchId !== undefined ? eq(schema.branchStockTransfers.fromBranchId, params.fromBranchId) : undefined,
            params.toBranchId !== undefined ? eq(schema.branchStockTransfers.toBranchId, params.toBranchId) : undefined,
            params.status !== undefined ? eq(schema.branchStockTransfers.status, params.status) : undefined,
            seekCondition(schema.branchStockTransfers.createdAt, schema.branchStockTransfers.id, after),
          ),
        )
        .orderBy(desc(schema.branchStockTransfers.createdAt), desc(schema.branchStockTransfers.id))
        .limit(limit + 1),
    );
    return toPage(rows, limit, (row) => ({ createdAt: row.createdAt, id: row.id }));
  }

  private async requireBranch(tx: Database, branchId: string): Promise<void> {
    const rows = await tx.select({ id: schema.branches.id }).from(schema.branches).where(eq(schema.branches.id, branchId));
    if (rows.length === 0) throw new NotFoundException(BRANCH_NOT_FOUND);
  }

  private async requireLocationInBranch(tx: Database, locationId: string, branchId: string): Promise<void> {
    const rows = await tx.select({ branchId: schema.storageLocations.branchId }).from(schema.storageLocations).where(eq(schema.storageLocations.id, locationId));
    const location = rows[0];
    if (!location) throw new NotFoundException(LOCATION_NOT_FOUND);
    if (location.branchId !== branchId) throw new BadRequestException(LOCATION_WRONG_BRANCH);
  }

  private async requireValidItems(tx: Database, items: TransferItemInput[]): Promise<void> {
    const itemIds = [...new Set(items.map((item) => item.itemId))];
    const rows = await tx.select({ id: schema.inventoryItems.id }).from(schema.inventoryItems).where(inArray(schema.inventoryItems.id, itemIds));
    if (rows.length !== itemIds.length) throw new NotFoundException(ITEM_NOT_FOUND);
  }

  private async requireTransfer(tx: Database, transferId: string): Promise<typeof schema.branchStockTransfers.$inferSelect> {
    const rows = await tx.select().from(schema.branchStockTransfers).where(eq(schema.branchStockTransfers.id, transferId));
    const transfer = rows[0];
    if (!transfer) throw new NotFoundException(TRANSFER_NOT_FOUND);
    return transfer;
  }

  private async listItems(tx: Database, transferId: string): Promise<BranchStockTransferItemRecord[]> {
    const rows = await tx.select().from(schema.branchStockTransferItems).where(eq(schema.branchStockTransferItems.branchStockTransferId, transferId));
    return toItemRecords(rows);
  }
}

function toItemRecords(rows: Array<typeof schema.branchStockTransferItems.$inferSelect>): BranchStockTransferItemRecord[] {
  return rows.map((row) => ({
    id: row.id,
    itemId: row.itemId,
    requestedQuantity: row.requestedQuantity,
    dispatchedQuantity: row.dispatchedQuantity,
    receivedQuantity: row.receivedQuantity,
    discrepancyReasonCode: row.discrepancyReasonCode,
    transferGroupId: row.transferGroupId,
  }));
}
