import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import { Queue, Worker, type Job } from "bullmq";
import { Redis } from "ioredis";

export const SCHEDULED_REPORT_EXPORT_QUEUE_OPTIONS = Symbol("SCHEDULED_REPORT_EXPORT_QUEUE_OPTIONS");
const QUEUE_NAME = "scheduled-report-exports";
const SWEEP_JOB_NAME = "sweep";
// Fine-grained enough that a schedule due at, say, 02:00 doesn't wait until the next calendar
// day to actually run — coarser than this would make "daily" schedules visibly late.
const DEFAULT_SWEEP_INTERVAL_MS = 15 * 60 * 1000;

export interface ScheduledReportExportQueueOptions {
  redisUrl: string;
  /** Only apps/worker should pass true — same "exactly one process actually
   * runs the loop" reasoning as OutboxWorkerService/CommissionRunScheduler. */
  autoStart?: boolean;
  sweepIntervalMs?: number;
}

export type SweepHandler = () => Promise<void>;

/**
 * P4-09: unlike ReportsQueueService (one job per on-demand report request,
 * awaited synchronously by whoever enqueued it), this queue exists purely
 * to drive one recurring sweep — BullMQ's own native job-scheduler feature
 * (the user's explicit choice over a custom setTimeout loop like P3-37's
 * CommissionRunScheduler, since BullMQ is already an approved, already-used
 * dependency here) rather than yet another scheduling mechanism. BullMQ v6
 * renamed `queue.add(..., {repeat})` to `queue.upsertJobScheduler` — upsert
 * is idempotent by its own `jobSchedulerId`, so calling this on every
 * worker restart just updates the same scheduler rather than duplicating it.
 */
@Injectable()
export class ScheduledReportExportQueueService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ScheduledReportExportQueueService.name);
  private handler: SweepHandler | undefined;
  private queue!: Queue;
  private worker: Worker | undefined;

  constructor(@Inject(SCHEDULED_REPORT_EXPORT_QUEUE_OPTIONS) private readonly options: ScheduledReportExportQueueOptions) {}

  async onModuleInit(): Promise<void> {
    const connectionOptions = { maxRetriesPerRequest: null };
    this.queue = new Queue(QUEUE_NAME, { connection: new Redis(this.options.redisUrl, connectionOptions) });

    if (!this.options.autoStart) return;

    this.worker = new Worker(
      QUEUE_NAME,
      async (_job: Job) => {
        if (!this.handler) return;
        await this.handler();
      },
      { connection: new Redis(this.options.redisUrl, connectionOptions), concurrency: 1 },
    );
    this.worker.on("error", (error) => {
      // Rule 16/14: never swallow silently, but a worker-level error must never crash this process.
      this.logger.error(`scheduled report export queue worker error: ${error.message}`);
    });

    await this.queue.upsertJobScheduler("scheduled-report-exports-sweep", { every: this.options.sweepIntervalMs ?? DEFAULT_SWEEP_INTERVAL_MS }, { name: SWEEP_JOB_NAME });
  }

  async onModuleDestroy(): Promise<void> {
    await this.worker?.close();
    await this.queue.close();
  }

  registerSweepHandler(handler: SweepHandler): void {
    this.handler = handler;
  }
}
