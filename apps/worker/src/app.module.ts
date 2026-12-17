import { Module } from "@nestjs/common";
import {
  AdminDbModule,
  AuditLogService,
  ClickHouseModule,
  CommissionRunModule,
  CommissionService,
  DbModule,
  HealthController,
  KafkaConsumerModule,
  KafkaIngestService,
  KafkaLagMonitorModule,
  InventoryBatchesService,
  KafkaModule,
  LoyaltySettingsService,
  LoyaltyService,
  MetricsController,
  NegativeStockFlagsService,
  OUTBOX_RELAY_TOPICS,
  OutboxModule,
  OutboxRelayModule,
  PartitionMaintenanceModule,
  ReconciliationService,
  RecipesService,
  ReportExportRunnerService,
  SalesFactsService,
  SalesReportsService,
  SalesStockDeductionService,
  ScheduledReportExportQueueModule,
  ServiceChargeSettingsService,
  StockLedgerService,
  StockLevelsService,
  StorageModule,
  TAX_AUTHORITY_CLIENTS,
  TaxAuthorityRegistrationsService,
  TaxAuthoritySubmissionService,
  PraTaxAuthorityClient,
  TaxCalculationService,
  TaxRulesService,
  TaxSettingsService,
} from "@mezbaan/nest-core";
import { CommissionHandlerProvider } from "./commission-handler.provider.js";
import { KafkaIngestHandlerProvider } from "./kafka-ingest-handler.provider.js";
import { LoyaltyEarnHandlerProvider } from "./loyalty-earn-handler.provider.js";
import { ReconciliationHandlerProvider } from "./reconciliation-handler.provider.js";
import { ScheduledReportExportHandlerProvider } from "./scheduled-report-export-handler.provider.js";
import { SalesStockDeductionHandlerProvider } from "./sales-stock-deduction-handler.provider.js";
import { TaxAuthoritySubmissionHandlerProvider } from "./tax-authority-submission-handler.provider.js";

const DEFAULT_APP_DATABASE_URL = "postgres://mezbaan_app:mezbaan_app_dev_password@localhost:5432/mezbaan";
// Same owner role migrate.ts itself connects as — creating/dropping a
// partition is DDL, which the app role was deliberately never granted.
const DEFAULT_ADMIN_DATABASE_URL = "postgres://mezbaan:mezbaan_dev_password@localhost:5432/mezbaan";
// P4-27: not on any request's critical path (section 5: "worker fails →
// jobs wait in queue and resume with no loss") — see
// docs/runbooks/load-test.md's tuning section for the reasoning behind
// each process's own default.
const DEFAULT_DB_POOL_MAX = 10;
const DEFAULT_ADMIN_DB_POOL_MAX = 5;
// P4-20: the owner's own choice, enforced going forward (nothing from this
// pilot's short history is old enough to actually be dropped by it yet).
const AUDIT_LOG_RETENTION_MONTHS = 84;
const DEFAULT_REDIS_URL = "redis://localhost:6379";
// Redpanda's own local default (infra/docker-compose.yml's "external" listener).
const DEFAULT_KAFKA_BROKERS = "localhost:19092";
// P4-17: this worker's own consumer group for the ingest sink. `fromBeginning: true`
// only matters on this group's very first run -- it exists so a freshly deployed
// consumer picks up whatever already landed on the topics beforehand (P4-16's own
// backlog is exactly this situation), not on every subsequent restart.
const KAFKA_INGEST_GROUP_ID = "mezbaan-ingest";
// ClickHouse's own container defaults (infra/docker-compose.yml).
const DEFAULT_CLICKHOUSE_URL = "http://localhost:8123";
const DEFAULT_CLICKHOUSE_USER = "mezbaan";
const DEFAULT_CLICKHOUSE_PASSWORD = "mezbaan_dev_password";
const DEFAULT_CLICKHOUSE_DATABASE = "mezbaan";
// Garage's local defaults — same as every other StorageModule.forRoot wiring in this codebase.
const DEFAULT_S3_ENDPOINT = "http://localhost:9000";
const DEFAULT_S3_REGION = "garage";
const DEFAULT_S3_BUCKET = "mezbaan-local";
const DEFAULT_S3_ACCESS_KEY_ID = "GKf72f4a98ea11b3a20ece3475";
const DEFAULT_S3_SECRET_ACCESS_KEY = "e64b2bc9bd42da7e9d1f585cf1b7364468ef0f30810c08b5b03b05a2cf41a09d";
const DEFAULT_S3_PUBLIC_BASE_URL = `${DEFAULT_S3_ENDPOINT}/${DEFAULT_S3_BUCKET}`;

