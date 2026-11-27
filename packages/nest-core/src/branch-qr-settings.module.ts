import { Module, type DynamicModule } from "@nestjs/common";
import { AuditLogService } from "./audit-log.service.js";
import { BranchQrSettingsController } from "./branch-qr-settings.controller.js";
import { BranchQrSettingsService } from "./branch-qr-settings.service.js";

@Module({})
export class BranchQrSettingsModule {
  /** Requires DbModule.forRoot(...) to already be imported, same as the other feature modules. */
  static forRoot(): DynamicModule {
    return {
      module: BranchQrSettingsModule,
      controllers: [BranchQrSettingsController],
      providers: [BranchQrSettingsService, AuditLogService],
      exports: [BranchQrSettingsService],
    };
  }
}
