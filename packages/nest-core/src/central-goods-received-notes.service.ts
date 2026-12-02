import { BadRequestException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { eq, inArray } from "drizzle-orm";
import { schema, withTenant, type Database } from "@mezbaan/db";
import { AuditLogService } from "./audit-log.service.js";
import { CentralPurchaseOrdersService } from "./central-purchase-orders.service.js";
import { DATABASE } from "./db.module.js";
import { convertItemQuantityToBaseUnit } from "./item-quantity-conversion.js";
import { StockLedgerService } from "./stock-ledger.service.js";

export interface CentralGoodsReceivedNoteItemInput {
  centralPurchaseOrderAllocationId: string;
  deliveredQuantity: number;
  rejectedQuantity?: number;
  rejectionReasonCode?: string;
  invoicedUnitCostMinor: bigint;
}

export interface RecordCentralGoodsReceivedNoteParams {
  restaurantId: string;
  actorUserId: string;
  centralPurchaseOrderId: string;
  branchId: string;
  storageLocationId: string;
  note?: string;
  items: CentralGoodsReceivedNoteItemInput[];
}

export interface CentralGoodsReceivedNoteItemRecord {
  id: string;
  centralPurchaseOrderAllocationId: string;
  itemId: string;
  deliveredQuantity: number;
  rejectedQuantity: number;
  acceptedQuantity: number;
  rejectionReasonCode: string | null;
  invoicedUnitCostMinor: bigint;
  orderedUnitCostMinor: bigint;
  priceDifferenceMinor: bigint;
  currency: string;
  createdAt: Date;
}

export interface CentralGoodsReceivedNoteRecord {
  id: string;
  centralPurchaseOrderId: string;
  branchId: string;
  storageLocationId: string;
  receivedByUserId: string;
  note: string | null;
  items: CentralGoodsReceivedNoteItemRecord[];
  createdAt: Date;
}

const CPO_NOT_FOUND = "Central purchase order not found";
const CPO_NOT_RECEIVABLE = "goods can only be received against a central purchase order that's been sent (or already partly received)";
const LOCATION_NOT_FOUND = "Storage location not found";
const LOCATION_WRONG_BRANCH = "this storage location doesn't belong to the receiving branch";
const ITEMS_REQUIRED = "a central goods received note must have at least one item";
const ALLOCATION_NOT_FOUND = "one or more allocation ids don't belong to this central purchase order";
const ALLOCATION_WRONG_BRANCH = "this allocation belongs to a different branch — a branch can only receive against its own allocation";
const REASON_CODE_REQUIRED = "rejectionReasonCode is required whenever rejectedQuantity is greater than zero";
const REASON_CODE_NOT_FOUND = "this rejection reason code doesn't exist or is no longer active";
const DELIVERED_MUST_BE_POSITIVE = "deliveredQuantity must be greater than zero";
const REJECTED_EXCEEDS_DELIVERED = "rejectedQuantity cannot exceed deliveredQuantity";
const INVOICED_COST_NON_NEGATIVE = "invoicedUnitCostMinor must not be negative";
const DUPLICATE_ALLOCATION = "each centralPurchaseOrderAllocationId can only appear once per note — combine quantities into a single line instead";

/**
 * P4-13: one branch's own delivery against a central purchase order — the
 * central-purchasing counterpart to GoodsReceivedNotesService, same
 * append-only tier and same "documents something that already physically
 * happened" reasoning. Reuses goods_rejection_reason_codes.ts (not a new
 * table) — refusing a delivery on the spot means the same thing whether
 * it arrived against a branch-level or central order.
 *
 * Unlike GoodsReceivedNotesService, this always receives against exactly
 * one branch's own allocation — `branchId` is a caller-supplied parameter
 * (there's no single "the order's branch" to read, since the whole point
 * of a central order is that it has several), and every allocation
 * referenced must actually belong to that branch; a line pointed at
 * another branch's allocation is rejected rather than silently crediting
 * the wrong branch's stock.
 */
@Injectable()
export class CentralGoodsReceivedNotesService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly auditLogService: AuditLogService,
    private readonly stockLedgerService: StockLedgerService,
    private readonly centralPurchaseOrdersService: CentralPurchaseOrdersService,
  ) {}

  async record(params: RecordCentralGoodsReceivedNoteParams): Promise<CentralGoodsReceivedNoteRecord> {
    if (params.items.length === 0) throw new BadRequestException(ITEMS_REQUIRED);
    if (new Set(params.items.map((item) => item.centralPurchaseOrderAllocationId)).size !== params.items.length) throw new BadRequestException(DUPLICATE_ALLOCATION);
    for (const item of params.items) {
      if (item.deliveredQuantity <= 0) throw new BadRequestException(DELIVERED_MUST_BE_POSITIVE);
      if ((item.rejectedQuantity ?? 0) > item.deliveredQuantity) throw new BadRequestException(REJECTED_EXCEEDS_DELIVERED);
      if ((item.rejectedQuantity ?? 0) > 0 && !item.rejectionReasonCode) throw new BadRequestException(REASON_CODE_REQUIRED);
      if (item.invoicedUnitCostMinor < 0n) throw new BadRequestException(INVOICED_COST_NON_NEGATIVE);
    }

    return withTenant(this.db, { restaurantId: params.restaurantId }, async (tx) => {
      const orderRows = await tx.select().from(schema.centralPurchaseOrders).where(eq(schema.centralPurchaseOrders.id, params.centralPurchaseOrderId));
      const order = orderRows[0];
      if (!order) throw new NotFoundException(CPO_NOT_FOUND);
      if (order.status !== "sent" && order.status !== "partly_received") throw new BadRequestException(CPO_NOT_RECEIVABLE);

      const locationRows = await tx.select({ branchId: schema.storageLocations.branchId }).from(schema.storageLocations).where(eq(schema.storageLocations.id, params.storageLocationId));
      const location = locationRows[0];
      if (!location) throw new NotFoundException(LOCATION_NOT_FOUND);
      if (location.branchId !== params.branchId) throw new BadRequestException(LOCATION_WRONG_BRANCH);

      const orderItemRows = await tx.select().from(schema.centralPurchaseOrderItems).where(eq(schema.centralPurchaseOrderItems.centralPurchaseOrderId, order.id));
      const orderItemsById = new Map(orderItemRows.map((row) => [row.id, row]));

      const allocationRows = await tx
        .select()
        .from(schema.centralPurchaseOrderAllocations)
        .where(eq(schema.centralPurchaseOrderAllocations.branchId, params.branchId));
      const allocationsById = new Map(allocationRows.filter((row) => orderItemsById.has(row.centralPurchaseOrderItemId)).map((row) => [row.id, row]));

      for (const input of params.items) {
        const allocation = allocationsById.get(input.centralPurchaseOrderAllocationId);
        if (!allocation) {
          // Distinguish "doesn't exist on this order at all" from "exists, but for a different branch" —
          // a caller fat-fingering another branch's allocation id should get a clear, specific error.
          const anyAllocation = (await tx.select().from(schema.centralPurchaseOrderAllocations).where(eq(schema.centralPurchaseOrderAllocations.id, input.centralPurchaseOrderAllocationId)))[0];
          if (anyAllocation && orderItemsById.has(anyAllocation.centralPurchaseOrderItemId)) throw new BadRequestException(ALLOCATION_WRONG_BRANCH);
          throw new BadRequestException(ALLOCATION_NOT_FOUND);
        }
      }

      const reasonCodes = new Set(
        (await tx.select({ code: schema.goodsRejectionReasonCodes.code }).from(schema.goodsRejectionReasonCodes).where(eq(schema.goodsRejectionReasonCodes.isActive, true))).map((row) => row.code),
      );
      for (const item of params.items) {
        if (item.rejectionReasonCode && !reasonCodes.has(item.rejectionReasonCode)) throw new BadRequestException(REASON_CODE_NOT_FOUND);
      }

      const noteRows = await tx
        .insert(schema.centralGoodsReceivedNotes)
        .values({ restaurantId: params.restaurantId, centralPurchaseOrderId: order.id, branchId: params.branchId, storageLocationId: params.storageLocationId, receivedByUserId: params.actorUserId, note: params.note ?? null })
        .returning();
      const note = noteRows[0];
      if (!note) throw new Error("record: central goods received note insert returned no row");

      const items: CentralGoodsReceivedNoteItemRecord[] = [];
      for (const input of params.items) {
        const allocation = allocationsById.get(input.centralPurchaseOrderAllocationId)!;
        const orderItem = orderItemsById.get(allocation.centralPurchaseOrderItemId)!;
        const rejectedQuantity = input.rejectedQuantity ?? 0;
        const acceptedQuantity = input.deliveredQuantity - rejectedQuantity;

        const lineRows = await tx
          .insert(schema.centralGoodsReceivedNoteItems)
          .values({
            restaurantId: params.restaurantId,
            centralGoodsReceivedNoteId: note.id,
            centralPurchaseOrderAllocationId: allocation.id,
            itemId: orderItem.itemId,
            deliveredQuantity: input.deliveredQuantity,
            rejectedQuantity,
            rejectionReasonCode: input.rejectionReasonCode ?? null,
            invoicedUnitCostMinor: input.invoicedUnitCostMinor,
            currency: orderItem.currency,
          })
          .returning();
        const line = lineRows[0]!;

        await tx
          .update(schema.centralPurchaseOrderAllocations)
          .set({ receivedQuantity: allocation.receivedQuantity + acceptedQuantity, updatedAt: new Date() })
          .where(eq(schema.centralPurchaseOrderAllocations.id, allocation.id));

        if (acceptedQuantity > 0) {
          const acceptedInBaseUnit = await convertItemQuantityToBaseUnit(tx, orderItem.itemId, acceptedQuantity, orderItem.unitId);
          await this.stockLedgerService.recordMovementInTx(tx, {
            restaurantId: params.restaurantId,
            actorUserId: params.actorUserId,
            storageLocationId: params.storageLocationId,
            itemId: orderItem.itemId,
            movementType: "purchase",
            quantityDelta: acceptedInBaseUnit,
            unitCostMinor: input.invoicedUnitCostMinor,
            currency: orderItem.currency,
            note: `central goods received note ${note.id}`,
          });
        }

        items.push({
          id: line.id,
          centralPurchaseOrderAllocationId: line.centralPurchaseOrderAllocationId,
          itemId: line.itemId,
          deliveredQuantity: line.deliveredQuantity,
          rejectedQuantity: line.rejectedQuantity,
          acceptedQuantity,
          rejectionReasonCode: line.rejectionReasonCode,
          invoicedUnitCostMinor: line.invoicedUnitCostMinor,
          orderedUnitCostMinor: orderItem.unitCostMinor,
          priceDifferenceMinor: line.invoicedUnitCostMinor - orderItem.unitCostMinor,
          currency: line.currency,
          createdAt: line.createdAt,
        });
      }

      await this.centralPurchaseOrdersService.recomputeStatusInTx(tx, params.restaurantId, order.id);

      await this.auditLogService.record(
        {
          restaurantId: params.restaurantId,
          branchId: params.branchId,
          actorUserId: params.actorUserId,
          action: "central_goods_received_note.recorded",
          targetType: "central_goods_received_note",
          targetId: note.id,
          metadata: { centralPurchaseOrderId: order.id, itemCount: items.length },
        },
        tx,
      );

      return { ...note, items };
    });
  }

  async get(params: { restaurantId: string; centralGoodsReceivedNoteId: string }): Promise<CentralGoodsReceivedNoteRecord> {
    return withTenant(this.db, { restaurantId: params.restaurantId }, async (tx) => {
      const noteRows = await tx.select().from(schema.centralGoodsReceivedNotes).where(eq(schema.centralGoodsReceivedNotes.id, params.centralGoodsReceivedNoteId));
      const note = noteRows[0];
      if (!note) throw new NotFoundException("Central goods received note not found");
      return this.buildRecord(tx, note);
    });
  }

  async listForCentralPurchaseOrder(params: { restaurantId: string; centralPurchaseOrderId: string }): Promise<CentralGoodsReceivedNoteRecord[]> {
    return withTenant(this.db, { restaurantId: params.restaurantId }, async (tx) => {
      const notes = await tx.select().from(schema.centralGoodsReceivedNotes).where(eq(schema.centralGoodsReceivedNotes.centralPurchaseOrderId, params.centralPurchaseOrderId));
      const results: CentralGoodsReceivedNoteRecord[] = [];
      for (const note of notes) {
        results.push(await this.buildRecord(tx, note));
      }
      return results;
    });
  }

  private async buildRecord(tx: Database, note: typeof schema.centralGoodsReceivedNotes.$inferSelect): Promise<CentralGoodsReceivedNoteRecord> {
    const lineRows = await tx.select().from(schema.centralGoodsReceivedNoteItems).where(eq(schema.centralGoodsReceivedNoteItems.centralGoodsReceivedNoteId, note.id));
    const allocationIds = [...new Set(lineRows.map((row) => row.centralPurchaseOrderAllocationId))];
    const allocationRows = allocationIds.length > 0 ? await tx.select().from(schema.centralPurchaseOrderAllocations).where(inArray(schema.centralPurchaseOrderAllocations.id, allocationIds)) : [];
    const allocationById = new Map(allocationRows.map((a) => [a.id, a]));

    const itemIds = [...new Set(allocationRows.map((a) => a.centralPurchaseOrderItemId))];
    const orderItemRows = itemIds.length > 0 ? await tx.select().from(schema.centralPurchaseOrderItems).where(inArray(schema.centralPurchaseOrderItems.id, itemIds)) : [];
    const orderItemById = new Map(orderItemRows.map((i) => [i.id, i]));

    const items: CentralGoodsReceivedNoteItemRecord[] = lineRows.map((line) => {
      const allocation = allocationById.get(line.centralPurchaseOrderAllocationId);
      const orderItem = allocation ? orderItemById.get(allocation.centralPurchaseOrderItemId) : undefined;
      return {
        id: line.id,
        centralPurchaseOrderAllocationId: line.centralPurchaseOrderAllocationId,
        itemId: line.itemId,
        deliveredQuantity: line.deliveredQuantity,
        rejectedQuantity: line.rejectedQuantity,
        acceptedQuantity: line.deliveredQuantity - line.rejectedQuantity,
        rejectionReasonCode: line.rejectionReasonCode,
        invoicedUnitCostMinor: line.invoicedUnitCostMinor,
        orderedUnitCostMinor: orderItem?.unitCostMinor ?? 0n,
        priceDifferenceMinor: line.invoicedUnitCostMinor - (orderItem?.unitCostMinor ?? 0n),
        currency: line.currency,
        createdAt: line.createdAt,
      };
    });
    return { ...note, items };
  }
}