// Settlement statements and notifications are added in later tasks.
// Outbox relaying (P1-30) is the first job this process actually runs — it's
// the only process that passes autoStart: true, since every api-* process only
// needs OutboxService to write rows, not to also poll and process them.
// P3-37's CommissionRunModule is the second: its own nightly settlement job,
// same autoStart-only-here split. P4-09's ScheduledReportExportQueueModule is
// the third — a BullMQ job scheduler (not a custom setTimeout loop like
// CommissionRunScheduler, since BullMQ was already in place here) driving a
// periodic sweep for due report-export schedules.
//
// P2-26 is the first real handler: ReconciliationHandlerProvider registers
// itself against "invoice.generated" in its own onModuleInit (see that
// file for why `handlers` below stays empty rather than listing it there
// directly). P3-17's SalesStockDeductionHandlerProvider registers against
// the separate "invoice.stock_deduct" event the same way, and P4-04's
// LoyaltyEarnHandlerProvider against "invoice.loyalty_earn". P4-10's
// TaxAuthoritySubmissionHandlerProvider registers against
// "invoice.tax_authority_submit" — it throws for every branch today (no
// provincial authority's wire format is confirmed yet), so that event
// dead-letters until a real TaxAuthorityClient ships; this is a known,
// documented gap, not a bug (see docs/task-log.md#p4-10). Every other
// event type still has no handler, which still goes through the normal
// retry/dead-letter path (rule 16) rather than being skipped.
//
// P4-16's OutboxRelayModule is a fourth, independent poller on the same
// outbox table — it publishes every row to Redpanda (keyed by
// restaurantId) regardless of whether a business handler above also
// exists for it, on its own disjoint `broker_*` columns (see outbox.ts's
// schema docs).
//
// P4-17 adds the consumer side: KafkaConsumerModule (wired up by
// KafkaIngestHandlerProvider's own onModuleInit, same registerHandler+
// start() reasoning as every other handler provider above) reads all
// four topics into kafka_consumed_events, idempotently (the row's own id
// IS the original outbox event's id — see that table's schema docs).
// KafkaLagMonitorModule is a separate periodic job exposing this group's
// per-topic consumer lag on /metrics, the same Prometheus registry every
// other metric in this process already uses.
//
// P4-18's ClickHouseModule/SalesFactsService: KafkaIngestHandlerProvider's
// own handler ingests every "invoice.generated" event into ClickHouse's
// fact table on the same delivery that already writes
// kafka_consumed_events — this is the only process that writes to
// ClickHouse; api-reports (read side) only queries it.
//
// P4-20's PartitionMaintenanceModule is the fourth recurring job this
// process runs, same autoStart-only-here split as every other one —
// keeps stock_ledger/audit_logs supplied with future monthly partitions
// and drops audit_logs' own expired ones (never stock_ledger's: rule 4
// forbids ever deleting a stock ledger row). Runs on AdminDbModule's own
// owner-role connection, never the app role's DATABASE token, since
// creating/dropping a partition is DDL the app role was never granted.
@Module({
  imports: [
    DbModule.forRoot({ connectionString: process.env.APP_DATABASE_URL ?? DEFAULT_APP_DATABASE_URL, poolMax: process.env.DB_POOL_MAX ? Number(process.env.DB_POOL_MAX) : DEFAULT_DB_POOL_MAX }),
    AdminDbModule.forRoot({ connectionString: process.env.DATABASE_URL ?? DEFAULT_ADMIN_DATABASE_URL, poolMax: process.env.ADMIN_DB_POOL_MAX ? Number(process.env.ADMIN_DB_POOL_MAX) : DEFAULT_ADMIN_DB_POOL_MAX }),
    PartitionMaintenanceModule.forRoot({
      autoStart: true,
      tables: [{ tableName: "stock_ledger" }, { tableName: "audit_logs", retentionMonths: AUDIT_LOG_RETENTION_MONTHS }],
    }),
    OutboxModule.forRoot({ autoStart: true, handlers: {} }),
    KafkaModule.forRoot({
      brokers: (process.env.KAFKA_BROKERS ?? DEFAULT_KAFKA_BROKERS).split(","),
      clientId: "mezbaan-worker",
      topics: OUTBOX_RELAY_TOPICS,
      // Unset today in every environment, including infra/oracle-vps's
      // production Redpanda — its README documents a real, found SASL
      // compatibility issue in that broker version that blocked turning
      // this on. Wired up and ready for whenever that gets resolved.
      sasl: process.env.KAFKA_SASL_PASSWORD
        ? { mechanism: "scram-sha-256", username: process.env.KAFKA_SASL_USERNAME ?? "admin", password: process.env.KAFKA_SASL_PASSWORD }
        : undefined,
    }),
    OutboxRelayModule.forRoot({ autoStart: true }),
    KafkaConsumerModule.forRoot({ groupId: KAFKA_INGEST_GROUP_ID, topics: OUTBOX_RELAY_TOPICS, fromBeginning: true }),
    KafkaLagMonitorModule.forRoot({ groupId: KAFKA_INGEST_GROUP_ID, topics: OUTBOX_RELAY_TOPICS, autoStart: true }),
    ClickHouseModule.forRoot({
      url: process.env.CLICKHOUSE_URL ?? DEFAULT_CLICKHOUSE_URL,
      username: process.env.CLICKHOUSE_USER ?? DEFAULT_CLICKHOUSE_USER,
      password: process.env.CLICKHOUSE_PASSWORD ?? DEFAULT_CLICKHOUSE_PASSWORD,
      database: process.env.CLICKHOUSE_DATABASE ?? DEFAULT_CLICKHOUSE_DATABASE,
    }),
    CommissionRunModule.forRoot({ autoStart: true }),
    // P4-09: the third recurring job this process runs, same autoStart-only-here split as the two above.
    ScheduledReportExportQueueModule.forRoot({ redisUrl: process.env.REDIS_URL ?? DEFAULT_REDIS_URL, autoStart: true }),
    StorageModule.forRoot({
      endpoint: process.env.S3_ENDPOINT ?? DEFAULT_S3_ENDPOINT,
      region: process.env.S3_REGION ?? DEFAULT_S3_REGION,
      bucket: process.env.S3_BUCKET ?? DEFAULT_S3_BUCKET,
      accessKeyId: process.env.S3_ACCESS_KEY_ID ?? DEFAULT_S3_ACCESS_KEY_ID,
      secretAccessKey: process.env.S3_SECRET_ACCESS_KEY ?? DEFAULT_S3_SECRET_ACCESS_KEY,
      publicBaseUrl: process.env.S3_PUBLIC_BASE_URL ?? DEFAULT_S3_PUBLIC_BASE_URL,
    }),
  ],
  controllers: [HealthController, MetricsController],
  providers: [
    AuditLogService,
    TaxRulesService,
    TaxSettingsService,
    ServiceChargeSettingsService,
    TaxCalculationService,
    ReconciliationService,
    ReconciliationHandlerProvider,
    RecipesService,
    StockLevelsService,
    NegativeStockFlagsService,
    StockLedgerService,
    InventoryBatchesService,
    SalesStockDeductionService,
    SalesStockDeductionHandlerProvider,
    CommissionService,
    CommissionHandlerProvider,
    LoyaltySettingsService,
    LoyaltyService,
    LoyaltyEarnHandlerProvider,
    SalesReportsService,
    ReportExportRunnerService,
    ScheduledReportExportHandlerProvider,
    TaxAuthorityRegistrationsService,
    // P4-10: PRA is the one authority with a confirmed, implemented client
    // (the pilot branch's own province) — SRB/KPRA/BRA/FBR_ICT still have
    // none (see pra-tax-authority-client.ts's own docs for why PRA's own
    // spec was confirmable and the others' weren't yet).
    { provide: TAX_AUTHORITY_CLIENTS, useValue: new Map([["PRA", new PraTaxAuthorityClient()]]) },
    TaxAuthoritySubmissionService,
    TaxAuthoritySubmissionHandlerProvider,
    KafkaIngestService,
    SalesFactsService,
    KafkaIngestHandlerProvider,
  ],
})
export class AppModule {}
