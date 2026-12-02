import { BadRequestException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { and, desc, eq, inArray } from "drizzle-orm";
import { schema, withTenant, type Database } from "@mezbaan/db";
import { AuditLogService } from "./audit-log.service.js";
import { decodeCursor, seekCondition, toPage, type CursorFields, type Page } from "./cursor-pagination.js";
import { DATABASE } from "./db.module.js";
import { ManagerPinService } from "./manager-pin.service.js";

export type CentralPurchaseOrderStatus = "draft" | "approved" | "sent" | "partly_received" | "closed";

export interface CentralPurchaseOrderAllocationRecord {
  id: string;
  branchId: string;
  quantity: number;
  receivedQuantity: number;
}

export interface CentralPurchaseOrderItemRecord {
  id: string;
  itemId: string;
  unitId: string;
  unitCostMinor: bigint;
  currency: string;
  allocations: CentralPurchaseOrderAllocationRecord[];
}

export interface CentralPurchaseOrderRecord {
  id: string;
  supplierId: string;
  status: CentralPurchaseOrderStatus;
  currency: string;
  note: string | null;
  createdByUserId: string;
  approvedByUserId: string | null;
  approvedAt: Date | null;
  sentAt: Date | null;
  closedAt: Date | null;
  items: CentralPurchaseOrderItemRecord[];
  createdAt: Date;
  updatedAt: Date;
}

export interface CentralPurchaseOrderAllocationInput {
  branchId: string;
  quantity: number;
}

export interface CentralPurchaseOrderItemInput {
  itemId: string;
  unitId: string;
  unitCostMinor: bigint;
  allocations: CentralPurchaseOrderAllocationInput[];
}

export interface CreateCentralPurchaseOrderParams {
  restaurantId: string;
  actorUserId: string;
  supplierId: string;
  currency: string;
  note?: string;
  items: CentralPurchaseOrderItemInput[];
}

export interface ApproveCentralPurchaseOrderParams {
  restaurantId: string;
  actorUserId: string;
  centralPurchaseOrderId: string;
  managerUserId: string;
  managerPin: string;
}

export interface MarkCentralPurchaseOrderSentParams {
  restaurantId: string;
  actorUserId: string;
  centralPurchaseOrderId: string;
}

export interface ListCentralPurchaseOrdersParams {
  restaurantId: string;
  supplierId?: string;
  status?: CentralPurchaseOrderStatus;
  cursor?: string;
  limit?: number;
}

const DEFAULT_LIST_LIMIT = 20;
const CPO_NOT_FOUND = "Central purchase order not found";
const SUPPLIER_NOT_FOUND = "Supplier not found";
const UNIT_NOT_FOUND = "Unit not found";
const ITEM_NOT_FOUND = "Inventory item not found";
const BRANCH_NOT_FOUND = "Branch not found";
const ITEMS_REQUIRED = "a central purchase order must have at least one item";
const ALLOCATIONS_REQUIRED = "each item must be allocated to at least one branch";
const DUPLICATE_ALLOCATION_BRANCH = "each item can only be allocated to a given branch once — combine quantities into a single allocation instead";
const NOT_DRAFT_FOR_APPROVAL = "only a draft central purchase order can be approved";
const NOT_APPROVED_FOR_SENDING = "only an approved central purchase order can be marked sent";

/**
 * P4-13: a restaurant-wide order placed once with a supplier and split
 * across however many branches need it — see central-purchase-orders.ts's
 * own docs for why this is a separate document from purchase_orders.ts
 * rather than that table with a nullable branchId. Same status lifecycle
 * and ManagerPinService-gated approval as PurchaseOrdersService (reusing
 * `purchasing.po.approve`, not a new permission — the concern is
 * identical, only the document shape differs).
 */
@Injectable()
export class CentralPurchaseOrdersService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly auditLogService: AuditLogService,
    private readonly managerPinService: ManagerPinService,
  ) {}

  async create(params: CreateCentralPurchaseOrderParams): Promise<CentralPurchaseOrderRecord> {
    if (params.items.length === 0) throw new BadRequestException(ITEMS_REQUIRED);
    for (const item of params.items) {
      if (item.allocations.length === 0) throw new BadRequestException(ALLOCATIONS_REQUIRED);
      if (new Set(item.allocations.map((a) => a.branchId)).size !== item.allocations.length) throw new BadRequestException(DUPLICATE_ALLOCATION_BRANCH);
    }

    return withTenant(this.db, { restaurantId: params.restaurantId }, async (tx) => {
      const supplierRows = await tx.select({ id: schema.suppliers.id }).from(schema.suppliers).where(eq(schema.suppliers.id, params.supplierId));
      if (supplierRows.length === 0) throw new NotFoundException(SUPPLIER_NOT_FOUND);

      await this.requireValidItems(tx, params.items);

      const orderRows = await tx
        .insert(schema.centralPurchaseOrders)
        .values({ restaurantId: params.restaurantId, supplierId: params.supplierId, currency: params.currency, note: params.note ?? null, createdByUserId: params.actorUserId })
        .returning();
      const order = orderRows[0];
      if (!order) throw new Error("create: central purchase order insert returned no row");

      const items = await this.insertItems(tx, params.restaurantId, order.id, params.currency, params.items);

      await this.auditLogService.record(
        {
          restaurantId: params.restaurantId,
          actorUserId: params.actorUserId,
          action: "central_purchase_order.created",
          targetType: "central_purchase_order",
          targetId: order.id,
          metadata: { supplierId: params.supplierId, itemCount: items.length },
        },
        tx,
      );
      return { ...order, items };
    });
  }

  async approve(params: ApproveCentralPurchaseOrderParams): Promise<CentralPurchaseOrderRecord> {
    return withTenant(this.db, { restaurantId: params.restaurantId }, async (tx) => {
      const order = await this.requireOrder(tx, params.centralPurchaseOrderId);
      if (order.status !== "draft") throw new BadRequestException(NOT_DRAFT_FOR_APPROVAL);

      await this.managerPinService.approve({
        restaurantId: params.restaurantId,
        branchId: null,
        managerUserId: params.managerUserId,
        pin: params.managerPin,
        requiredPermission: "purchasing.po.approve",
        action: "central_purchase_order.approve",
      });

      const rows = await tx
        .update(schema.centralPurchaseOrders)
        .set({ status: "approved", approvedByUserId: params.managerUserId, approvedAt: new Date(), updatedAt: new Date() })
        .where(eq(schema.centralPurchaseOrders.id, order.id))
        .returning();
      const updated = rows[0]!;

      await this.auditLogService.record(
        { restaurantId: params.restaurantId, actorUserId: params.actorUserId, action: "central_purchase_order.approved", targetType: "central_purchase_order", targetId: order.id, metadata: { approvedByUserId: params.managerUserId } },
        tx,
      );
      return { ...updated, items: await this.listItems(tx, order.id) };
    });
  }

  async markSent(params: MarkCentralPurchaseOrderSentParams): Promise<CentralPurchaseOrderRecord> {
    return withTenant(this.db, { restaurantId: params.restaurantId }, async (tx) => {
      const order = await this.requireOrder(tx, params.centralPurchaseOrderId);
      if (order.status !== "approved") throw new BadRequestException(NOT_APPROVED_FOR_SENDING);

      const rows = await tx
        .update(schema.centralPurchaseOrders)
        .set({ status: "sent", sentAt: new Date(), updatedAt: new Date() })
        .where(eq(schema.centralPurchaseOrders.id, order.id))
        .returning();
      const updated = rows[0]!;

      await this.auditLogService.record(
        { restaurantId: params.restaurantId, actorUserId: params.actorUserId, action: "central_purchase_order.sent", targetType: "central_purchase_order", targetId: order.id },
        tx,
      );
      return { ...updated, items: await this.listItems(tx, order.id) };
    });
  }

  async get(params: { restaurantId: string; centralPurchaseOrderId: string }): Promise<CentralPurchaseOrderRecord> {
    return withTenant(this.db, { restaurantId: params.restaurantId }, async (tx) => {
      const order = await this.requireOrder(tx, params.centralPurchaseOrderId);
      return { ...order, items: await this.listItems(tx, order.id) };
    });
  }

  async list(params: ListCentralPurchaseOrdersParams): Promise<Page<Omit<CentralPurchaseOrderRecord, "items">>> {
    const limit = params.limit ?? DEFAULT_LIST_LIMIT;
    const after: CursorFields | undefined = params.cursor !== undefined ? decodeCursor(params.cursor) : undefined;
    const rows = await withTenant(this.db, { restaurantId: params.restaurantId }, (tx) =>
      tx
        .select()
        .from(schema.centralPurchaseOrders)
        .where(
          and(
            params.supplierId !== undefined ? eq(schema.centralPurchaseOrders.supplierId, params.supplierId) : undefined,
            params.status !== undefined ? eq(schema.centralPurchaseOrders.status, params.status) : undefined,
            seekCondition(schema.centralPurchaseOrders.createdAt, schema.centralPurchaseOrders.id, after),
          ),
        )
        .orderBy(desc(schema.centralPurchaseOrders.createdAt), desc(schema.centralPurchaseOrders.id))
        .limit(limit + 1),
    );
    return toPage(rows, limit, (row) => ({ createdAt: row.createdAt, id: row.id }));
  }

  /** Internal — GoodsReceivedNotesService-equivalent `recomputeStatus` for
   * the central side, exposed for CentralGoodsReceivedNotesService to call
   * in the same transaction as recording a delivery. Compares every
   * allocation on every item against its own quantity, same aggregate
   * reasoning purchase_orders.ts's own status already uses one level up. */
  async recomputeStatusInTx(tx: Database, restaurantId: string, centralPurchaseOrderId: string): Promise<void> {
    const itemRows = await tx.select({ id: schema.centralPurchaseOrderItems.id }).from(schema.centralPurchaseOrderItems).where(eq(schema.centralPurchaseOrderItems.centralPurchaseOrderId, centralPurchaseOrderId));
    const itemIds = itemRows.map((row) => row.id);
    if (itemIds.length === 0) return;

    const allocations = await tx.select().from(schema.centralPurchaseOrderAllocations).where(inArray(schema.centralPurchaseOrderAllocations.centralPurchaseOrderItemId, itemIds));
    const allFullyReceived = allocations.every((a) => a.receivedQuantity >= a.quantity);
    const anyReceived = allocations.some((a) => a.receivedQuantity > 0);

    const newStatus = allFullyReceived ? "closed" : anyReceived ? "partly_received" : undefined;
    if (!newStatus) return;

    await tx
      .update(schema.centralPurchaseOrders)
      .set({ status: newStatus, closedAt: newStatus === "closed" ? new Date() : undefined, updatedAt: new Date() })
      .where(eq(schema.centralPurchaseOrders.id, centralPurchaseOrderId));
  }

  private async requireOrder(tx: Database, centralPurchaseOrderId: string): Promise<typeof schema.centralPurchaseOrders.$inferSelect> {
    const rows = await tx.select().from(schema.centralPurchaseOrders).where(eq(schema.centralPurchaseOrders.id, centralPurchaseOrderId));
    const order = rows[0];
    if (!order) throw new NotFoundException(CPO_NOT_FOUND);
    return order;
  }

  private async listItems(tx: Database, centralPurchaseOrderId: string): Promise<CentralPurchaseOrderItemRecord[]> {
    const itemRows = await tx.select().from(schema.centralPurchaseOrderItems).where(eq(schema.centralPurchaseOrderItems.centralPurchaseOrderId, centralPurchaseOrderId));
    if (itemRows.length === 0) return [];

    const allocationRows = await tx
      .select()
      .from(schema.centralPurchaseOrderAllocations)
      .where(inArray(schema.centralPurchaseOrderAllocations.centralPurchaseOrderItemId, itemRows.map((row) => row.id)));
    const allocationsByItemId = new Map<string, CentralPurchaseOrderAllocationRecord[]>();
    for (const allocation of allocationRows) {
      const list = allocationsByItemId.get(allocation.centralPurchaseOrderItemId) ?? [];
      list.push({ id: allocation.id, branchId: allocation.branchId, quantity: allocation.quantity, receivedQuantity: allocation.receivedQuantity });
      allocationsByItemId.set(allocation.centralPurchaseOrderItemId, list);
    }

    return itemRows.map((row) => ({ ...row, allocations: allocationsByItemId.get(row.id) ?? [] }));
  }

  private async requireValidItems(tx: Database, items: CentralPurchaseOrderItemInput[]): Promise<void> {
    for (const item of items) {
      if (item.unitCostMinor < 0n) throw new BadRequestException("unitCostMinor must not be negative");
      for (const allocation of item.allocations) {
        if (allocation.quantity <= 0) throw new BadRequestException("quantity must be positive");
      }

      const itemRows = await tx.select({ id: schema.inventoryItems.id }).from(schema.inventoryItems).where(eq(schema.inventoryItems.id, item.itemId));
      if (itemRows.length === 0) throw new NotFoundException(ITEM_NOT_FOUND);

      const unitRows = await tx.select({ id: schema.units.id }).from(schema.units).where(eq(schema.units.id, item.unitId));
      if (unitRows.length === 0) throw new NotFoundException(UNIT_NOT_FOUND);

      const branchIds = [...new Set(item.allocations.map((a) => a.branchId))];
      const branchRows = await tx.select({ id: schema.branches.id }).from(schema.branches).where(inArray(schema.branches.id, branchIds));
      if (branchRows.length !== branchIds.length) throw new NotFoundException(BRANCH_NOT_FOUND);
    }
  }

  private async insertItems(
    tx: Database,
    restaurantId: string,
    centralPurchaseOrderId: string,
    currency: string,
    items: CentralPurchaseOrderItemInput[],
  ): Promise<CentralPurchaseOrderItemRecord[]> {
    const result: CentralPurchaseOrderItemRecord[] = [];
    for (const item of items) {
      const itemRows = await tx
        .insert(schema.centralPurchaseOrderItems)
        .values({ restaurantId, centralPurchaseOrderId, itemId: item.itemId, unitId: item.unitId, unitCostMinor: item.unitCostMinor, currency })
        .returning();
      const itemRow = itemRows[0]!;

      const allocationRows = await tx
        .insert(schema.centralPurchaseOrderAllocations)
        .values(item.allocations.map((a) => ({ restaurantId, centralPurchaseOrderItemId: itemRow.id, branchId: a.branchId, quantity: a.quantity })))
        .returning();

      result.push({ ...itemRow, allocations: allocationRows.map((a) => ({ id: a.id, branchId: a.branchId, quantity: a.quantity, receivedQuantity: a.receivedQuantity })) });
    }
    return result;
  }
}
