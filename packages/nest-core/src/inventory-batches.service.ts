import { BadRequestException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { and, asc, eq, gt, isNotNull, lte } from "drizzle-orm";
import { schema, withTenant, type Database } from "@mezbaan/db";
import { AuditLogService } from "./audit-log.service.js";
import { DATABASE } from "./db.module.js";
import { StockLedgerService, type StockMovementRecord } from "./stock-ledger.service.js";

export interface InventoryBatchRecord {
  id: string;
  branchId: string;
  storageLocationId: string;
  itemId: string;
  batchNumber: string | null;
  expiryDate: string | null;
  receivedQuantity: number;
  remainingQuantity: number;
  unitCostMinor: bigint | null;
  currency: string | null;
  goodsReceivedNoteId: string | null;
  receivedByUserId: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface ReceiveBatchParams {
  restaurantId: string;
  actorUserId: string;
  storageLocationId: string;
  itemId: string;
  quantity: number;
  batchNumber?: string;
  expiryDate?: string;
  unitCostMinor?: bigint;
  currency?: string;
  goodsReceivedNoteId?: string;
  /** "purchase" for a real goods-received-note receipt (the default this
   * class itself uses); "adjustment" for a manually created batch with no
   * purchase order behind it — same movement-type convention every other
   * uncategorized stock correction in this codebase already uses. */
  movementType?: "purchase" | "adjustment";
  note?: string;
}

export interface ListBatchesParams {
  restaurantId: string;
  storageLocationId?: string;
  itemId?: string;
  includeExhausted?: boolean;
}

export interface SuggestFefoConsumptionParams {
  restaurantId: string;
  storageLocationId: string;
  itemId: string;
  quantityNeeded: number;
}

export interface FefoAllocationRecord {
  batchId: string;
  batchNumber: string | null;
  expiryDate: string | null;
  quantity: number;
}

export interface FefoSuggestionRecord {
  quantityNeeded: number;
  allocations: FefoAllocationRecord[];
  shortfall: number;
}

export interface GetExpiringBatchesParams {
  restaurantId: string;
  branchId?: string;
  withinDays?: number;
}

export interface ExpiringBatchRecord extends InventoryBatchRecord {
  daysUntilExpiry: number;
}

const ITEM_NOT_FOUND = "Inventory item not found";
const LOCATION_NOT_FOUND = "Storage location not found";
const QUANTITY_POSITIVE = "quantity must be positive";
const DEFAULT_EXPIRY_ALERT_WINDOW_DAYS = 7;
const MS_PER_DAY = 86_400_000;

/**
 * P4-11: a batch/lot of a `tracksExpiry` item, and the primitives built on
 * top of it — receiving a new one, listing what's on hand, a FEFO
 * (first-expiry-first-out) consumption suggestion, and the expiry-alert
 * dashboard read. `receiveBatch` both creates the `inventory_batches` row
 * and records the matching stock_ledger increase in the same transaction
 * (via `StockLedgerService.recordMovementInTx`'s own `batchId` param) —
 * the two always happen together, so there's no window where a batch
 * exists with no corresponding stock, or vice versa.
 *
 * `suggestFefoConsumption` is read-only: it never mutates a batch's
 * `remainingQuantity` itself. A caller that wants to act on the
 * suggestion passes the chosen `batchId` into its own
 * `StockLedgerService.recordMovement` call (one call per batch the
 * suggestion spans) — the actual decrement happens there, in the same
 * place every other stock decrease already goes through, not duplicated
 * here. Consumption flows that actually want FEFO-ordered decrements
 * (sales, production, a void's wastage disposition) go through
 * `consumeStockWithFefo` in stock-deduction-shared.ts instead of calling
 * this directly — that helper calls `suggestFefoConsumptionInTx`, then
 * drives one `StockLedgerService.recordMovementInTx` per allocation so
 * each one stamps its own `batchId` and decrements that batch's own
 * `remainingQuantity`.
 */
@Injectable()
export class InventoryBatchesService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly auditLogService: AuditLogService,
    private readonly stockLedgerService: StockLedgerService,
  ) {}

  async receiveBatch(params: ReceiveBatchParams): Promise<{ batch: InventoryBatchRecord; movement: StockMovementRecord }> {
    return withTenant(this.db, { restaurantId: params.restaurantId }, (tx) => this.receiveBatchInTx(tx, params));
  }

  /** Same as `receiveBatch`, but runs inside a `tx` the caller already has
   * open — for GoodsReceivedNotesService, which needs the batch creation
   * and every other line on the same note to commit as one unit. */
  async receiveBatchInTx(tx: Database, params: ReceiveBatchParams): Promise<{ batch: InventoryBatchRecord; movement: StockMovementRecord }> {
    if (params.quantity <= 0) throw new BadRequestException(QUANTITY_POSITIVE);

    await this.requireItem(tx, params.itemId);
    const location = await this.requireLocation(tx, params.storageLocationId);

    const batchRows = await tx
      .insert(schema.inventoryBatches)
      .values({
        restaurantId: params.restaurantId,
        branchId: location.branchId,
        storageLocationId: params.storageLocationId,
        itemId: params.itemId,
        batchNumber: params.batchNumber ?? null,
        expiryDate: params.expiryDate ?? null,
        receivedQuantity: params.quantity,
        remainingQuantity: params.quantity,
        unitCostMinor: params.unitCostMinor ?? null,
        currency: params.currency ?? null,
        goodsReceivedNoteId: params.goodsReceivedNoteId ?? null,
        receivedByUserId: params.actorUserId,
      })
      .returning();
    const batch = batchRows[0];
    if (!batch) throw new Error("receiveBatch: insert returned no row");

    const movement = await this.stockLedgerService.recordMovementInTx(tx, {
      restaurantId: params.restaurantId,
      actorUserId: params.actorUserId,
      storageLocationId: params.storageLocationId,
      itemId: params.itemId,
      movementType: params.movementType ?? "purchase",
      quantityDelta: params.quantity,
      unitCostMinor: params.unitCostMinor,
      currency: params.currency,
      batchId: batch.id,
      note: params.note,
    });

    await this.auditLogService.record(
      {
        restaurantId: params.restaurantId,
        branchId: location.branchId,
        actorUserId: params.actorUserId,
        action: "inventory_batch.received",
        targetType: "inventory_batch",
        targetId: batch.id,
        metadata: { itemId: params.itemId, storageLocationId: params.storageLocationId, quantity: params.quantity, expiryDate: params.expiryDate ?? null },
      },
      tx,
    );

    return { batch, movement };
  }

  async list(params: ListBatchesParams): Promise<InventoryBatchRecord[]> {
    return withTenant(this.db, { restaurantId: params.restaurantId }, (tx) =>
      tx
        .select()
        .from(schema.inventoryBatches)
        .where(
          and(
            params.storageLocationId !== undefined ? eq(schema.inventoryBatches.storageLocationId, params.storageLocationId) : undefined,
            params.itemId !== undefined ? eq(schema.inventoryBatches.itemId, params.itemId) : undefined,
            params.includeExhausted ? undefined : gt(schema.inventoryBatches.remainingQuantity, 0),
          ),
        )
        .orderBy(asc(schema.inventoryBatches.expiryDate), asc(schema.inventoryBatches.createdAt)),
    );
  }

  /** Pure read — see this class's own docs for why it never mutates anything. Earliest expiry first; a batch with no expiry date sorts last, since there's no urgency to a date that isn't there. A batch already at or below zero remaining is never suggested. */
  async suggestFefoConsumption(params: SuggestFefoConsumptionParams): Promise<FefoSuggestionRecord> {
    return withTenant(this.db, { restaurantId: params.restaurantId }, (tx) => this.suggestFefoConsumptionInTx(tx, params));
  }

  /** Same as `suggestFefoConsumption`, but runs inside a `tx` the caller
   * already has open — for a consumption flow (a sale, a production batch,
   * a void's wastage disposition) that needs this suggestion and then the
   * actual per-batch stock_ledger decrements to all commit as one atomic
   * unit. See `consumeStockWithFefo` in stock-deduction-shared.ts, the
   * actual caller every one of those flows goes through. */
  async suggestFefoConsumptionInTx(tx: Database, params: SuggestFefoConsumptionParams): Promise<FefoSuggestionRecord> {
    if (params.quantityNeeded <= 0) throw new BadRequestException(QUANTITY_POSITIVE);

    const batches = await tx
      .select()
      .from(schema.inventoryBatches)
      .where(
        and(
          eq(schema.inventoryBatches.storageLocationId, params.storageLocationId),
          eq(schema.inventoryBatches.itemId, params.itemId),
          gt(schema.inventoryBatches.remainingQuantity, 0),
        ),
      )
      .orderBy(asc(schema.inventoryBatches.expiryDate), asc(schema.inventoryBatches.createdAt));

    const allocations: FefoAllocationRecord[] = [];
    let remaining = params.quantityNeeded;
    for (const batch of batches) {
      if (remaining <= 0) break;
      const quantity = Math.min(remaining, batch.remainingQuantity);
      allocations.push({ batchId: batch.id, batchNumber: batch.batchNumber, expiryDate: batch.expiryDate, quantity });
      remaining -= quantity;
    }

    return { quantityNeeded: params.quantityNeeded, allocations, shortfall: Math.max(remaining, 0) };
  }

  /** A dashboard read, not a push notification — same convention
   * ParLevelsService.listLowStock already established for "is this low
   * right now." Catches both already-expired batches (daysUntilExpiry
   * negative) and ones expiring soon, since both are worth a human's
   * attention; a batch already fully consumed is excluded — there's
   * nothing left to act on. */
  async getExpiringBatches(params: GetExpiringBatchesParams): Promise<ExpiringBatchRecord[]> {
    const withinDays = params.withinDays ?? DEFAULT_EXPIRY_ALERT_WINDOW_DAYS;
    const today = new Date();
    const todayDateOnly = today.toISOString().slice(0, 10);
    const cutoff = new Date(today.getTime() + withinDays * MS_PER_DAY).toISOString().slice(0, 10);

    const rows = await withTenant(this.db, { restaurantId: params.restaurantId }, (tx) =>
      tx
        .select()
        .from(schema.inventoryBatches)
        .where(
          and(
            params.branchId !== undefined ? eq(schema.inventoryBatches.branchId, params.branchId) : undefined,
            isNotNull(schema.inventoryBatches.expiryDate),
            lte(schema.inventoryBatches.expiryDate, cutoff),
            gt(schema.inventoryBatches.remainingQuantity, 0),
          ),
        )
        .orderBy(asc(schema.inventoryBatches.expiryDate)),
    );

    return rows.map((row) => ({
      ...row,
      daysUntilExpiry: Math.round((Date.parse(row.expiryDate! + "T00:00:00Z") - Date.parse(todayDateOnly + "T00:00:00Z")) / MS_PER_DAY),
    }));
  }

  private async requireItem(tx: Database, itemId: string): Promise<void> {
    const rows = await tx.select({ id: schema.inventoryItems.id }).from(schema.inventoryItems).where(eq(schema.inventoryItems.id, itemId));
    if (rows.length === 0) throw new NotFoundException(ITEM_NOT_FOUND);
  }

  private async requireLocation(tx: Database, locationId: string): Promise<{ branchId: string }> {
    const rows = await tx.select({ branchId: schema.storageLocations.branchId }).from(schema.storageLocations).where(eq(schema.storageLocations.id, locationId));
    const location = rows[0];
    if (!location) throw new NotFoundException(LOCATION_NOT_FOUND);
    return location;
  }
}
