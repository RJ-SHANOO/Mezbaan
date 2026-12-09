import { Module, type DynamicModule } from "@nestjs/common";
import { createDb, createPool, type Database } from "@mezbaan/db";

export const DATABASE = Symbol("DATABASE");

export interface DbModuleOptions {
  connectionString: string;
  /** P4-27: per-process capacity limit, sized against load-test results
   * and PgBouncer's own pool_size rather than left as `pg.Pool`'s silent
   * default — see `createPool`'s own docs. Each app.module.ts passes its
   * own env-overridable value. */
  poolMax?: number;
}

@Module({})
export class DbModule {
  static forRoot(options: DbModuleOptions): DynamicModule {
    const pool = createPool(options.connectionString, { max: options.poolMax });
    const db: Database = createDb(pool);
    return {
      module: DbModule,
      providers: [{ provide: DATABASE, useValue: db }],
      exports: [DATABASE],
      global: true,
    };
  }
}
