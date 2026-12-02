import { index, jsonb, pgPolicy, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { restaurants } from "./restaurants.js";
import { tenantMatch } from "./rls.js";

/**
 * P4-17: the idempotent-consumer side of P4-16's Redpanda producer. `id`
 * IS the original outbox row's own id (never a fresh uuid) — the whole
 * idempotency mechanism is exactly that reuse: an `ON CONFLICT (id) DO
 * NOTHING` insert means a redelivered Kafka message (a consumer-group
 * rebalance before a commit, kafkajs's own at-least-once default, a
 * deliberate reprocess) has the identical effect as the first delivery,
 * zero rows added the second time. No separate dedup/bookkeeping table —
 * the natural key already is the dedup key, same reasoning
 * commission_entries' own unique-indexed idempotency check uses.
 *
 * Deliberately a real, minimal downstream sink rather than a no-op
 * stub — "all consumers idempotent" needs at least one real consumer to
 * prove the mechanism against, and this is also the precursor shape
 * P4-18 will eventually point at ClickHouse instead of Postgres.
 */
export const kafkaConsumedEvents = pgTable(
  "kafka_consumed_events",
  {
    id: uuid("id").primaryKey(),
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id),
    topic: text("topic").notNull(),
    aggregateType: text("aggregate_type").notNull(),
    aggregateId: text("aggregate_id").notNull(),
    eventType: text("event_type").notNull(),
    payload: jsonb("payload").notNull(),
    consumedAt: timestamp("consumed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("kafka_consumed_events_restaurant_consumed_at_idx").on(table.restaurantId, table.consumedAt),
    pgPolicy("kafka_consumed_events_tenant_isolation", {
      for: "all",
      using: tenantMatch,
      withCheck: tenantMatch,
    }),
  ],
).enableRLS();
