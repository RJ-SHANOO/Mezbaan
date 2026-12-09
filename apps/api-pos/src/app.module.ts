import { Module } from "@nestjs/common";
import {
  AuthModule,
  DbModule,
  DEV_JWT_SECRET,
  DevicesTerminalModule,
  HealthController,
  ManagerPinModule,
  MetricsController,
  OrdersModule,
  QrOrderSubmissionsModule,
  RedisModule,
  ReleasesModule,
  SyncModule,
} from "@mezbaan/nest-core";

const DEFAULT_APP_DATABASE_URL = "postgres://mezbaan_app:mezbaan_app_dev_password@localhost:5432/mezbaan";
const DEFAULT_REDIS_URL = "redis://localhost:6379";
// P4-27: the hottest, most billing-critical path of any process in this repo
// (rule: "a failure in one module must never stop a sale") — sized at the
// top of this repo's per-process range, env-overridable per
// docs/runbooks/load-test.md's own tuning section.
const DEFAULT_DB_POOL_MAX = 20;

@Module({
  imports: [
    DbModule.forRoot({ connectionString: process.env.APP_DATABASE_URL ?? DEFAULT_APP_DATABASE_URL, poolMax: process.env.DB_POOL_MAX ? Number(process.env.DB_POOL_MAX) : DEFAULT_DB_POOL_MAX }),
    // P2-43: menu/price snapshot caching (MenuSnapshotCacheService, via SyncModule) —
    // the first real consumer of section 3's "Cache and jobs: Valkey or Redis" entry.
    RedisModule.forRoot({ url: process.env.REDIS_URL ?? DEFAULT_REDIS_URL }),
    AuthModule.forRoot({ jwtSecret: process.env.JWT_SECRET ?? DEV_JWT_SECRET }),
    ManagerPinModule.forRoot(),
    DevicesTerminalModule.forRoot(),
    OrdersModule.forRoot(),
    QrOrderSubmissionsModule.forRoot(),
    ReleasesModule.forRoot(),
    SyncModule.forRoot(),
  ],
  controllers: [HealthController, MetricsController],
})
export class AppModule {}
