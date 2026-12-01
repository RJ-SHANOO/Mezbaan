import { Module, type DynamicModule } from "@nestjs/common";
import { AuditLogService } from "./audit-log.service.js";
import { TaxAuthorityRegistrationsController } from "./tax-authority-registrations.controller.js";
import { TaxAuthorityRegistrationsService } from "./tax-authority-registrations.service.js";

/** P4-10, admin side: a branch's own provincial tax authority registration
 * (PRA/SRB/KPRA/BRA/FBR_ICT). Requires DbModule.forRoot(...) to already be
 * imported. The submission side (TaxAuthoritySubmissionService, the outbox
 * handler, and TAX_AUTHORITY_CLIENTS) is wired directly into apps/worker,
 * same convention LoyaltyService/LoyaltySettingsService already use there —
 * not through this module, since only api-admin needs the controller. */
@Module({})
export class TaxAuthorityModule {
  static forRoot(): DynamicModule {
    return {
      module: TaxAuthorityModule,
      controllers: [TaxAuthorityRegistrationsController],
      providers: [TaxAuthorityRegistrationsService, AuditLogService],
      exports: [TaxAuthorityRegistrationsService],
    };
  }
}
