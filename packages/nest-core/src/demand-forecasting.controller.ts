import { Controller, Get, Query, UnauthorizedException } from "@nestjs/common";
import { GetDemandForecastQuerySchema, type DemandForecast } from "@mezbaan/contracts";
import { getTenantContext } from "./tenant-context.js";
import { RequirePermission } from "./permission.decorator.js";
import { DemandForecastingService, type DemandForecastRecord } from "./demand-forecasting.service.js";
import { parseOrBadRequest } from "./validation.js";

function toForecastResponse(forecast: DemandForecastRecord): DemandForecast {
  return forecast;
}

@Controller("demand-forecast")
export class DemandForecastingController {
  constructor(private readonly demandForecastingService: DemandForecastingService) {}

  @Get()
  @RequirePermission("inventory.manage")
  async get(@Query() query: unknown): Promise<DemandForecast> {
    const tenant = requireTenant();
    const request = parseOrBadRequest(GetDemandForecastQuerySchema, query);
    const forecast = await this.demandForecastingService.getForecast({ restaurantId: tenant.restaurantId, ...request });
    return toForecastResponse(forecast);
  }
}

function requireTenant(): { restaurantId: string; userId: string } {
  const tenant = getTenantContext();
  if (!tenant.authenticated || !tenant.restaurantId || !tenant.userId) {
    throw new UnauthorizedException("Authentication required");
  }
  return { restaurantId: tenant.restaurantId, userId: tenant.userId };
}
