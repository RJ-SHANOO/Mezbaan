import { Injectable, Logger, type OnModuleInit } from "@nestjs/common";
import { KafkaConsumerService, KafkaIngestService } from "@mezbaan/nest-core";

/**
 * P4-17: registers KafkaIngestService.record as the handler for every
 * message KafkaConsumerService pulls off orders/billing/inventory/sync,
 * then starts the consumer itself — same wiring reasoning as
 * LoyaltyEarnHandlerProvider/SalesStockDeductionHandlerProvider in this
 * same directory: `registerHandler` + an explicit `start()` here, since
 * KafkaConsumerService can't construct a real `KafkaIngestService`
 * itself at its own static `forRoot` time.
 */
@Injectable()
export class KafkaIngestHandlerProvider implements OnModuleInit {
  private readonly logger = new Logger(KafkaIngestHandlerProvider.name);

  constructor(
    private readonly kafkaConsumerService: KafkaConsumerService,
    private readonly kafkaIngestService: KafkaIngestService,
  ) {}

  onModuleInit(): void {
    this.kafkaConsumerService.registerHandler((envelope, topic) => this.kafkaIngestService.record(envelope, topic));
    this.kafkaConsumerService.start().catch((error: unknown) => {
      // Rule 14: a broker outage at startup must never crash the worker
      // process or block any other job it runs — logged loudly, nothing
      // else in this process is affected.
      this.logger.error(`failed to start Kafka consumer: ${error instanceof Error ? error.message : String(error)}`);
    });
  }
}
