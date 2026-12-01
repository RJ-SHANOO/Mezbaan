import { Module, type DynamicModule } from "@nestjs/common";
import { AuditLogService } from "./audit-log.service.js";
import { BranchStockTransfersController, TransferDiscrepancyReasonCodesController } from "./branch-stock-transfers.controller.js";
import { BranchStockTransfersService } from "./branch-stock-transfers.service.js";
import { NegativeStockFlagsService } from "./negative-stock-flags.service.js";
import { StockLedgerService } from "./stock-ledger.service.js";
import { StockLevelsService } from "./stock-levels.service.js";

/** P4-12: branch-to-branch stock transfers — its own module, same split as
 * GoodsReceivedNotesModule/ParLevelsModule/WastageModule from
 * InventoryModule, providing its own copy of StockLedgerService and its
 * dependencies. Requires DbModule.forRoot(...) to already be imported. */
@Module({})
export class BranchStockTransfersModule {
  static forRoot(): DynamicModule {
    return {
      module: BranchStockTransfersModule,
      controllers: [BranchStockTransfersController, TransferDiscrepancyReasonCodesController],
      providers: [BranchStockTransfersService, AuditLogService, StockLevelsService, NegativeStockFlagsService, StockLedgerService],
      exports: [BranchStockTransfersService],
    };
  }
}
