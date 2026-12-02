import { Module, type DynamicModule } from "@nestjs/common";
import { OUTBOX_RELAY_OPTIONS, OutboxRelayService, type OutboxRelayOptions } from "./outbox-relay.service.js";

/** Requires DbModule.forRoot(...) and KafkaModule.forRoot(...) to already be
 * imported, same convention as every other feature module here. Only
 * apps/worker should pass `autoStart: true` — the same "only the worker
 * process actually polls" split OutboxModule itself already uses. */
@Module({})
export class OutboxRelayModule {
  static forRoot(options: OutboxRelayOptions = {}): DynamicModule {
    return {
      module: OutboxRelayModule,
      providers: [OutboxRelayService, { provide: OUTBOX_RELAY_OPTIONS, useValue: options }],
      exports: [OutboxRelayService],
    };
  }
}
