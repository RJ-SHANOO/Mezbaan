import { BadRequestException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { and, desc, eq } from "drizzle-orm";
import { schema, withTenant, type Database } from "@mezbaan/db";
import { AuditLogService } from "./audit-log.service.js";
import { decodeCursor, seekCondition, toPage, type CursorFields, type Page } from "./cursor-pagination.js";
import { DATABASE } from "./db.module.js";
import { ManagerPinService } from "./manager-pin.service.js";

const DEFAULT_LIST_LIMIT = 20;

export type BranchExpenseStatus = "pending" | "approved" | "rejected";

export interface BranchExpenseRecord {
  id: string;
  branchId: string;
  categoryId: string;
  amountMinor: bigint;
  currency: string;
  description: string | null;
  expenseDate: string;
  status: BranchExpenseStatus;
  submittedByUserId: string;
  submittedAt: Date;
  approvedByUserId: string | null;
  approvedAt: Date | null;
  rejectedByUserId: string | null;
  rejectedAt: Date | null;
  rejectionReason: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateBranchExpenseParams {
  restaurantId: string;
  actorUserId: string;
  branchId: string;
  categoryId: string;
  amountMinor: bigint;
  currency: string;
  description?: string;
  expenseDate: string;
}

export interface UpdateBranchExpenseParams {
  restaurantId: string;
  actorUserId: string;
  expenseId: string;
  categoryId?: string;
  amountMinor?: bigint;
  description?: string | null;
  expenseDate?: string;
}

export interface ListBranchExpensesParams {
  restaurantId: string;
  branchId?: string;
  status?: BranchExpenseStatus;
  cursor?: string;
  limit?: number;
}

export interface ApproveBranchExpenseParams {
  restaurantId: string;
  actorUserId: string;
  expenseId: string;
  managerUserId: string;
  managerPin: string;
}

export interface RejectBranchExpenseParams {
  restaurantId: string;
  actorUserId: string;
  expenseId: string;
  managerUserId: string;
  managerPin: string;
  reason: string;
}

const EXPENSE_NOT_FOUND = "Branch expense not found";
const NOT_PENDING_FOR_EDIT = "only a pending expense can be edited";
const NOT_PENDING_FOR_APPROVAL = "only a pending expense can be approved or rejected";

/**
 * P4-06: a branch's operational expense, working through pending ->
 * approved/rejected. Every expense needs approval regardless of amount —
 * this task names no own-authority limit tier, unlike discounts/wastage,
 * so there's none here either (same always-approve reasoning refunds use).
 * `approve`/`reject` go through ManagerPinService, same established
 * pattern as PurchaseOrdersService.approve/DiscountsService/VoidsService/
 * RefundsService — a manager's own PIN, not just the caller's permission,
 * is what actually authorizes the commit.
 */
@Injectable()
export class BranchExpensesService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly auditLogService: AuditLogService,
    private readonly managerPinService: ManagerPinService,
  ) {}

  async create(params: CreateBranchExpenseParams): Promise<BranchExpenseRecord> {
    return withTenant(this.db, { restaurantId: params.restaurantId }, async (tx) => {
      const rows = await tx
        .insert(schema.branchExpenses)
        .values({
          restaurantId: params.restaurantId,
          branchId: params.branchId,
          categoryId: params.categoryId,
          amountMinor: params.amountMinor,
          currency: params.currency,
          description: params.description ?? null,
          expenseDate: params.expenseDate,
          submittedByUserId: params.actorUserId,
        })
        .returning();
      const expense = rows[0];
      if (!expense) throw new Error("create: branch expense insert returned no row");

      await this.auditLogService.record(
        { restaurantId: params.restaurantId, branchId: params.branchId, actorUserId: params.actorUserId, action: "branch_expense.created", targetType: "branch_expense", targetId: expense.id },
        tx,
      );
      return expense;
    });
  }

  async list(params: ListBranchExpensesParams): Promise<Page<BranchExpenseRecord>> {
    const limit = params.limit ?? DEFAULT_LIST_LIMIT;
    const after: CursorFields | undefined = params.cursor !== undefined ? decodeCursor(params.cursor) : undefined;
    const rows = await withTenant(this.db, { restaurantId: params.restaurantId }, (tx) =>
      tx
        .select()
        .from(schema.branchExpenses)
        .where(
          and(
            eq(schema.branchExpenses.restaurantId, params.restaurantId),
            params.branchId !== undefined ? eq(schema.branchExpenses.branchId, params.branchId) : undefined,
            params.status !== undefined ? eq(schema.branchExpenses.status, params.status) : undefined,
            seekCondition(schema.branchExpenses.createdAt, schema.branchExpenses.id, after),
          ),
        )
        .orderBy(desc(schema.branchExpenses.createdAt), desc(schema.branchExpenses.id))
        .limit(limit + 1),
    );
    return toPage(rows, limit, (row) => ({ createdAt: row.createdAt, id: row.id }));
  }

  async get(restaurantId: string, expenseId: string): Promise<BranchExpenseRecord> {
    return withTenant(this.db, { restaurantId }, (tx) => this.requireExpense(tx, restaurantId, expenseId));
  }

  async update(params: UpdateBranchExpenseParams): Promise<BranchExpenseRecord> {
    return withTenant(this.db, { restaurantId: params.restaurantId }, async (tx) => {
      const existing = await this.requireExpense(tx, params.restaurantId, params.expenseId);
      if (existing.status !== "pending") throw new BadRequestException(NOT_PENDING_FOR_EDIT);

      const rows = await tx
        .update(schema.branchExpenses)
        .set({
          ...(params.categoryId !== undefined && { categoryId: params.categoryId }),
          ...(params.amountMinor !== undefined && { amountMinor: params.amountMinor }),
          ...(params.description !== undefined && { description: params.description }),
          ...(params.expenseDate !== undefined && { expenseDate: params.expenseDate }),
          updatedAt: new Date(),
        })
        .where(eq(schema.branchExpenses.id, params.expenseId))
        .returning();
      const expense = rows[0];
      if (!expense) throw new NotFoundException(EXPENSE_NOT_FOUND);

      await this.auditLogService.record(
        { restaurantId: params.restaurantId, branchId: expense.branchId, actorUserId: params.actorUserId, action: "branch_expense.updated", targetType: "branch_expense", targetId: expense.id },
        tx,
      );
      return expense;
    });
  }

  async approve(params: ApproveBranchExpenseParams): Promise<BranchExpenseRecord> {
    return withTenant(this.db, { restaurantId: params.restaurantId }, async (tx) => {
      const existing = await this.requireExpense(tx, params.restaurantId, params.expenseId);
      if (existing.status !== "pending") throw new BadRequestException(NOT_PENDING_FOR_APPROVAL);

      await this.managerPinService.approve({
        restaurantId: params.restaurantId,
        branchId: existing.branchId,
        managerUserId: params.managerUserId,
        pin: params.managerPin,
        requiredPermission: "expenses.approve",
        action: "branch_expense.approve",
      });

      const rows = await tx
        .update(schema.branchExpenses)
        .set({ status: "approved", approvedByUserId: params.managerUserId, approvedAt: new Date(), updatedAt: new Date() })
        .where(eq(schema.branchExpenses.id, params.expenseId))
        .returning();
      const expense = rows[0];
      if (!expense) throw new NotFoundException(EXPENSE_NOT_FOUND);

      await this.auditLogService.record(
        { restaurantId: params.restaurantId, branchId: expense.branchId, actorUserId: params.actorUserId, action: "branch_expense.approved", targetType: "branch_expense", targetId: expense.id, metadata: { approvedByUserId: params.managerUserId } },
        tx,
      );
      return expense;
    });
  }

  async reject(params: RejectBranchExpenseParams): Promise<BranchExpenseRecord> {
    return withTenant(this.db, { restaurantId: params.restaurantId }, async (tx) => {
      const existing = await this.requireExpense(tx, params.restaurantId, params.expenseId);
      if (existing.status !== "pending") throw new BadRequestException(NOT_PENDING_FOR_APPROVAL);

      await this.managerPinService.approve({
        restaurantId: params.restaurantId,
        branchId: existing.branchId,
        managerUserId: params.managerUserId,
        pin: params.managerPin,
        requiredPermission: "expenses.approve",
        action: "branch_expense.reject",
      });

      const rows = await tx
        .update(schema.branchExpenses)
        .set({ status: "rejected", rejectedByUserId: params.managerUserId, rejectedAt: new Date(), rejectionReason: params.reason, updatedAt: new Date() })
        .where(eq(schema.branchExpenses.id, params.expenseId))
        .returning();
      const expense = rows[0];
      if (!expense) throw new NotFoundException(EXPENSE_NOT_FOUND);

      await this.auditLogService.record(
        { restaurantId: params.restaurantId, branchId: expense.branchId, actorUserId: params.actorUserId, action: "branch_expense.rejected", targetType: "branch_expense", targetId: expense.id, metadata: { rejectedByUserId: params.managerUserId, reason: params.reason } },
        tx,
      );
      return expense;
    });
  }

  private async requireExpense(tx: Database, restaurantId: string, expenseId: string): Promise<BranchExpenseRecord> {
    const rows = await tx.select().from(schema.branchExpenses).where(and(eq(schema.branchExpenses.id, expenseId), eq(schema.branchExpenses.restaurantId, restaurantId)));
    const expense = rows[0];
    if (!expense) throw new NotFoundException(EXPENSE_NOT_FOUND);
    return expense;
  }
}
