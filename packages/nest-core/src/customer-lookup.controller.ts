import { Body, Controller, Get, Param, Post, Query, UnauthorizedException } from "@nestjs/common";
import { z } from "zod";
import { CreateCustomerSchema, ListCustomerOrdersQuerySchema, ListCustomersQuerySchema, type Customer, type CustomerPage, type OrderPage } from "@mezbaan/contracts";
import { getTenantContext } from "./tenant-context.js";
import { RequirePermission } from "./permission.decorator.js";
import { CustomersService } from "./customers.service.js";
import { toCustomerResponse } from "./customers.controller.js";
import { toOrderResponse } from "./orders.controller.js";
import { parseOrBadRequest } from "./validation.js";

const CustomerIdParamSchema = z.object({ id: z.string().uuid() });

/** P4-04, POS side: look up a customer at the till (and, unlike credit
 * customers, create one on the spot too — "can I get your phone number?"
 * is the normal way this table fills up day to day, a different tradeoff
 * from credit accounts' admin-only setup) plus their order history, gated
 * by pos.sell. Lives in api-pos's OrdersModule, its own copy of
 * CustomersService, same convention as every other shared stateless
 * service in this codebase. */
@Controller("customers")
export class CustomerLookupController {
  constructor(private readonly customersService: CustomersService) {}

  @Get()
  @RequirePermission("pos.sell")
  async list(@Query() query: unknown): Promise<CustomerPage> {
    const tenant = requireTenant();
    const request = parseOrBadRequest(ListCustomersQuerySchema, query);
    const page = await this.customersService.list({ restaurantId: tenant.restaurantId, search: request.search, cursor: request.cursor, limit: request.limit });
    return { items: page.items.map(toCustomerResponse), nextCursor: page.nextCursor };
  }

  @Post()
  @RequirePermission("pos.sell")
  async create(@Body() body: unknown): Promise<Customer> {
    const tenant = requireTenant();
    const request = parseOrBadRequest(CreateCustomerSchema, body);
    const customer = await this.customersService.create({ restaurantId: tenant.restaurantId, actorUserId: tenant.userId, ...request });
    return toCustomerResponse(customer);
  }

  @Get(":id/orders")
  @RequirePermission("pos.sell")
  async orderHistory(@Param() params: unknown, @Query() query: unknown): Promise<OrderPage> {
    const tenant = requireTenant();
    const { id } = parseOrBadRequest(CustomerIdParamSchema, params);
    const request = parseOrBadRequest(ListCustomerOrdersQuerySchema, query);
    const page = await this.customersService.getOrderHistory({ restaurantId: tenant.restaurantId, customerId: id, cursor: request.cursor, limit: request.limit });
    return { items: page.items.map(toOrderResponse), nextCursor: page.nextCursor };
  }
}

function requireTenant(): { restaurantId: string; userId: string } {
  const tenant = getTenantContext();
  if (!tenant.authenticated || !tenant.restaurantId || !tenant.userId) {
    throw new UnauthorizedException("Authentication required");
  }
  return { restaurantId: tenant.restaurantId, userId: tenant.userId };
}
