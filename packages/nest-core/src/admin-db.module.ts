import { Module, type DynamicModule } from "@nestjs/common";
import { createDb, createPool, type Database } from "@mezbaan/db";

export const ADMIN_DATABASE = Symbol("ADMIN_DATABASE");

export interface AdminDbModuleOptions {
  connectionString: string;
  /** P4-27: small by design -- this connection is only ever used for
   * infrequent DDL (PartitionMaintenanceService), never a request-path
   * query, so it doesn't need the same capacity as the app-role pool. */
  poolMax?: number;
}

/**
 * P4-20: a second, deliberately separate connection using the same owner
 * role `migrate.ts` already connects as (`DATABASE_URL`, never
 * `APP_DATABASE_URL`) — creating or dropping a table partition is DDL,
 * and `mezbaan_app` was only ever granted DML (`GRANT ... ON ALL TABLES`,
 * `GRANT USAGE ON SCHEMA public` — no `CREATE`), the same restricted,
 * non-owner role RLS depends on everywhere else. `PartitionMaintenanceService`
 * is the only thing that should ever import this module; nothing else
 * needs elevated privileges, and giving the app role `CREATE` just for
 * this one job would widen exactly the privilege boundary rule 2's RLS
 * "second barrier" philosophy depends on staying narrow.
 */
@Module({})
export class AdminDbModule {
  static forRoot(options: AdminDbModuleOptions): DynamicModule {
    const pool = createPool(options.connectionString, { max: options.poolMax ?? 5 });
    const db: Database = createDb(pool);
    return {
      module: AdminDbModule,
      providers: [{ provide: ADMIN_DATABASE, useValue: db }],
      exports: [ADMIN_DATABASE],
      global: true,
    };
  }
}
