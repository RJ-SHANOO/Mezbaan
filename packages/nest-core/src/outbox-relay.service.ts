import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import { and, asc, eq, isNull, lte } from "drizzle-orm";
import { schema, withTenant, type Database } from "@mezbaan/db";
import { DATABASE } from "./db.module.js";
import { type EventPublisher, KAFKA_PRODUCER } from "./kafka.module.js";
import { backoffMs, OUTBOX_MAX_ATTEMPTS } from "./outbox-worker.service.js";

export const OUTBOX_RELAY_OPTIONS = Symbol("OUTBOX_RELAY_OPTIONS");

/** The four topics this task names. Deliberately a small, fixed set —
 * nothing here invents a fifth topic for an event type that doesn't fit;
 * an unmappable event type is a configuration gap (rule 16), not something
 * to guess a topic for. */
export const OUTBOX_RELAY_TOPICS = ["orders", "billing", "inventory", "sync"] as const;
export type OutboxRelayTopic = (typeof OUTBOX_RELAY_TOPICS)[number];

export interface OutboxRelayOptions {
  autoStart?: boolean;
  pollIntervalMs?: number;
  batchSize?: number;
}

export interface OutboxRelayBatchSummary {
  claimed: number;
  published: number;
  retried: number;
  deadLettered: number;
}

const DEFAULT_POLL_INTERVAL_MS = 5_000;
const DEFAULT_BATCH_SIZE = 50;

/** Explicit eventType -> topic map, checked before the aggregateType
 * fallback below — "invoice.stock_deduct" is aggregateType "invoice" but
 * is an inventory consequence, not a billing one, so aggregateType alone
 * can't carry this. */
const EVENT_TYPE_TOPIC: Partial<Record<string, OutboxRelayTopic>> = {
  "invoice.generated": "billing",
  "invoice.stock_deduct": "inventory",
  "invoice.loyalty_earn": "orders",
  "invoice.tax_authority_submit": "billing",
  "payment.recorded": "billing",
  "refund.issued": "billing",
};

const AGGREGATE_TYPE_TOPIC: Partial<Record<string, OutboxRelayTopic>> = {
  invoice: "billing",
  payment: "billing",
  refund: "billing",
  commission: "billing",
  order: "orders",
  table: "orders",
  stock_ledger: "inventory",
  inventory_item: "inventory",
  device: "sync",
  sync_operation: "sync",
};

/** Exported for testing and for anything that wants to classify an event
 * without going through the relay's own DB polling. Returns `null` for an
 * event type this mapping doesn't recognize at all — the caller logs that
 * loudly rather than guessing a topic (rule 16). */
export function resolveOutboxRelayTopic(eventType: string, aggregateType: string): OutboxRelayTopic | null {
  return EVENT_TYPE_TOPIC[eventType] ?? AGGREGATE_TYPE_TOPIC[aggregateType] ?? null;
}

interface RelayClaimRecord {
  id: string;
  restaurantId: string;
  aggregateType: string;
  aggregateId: string;
  eventType: string;
  payload: unknown;
  createdAt: Date;
  brokerAttempts: number;
}

/**
 * P4-16: publishes outbox rows to Redpanda, keyed by `restaurantId` (so
 * every event for one tenant lands on the same partition and is consumed
 * in the order it was written — the task's own "keyed by restaurant_id"
 * requirement). Polls the SAME `outbox` table OutboxWorkerService already
 * polls, but on its own disjoint column set (`published_at`/`broker_*` —
 * see outbox.ts's own schema docs for why) so the two pollers can never
 * block each other: a business handler failing never stalls this relay,
 * and a Redpanda outage never stalls a business handler.
 *
 * No real Kafka consumer exists yet on the other end of any of these four
 * topics — that's P4-17's own, later task ("make all consumers
 * idempotent"). This task is producer-only, the same situation every
 * other "build the generic mechanism first" task in this codebase has
 * been in (P1-24's operation_log, P1-26's sync endpoint, P1-30's outbox
 * itself before P2-26 gave it a real handler).
 */
