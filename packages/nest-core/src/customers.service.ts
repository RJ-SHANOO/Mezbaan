import { BadRequestException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { and, desc, eq, ilike, or } from "drizzle-orm";
import { schema, withTenant, type Database } from "@mezbaan/db";
import { AuditLogService } from "./audit-log.service.js";
import { decodeCursor, seekCondition, toPage, type CursorFields, type Page } from "./cursor-pagination.js";
import { DATABASE } from "./db.module.js";
import type { OrderRecord } from "./orders.service.js";
import { isUniqueViolation } from "./pg-error.js";

const DEFAULT_LIST_LIMIT = 20;
const DEFAULT_SEARCH_LIMIT = 20;

export interface CustomerRecord {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  notes: string | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateCustomerParams {
  restaurantId: string;
  actorUserId: string;
  name: string;
  phone?: string;
  email?: string;
  notes?: string;
}

export interface UpdateCustomerParams {
  restaurantId: string;
  actorUserId: string;
  customerId: string;
  name?: string;
  phone?: string | null;
  email?: string | null;
  notes?: string | null;
  isActive?: boolean;
}

export interface ListCustomersParams {
  restaurantId: string;
  /** Matches against name or phone (case-insensitive substring) — the one thing a cashier has in hand at the till. */
  search?: string;
  cursor?: string;
  limit?: number;
}

export interface GetCustomerOrderHistoryParams {
  restaurantId: string;
  customerId: string;
  cursor?: string;
  limit?: number;
}

const CUSTOMER_NOT_FOUND = "Customer not found";
const PHONE_ALREADY_IN_USE = "a customer with this phone number already exists";

/**
 * P4-04: the general, cross-order, restaurant-scoped customer profile both
 * credit-customers.ts and delivery-details.ts explicitly deferred to this
 * task — created either by a restaurant admin ahead of time or on the spot
 * at the till (unlike credit customers, which are admin-only account setup;
 * a cashier asking "can I get your phone number?" is the normal way this
 * table actually fills up, so pos.sell is allowed to create one too — see
 * the two controllers that share this service). Order history is a plain
 * read against `orders.customerId` (OrdersService.setCustomer is what sets
 * it), not a separate table of its own.
 */
@Injectable()
export class CustomersService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly auditLogService: AuditLogService,
  ) {}

  async create(params: CreateCustomerParams): Promise<CustomerRecord> {
    return withTenant(this.db, { restaurantId: params.restaurantId }, async (tx) => {
      let rows: Array<typeof schema.customers.$inferSelect>;
      try {
        rows = await tx
          .insert(schema.customers)
          .values({
            restaurantId: params.restaurantId,
            name: params.name,
            phone: params.phone ?? null,
            email: params.email ?? null,
            notes: params.notes ?? null,
          })
          .returning();
      } catch (error) {
        if (isUniqueViolation(error)) throw new BadRequestException(PHONE_ALREADY_IN_USE);
        throw error;
      }
      const customer = rows[0];
      if (!customer) throw new Error("create: customer insert returned no row");

      await this.auditLogService.record(
        { restaurantId: params.restaurantId, actorUserId: params.actorUserId, action: "customer.created", targetType: "customer", targetId: customer.id },
        tx,
      );
      return customer;
    });
  }

  async list(params: ListCustomersParams): Promise<Page<CustomerRecord>> {
    const limit = params.limit ?? DEFAULT_LIST_LIMIT;
    const after: CursorFields | undefined = params.cursor !== undefined ? decodeCursor(params.cursor) : undefined;
    const rows = await withTenant(this.db, { restaurantId: params.restaurantId }, (tx) =>
      tx
        .select()
        .from(schema.customers)
        .where(
          and(
            eq(schema.customers.restaurantId, params.restaurantId),
            params.search !== undefined
              ? or(ilike(schema.customers.name, `%${params.search}%`), ilike(schema.customers.phone, `%${params.search}%`))
              : undefined,
            seekCondition(schema.customers.createdAt, schema.customers.id, after),
          ),
        )
        .orderBy(desc(schema.customers.createdAt), desc(schema.customers.id))
        .limit(limit + 1),
    );
    return toPage(rows, limit, (row) => ({ createdAt: row.createdAt, id: row.id }));
  }

  /** A short, unpaginated list for the POS quick-lookup field — same search as `list`, capped, no cursor plumbing needed for a type-ahead. */
  async search(restaurantId: string, query: string): Promise<CustomerRecord[]> {
    return withTenant(this.db, { restaurantId }, (tx) =>
      tx
        .select()
        .from(schema.customers)
        .where(and(eq(schema.customers.restaurantId, restaurantId), or(ilike(schema.customers.name, `%${query}%`), ilike(schema.customers.phone, `%${query}%`))))
        .orderBy(desc(schema.customers.createdAt))
        .limit(DEFAULT_SEARCH_LIMIT),
    );
  }

  async get(restaurantId: string, customerId: string): Promise<CustomerRecord> {
    return withTenant(this.db, { restaurantId }, (tx) => this.requireCustomer(tx, restaurantId, customerId));
  }

  async update(params: UpdateCustomerParams): Promise<CustomerRecord> {
    return withTenant(this.db, { restaurantId: params.restaurantId }, async (tx) => {
      await this.requireCustomer(tx, params.restaurantId, params.customerId);

      let rows: Array<typeof schema.customers.$inferSelect>;
      try {
        rows = await tx
          .update(schema.customers)
          .set({
            ...(params.name !== undefined && { name: params.name }),
            ...(params.phone !== undefined && { phone: params.phone }),
            ...(params.email !== undefined && { email: params.email }),
            ...(params.notes !== undefined && { notes: params.notes }),
            ...(params.isActive !== undefined && { isActive: params.isActive }),
            updatedAt: new Date(),
          })
          .where(eq(schema.customers.id, params.customerId))
          .returning();
      } catch (error) {
        if (isUniqueViolation(error)) throw new BadRequestException(PHONE_ALREADY_IN_USE);
        throw error;
      }
      const customer = rows[0];
      if (!customer) throw new NotFoundException(CUSTOMER_NOT_FOUND);

      await this.auditLogService.record(
        { restaurantId: params.restaurantId, actorUserId: params.actorUserId, action: "customer.updated", targetType: "customer", targetId: customer.id },
        tx,
      );
      return customer;
    });
  }

  async getOrderHistory(params: GetCustomerOrderHistoryParams): Promise<Page<OrderRecord>> {
    const limit = params.limit ?? DEFAULT_LIST_LIMIT;
    const after: CursorFields | undefined = params.cursor !== undefined ? decodeCursor(params.cursor) : undefined;
    return withTenant(this.db, { restaurantId: params.restaurantId }, async (tx) => {
      await this.requireCustomer(tx, params.restaurantId, params.customerId);
      const rows = await tx
        .select()
        .from(schema.orders)
        .where(
          and(
            eq(schema.orders.restaurantId, params.restaurantId),
            eq(schema.orders.customerId, params.customerId),
            seekCondition(schema.orders.createdAt, schema.orders.id, after),
          ),
        )
        .orderBy(desc(schema.orders.createdAt), desc(schema.orders.id))
        .limit(limit + 1);
      return toPage(rows, limit, (row) => ({ createdAt: row.createdAt, id: row.id }));
    });
  }

  private async requireCustomer(tx: Database, restaurantId: string, customerId: string): Promise<CustomerRecord> {
    const rows = await tx.select().from(schema.customers).where(and(eq(schema.customers.id, customerId), eq(schema.customers.restaurantId, restaurantId)));
    const customer = rows[0];
    if (!customer) throw new NotFoundException(CUSTOMER_NOT_FOUND);
    return customer;
  }
}
