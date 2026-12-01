import { Module, type DynamicModule } from "@nestjs/common";
import { AuditLogService } from "./audit-log.service.js";
import { WebsiteSettingsController } from "./website-settings.controller.js";
import { WebsiteSettingsService } from "./website-settings.service.js";

@Module({})
export class WebsiteSettingsModule {
  /** Requires DbModule.forRoot(...) to already be imported, same as the other feature modules. */
  static forRoot(): DynamicModule {
    return {
      module: WebsiteSettingsModule,
      controllers: [WebsiteSettingsController],
      providers: [WebsiteSettingsService, AuditLogService],
      exports: [WebsiteSettingsService],
    };
  }
}
