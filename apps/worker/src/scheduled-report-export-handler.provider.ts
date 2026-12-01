import { Injectable, Logger, type OnModuleInit } from "@nestjs/common";
import { ReportExportRunnerService, ScheduledReportExportQueueService } from "@mezbaan/nest-core";

/**
 * P4-09: registers ReportExportRunnerService.runDueExports against the
 * BullMQ repeatable "sweep" job ScheduledReportExportQueueService
 * schedules on its own `onModuleInit` — same onModuleInit-registration
 * shape as every other handler provider in this directory
 * (SalesStockDeductionHandlerProvider, LoyaltyEarnHandlerProvider).
 */
@Injectable()
export class ScheduledReportExportHandlerProvider implements OnModuleInit {
  private readonly logger = new Logger(ScheduledReportExportHandlerProvider.name);

  constructor(
    private readonly scheduledReportExportQueueService: ScheduledReportExportQueueService,
    private readonly reportExportRunnerService: ReportExportRunnerService,
  ) {}

  onModuleInit(): void {
    this.scheduledReportExportQueueService.registerSweepHandler(() => this.reportExportRunnerService.runDueExports());
    this.logger.log("registered scheduled report export sweep handler");
  }
}
