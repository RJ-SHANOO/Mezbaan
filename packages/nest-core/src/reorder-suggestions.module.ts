import { Module, type DynamicModule } from "@nestjs/common";
import { AuditLogService } from "./audit-log.service.js";
import { DemandForecastingController } from "./demand-forecasting.controller.js";
import { DemandForecastingService } from "./demand-forecasting.service.js";
import { ParLevelsService } from "./par-levels.service.js";
import { ForecastedReorderSuggestionsController, ReorderSuggestionsController } from "./reorder-suggestions.controller.js";
import { ReorderSuggestionsService } from "./reorder-suggestions.service.js";

/** P4-14/P4-15: reorder suggestions, their forecasted-shortfall extension,
 * and the standalone demand-forecast primitive they're both built on —
 * one module, since ReorderSuggestionsService has a real DI dependency on
 * DemandForecastingService (not just shared schema access), same
 * reasoning CentralPurchaseOrdersModule already combined two services for.
 * Provides its own copy of ParLevelsService (the same "don't pull in a
 * whole module for one shared service" reasoning this codebase already
 * uses elsewhere). Requires DbModule.forRoot(...) to already be imported. */
@Module({})
export class ReorderSuggestionsModule {
  static forRoot(): DynamicModule {
    return {
      module: ReorderSuggestionsModule,
      controllers: [ReorderSuggestionsController, ForecastedReorderSuggestionsController, DemandForecastingController],
      providers: [ReorderSuggestionsService, DemandForecastingService, ParLevelsService, AuditLogService],
      exports: [ReorderSuggestionsService, DemandForecastingService],
    };
  }
}