@Injectable()
export class OutboxRelayService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OutboxRelayService.name);
  private readonly autoStart: boolean;
  private readonly batchSize: number;
  private readonly pollIntervalMs: number;
  private timer: NodeJS.Timeout | undefined;
  private stopped = false;

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(KAFKA_PRODUCER) private readonly publisher: EventPublisher,
    @Inject(OUTBOX_RELAY_OPTIONS) options: OutboxRelayOptions,
  ) {
    this.autoStart = options.autoStart ?? false;
    this.batchSize = options.batchSize ?? DEFAULT_BATCH_SIZE;
    this.pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  }

  onModuleInit(): void {
    if (!this.autoStart) return;
    this.scheduleNextPoll();
  }

  onModuleDestroy(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
  }

  private scheduleNextPoll(): void {
    this.timer = setTimeout(() => {
      this.processBatch()
        .catch((error: unknown) => {
          this.logger.error(`outbox relay poll cycle failed: ${error instanceof Error ? error.message : String(error)}`);
        })
        .finally(() => {
          if (!this.stopped) this.scheduleNextPoll();
        });
    }, this.pollIntervalMs);
  }

  async processBatch(now: Date = new Date()): Promise<OutboxRelayBatchSummary> {
    const claimed = await this.claimBatch(now);
    const summary: OutboxRelayBatchSummary = { claimed: claimed.length, published: 0, retried: 0, deadLettered: 0 };

    for (const record of claimed) {
      const topic = resolveOutboxRelayTopic(record.eventType, record.aggregateType);
      if (!topic) {
        await this.handleFailure(record, now, `no relay topic mapping for eventType "${record.eventType}" (aggregateType "${record.aggregateType}")`, summary);
        continue;
      }

      try {
        const envelope = {
          id: record.id,
          restaurantId: record.restaurantId,
          aggregateType: record.aggregateType,
          aggregateId: record.aggregateId,
          eventType: record.eventType,
          payload: record.payload,
          createdAt: record.createdAt.toISOString(),
        };
        await this.publisher.publish(topic, record.restaurantId, JSON.stringify(envelope));
        await this.markPublished(record.id);
        summary.published += 1;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        await this.handleFailure(record, now, message, summary);
      }
    }
    return summary;
  }

  private async handleFailure(record: RelayClaimRecord, now: Date, message: string, summary: OutboxRelayBatchSummary): Promise<void> {
    const attempts = record.brokerAttempts + 1;
    if (attempts >= OUTBOX_MAX_ATTEMPTS) {
      this.logger.error(`outbox relay event ${record.id} (${record.eventType}) dead-lettered after ${attempts} attempts: ${message}`);
      await this.markDeadLetter(record.id, attempts, message);
      summary.deadLettered += 1;
    } else {
      this.logger.warn(`outbox relay event ${record.id} (${record.eventType}) failed attempt ${attempts}: ${message}`);
      await this.markFailedForRetry(record.id, attempts, message, now);
      summary.retried += 1;
    }
  }

  private async claimBatch(now: Date): Promise<RelayClaimRecord[]> {
    return withTenant(this.db, { restaurantId: null, isSuperAdmin: true }, async (tx) => {
      const rows = await tx
        .select()
        .from(schema.outbox)
        .where(and(isNull(schema.outbox.publishedAt), eq(schema.outbox.brokerDeadLetter, false), lte(schema.outbox.brokerAvailableAt, now)))
        .orderBy(asc(schema.outbox.createdAt))
        .limit(this.batchSize)
        .for("update", { skipLocked: true });

      if (rows.length === 0) return [];

      return rows.map((row) => ({
        id: row.id,
        restaurantId: row.restaurantId,
        aggregateType: row.aggregateType,
        aggregateId: row.aggregateId,
        eventType: row.eventType,
        payload: row.payload,
        createdAt: row.createdAt,
        brokerAttempts: row.brokerAttempts,
      }));
    });
  }

  private async markPublished(id: string): Promise<void> {
    await withTenant(this.db, { restaurantId: null, isSuperAdmin: true }, (tx) => tx.update(schema.outbox).set({ publishedAt: new Date() }).where(eq(schema.outbox.id, id)));
  }

  private async markFailedForRetry(id: string, attempts: number, lastError: string, now: Date): Promise<void> {
    const brokerAvailableAt = new Date(now.getTime() + backoffMs(attempts));
    await withTenant(this.db, { restaurantId: null, isSuperAdmin: true }, (tx) =>
      tx.update(schema.outbox).set({ brokerAttempts: attempts, brokerLastError: lastError, brokerAvailableAt }).where(eq(schema.outbox.id, id)),
    );
  }

  private async markDeadLetter(id: string, attempts: number, lastError: string): Promise<void> {
    await withTenant(this.db, { restaurantId: null, isSuperAdmin: true }, (tx) =>
      tx.update(schema.outbox).set({ brokerAttempts: attempts, brokerLastError: lastError, brokerDeadLetter: true }).where(eq(schema.outbox.id, id)),
    );
  }
}
