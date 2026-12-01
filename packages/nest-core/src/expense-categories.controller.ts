import { Body, Controller, Get, Param, Patch, Post, UnauthorizedException } from "@nestjs/common";
import { z } from "zod";
import { CreateExpenseCategorySchema, UpdateExpenseCategorySchema, type ExpenseCategory } from "@mezbaan/contracts";
import { getTenantContext } from "./tenant-context.js";
import { RequirePermission } from "./permission.decorator.js";
import { ExpenseCategoriesService, type ExpenseCategoryRecord } from "./expense-categories.service.js";
import { parseOrBadRequest } from "./validation.js";

const CategoryIdParamSchema = z.object({ id: z.string().uuid() });

function toResponse(row: ExpenseCategoryRecord): ExpenseCategory {
  return { id: row.id, name: row.name, isActive: row.isActive, createdAt: row.createdAt.toISOString() };
}

/** P4-06: the restaurant-defined expense category list, gated by expenses.manage (same tier as menu.manage/tables.manage). Lives in api-admin's ExpensesModule. */
@Controller("expense-categories")
export class ExpenseCategoriesController {
  constructor(private readonly expenseCategoriesService: ExpenseCategoriesService) {}

  @Get()
  @RequirePermission("expenses.manage")
  async list(): Promise<ExpenseCategory[]> {
    const tenant = requireTenant();
    const categories = await this.expenseCategoriesService.list(tenant.restaurantId);
    return categories.map(toResponse);
  }

  @Post()
  @RequirePermission("expenses.manage")
  async create(@Body() body: unknown): Promise<ExpenseCategory> {
    const tenant = requireTenant();
    const request = parseOrBadRequest(CreateExpenseCategorySchema, body);
    const category = await this.expenseCategoriesService.create({ restaurantId: tenant.restaurantId, actorUserId: tenant.userId, name: request.name });
    return toResponse(category);
  }

  @Patch(":id")
  @RequirePermission("expenses.manage")
  async update(@Param() params: unknown, @Body() body: unknown): Promise<ExpenseCategory> {
    const tenant = requireTenant();
    const { id } = parseOrBadRequest(CategoryIdParamSchema, params);
    const request = parseOrBadRequest(UpdateExpenseCategorySchema, body);
    const category = await this.expenseCategoriesService.update({ restaurantId: tenant.restaurantId, actorUserId: tenant.userId, categoryId: id, ...request });
    return toResponse(category);
  }
}

function requireTenant(): { restaurantId: string; userId: string } {
  const tenant = getTenantContext();
  if (!tenant.authenticated || !tenant.restaurantId || !tenant.userId) {
    throw new UnauthorizedException("Authentication required");
  }
  return { restaurantId: tenant.restaurantId, userId: tenant.userId };
}
