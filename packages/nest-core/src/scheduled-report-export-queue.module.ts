import { Module, type DynamicModule } from "@nestjs/common";
import { SCHEDULED_REPORT_EXPORT_QUEUE_OPTIONS, ScheduledReportExportQueueService, type ScheduledReportExportQueueOptions } from "./scheduled-report-export-queue.service.js";

@Module({})
export class ScheduledReportExportQueueModule {
  /** Every process that touches scheduled exports needs this imported — only apps/worker should pass `autoStart: true`. */
  static forRoot(options: ScheduledReportExportQueueOptions): DynamicModule {
    return {
      module: ScheduledReportExportQueueModule,
      providers: [ScheduledReportExportQueueService, { provide: SCHEDULED_REPORT_EXPORT_QUEUE_OPTIONS, useValue: options }],
      exports: [ScheduledReportExportQueueService],
      global: true,
    };
  }
}
