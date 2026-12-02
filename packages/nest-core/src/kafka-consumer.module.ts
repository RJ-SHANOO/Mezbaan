import { Module, type DynamicModule } from "@nestjs/common";
import { KAFKA_CONSUMER_OPTIONS, KafkaConsumerService, type KafkaConsumerOptions } from "./kafka-consumer.service.js";

/** Requires KafkaModule.forRoot(...) to already be imported, same
 * convention as every other feature module here. Importing this alone
 * does nothing — a handler provider must call
 * `KafkaConsumerService.registerHandler(...)` then `.start()` itself in
 * its own `onModuleInit` (see KafkaIngestHandlerProvider), the same
 * reason OutboxWorkerService's `handlers` option can't just be passed
 * here directly: the real handler needs other DI-resolved providers that
 * don't exist yet at this static `forRoot` call. */
@Module({})
export class KafkaConsumerModule {
  static forRoot(options: KafkaConsumerOptions): DynamicModule {
    return {
      module: KafkaConsumerModule,
      providers: [KafkaConsumerService, { provide: KAFKA_CONSUMER_OPTIONS, useValue: options }],
      exports: [KafkaConsumerService],
    };
  }
}
