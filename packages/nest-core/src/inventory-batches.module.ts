import { Module, type DynamicModule } from "@nestjs/common";
import { AuditLogService } from "./audit-log.service.js";
import { ExpiringBatchesController, InventoryBatchesController } from "./inventory-batches.controller.js";
import { InventoryBatchesService } from "./inventory-batches.service.js";
import { NegativeStockFlagsService } from "./negative-stock-flags.service.js";
import { StockLedgerService } from "./stock-ledger.service.js";
import { StockLevelsService } from "./stock-levels.service.js";

/** P4-11: batch/expiry tracking — its own module, same split as
 * ParLevelsModule/WastageModule from InventoryModule, providing its own
 * copy of StockLedgerService and its dependencies (same "don't pull in a
 * whole module for one shared service" reasoning OrdersModule/
 * GoodsReceivedNotesModule already give). Requires DbModule.forRoot(...)
 * to already be imported. */
@Module({})
export class InventoryBatchesModule {
  static forRoot(): DynamicModule {
    return {
      module: InventoryBatchesModule,
      controllers: [InventoryBatchesController, ExpiringBatchesController],
      providers: [InventoryBatchesService, AuditLogService, StockLevelsService, NegativeStockFlagsService, StockLedgerService],
      exports: [InventoryBatchesService],
    };
  }
}
