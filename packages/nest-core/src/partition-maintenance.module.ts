import { Module, type DynamicModule } from "@nestjs/common";
import { PARTITION_MAINTENANCE_OPTIONS, PartitionMaintenanceService, type PartitionMaintenanceOptions } from "./partition-maintenance.service.js";

/** Requires AdminDbModule.forRoot(...) to already be imported, same
 * convention as every other feature module here. Only apps/worker should
 * pass `autoStart: true` — the same "only the worker process actually
 * runs it" split every other recurring job in this codebase already
 * uses. */
@Module({})
export class PartitionMaintenanceModule {
  static forRoot(options: PartitionMaintenanceOptions): DynamicModule {
    return {
      module: PartitionMaintenanceModule,
      providers: [PartitionMaintenanceService, { provide: PARTITION_MAINTENANCE_OPTIONS, useValue: options }],
      exports: [PartitionMaintenanceService],
    };
  }
}
