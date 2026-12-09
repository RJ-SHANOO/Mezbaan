import { Module } from "@nestjs/common";
import {
  AuditLogService,
  ClickHouseModule,
  DbModule,
  HealthController,
  InventoryReportsController,
  InventoryReportsService,
  KitchenPrepTimeReportsController,
  KitchenPrepTimeReportsService,
  MetricsController,
  ReconciliationFlagsController,
  ReconciliationService,
  ReportExportRunnerService,
  ReportsQueueModule,
  SalesFactsService,
  SalesReportsController,
  SalesReportsService,
  ScheduledReportExportsController,
  ScheduledReportExportsService,
  ServiceChargeSettingsService,
  StorageModule,
  TaxCalculationService,
  TaxRulesService,
  TaxSettingsService,
} from "@mezbaan/nest-core";
import { ReportJobHandlersProvider } from "./report-job-handlers.provider.js";

const DEFAULT_APP_DATABASE_URL = "postgres://mezbaan_app:mezbaan_app_dev_password@localhost:5432/mezbaan";
const DEFAULT_REDIS_URL = "redis://localhost:6379";
const DEFAULT_REPORTS_QUEUE_CONCURRENCY = 2;
// ClickHouse's own container defaults (infra/docker-compose.yml) — P4-18.
const DEFAULT_CLICKHOUSE_URL = "http://localhost:8123";
const DEFAULT_CLICKHOUSE_USER = "mezbaan";
const DEFAULT_CLICKHOUSE_PASSWORD = "mezbaan_dev_password";
const DEFAULT_CLICKHOUSE_DATABASE = "mezbaan";
// Garage's local defaults (infra/.env.example) — same as apps/api-admin's own StorageModule.forRoot
// wiring, since P4-09's scheduled export files go through the exact same S3-compatible store.
const DEFAULT_S3_ENDPOINT = "http://localhost:9000";
const DEFAULT_S3_REGION = "garage";
const DEFAULT_S3_BUCKET = "mezbaan-local";
const DEFAULT_S3_ACCESS_KEY_ID = "GKf72f4a98ea11b3a20ece3475";
const DEFAULT_S3_SECRET_ACCESS_KEY = "e64b2bc9bd42da7e9d1f585cf1b7364468ef0f30810c08b5b03b05a2cf41a09d";
const DEFAULT_S3_PUBLIC_BASE_URL = `${DEFAULT_S3_ENDPOINT}/${DEFAULT_S3_BUCKET}`;
// P4-27: sized smaller than api-pos's own default (20) -- see
// docs/runbooks/load-test.md's tuning section.
const DEFAULT_DB_POOL_MAX = 10;

/** P2-40/P2-26: api-reports' first real features — basic pilot reports and
 * the reconciliation review queue. A dedicated, separately deployable
 * process (rule: "api-reports fails → selling and stock continue; reports
 * are delayed"), so this is the only place SalesReportsService/
 * ReconciliationService get wired up; nothing in api-pos/api-admin needs
 * them. ReconciliationService needs the same tax-resolution chain
 * (TaxRulesService/TaxSettingsService/ServiceChargeSettingsService →
 * TaxCalculationService) OrdersModule/CatalogModule already provide, since
 * it independently recomputes a tax preview, not just reads stored rows.
 *
 * P3-43: `autoStart: true` here is deliberate — api-reports is both the
 * only enqueuer of a report job (every report controller) and the only
 * process that should actually compute one (ReportJobHandlersProvider),
 * same "exactly one place runs the loop" split OutboxModule/
 * CommissionRunModule already use elsewhere, just within one process
 * instead of across two. SalesReportsService/InventoryReportsService/
 * KitchenPrepTimeReportsService stay in `providers` — they're no longer
 * called from a controller directly, but ReportJobHandlersProvider still
 * needs them injected.
 *
 * P4-18: ClickHouseModule/SalesFactsService — this process only ever
 * reads from ClickHouse (SalesReportsService.getSalesByProduct/
 * getSalesByCategory); apps/worker is the only writer, via
 * KafkaIngestHandlerProvider.
 *
 * P4-27: every controller this process exposes is a GET (reports,
 * reconciliation-flags) — it never writes to PostgreSQL at all, which
 * makes it the one process that can safely read from a replica instead
 * of the primary without a read-your-writes correctness concern
 * (section 9: "never weaken... financial accuracy" — reading a few
 * seconds stale for a report is not that). `REPORTS_READ_DATABASE_URL`
 * is this task's actual "read routing" knob: unset, it behaves exactly
 * as before (reads the primary via `APP_DATABASE_URL`); set, every query
 * this process makes goes wherever it points instead. The only real
 * replica this repo has today is P4-19's own Patroni/HAProxy cluster
 * (its read port, not yet the real system of record — see that task's
 * own deliberate "wiring a process to read from it is a later choice"
 * deferral, which this is). */
