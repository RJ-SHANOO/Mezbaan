import { Body, Controller, Get, Param, Patch, Post, Query, UnauthorizedException } from "@nestjs/common";
import { z } from "zod";
import {
  ApproveBranchExpenseSchema,
  CreateBranchExpenseSchema,
  ListBranchExpensesQuerySchema,
  RejectBranchExpenseSchema,
  UpdateBranchExpenseSchema,
  type BranchExpense,
  type BranchExpensePage,
} from "@mezbaan/contracts";
import { getTenantContext } from "./tenant-context.js";
import { RequirePermission } from "./permission.decorator.js";
import { BranchExpensesService, type BranchExpenseRecord } from "./branch-expenses.service.js";
import { parseOrBadRequest } from "./validation.js";

const ExpenseIdParamSchema = z.object({ id: z.string().uuid() });

export function toExpenseResponse(row: BranchExpenseRecord): BranchExpense {
  return {
    id: row.id,
    branchId: row.branchId,
    categoryId: row.categoryId,
    amountMinor: row.amountMinor.toString(),
    currency: row.currency,
    description: row.description,
    expenseDate: row.expenseDate,
    status: row.status,
    submittedByUserId: row.submittedByUserId,
    submittedAt: row.submittedAt.toISOString(),
    approvedByUserId: row.approvedByUserId,
    approvedAt: row.approvedAt?.toISOString() ?? null,
    rejectedByUserId: row.rejectedByUserId,
    rejectedAt: row.rejectedAt?.toISOString() ?? null,
    rejectionReason: row.rejectionReason,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** P4-06: branch expense CRUD (expenses.manage) and approval (expenses.approve) — a two-tier split, same convention as purchasing.manage/purchasing.po.approve. Lives in api-admin's ExpensesModule — a back-office record, no POS exposure. */
@Controller("branch-expenses")
export class BranchExpensesController {
  constructor(private readonly branchExpensesService: BranchExpensesService) {}

  @Get()
  @RequirePermission("expenses.manage")
  async list(@Query() query: unknown): Promise<BranchExpensePage> {
    const tenant = requireTenant();
    const request = parseOrBadRequest(ListBranchExpensesQuerySchema, query);
    const page = await this.branchExpensesService.list({ restaurantId: tenant.restaurantId, branchId: request.branchId, status: request.status, cursor: request.cursor, limit: request.limit });
    return { items: page.items.map(toExpenseResponse), nextCursor: page.nextCursor };
  }

  @Get(":id")
  @RequirePermission("expenses.manage")
  async get(@Param() params: unknown): Promise<BranchExpense> {
    const tenant = requireTenant();
    const { id } = parseOrBadRequest(ExpenseIdParamSchema, params);
    const expense = await this.branchExpensesService.get(tenant.restaurantId, id);
    return toExpenseResponse(expense);
  }

  @Post()
  @RequirePermission("expenses.manage")
  async create(@Body() body: unknown): Promise<BranchExpense> {
    const tenant = requireTenant();
    const request = parseOrBadRequest(CreateBranchExpenseSchema, body);
    const expense = await this.branchExpensesService.create({
      restaurantId: tenant.restaurantId,
      actorUserId: tenant.userId,
      branchId: request.branchId,
      categoryId: request.categoryId,
      amountMinor: BigInt(request.amountMinor),
      currency: request.currency,
      description: request.description,
      expenseDate: request.expenseDate,
    });
    return toExpenseResponse(expense);
  }

  @Patch(":id")
  @RequirePermission("expenses.manage")
  async update(@Param() params: unknown, @Body() body: unknown): Promise<BranchExpense> {
    const tenant = requireTenant();
    const { id } = parseOrBadRequest(ExpenseIdParamSchema, params);
    const request = parseOrBadRequest(UpdateBranchExpenseSchema, body);
    const expense = await this.branchExpensesService.update({
      restaurantId: tenant.restaurantId,
      actorUserId: tenant.userId,
      expenseId: id,
      categoryId: request.categoryId,
      amountMinor: request.amountMinor !== undefined ? BigInt(request.amountMinor) : undefined,
      description: request.description,
      expenseDate: request.expenseDate,
    });
    return toExpenseResponse(expense);
  }

  @Post(":id/approve")
  @RequirePermission("expenses.approve")
  async approve(@Param() params: unknown, @Body() body: unknown): Promise<BranchExpense> {
    const tenant = requireTenant();
    const { id } = parseOrBadRequest(ExpenseIdParamSchema, params);
    const request = parseOrBadRequest(ApproveBranchExpenseSchema, body);
    const expense = await this.branchExpensesService.approve({ restaurantId: tenant.restaurantId, actorUserId: tenant.userId, expenseId: id, managerUserId: request.managerUserId, managerPin: request.managerPin });
    return toExpenseResponse(expense);
  }

  @Post(":id/reject")
  @RequirePermission("expenses.approve")
  async reject(@Param() params: unknown, @Body() body: unknown): Promise<BranchExpense> {
    const tenant = requireTenant();
    const { id } = parseOrBadRequest(ExpenseIdParamSchema, params);
    const request = parseOrBadRequest(RejectBranchExpenseSchema, body);
    const expense = await this.branchExpensesService.reject({ restaurantId: tenant.restaurantId, actorUserId: tenant.userId, expenseId: id, managerUserId: request.managerUserId, managerPin: request.managerPin, reason: request.reason });
    return toExpenseResponse(expense);
  }
}

function requireTenant(): { restaurantId: string; userId: string } {
  const tenant = getTenantContext();
  if (!tenant.authenticated || !tenant.restaurantId || !tenant.userId) {
    throw new UnauthorizedException("Authentication required");
  }
  return { restaurantId: tenant.restaurantId, userId: tenant.userId };
}
