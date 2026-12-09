import { Module, type DynamicModule } from "@nestjs/common";
import { AuditLogService } from "./audit-log.service.js";
import { BranchQrSettingsService } from "./branch-qr-settings.service.js";
import { BusinessDaysService } from "./business-days.service.js";
import { DiscountsService } from "./discounts.service.js";
import { MANAGER_PIN_OPTIONS, ManagerPinService } from "./manager-pin.service.js";
import { MenuSnapshotCacheService } from "./menu-snapshot-cache.service.js";
import { OrderItemsService } from "./order-items.service.js";
import { OrdersService } from "./orders.service.js";
import { PermissionsService } from "./permissions.service.js";
import { PriceResolutionService } from "./price-resolution.service.js";
import { ProductStockStatusService } from "./product-stock-status.service.js";
import { QrOrderingController } from "./qr-ordering.controller.js";
import { QrOrderingService } from "./qr-ordering.service.js";
import { RateLimiterService } from "./rate-limiter.service.js";
import { ServiceChargeSettingsService } from "./service-charge-settings.service.js";
import { SyncSnapshotService } from "./sync-snapshot.service.js";
import { TaxRulesService } from "./tax-rules.service.js";
import { TaxSettingsService } from "./tax-settings.service.js";

/**
 * P4-01: deliberately does NOT import OrdersModule/SyncModule wholesale —
 * each of those also registers a long list of device-token/staff-authed
 * controllers (OrdersController, PaymentsController, SyncController, ...)
 * that have no business being reachable from `apps/api-public`, the one
 * process designed to accept a request with no credential at all. Its own
 * copies of the handful of stateless services this task actually needs is
 * the same tradeoff OrdersModule's own docs already accept for
 * PriceResolutionService/tax services, just drawn one layer further out.
 * Requires DbModule.forRoot(...) and RedisModule.forRoot(...) to already
 * be imported, same as the other feature modules.
 */
@Module({})
export class QrOrderingModule {
  static forRoot(): DynamicModule {
    return {
      module: QrOrderingModule,
      controllers: [QrOrderingController],
      providers: [
        QrOrderingService,
        AuditLogService,
        PriceResolutionService,
        SyncSnapshotService,
        MenuSnapshotCacheService,
        TaxRulesService,
        TaxSettingsService,
        ServiceChargeSettingsService,
        ProductStockStatusService,
        BranchQrSettingsService,
        BusinessDaysService,
        OrderItemsService,
        OrdersService,
        RateLimiterService,
        PermissionsService,
        ManagerPinService,
        { provide: MANAGER_PIN_OPTIONS, useValue: {} },
        DiscountsService,
      ],
    };
  }
}
