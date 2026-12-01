import { Body, Controller, Get, Param, Post, Query, UnauthorizedException } from "@nestjs/common";
import { z } from "zod";
import {
  ListLoyaltyLedgerQuerySchema,
  RedeemLoyaltyPointsSchema,
  type LoyaltyBalance,
  type LoyaltyLedgerEntry,
  type LoyaltyLedgerEntryPage,
} from "@mezbaan/contracts";
import { getTenantContext } from "./tenant-context.js";
import { RequirePermission } from "./permission.decorator.js";
import { LoyaltyService, type LoyaltyLedgerEntryRecord } from "./loyalty.service.js";
import { parseOrBadRequest } from "./validation.js";

const CustomerIdParamSchema = z.object({ id: z.string().uuid() });

function toEntryResponse(entry: LoyaltyLedgerEntryRecord): LoyaltyLedgerEntry {
  return {
    id: entry.id,
    customerId: entry.customerId,
    entryType: entry.entryType,
    points: entry.points.toString(),
    invoiceId: entry.invoiceId,
    note: entry.note,
    actorUserId: entry.actorUserId,
    createdAt: entry.createdAt.toISOString(),
  };
}

/** P4-04, POS side: a customer's points balance/ledger, and redeeming them —
 * gated by pos.sell like any other sale-time billing action, same tier as
 * recording a payment or charging a credit account. Lives in api-pos's
 * OrdersModule, its own copy of LoyaltyService. */
@Controller("customers/:id/loyalty")
export class LoyaltyAccountController {
  constructor(private readonly loyaltyService: LoyaltyService) {}

  @Get("balance")
  @RequirePermission("pos.sell")
  async getBalance(@Param() params: unknown): Promise<LoyaltyBalance> {
    const tenant = requireTenant();
    const { id } = parseOrBadRequest(CustomerIdParamSchema, params);
    const points = await this.loyaltyService.getBalance({ restaurantId: tenant.restaurantId, customerId: id });
    return { points: points.toString() };
  }

  @Get("ledger")
  @RequirePermission("pos.sell")
  async listLedger(@Param() params: unknown, @Query() query: unknown): Promise<LoyaltyLedgerEntryPage> {
    const tenant = requireTenant();
    const { id } = parseOrBadRequest(CustomerIdParamSchema, params);
    const request = parseOrBadRequest(ListLoyaltyLedgerQuerySchema, query);
    const page = await this.loyaltyService.listLedger({ restaurantId: tenant.restaurantId, customerId: id, cursor: request.cursor, limit: request.limit });
    return { items: page.items.map(toEntryResponse), nextCursor: page.nextCursor };
  }

  @Post("redeem")
  @RequirePermission("pos.sell")
  async redeem(@Param() params: unknown, @Body() body: unknown): Promise<LoyaltyLedgerEntry> {
    const tenant = requireTenant();
    const { id } = parseOrBadRequest(CustomerIdParamSchema, params);
    const request = parseOrBadRequest(RedeemLoyaltyPointsSchema, body);
    const entry = await this.loyaltyService.redeemPoints({ restaurantId: tenant.restaurantId, actorUserId: tenant.userId, customerId: id, points: BigInt(request.points), note: request.note });
    return toEntryResponse(entry);
  }
}

function requireTenant(): { restaurantId: string; userId: string } {
  const tenant = getTenantContext();
  if (!tenant.authenticated || !tenant.restaurantId || !tenant.userId) {
    throw new UnauthorizedException("Authentication required");
  }
  return { restaurantId: tenant.restaurantId, userId: tenant.userId };
}
