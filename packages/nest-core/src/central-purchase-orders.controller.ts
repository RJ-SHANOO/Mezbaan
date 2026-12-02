import { Body, Controller, Get, Param, Post, Query, UnauthorizedException } from "@nestjs/common";
import { z } from "zod";
import {
  ApproveCentralPurchaseOrderSchema,
  CreateCentralPurchaseOrderSchema,
  ListCentralPurchaseOrdersQuerySchema,
  type CentralPurchaseOrder,
  type CentralPurchaseOrderSummaryPage,
} from "@mezbaan/contracts";
import { getTenantContext } from "./tenant-context.js";
import { RequirePermission } from "./permission.decorator.js";
import { CentralPurchaseOrdersService, type CentralPurchaseOrderRecord } from "./central-purchase-orders.service.js";
import { parseOrBadRequest } from "./validation.js";

const CentralPurchaseOrderIdParamSchema = z.object({ id: z.string().uuid() });

function toCentralPurchaseOrderResponse(order: CentralPurchaseOrderRecord): CentralPurchaseOrder {
  return {
    id: order.id,
    supplierId: order.supplierId,
    status: order.status,
    currency: order.currency,
    note: order.note,
    createdByUserId: order.createdByUserId,
    approvedByUserId: order.approvedByUserId,
    approvedAt: order.approvedAt?.toISOString() ?? null,
    sentAt: order.sentAt?.toISOString() ?? null,
    closedAt: order.closedAt?.toISOString() ?? null,
    items: order.items.map((item) => ({
      id: item.id,
      itemId: item.itemId,
      unitId: item.unitId,
      unitCostMinor: item.unitCostMinor.toString(),
      currency: item.currency,
      allocations: item.allocations.map((a) => ({ id: a.id, branchId: a.branchId, quantity: a.quantity, receivedQuantity: a.receivedQuantity })),
    })),
    createdAt: order.createdAt.toISOString(),
    updatedAt: order.updatedAt.toISOString(),
  };
}

@Controller("central-purchase-orders")
export class CentralPurchaseOrdersController {
  constructor(private readonly centralPurchaseOrdersService: CentralPurchaseOrdersService) {}

  @Get()
  @RequirePermission("purchasing.manage")
  async list(@Query() query: unknown): Promise<CentralPurchaseOrderSummaryPage> {
    const tenant = requireTenant();
    const request = parseOrBadRequest(ListCentralPurchaseOrdersQuerySchema, query);
    const page = await this.centralPurchaseOrdersService.list({ restaurantId: tenant.restaurantId, ...request });
    return { items: page.items.map((order) => toCentralPurchaseOrderResponse({ ...order, items: [] })), nextCursor: page.nextCursor };
  }

  @Get(":id")
  @RequirePermission("purchasing.manage")
  async get(@Param() params: unknown): Promise<CentralPurchaseOrder> {
    const tenant = requireTenant();
    const { id } = parseOrBadRequest(CentralPurchaseOrderIdParamSchema, params);
    const order = await this.centralPurchaseOrdersService.get({ restaurantId: tenant.restaurantId, centralPurchaseOrderId: id });
    return toCentralPurchaseOrderResponse(order);
  }

  @Post()
  @RequirePermission("purchasing.manage")
  async create(@Body() body: unknown): Promise<CentralPurchaseOrder> {
    const tenant = requireTenant();
    const request = parseOrBadRequest(CreateCentralPurchaseOrderSchema, body);
    const order = await this.centralPurchaseOrdersService.create({
      ...request,
      restaurantId: tenant.restaurantId,
      actorUserId: tenant.userId,
      items: request.items.map((item) => ({ ...item, unitCostMinor: BigInt(item.unitCostMinor) })),
    });
    return toCentralPurchaseOrderResponse(order);
  }

  @Post(":id/approve")
  @RequirePermission("purchasing.manage")
  async approve(@Param() params: unknown, @Body() body: unknown): Promise<CentralPurchaseOrder> {
    const tenant = requireTenant();
    const { id } = parseOrBadRequest(CentralPurchaseOrderIdParamSchema, params);
    const request = parseOrBadRequest(ApproveCentralPurchaseOrderSchema, body);
    const order = await this.centralPurchaseOrdersService.approve({ restaurantId: tenant.restaurantId, actorUserId: tenant.userId, centralPurchaseOrderId: id, ...request });
    return toCentralPurchaseOrderResponse(order);
  }

  @Post(":id/send")
  @RequirePermission("purchasing.manage")
  async markSent(@Param() params: unknown): Promise<CentralPurchaseOrder> {
    const tenant = requireTenant();
    const { id } = parseOrBadRequest(CentralPurchaseOrderIdParamSchema, params);
    const order = await this.centralPurchaseOrdersService.markSent({ restaurantId: tenant.restaurantId, actorUserId: tenant.userId, centralPurchaseOrderId: id });
    return toCentralPurchaseOrderResponse(order);
  }
}

function requireTenant(): { restaurantId: string; userId: string } {
  const tenant = getTenantContext();
  if (!tenant.authenticated || !tenant.restaurantId || !tenant.userId) {
    throw new UnauthorizedException("Authentication required");
  }
  return { restaurantId: tenant.restaurantId, userId: tenant.userId };
}