@Module({
  imports: [
    DbModule.forRoot({
      connectionString: process.env.REPORTS_READ_DATABASE_URL ?? process.env.APP_DATABASE_URL ?? DEFAULT_APP_DATABASE_URL,
      poolMax: process.env.DB_POOL_MAX ? Number(process.env.DB_POOL_MAX) : DEFAULT_DB_POOL_MAX,
    }),
    ReportsQueueModule.forRoot({
      redisUrl: process.env.REDIS_URL ?? DEFAULT_REDIS_URL,
      concurrency: process.env.REPORTS_QUEUE_CONCURRENCY ? Number(process.env.REPORTS_QUEUE_CONCURRENCY) : DEFAULT_REPORTS_QUEUE_CONCURRENCY,
      autoStart: true,
    }),
    ClickHouseModule.forRoot({
      url: process.env.CLICKHOUSE_URL ?? DEFAULT_CLICKHOUSE_URL,
      username: process.env.CLICKHOUSE_USER ?? DEFAULT_CLICKHOUSE_USER,
      password: process.env.CLICKHOUSE_PASSWORD ?? DEFAULT_CLICKHOUSE_PASSWORD,
      database: process.env.CLICKHOUSE_DATABASE ?? DEFAULT_CLICKHOUSE_DATABASE,
    }),
    // P4-09: ReportExportRunnerService's S3_CLIENT/STORAGE_OPTIONS — the same
    // store ImageUploadService/ExpenseAttachmentsService already use elsewhere.
    StorageModule.forRoot({
      endpoint: process.env.S3_ENDPOINT ?? DEFAULT_S3_ENDPOINT,
      region: process.env.S3_REGION ?? DEFAULT_S3_REGION,
      bucket: process.env.S3_BUCKET ?? DEFAULT_S3_BUCKET,
      accessKeyId: process.env.S3_ACCESS_KEY_ID ?? DEFAULT_S3_ACCESS_KEY_ID,
      secretAccessKey: process.env.S3_SECRET_ACCESS_KEY ?? DEFAULT_S3_SECRET_ACCESS_KEY,
      publicBaseUrl: process.env.S3_PUBLIC_BASE_URL ?? DEFAULT_S3_PUBLIC_BASE_URL,
    }),
  ],
  controllers: [HealthController, MetricsController, SalesReportsController, ReconciliationFlagsController, KitchenPrepTimeReportsController, InventoryReportsController, ScheduledReportExportsController],
  providers: [
    SalesReportsService,
    SalesFactsService,
    AuditLogService,
    TaxRulesService,
    TaxSettingsService,
    ServiceChargeSettingsService,
    TaxCalculationService,
    ReconciliationService,
    KitchenPrepTimeReportsService,
    InventoryReportsService,
    ReportJobHandlersProvider,
    ScheduledReportExportsService,
    ReportExportRunnerService,
  ],
})
export class AppModule {}
