import { Body, Controller, Get, Patch, UnauthorizedException } from "@nestjs/common";
import { SetLoyaltySettingsSchema, type LoyaltySettings } from "@mezbaan/contracts";
import { getTenantContext } from "./tenant-context.js";
import { RequirePermission } from "./permission.decorator.js";
import { LoyaltySettingsService, type LoyaltySettingsRecord } from "./loyalty-settings.service.js";
import { parseOrBadRequest } from "./validation.js";

function toResponse(settings: LoyaltySettingsRecord): LoyaltySettings {
  return {
    isEnabled: settings.isEnabled,
    earnRateMinorPerPoint: settings.earnRateMinorPerPoint.toString(),
    redemptionValueMinorPerPoint: settings.redemptionValueMinorPerPoint.toString(),
    updatedAt: settings.updatedAt.toISOString(),
  };
}

/** P4-04, admin side: whether the loyalty program is on, and its two rates — gated by customers.manage, same permission as customer-record CRUD since this is the same feature area. */
@Controller("loyalty-settings")
export class LoyaltySettingsController {
  constructor(private readonly loyaltySettingsService: LoyaltySettingsService) {}

  @Get()
  @RequirePermission("customers.manage")
  async get(): Promise<LoyaltySettings> {
    const tenant = requireTenant();
    return toResponse(await this.loyaltySettingsService.get(tenant.restaurantId));
  }

  @Patch()
  @RequirePermission("customers.manage")
  async set(@Body() body: unknown): Promise<LoyaltySettings> {
    const tenant = requireTenant();
    const request = parseOrBadRequest(SetLoyaltySettingsSchema, body);
    const settings = await this.loyaltySettingsService.set({
      restaurantId: tenant.restaurantId,
      actorUserId: tenant.userId,
      isEnabled: request.isEnabled,
      earnRateMinorPerPoint: request.earnRateMinorPerPoint !== undefined ? BigInt(request.earnRateMinorPerPoint) : undefined,
      redemptionValueMinorPerPoint: request.redemptionValueMinorPerPoint !== undefined ? BigInt(request.redemptionValueMinorPerPoint) : undefined,
    });
    return toResponse(settings);
  }
}

function requireTenant(): { restaurantId: string; userId: string } {
  const tenant = getTenantContext();
  if (!tenant.authenticated || !tenant.restaurantId || !tenant.userId) {
    throw new UnauthorizedException("Authentication required");
  }
  return { restaurantId: tenant.restaurantId, userId: tenant.userId };
}
