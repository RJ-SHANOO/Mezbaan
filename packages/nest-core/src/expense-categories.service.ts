import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import { desc, eq } from "drizzle-orm";
import { schema, withTenant, type Database } from "@mezbaan/db";
import { AuditLogService } from "./audit-log.service.js";
import { DATABASE } from "./db.module.js";

export interface ExpenseCategoryRecord {
  id: string;
  name: string;
  isActive: boolean;
  createdAt: Date;
}

export interface CreateExpenseCategoryParams {
  restaurantId: string;
  actorUserId: string;
  name: string;
}

export interface UpdateExpenseCategoryParams {
  restaurantId: string;
  actorUserId: string;
  categoryId: string;
  name?: string;
  isActive?: boolean;
}

const CATEGORY_NOT_FOUND = "Expense category not found";

/** P4-06: a restaurant-defined list of expense categories — plain CRUD, same shape as `units`/`inventory_categories`, not the reason-code "set by code" convention (there's no natural code here, just a name a branch manager types in). */
@Injectable()
export class ExpenseCategoriesService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly auditLogService: AuditLogService,
  ) {}

  async create(params: CreateExpenseCategoryParams): Promise<ExpenseCategoryRecord> {
    return withTenant(this.db, { restaurantId: params.restaurantId }, async (tx) => {
      const rows = await tx.insert(schema.expenseCategories).values({ restaurantId: params.restaurantId, name: params.name }).returning();
      const category = rows[0];
      if (!category) throw new Error("create: expense category insert returned no row");

      await this.auditLogService.record(
        { restaurantId: params.restaurantId, actorUserId: params.actorUserId, action: "expense_category.created", targetType: "expense_category", targetId: category.id },
        tx,
      );
      return category;
    });
  }

  async list(restaurantId: string): Promise<ExpenseCategoryRecord[]> {
    return withTenant(this.db, { restaurantId }, (tx) => tx.select().from(schema.expenseCategories).where(eq(schema.expenseCategories.restaurantId, restaurantId)).orderBy(desc(schema.expenseCategories.createdAt)));
  }

  async update(params: UpdateExpenseCategoryParams): Promise<ExpenseCategoryRecord> {
    return withTenant(this.db, { restaurantId: params.restaurantId }, async (tx) => {
      const rows = await tx
        .update(schema.expenseCategories)
        .set({
          ...(params.name !== undefined && { name: params.name }),
          ...(params.isActive !== undefined && { isActive: params.isActive }),
        })
        .where(eq(schema.expenseCategories.id, params.categoryId))
        .returning();
      const category = rows[0];
      if (!category) throw new NotFoundException(CATEGORY_NOT_FOUND);

      await this.auditLogService.record(
        { restaurantId: params.restaurantId, actorUserId: params.actorUserId, action: "expense_category.updated", targetType: "expense_category", targetId: category.id },
        tx,
      );
      return category;
    });
  }
}
