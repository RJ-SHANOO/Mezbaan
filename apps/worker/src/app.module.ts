import { Module } from "@nestjs/common";
import {
  AuditLogService,
  CommissionRunModule,
  CommissionService,
  DbModule,
  HealthController,
  LoyaltySettingsService,
  LoyaltyService,
  MetricsController,
  NegativeStockFlagsService,
  OutboxModule,
  ReconciliationService,
  RecipesService,
  ReportExportRunnerService,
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
  TaxCalculationService,
  TaxRulesService,
  TaxSettingsService,
} from "@mezbaan/nest-core";
import { CommissionHandlerProvider } from "./commission-handler.provider.js";
import { LoyaltyEarnHandlerProvider } from "./loyalty-earn-handler.provider.js";
import { ReconciliationHandlerProvider } from "./reconciliation-handler.provider.js";
import { ScheduledReportExportHandlerProvider } from "./scheduled-report-export-handler.provider.js";
import { SalesStockDeductionHandlerProvider } from "./sales-stock-deduction-handler.provider.js";
import { TaxAuthoritySubmissionHandlerProvider } from "./tax-authority-submission-handler.provider.js";

const DEFAULT_APP_DATABASE_URL = "postgres://mezbaan_app:mezbaan_app_dev_password@localhost:5432/mezbaan";
const DEFAULT_REDIS_URL = "redis://localhost:6379";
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
@Module({
  imports: [
    DbModule.forRoot({ connectionString: process.env.APP_DATABASE_URL ?? DEFAULT_APP_DATABASE_URL }),
    OutboxModule.forRoot({ autoStart: true, handlers: {} }),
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
    // Empty by default — no concrete TaxAuthorityClient exists for any
    // authority yet (see tax-authority-client.ts's own docs).
    { provide: TAX_AUTHORITY_CLIENTS, useValue: new Map() },
    TaxAuthoritySubmissionService,
    TaxAuthoritySubmissionHandlerProvider,
  ],
})
export class AppModule {}
