import { Body, Controller, Get, NotFoundException, Param, Put, UnauthorizedException } from "@nestjs/common";
import { z } from "zod";
import { SetTaxAuthorityRegistrationSchema, type TaxAuthorityRegistration } from "@mezbaan/contracts";
import { getTenantContext } from "./tenant-context.js";
import { RequirePermission } from "./permission.decorator.js";
import { TaxAuthorityRegistrationsService, type TaxAuthorityRegistrationRecord } from "./tax-authority-registrations.service.js";
import { parseOrBadRequest } from "./validation.js";

const BranchIdParamSchema = z.object({ branchId: z.string().uuid() });

// Deliberately omits apiToken (rule 20) — write-only after it's set, same as a manager PIN.
function toResponse(row: TaxAuthorityRegistrationRecord): TaxAuthorityRegistration {
  return {
    branchId: row.branchId,
    authority: row.authority,
    posId: row.posId,
    pctCode: row.pctCode,
    environment: row.environment,
    isActive: row.isActive,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** P4-10, admin side: a branch's own provincial tax authority registration.
 * Own `tax_authority.manage` permission — this is a back-office compliance
 * setting with no POS exposure. */
@Controller("branches/:branchId/tax-authority-registration")
export class TaxAuthorityRegistrationsController {
  constructor(private readonly registrationsService: TaxAuthorityRegistrationsService) {}

  @Get()
  @RequirePermission("tax_authority.manage")
  async get(@Param() params: unknown): Promise<TaxAuthorityRegistration> {
    const tenant = requireTenant();
    const { branchId } = parseOrBadRequest(BranchIdParamSchema, params);
    const registration = await this.registrationsService.get(tenant.restaurantId, branchId);
    if (!registration) throw new NotFoundException("This branch has no tax authority registration");
    return toResponse(registration);
  }

  @Put()
  @RequirePermission("tax_authority.manage")
  async set(@Param() params: unknown, @Body() body: unknown): Promise<TaxAuthorityRegistration> {
    const tenant = requireTenant();
    const { branchId } = parseOrBadRequest(BranchIdParamSchema, params);
    const request = parseOrBadRequest(SetTaxAuthorityRegistrationSchema, body);
    const registration = await this.registrationsService.set({ ...request, restaurantId: tenant.restaurantId, actorUserId: tenant.userId, branchId });
    return toResponse(registration);
  }
}

function requireTenant(): { restaurantId: string; userId: string } {
  const tenant = getTenantContext();
  if (!tenant.authenticated || !tenant.restaurantId || !tenant.userId) {
    throw new UnauthorizedException("Authentication required");
  }
  return { restaurantId: tenant.restaurantId, userId: tenant.userId };
}
