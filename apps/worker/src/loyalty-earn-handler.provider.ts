import { Injectable, Logger, type OnModuleInit } from "@nestjs/common";
import { LoyaltyService, OutboxWorkerService, type OutboxRecord } from "@mezbaan/nest-core";

/**
 * P4-04: registers LoyaltyService.earnForInvoice against the
 * "invoice.loyalty_earn" event InvoicesService.generate and
 * OfflineSaleSyncService both enqueue — same wiring reasoning as
 * SalesStockDeductionHandlerProvider (P3-17) in this same directory:
 * constructed via onModuleInit rather than through OutboxModule.forRoot's
 * static `handlers` option, since that option is built before Nest has
 * constructed LoyaltyService.
 */
@Injectable()
export class LoyaltyEarnHandlerProvider implements OnModuleInit {
  private readonly logger = new Logger(LoyaltyEarnHandlerProvider.name);

  constructor(
    private readonly outboxWorkerService: OutboxWorkerService,
    private readonly loyaltyService: LoyaltyService,
  ) {}

  onModuleInit(): void {
    this.outboxWorkerService.registerHandler("invoice.loyalty_earn", (record: OutboxRecord) => {
      const payload = record.payload as { invoiceId?: unknown };
      if (typeof payload.invoiceId !== "string") {
        throw new Error(`invoice.loyalty_earn outbox event ${record.id} has no string invoiceId in its payload`);
      }
      return this.loyaltyService.earnForInvoice({ restaurantId: record.restaurantId, invoiceId: payload.invoiceId }).then(() => undefined);
    });
    this.logger.log("registered invoice.loyalty_earn handler");
  }
}
