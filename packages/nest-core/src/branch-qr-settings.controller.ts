import { Body, Controller, Get, Param, Put, UnauthorizedException } from "@nestjs/common";
import { z } from "zod";
import { SetQrApprovalRequiredSchema, SetQrOrderActorSchema, type BranchQrSettings } from "@mezbaan/contracts";
import { BranchQrSettingsService, type BranchQrSettingsRecord } from "./branch-qr-settings.service.js";
import { RequirePermission } from "./permission.decorator.js";
import { getTenantContext } from "./tenant-context.js";
import { parseOrBadRequest } from "./validation.js";

const BranchIdParamSchema = z.object({ branchId: z.string().uuid() });

function toResponse(settings: BranchQrSettingsRecord): BranchQrSettings {
  return {
    id: settings.id,
    branchId: settings.branchId,
    qrOrderActorUserId: settings.qrOrderActorUserId,
    requireCashierApproval: settings.requireCashierApproval,
    createdAt: settings.createdAt.toISOString(),
    updatedAt: settings.updatedAt.toISOString(),
  };
}

@Controller("branches/:branchId")
export class BranchQrSettingsController {
  constructor(private readonly branchQrSettingsService: BranchQrSettingsService) {}

  @Get("qr-order-actor")
  @RequirePermission("settings.manage")
  async get(@Param() params: unknown): Promise<BranchQrSettings | null> {
    const tenant = requireTenant();
    const { branchId } = parseOrBadRequest(BranchIdParamSchema, params);
    const settings = await this.branchQrSettingsService.get({ restaurantId: tenant.restaurantId, branchId });
    return settings ? toResponse(settings) : null;
  }

  @Put("qr-order-actor")
  @RequirePermission("settings.manage")
  async setActor(@Param() params: unknown, @Body() body: unknown): Promise<BranchQrSettings> {
    const tenant = requireTenant();
    const { branchId } = parseOrBadRequest(BranchIdParamSchema, params);
    const request = parseOrBadRequest(SetQrOrderActorSchema, body);
    const settings = await this.branchQrSettingsService.setQrOrderActor({ ...request, restaurantId: tenant.restaurantId, branchId, actorUserId: tenant.userId });
    return toResponse(settings);
  }

  @Put("qr-approval-required")
  @RequirePermission("settings.manage")
  async setApprovalRequired(@Param() params: unknown, @Body() body: unknown): Promise<BranchQrSettings> {
    const tenant = requireTenant();
    const { branchId } = parseOrBadRequest(BranchIdParamSchema, params);
    const request = parseOrBadRequest(SetQrApprovalRequiredSchema, body);
    const settings = await this.branchQrSettingsService.setApprovalRequired({ ...request, restaurantId: tenant.restaurantId, branchId, actorUserId: tenant.userId });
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
