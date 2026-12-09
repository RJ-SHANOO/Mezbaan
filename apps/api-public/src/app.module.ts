import { Module } from "@nestjs/common";
import { DbModule, HealthController, MetricsController, PublicWebsiteModule, QrOrderingModule, RedisModule } from "@mezbaan/nest-core";

const DEFAULT_APP_DATABASE_URL = "postgres://mezbaan_app:mezbaan_app_dev_password@localhost:5432/mezbaan";
const DEFAULT_REDIS_URL = "redis://localhost:6379";
// P4-27: the most publicly exposed process (anonymous QR traffic) but
// already guarded by its own RateLimiterService below — see
// docs/runbooks/load-test.md's tuning section for the reasoning behind
// each process's own default.
const DEFAULT_DB_POOL_MAX = 15;

/** P4-01: api-public's first real feature — QR scan, public menu and
 * order placement. See section 5's failure-boundary table: a problem here
 * must never touch api-pos/api-admin/the rest of the platform, which is
 * exactly why this stays its own deployable process rather than folding
 * into api-pos. */
@Module({
  imports: [
    DbModule.forRoot({ connectionString: process.env.APP_DATABASE_URL ?? DEFAULT_APP_DATABASE_URL, poolMax: process.env.DB_POOL_MAX ? Number(process.env.DB_POOL_MAX) : DEFAULT_DB_POOL_MAX }),
    // P4-01: backs RateLimiterService below (section 5: "requests are rate-limited per restaurant").
    RedisModule.forRoot({ url: process.env.REDIS_URL ?? DEFAULT_REDIS_URL }),
    QrOrderingModule.forRoot(),
    PublicWebsiteModule.forRoot(),
  ],
  controllers: [HealthController, MetricsController],
})
export class AppModule {}
