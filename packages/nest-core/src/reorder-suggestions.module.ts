import { Module, type DynamicModule } from "@nestjs/common";
import { AuditLogService } from "./audit-log.service.js";
import { ParLevelsService } from "./par-levels.service.js";
import { ReorderSuggestionsController } from "./reorder-suggestions.controller.js";
import { ReorderSuggestionsService } from "./reorder-suggestions.service.js";

/** P4-14: reorder suggestions from par levels and sales history — its own
 * module, same split as ParLevelsModule itself, providing its own copy of
 * ParLevelsService (the same "don't pull in a whole module for one
 * shared service" reasoning this codebase already uses elsewhere).
 * Requires DbModule.forRoot(...) to already be imported. */
@Module({})
export class ReorderSuggestionsModule {
  static forRoot(): DynamicModule {
    return {
      module: ReorderSuggestionsModule,
      controllers: [ReorderSuggestionsController],
      providers: [ReorderSuggestionsService, ParLevelsService, AuditLogService],
      exports: [ReorderSuggestionsService],
    };
  }
}
