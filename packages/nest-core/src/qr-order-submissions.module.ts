import { Module, type DynamicModule } from "@nestjs/common";
import { AuditLogService } from "./audit-log.service.js";
import { OrderItemsService } from "./order-items.service.js";
import { PriceResolutionService } from "./price-resolution.service.js";
import { QrOrderSubmissionsController } from "./qr-order-submissions.controller.js";
import { QrOrderSubmissionsService } from "./qr-order-submissions.service.js";

@Module({})
export class QrOrderSubmissionsModule {
  /** Requires DbModule.forRoot(...) to already be imported, same as the other feature modules. */
  static forRoot(): DynamicModule {
    return {
      module: QrOrderSubmissionsModule,
      controllers: [QrOrderSubmissionsController],
      providers: [QrOrderSubmissionsService, AuditLogService, OrderItemsService, PriceResolutionService],
      exports: [QrOrderSubmissionsService],
    };
  }
}
