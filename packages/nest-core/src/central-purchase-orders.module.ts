import { Module, type DynamicModule } from "@nestjs/common";
import { AuditLogService } from "./audit-log.service.js";
import { CentralGoodsReceivedNotesController, CentralPurchaseOrderGoodsReceivedNotesController } from "./central-goods-received-notes.controller.js";
import { CentralGoodsReceivedNotesService } from "./central-goods-received-notes.service.js";
import { CentralPurchaseOrdersController } from "./central-purchase-orders.controller.js";
import { CentralPurchaseOrdersService } from "./central-purchase-orders.service.js";
import { MANAGER_PIN_OPTIONS, ManagerPinService } from "./manager-pin.service.js";
import { NegativeStockFlagsService } from "./negative-stock-flags.service.js";
import { PermissionsService } from "./permissions.service.js";
import { StockLedgerService } from "./stock-ledger.service.js";
import { StockLevelsService } from "./stock-levels.service.js";

/** P4-13: central purchasing across branches and its own receiving flow —
 * one module, not two separate ones the way PurchaseOrdersModule/
 * GoodsReceivedNotesModule are, since CentralGoodsReceivedNotesService
 * has a real DI dependency on CentralPurchaseOrdersService (recomputing
 * order status in the same transaction as a delivery), not just shared
 * schema access. Requires DbModule.forRoot(...) to already be imported. */
@Module({})
export class CentralPurchaseOrdersModule {
  static forRoot(): DynamicModule {
    return {
      module: CentralPurchaseOrdersModule,
      controllers: [CentralPurchaseOrdersController, CentralGoodsReceivedNotesController, CentralPurchaseOrderGoodsReceivedNotesController],
      providers: [
        CentralPurchaseOrdersService,
        CentralGoodsReceivedNotesService,
        AuditLogService,
        PermissionsService,
        ManagerPinService,
        { provide: MANAGER_PIN_OPTIONS, useValue: {} },
        StockLevelsService,
        NegativeStockFlagsService,
        StockLedgerService,
      ],
      exports: [CentralPurchaseOrdersService, CentralGoodsReceivedNotesService],
    };
  }
}
