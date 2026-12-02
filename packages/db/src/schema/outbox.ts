import { sql } from "drizzle-orm";
import { boolean, index, integer, jsonb, pgPolicy, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { restaurants } from "./restaurants.js";
import { tenantMatch } from "./rls.js";

/**
 * P1-30: the transactional outbox (section 5 — "the outbox row is written in the
 * same transaction as the business change"). There's no real producer yet (every
 * actual business write is Phase 2+), so this is the generic table and worker
 * only, same situation operation_log (P1-24) and sync_operations (P1-26) were in
 * before their real callers existed.
 *
 * Not append-only like the financial tables in rule 4 — status/attempts/
 * last_error/processed_at are mutated in place as the worker claims and finishes
 * a row, which is normal outbox bookkeeping, not a financial record.
 *
 * P4-16: `published_at`/`broker_*` are a second, independent set of
 * bookkeeping columns for OutboxRelayService's own claim-and-publish-to-
 * Redpanda cycle — deliberately NOT reusing `status`/`attempts`/
 * `last_error`/`available_at`, which already belong to
 * OutboxWorkerService's in-process business handlers (reconciliation,
 * stock deduction, loyalty earn, tax authority submission). The two
 * pollers claim the same table on two disjoint column sets, so a broker
 * outage (rule 14: must never block a sale, and by extension must never
 * block any OTHER consumer of the same event) can never stall a business
 * handler, and a business handler failing can never stall the Kafka relay.
 */
export const outbox = pgTable(
  "outbox",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id),
    aggregateType: text("aggregate_type").notNull(),
    aggregateId: text("aggregate_id").notNull(),
    eventType: text("event_type").notNull(),
    payload: jsonb("payload").notNull(),
    status: text("status", { enum: ["pending", "processing", "processed", "dead_letter"] })
      .notNull()
      .default("pending"),
    attempts: integer("attempts").notNull().default(0),
    lastError: text("last_error"),
    // When this row next becomes eligible for a claim — set to now() on insert,
    // pushed forward with backoff on a failed attempt (rule 15).
    availableAt: timestamp("available_at", { withTimezone: true }).notNull().defaultNow(),
    processedAt: timestamp("processed_at", { withTimezone: true }),
    // P4-16: set once this row has been successfully published to Redpanda.
    publishedAt: timestamp("published_at", { withTimezone: true }),
    brokerAttempts: integer("broker_attempts").notNull().default(0),
    brokerLastError: text("broker_last_error"),
    brokerAvailableAt: timestamp("broker_available_at", { withTimezone: true }).notNull().defaultNow(),
    brokerDeadLetter: boolean("broker_dead_letter").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("outbox_status_available_at_idx").on(table.status, table.availableAt),
    // Partial: an already-published row never needs to be considered again,
    // so excluding it keeps this index small and the relay's poll query
    // sargable regardless of how large the table grows.
    index("outbox_broker_pending_idx")
      .on(table.brokerDeadLetter, table.brokerAvailableAt)
      .where(sql`${table.publishedAt} IS NULL`),
    pgPolicy("outbox_tenant_isolation", {
      for: "all",
      using: tenantMatch,
      withCheck: tenantMatch,
    }),
  ],
).enableRLS();
