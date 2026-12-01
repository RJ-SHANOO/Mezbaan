import { Body, Controller, Get, Patch, UnauthorizedException } from "@nestjs/common";
import { SetWebsiteSettingsSchema, type WebsiteSettings } from "@mezbaan/contracts";
import { RequirePermission } from "./permission.decorator.js";
import { getTenantContext } from "./tenant-context.js";
import { parseOrBadRequest } from "./validation.js";
import { WebsiteSettingsService, type WebsiteSettingsRecord } from "./website-settings.service.js";

function toResponse(settings: WebsiteSettingsRecord): WebsiteSettings {
  return { ...settings, updatedAt: settings.updatedAt.toISOString() };
}

@Controller("website-settings")
export class WebsiteSettingsController {
  constructor(private readonly websiteSettingsService: WebsiteSettingsService) {}

  @Get()
  @RequirePermission("settings.manage")
  async get(): Promise<WebsiteSettings> {
    const tenant = requireTenant();
    return toResponse(await this.websiteSettingsService.get(tenant.restaurantId));
  }

  @Patch()
  @RequirePermission("settings.manage")
  async set(@Body() body: unknown): Promise<WebsiteSettings> {
    const tenant = requireTenant();
    const request = parseOrBadRequest(SetWebsiteSettingsSchema, body);
    const settings = await this.websiteSettingsService.set({ ...request, restaurantId: tenant.restaurantId, actorUserId: tenant.userId });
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
