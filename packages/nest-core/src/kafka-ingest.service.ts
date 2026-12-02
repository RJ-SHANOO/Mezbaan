import { Inject, Injectable } from "@nestjs/common";
import { schema, withTenant, type Database } from "@mezbaan/db";
import { DATABASE } from "./db.module.js";
import type { ConsumedEventEnvelope } from "./kafka-consumer.service.js";

/**
 * P4-17: the one real, concrete consumer this task needs to prove the
 * idempotent-consumer mechanism against — see kafka-consumed-events.ts's
 * own schema docs for why reusing the original outbox row's own `id` as
 * this table's primary key, via `onConflictDoNothing`, IS the entire
 * idempotency mechanism: no separate dedup table, no application-level
 * "have I seen this before" check, just a natural-key insert that's a
 * no-op on redelivery.
 */
@Injectable()
export class KafkaIngestService {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async record(envelope: ConsumedEventEnvelope, topic: string): Promise<void> {
    await withTenant(this.db, { restaurantId: null, isSuperAdmin: true }, (tx) =>
      tx
        .insert(schema.kafkaConsumedEvents)
        .values({
          id: envelope.id,
          restaurantId: envelope.restaurantId,
          topic,
          aggregateType: envelope.aggregateType,
          aggregateId: envelope.aggregateId,
          eventType: envelope.eventType,
          payload: envelope.payload,
        })
        .onConflictDoNothing(),
    );
  }
}
