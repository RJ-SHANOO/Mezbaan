import { BadRequestException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { and, desc, eq, inArray } from "drizzle-orm";
import { schema, withTenant, type Database } from "@mezbaan/db";
import { AuditLogService } from "./audit-log.service.js";
import { DATABASE } from "./db.module.js";
import { OrderItemsService } from "./order-items.service.js";

export interface QrOrderSubmissionItemRecord {
  id: string;
  productId: string | null;
  variantId: string | null;
  name: string;
  quantity: number;
  notes: string | null;
}

export interface QrOrderSubmissionRecord {
  id: string;
  branchId: string;
  orderId: string;
  tableName: string;
  status: "pending" | "approved" | "rejected";
  items: QrOrderSubmissionItemRecord[];
  submittedAt: Date;
  approvedByUserId: string | null;
  approvedAt: Date | null;
  rejectedByUserId: string | null;
  rejectedAt: Date | null;
  rejectionReason: string | null;
}

export interface ListQrOrderSubmissionsParams {
  restaurantId: string;
  branchId?: string;
  status?: "pending" | "approved" | "rejected";
}

export interface ApproveQrOrderSubmissionParams {
  restaurantId: string;
  actorUserId: string;
  submissionId: string;
}

export interface RejectQrOrderSubmissionParams {
  restaurantId: string;
  actorUserId: string;
  submissionId: string;
  reason?: string;
}

const SUBMISSION_NOT_FOUND = "QR order submission not found";
const NOT_PENDING = "This QR order submission has already been reviewed";

/**
 * P4-02: the cashier-facing review queue for P4-01's QR orders. One row
 * per `POST /qr/orders` call (`QrOrderingService.placeOrder`), carrying
 * exactly the items that call added (`order_items.qrOrderSubmissionId`) —
 * approving fires those items to the kitchen (reusing P2-15's own
 * `OrderItemsService.fireItems`, nothing new to build there); rejecting
 * removes them from the order outright (`OrderItemsService.removeItem`) —
 * nothing was ever billed or sent to the kitchen for a submission still
 * `"pending"`, so there's nothing to compensate, only to undo.
 */
@Injectable()
export class QrOrderSubmissionsService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly auditLogService: AuditLogService,
    private readonly orderItemsService: OrderItemsService,
  ) {}

  async list(params: ListQrOrderSubmissionsParams): Promise<QrOrderSubmissionRecord[]> {
    return withTenant(this.db, { restaurantId: params.restaurantId }, async (tx) => {
      const submissions = await tx
        .select()
        .from(schema.qrOrderSubmissions)
        .where(
          and(
            params.branchId !== undefined ? eq(schema.qrOrderSubmissions.branchId, params.branchId) : undefined,
            params.status !== undefined ? eq(schema.qrOrderSubmissions.status, params.status) : undefined,
          ),
        )
        .orderBy(desc(schema.qrOrderSubmissions.submittedAt));
      if (submissions.length === 0) return [];

      const orderIds = [...new Set(submissions.map((submission) => submission.orderId))];
      const orders = await tx.select({ id: schema.orders.id, tableId: schema.orders.tableId }).from(schema.orders).where(inArray(schema.orders.id, orderIds));
      return this.hydrate(tx, submissions, orders);
    });
  }

  async approve(params: ApproveQrOrderSubmissionParams): Promise<QrOrderSubmissionRecord> {
    return withTenant(this.db, { restaurantId: params.restaurantId }, async (tx) => {
      const submission = await this.requirePending(tx, params.submissionId);

      const itemRows = await tx.select({ id: schema.orderItems.id }).from(schema.orderItems).where(eq(schema.orderItems.qrOrderSubmissionId, submission.id));
      if (itemRows.length > 0) {
        await this.orderItemsService.fireItems({ restaurantId: params.restaurantId, actorUserId: params.actorUserId, orderId: submission.orderId, itemIds: itemRows.map((row) => row.id) });
      }

      const rows = await tx
        .update(schema.qrOrderSubmissions)
        .set({ status: "approved", approvedByUserId: params.actorUserId, approvedAt: new Date() })
        .where(eq(schema.qrOrderSubmissions.id, submission.id))
        .returning();
      const updated = rows[0];
      if (!updated) throw new Error("approve: update returned no row");

      await this.auditLogService.record(
        { restaurantId: params.restaurantId, branchId: submission.branchId, actorUserId: params.actorUserId, action: "qr_order_submission.approved", targetType: "qr_order_submission", targetId: submission.id },
        tx,
      );

      return this.hydrateOne(tx, updated);
    });
  }

  async reject(params: RejectQrOrderSubmissionParams): Promise<QrOrderSubmissionRecord> {
    return withTenant(this.db, { restaurantId: params.restaurantId }, async (tx) => {
      const submission = await this.requirePending(tx, params.submissionId);

      const itemRows = await tx.select({ id: schema.orderItems.id }).from(schema.orderItems).where(eq(schema.orderItems.qrOrderSubmissionId, submission.id));
      for (const item of itemRows) {
        await this.orderItemsService.removeItem({ restaurantId: params.restaurantId, actorUserId: params.actorUserId, orderId: submission.orderId, itemId: item.id });
      }

      const rows = await tx
        .update(schema.qrOrderSubmissions)
        .set({ status: "rejected", rejectedByUserId: params.actorUserId, rejectedAt: new Date(), rejectionReason: params.reason ?? null })
        .where(eq(schema.qrOrderSubmissions.id, submission.id))
        .returning();
      const updated = rows[0];
      if (!updated) throw new Error("reject: update returned no row");

      await this.auditLogService.record(
        {
          restaurantId: params.restaurantId,
          branchId: submission.branchId,
          actorUserId: params.actorUserId,
          action: "qr_order_submission.rejected",
          targetType: "qr_order_submission",
          targetId: submission.id,
          metadata: params.reason ? { reason: params.reason } : undefined,
        },
        tx,
      );

      return this.hydrateOne(tx, updated);
    });
  }

  private async requirePending(tx: Database, submissionId: string): Promise<typeof schema.qrOrderSubmissions.$inferSelect> {
    const rows = await tx.select().from(schema.qrOrderSubmissions).where(eq(schema.qrOrderSubmissions.id, submissionId));
    const submission = rows[0];
    if (!submission) throw new NotFoundException(SUBMISSION_NOT_FOUND);
    if (submission.status !== "pending") throw new BadRequestException(NOT_PENDING);
    return submission;
  }

  private async hydrateOne(tx: Database, submission: typeof schema.qrOrderSubmissions.$inferSelect): Promise<QrOrderSubmissionRecord> {
    const results = await this.hydrate(tx, [submission], await tx.select({ id: schema.orders.id, tableId: schema.orders.tableId }).from(schema.orders).where(eq(schema.orders.id, submission.orderId)));
    return results[0]!;
  }

  private async hydrate(
    tx: Database,
    submissions: (typeof schema.qrOrderSubmissions.$inferSelect)[],
    orders: { id: string; tableId: string | null }[],
  ): Promise<QrOrderSubmissionRecord[]> {
    const tableIdByOrderId = new Map(orders.map((order) => [order.id, order.tableId]));
    const tableIds = [...new Set(orders.map((order) => order.tableId).filter((id): id is string => id !== null))];
    const tables = tableIds.length === 0 ? [] : await tx.select({ id: schema.diningTables.id, name: schema.diningTables.name }).from(schema.diningTables).where(inArray(schema.diningTables.id, tableIds));
    const tableNameById = new Map(tables.map((table) => [table.id, table.name]));

    const submissionIds = submissions.map((submission) => submission.id);
    const allItems = submissionIds.length === 0 ? [] : await tx.select().from(schema.orderItems).where(inArray(schema.orderItems.qrOrderSubmissionId, submissionIds));

    const productIds = [...new Set(allItems.flatMap((item) => (item.productId ? [item.productId] : [])))];
    const variantIds = [...new Set(allItems.flatMap((item) => (item.variantId ? [item.variantId] : [])))];
    const [products, variants] = await Promise.all([
      productIds.length === 0 ? [] : tx.select({ id: schema.products.id, name: schema.products.name }).from(schema.products).where(inArray(schema.products.id, productIds)),
      variantIds.length === 0 ? [] : tx.select({ id: schema.productVariants.id, name: schema.productVariants.name }).from(schema.productVariants).where(inArray(schema.productVariants.id, variantIds)),
    ]);
    const productNameById = new Map(products.map((product) => [product.id, product.name]));
    const variantNameById = new Map(variants.map((variant) => [variant.id, variant.name]));

    const itemsBySubmission = new Map<string, QrOrderSubmissionItemRecord[]>();
    for (const item of allItems) {
      if (!item.qrOrderSubmissionId) continue;
      const name = (item.productId ? productNameById.get(item.productId) : item.variantId ? variantNameById.get(item.variantId) : undefined) ?? "Item";
      const list = itemsBySubmission.get(item.qrOrderSubmissionId) ?? [];
      list.push({ id: item.id, productId: item.productId, variantId: item.variantId, name, quantity: item.quantity, notes: item.notes });
      itemsBySubmission.set(item.qrOrderSubmissionId, list);
    }

    return submissions.map((submission) => {
      const tableId = tableIdByOrderId.get(submission.orderId) ?? null;
      return {
        id: submission.id,
        branchId: submission.branchId,
        orderId: submission.orderId,
        tableName: (tableId && tableNameById.get(tableId)) ?? "",
        status: submission.status,
        items: itemsBySubmission.get(submission.id) ?? [],
        submittedAt: submission.submittedAt,
        approvedByUserId: submission.approvedByUserId,
        approvedAt: submission.approvedAt,
        rejectedByUserId: submission.rejectedByUserId,
        rejectedAt: submission.rejectedAt,
        rejectionReason: submission.rejectionReason,
      };
    });
  }
}
