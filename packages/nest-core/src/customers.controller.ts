import { Body, Controller, Get, Param, Post, Put, Query, UnauthorizedException } from "@nestjs/common";
import { z } from "zod";
import {
  CreateCustomerSchema,
  ListCustomerOrdersQuerySchema,
  ListCustomersQuerySchema,
  UpdateCustomerSchema,
  type Customer,
  type CustomerExport,
  type CustomerPage,
  type OrderPage,
} from "@mezbaan/contracts";
import { getTenantContext } from "./tenant-context.js";
import { RequirePermission } from "./permission.decorator.js";
import { CustomersService, type CustomerExportRecord, type CustomerRecord } from "./customers.service.js";
import { toOrderResponse } from "./orders.controller.js";
import { parseOrBadRequest } from "./validation.js";

const CustomerIdParamSchema = z.object({ id: z.string().uuid() });

export function toCustomerResponse(row: CustomerRecord): Customer {
  return {
    id: row.id,
    name: row.name,
    phone: row.phone,
    email: row.email,
    notes: row.notes,
    isActive: row.isActive,
    isAnonymized: row.isAnonymized,
    anonymizedAt: row.anonymizedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toExportResponse(record: CustomerExportRecord): CustomerExport {
  return {
    customer: toCustomerResponse(record.customer),
    orders: record.orders.map(toOrderResponse),
    loyaltyLedger: record.loyaltyLedger.map((entry) => ({
      id: entry.id,
      customerId: record.customer.id,
      entryType: entry.entryType,
      points: entry.points.toString(),
      invoiceId: entry.invoiceId,
      note: entry.note,
      actorUserId: entry.actorUserId,
      createdAt: entry.createdAt.toISOString(),
    })),
    exportedAt: record.exportedAt.toISOString(),
  };
}

/** P4-04, admin side: full CRUD over customer records, gated by customers.manage
 * (same tier as menu.manage/tables.manage). Lives in api-admin's CatalogModule,
 * same "each module provides its own service copy" convention as credit customers. */
@Controller("customers")
export class CustomersController {
  constructor(private readonly customersService: CustomersService) {}

  @Get()
  @RequirePermission("customers.manage")
  async list(@Query() query: unknown): Promise<CustomerPage> {
    const tenant = requireTenant();
    const request = parseOrBadRequest(ListCustomersQuerySchema, query);
    const page = await this.customersService.list({ restaurantId: tenant.restaurantId, search: request.search, cursor: request.cursor, limit: request.limit });
    return { items: page.items.map(toCustomerResponse), nextCursor: page.nextCursor };
  }

  @Get(":id")
  @RequirePermission("customers.manage")
  async get(@Param() params: unknown): Promise<Customer> {
    const tenant = requireTenant();
    const { id } = parseOrBadRequest(CustomerIdParamSchema, params);
    const customer = await this.customersService.get(tenant.restaurantId, id);
    return toCustomerResponse(customer);
  }

  @Post()
  @RequirePermission("customers.manage")
  async create(@Body() body: unknown): Promise<Customer> {
    const tenant = requireTenant();
    const request = parseOrBadRequest(CreateCustomerSchema, body);
    const customer = await this.customersService.create({ restaurantId: tenant.restaurantId, actorUserId: tenant.userId, ...request });
    return toCustomerResponse(customer);
  }

  @Put(":id")
  @RequirePermission("customers.manage")
  async update(@Param() params: unknown, @Body() body: unknown): Promise<Customer> {
    const tenant = requireTenant();
    const { id } = parseOrBadRequest(CustomerIdParamSchema, params);
    const request = parseOrBadRequest(UpdateCustomerSchema, body);
    const customer = await this.customersService.update({ restaurantId: tenant.restaurantId, actorUserId: tenant.userId, customerId: id, ...request });
    return toCustomerResponse(customer);
  }

  @Get(":id/orders")
  @RequirePermission("customers.manage")
  async orderHistory(@Param() params: unknown, @Query() query: unknown): Promise<OrderPage> {
    const tenant = requireTenant();
    const { id } = parseOrBadRequest(CustomerIdParamSchema, params);
    const request = parseOrBadRequest(ListCustomerOrdersQuerySchema, query);
    const page = await this.customersService.getOrderHistory({ restaurantId: tenant.restaurantId, customerId: id, cursor: request.cursor, limit: request.limit });
    return { items: page.items.map(toOrderResponse), nextCursor: page.nextCursor };
  }

  /** P4-05: a full, unpaginated data-subject export. */
  @Get(":id/export")
  @RequirePermission("customers.manage")
  async exportData(@Param() params: unknown): Promise<CustomerExport> {
    const tenant = requireTenant();
    const { id } = parseOrBadRequest(CustomerIdParamSchema, params);
    const record = await this.customersService.exportData({ restaurantId: tenant.restaurantId, customerId: id });
    return toExportResponse(record);
  }

  /** P4-05: a right-to-be-forgotten request — anonymizes the profile in place, never deletes it (see CustomersService's own docs for why). */
  @Post(":id/anonymize")
  @RequirePermission("customers.manage")
  async anonymize(@Param() params: unknown): Promise<Customer> {
    const tenant = requireTenant();
    const { id } = parseOrBadRequest(CustomerIdParamSchema, params);
    const customer = await this.customersService.anonymize({ restaurantId: tenant.restaurantId, actorUserId: tenant.userId, customerId: id });
    return toCustomerResponse(customer);
  }
}

function requireTenant(): { restaurantId: string; userId: string } {
  const tenant = getTenantContext();
  if (!tenant.authenticated || !tenant.restaurantId || !tenant.userId) {
    throw new UnauthorizedException("Authentication required");
  }
  return { restaurantId: tenant.restaurantId, userId: tenant.userId };
}
