import { Module, type DynamicModule } from "@nestjs/common";
import { AuditLogService } from "./audit-log.service.js";
import { KitchenRoutingRulesController } from "./kitchen-routing-rules.controller.js";
import { KitchenRoutingRulesService } from "./kitchen-routing-rules.service.js";
import { KitchenStationsController } from "./kitchen-stations.controller.js";
import { KitchenStationsService } from "./kitchen-stations.service.js";
import { KitchenTicketsController } from "./kitchen-tickets.controller.js";
import { KitchenTicketsService } from "./kitchen-tickets.service.js";

/** P3-01: kitchen stations and their routing rules — its own module, same
 * split from CatalogModule as TablesModule (physical/operational kitchen
 * setup, not menu/pricing content). Requires DbModule.forRoot(...) to
 * already be imported, same as the other feature modules.
 *
 * `KitchenTicketsController` (the JWT-authenticated, read-only sibling of
 * `KitchenTicketsTerminalController` — see that controller's own docs:
 * "for an authenticated dashboard view (e.g. apps/web)") lives here too
 * rather than only inside `OrdersModule` (api-pos): it was built with
 * exactly this intent but, until now, was only ever mounted on api-pos,
 * which apps/web never talks to and whose CORS only allows the desktop
 * app's own origin — so a web dashboard could never actually reach it.
 * `KitchenModule` is already wired into api-admin, which apps/web does
 * talk to, making this the one-line fix that actually realizes the
 * controller's own stated purpose. */
@Module({})
export class KitchenModule {
  static forRoot(): DynamicModule {
    return {
      module: KitchenModule,
      controllers: [KitchenStationsController, KitchenRoutingRulesController, KitchenTicketsController],
      providers: [KitchenStationsService, KitchenRoutingRulesService, KitchenTicketsService, AuditLogService],
      exports: [KitchenStationsService, KitchenRoutingRulesService, KitchenTicketsService],
    };
  }
}
