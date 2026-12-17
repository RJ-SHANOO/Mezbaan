import { Module, type DynamicModule } from "@nestjs/common";
import { AuditLogService } from "./audit-log.service.js";
import { CartVoidSyncService } from "./cart-void-sync.service.js";
import { DeviceAuthGuard } from "./device-auth.guard.js";
import { DeviceService } from "./device.service.js";
import { DiscountsService } from "./discounts.service.js";
import { ManagerPinService, MANAGER_PIN_OPTIONS } from "./manager-pin.service.js";
import { MenuSnapshotCacheService } from "./menu-snapshot-cache.service.js";
import { OfflineRefundSyncService } from "./offline-refund-sync.service.js";
import { OfflineSaleSyncService } from "./offline-sale-sync.service.js";
import { OutboxService } from "./outbox.service.js";
import { PermissionsService } from "./permissions.service.js";
import { PriceResolutionService } from "./price-resolution.service.js";
import { ServiceChargeSettingsService } from "./service-charge-settings.service.js";
import { SyncController } from "./sync.controller.js";
import { SyncService } from "./sync.service.js";
import { SyncSnapshotController } from "./sync-snapshot.controller.js";
import { SyncSnapshotService } from "./sync-snapshot.service.js";
import { TaxRulesService } from "./tax-rules.service.js";
import { TaxSettingsService } from "./tax-settings.service.js";

@Module({})
export class SyncModule {
  /** Requires DbModule.forRoot(...) to already be imported, same as the other
   * feature modules. DeviceAuthGuard needs DeviceService injected into it (same
   * reasoning as DevicesTerminalModule), so both are listed as providers here too,
   * not just imported — @UseGuards(DeviceAuthGuard) alone doesn't register it with
   * this module's DI container. Upstream (P1-26, SyncController) and downstream
   * (P1-27, SyncSnapshotController) sync share this module and its device-auth
   * providers rather than each duplicating them. PriceResolutionService is here
   * too (P2-11) — SyncSnapshotService calls it directly rather than duplicating
   * P2-04's resolution logic for the menu snapshot's price list. P2-43 adds
   * MenuSnapshotCacheService (needs RedisModule.forRoot(...) already imported,
   * same requirement as DbModule.forRoot(...) below). P2-45 adds the same
   * tax-resolution chain OrdersModule/CatalogModule already provide —
   * SyncSnapshotService now resolves and syncs each order type's tax/service-
   * charge config so an offline invoice can use packages/domain's computeCharges
   * directly, without re-deriving config-resolution logic in Rust/TS. */
  static forRoot(): DynamicModule {
    return {
      module: SyncModule,
      controllers: [SyncController, SyncSnapshotController],
      providers: [
        SyncService,
        SyncSnapshotService,
        DeviceService,
        AuditLogService,
        DeviceAuthGuard,
        PriceResolutionService,
        MenuSnapshotCacheService,
        TaxRulesService,
        TaxSettingsService,
        ServiceChargeSettingsService,
        // P1-13: SyncSnapshotService now also resolves each staff member's
        // discount-approval permission and this restaurant's discount
        // reason codes/limits (DiscountsService), the server-side half of
        // the offline manager-PIN approval flow — ManagerPinService is
        // DiscountsService's own dependency, not called directly here.
        PermissionsService,
        { provide: MANAGER_PIN_OPTIONS, useValue: {} },
        ManagerPinService,
        DiscountsService,
        // P2-45 (exit-gate hardening): SyncService.receiveBatch needs
        // OfflineSaleSyncService to turn a synced offline sale into a real
        // order + invoice, and that service's own @Optional() OutboxService
        // needs this provided here too — same "don't break direct-
        // instantiation test call sites" precedent as OrdersModule's own
        // OutboxService provider.
        OfflineSaleSyncService,
        OutboxService,
        // P1-13: the void/refund counterparts — CartVoidSyncService only
        // needs AuditLogService (already provided above); OfflineRefundSyncService
        // is deliberately NOT built on RefundsService (see its own docs for
        // why), so it needs nothing beyond AuditLogService/OutboxService either —
        // no RecipesService/StockLedgerService/InventoryBatchesService pulled
        // into this module just to satisfy a dependency chain this path never uses.
        CartVoidSyncService,
        OfflineRefundSyncService,
      ],
      exports: [SyncService, SyncSnapshotService],
    };
  }
}
