import { Injectable, Logger, type OnModuleInit } from "@nestjs/common";
import { KafkaConsumerService, KafkaIngestService, SalesFactsService, type ConsumedEventEnvelope } from "@mezbaan/nest-core";

const INVOICE_GENERATED = "invoice.generated";

/**
 * P4-17: registers the handler for every message KafkaConsumerService
 * pulls off orders/billing/inventory/sync, then starts the consumer
 * itself — same wiring reasoning as LoyaltyEarnHandlerProvider/
 * SalesStockDeductionHandlerProvider in this same directory:
 * `registerHandler` + an explicit `start()` here, since
 * KafkaConsumerService can't construct real DI-resolved services itself
 * at its own static `forRoot` time.
 *
 * P4-18: also ingests every "invoice.generated" event into
 * SalesFactsService's ClickHouse fact table. Deliberately NOT gated on
 * whether `kafkaIngestService.record` actually inserted a fresh row —
 * both calls run on every delivery attempt, each independently
 * idempotent in its own way (`ON CONFLICT DO NOTHING` for the Postgres
 * sink, `ReplacingMergeTree` for the ClickHouse one). Gating the second
 * call on the first succeeding would mean a transient ClickHouse failure
 * on attempt 1 permanently skips that invoice's facts on every retry,
 * since the Postgres row would already exist by attempt 2.
 */
@Injectable()
export class KafkaIngestHandlerProvider implements OnModuleInit {
  private readonly logger = new Logger(KafkaIngestHandlerProvider.name);

  constructor(
    private readonly kafkaConsumerService: KafkaConsumerService,
    private readonly kafkaIngestService: KafkaIngestService,
    private readonly salesFactsService: SalesFactsService,
  ) {}

  onModuleInit(): void {
    this.kafkaConsumerService.registerHandler((envelope, topic) => this.handle(envelope, topic));
    this.kafkaConsumerService.start().catch((error: unknown) => {
      // Rule 14: a broker outage at startup must never crash the worker
      // process or block any other job it runs — logged loudly, nothing
      // else in this process is affected.
      this.logger.error(`failed to start Kafka consumer: ${error instanceof Error ? error.message : String(error)}`);
    });
  }

  private async handle(envelope: ConsumedEventEnvelope, topic: string): Promise<void> {
    await this.kafkaIngestService.record(envelope, topic);

    if (envelope.eventType === INVOICE_GENERATED) {
      const payload = envelope.payload as { invoiceId?: unknown };
      if (typeof payload.invoiceId !== "string") {
        throw new Error(`invoice.generated outbox event ${envelope.id} has no string invoiceId in its payload`);
      }
      await this.salesFactsService.ingestInvoice({ restaurantId: envelope.restaurantId, invoiceId: payload.invoiceId });
    }
  }
}
