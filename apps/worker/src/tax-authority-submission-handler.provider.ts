import { Injectable, Logger, type OnModuleInit } from "@nestjs/common";
import { OutboxWorkerService, TaxAuthoritySubmissionService, type OutboxRecord } from "@mezbaan/nest-core";

/**
 * P4-10: registers TaxAuthoritySubmissionService.submitForInvoice against
 * the "invoice.tax_authority_submit" event InvoicesService.generate and
 * OfflineSaleSyncService both enqueue — same wiring reasoning as
 * LoyaltyEarnHandlerProvider (P4-04) in this same directory: constructed
 * via onModuleInit rather than through OutboxModule.forRoot's static
 * `handlers` option, since that option is built before Nest has
 * constructed TaxAuthoritySubmissionService. A branch with no registered
 * authority client throws (see TaxAuthoritySubmissionService's own docs),
 * so this event will keep retrying and eventually dead-letter (rule 15)
 * for every restaurant until a real client ships — expected today, not a
 * bug, since no authority's wire format has been confirmed yet.
 */
@Injectable()
export class TaxAuthoritySubmissionHandlerProvider implements OnModuleInit {
  private readonly logger = new Logger(TaxAuthoritySubmissionHandlerProvider.name);

  constructor(
    private readonly outboxWorkerService: OutboxWorkerService,
    private readonly taxAuthoritySubmissionService: TaxAuthoritySubmissionService,
  ) {}

  onModuleInit(): void {
    this.outboxWorkerService.registerHandler("invoice.tax_authority_submit", (record: OutboxRecord) => {
      const payload = record.payload as { invoiceId?: unknown };
      if (typeof payload.invoiceId !== "string") {
        throw new Error(`invoice.tax_authority_submit outbox event ${record.id} has no string invoiceId in its payload`);
      }
      return this.taxAuthoritySubmissionService.submitForInvoice({ restaurantId: record.restaurantId, invoiceId: payload.invoiceId });
    });
    this.logger.log("registered invoice.tax_authority_submit handler");
  }
}
