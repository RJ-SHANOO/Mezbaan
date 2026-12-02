import { Inject, Injectable, Logger, type OnModuleDestroy } from "@nestjs/common";
import { Counter } from "prom-client";
import { Kafka, type Consumer } from "kafkajs";
import { metricsRegistry } from "./metrics.js";
import { DEFAULT_PARTITIONS_PER_TOPIC, ensureTopics, type EventPublisher, KAFKA_CLIENT, KAFKA_PRODUCER } from "./kafka.module.js";
import { backoffMs } from "./outbox-worker.service.js";

export const KAFKA_CONSUMER_OPTIONS = Symbol("KAFKA_CONSUMER_OPTIONS");

export interface ConsumedEventEnvelope {
  id: string;
  restaurantId: string;
  aggregateType: string;
  aggregateId: string;
  eventType: string;
  payload: unknown;
  createdAt: string;
}

export type KafkaEventHandler = (envelope: ConsumedEventEnvelope, topic: string) => Promise<void>;

export interface KafkaConsumerOptions {
  groupId: string;
  topics: readonly string[];
  /** `true` for a consumer group's very first run, so it picks up
   * whatever already landed on the topic before this consumer existed
   * (P4-16's own backlog is exactly this situation) — irrelevant on every
   * later run, since a consumer group remembers its own committed offset
   * regardless of this flag. */
  fromBeginning?: boolean;
  maxAttempts?: number;
}

const DEFAULT_MAX_ATTEMPTS = 5;

export const kafkaConsumerDeadLetterTotal = new Counter({
  name: "kafka_consumer_dead_letter_total",
  help: "Count of messages sent to a topic's .dlq after exhausting all retry attempts",
  labelNames: ["topic"],
  registers: [metricsRegistry],
});

/**
 * P4-17: the idempotent-consumer half of P4-16's producer. One consumer
 * instance can cover several topics at once (the same groupId, kafkajs
 * assigns partitions across all of them) — apps/worker runs exactly one,
 * covering all four of P4-16's topics, mirroring OutboxRelayService's own
 * "one poller, four topics" shape on the producer side.
 *
 * A handler failure retries in-process with the same backoff math
 * OutboxWorkerService/OutboxRelayService already use (rule 15), bounded
 * by `maxAttempts`. Exhausting every attempt publishes the raw envelope
 * to `${topic}.dlq` (created idempotently alongside the main topics) and
 * then lets kafkajs commit the offset normally — a poison message must
 * never jam its partition forever (rule 14 extended to "this consumer
 * group", not just "a sale"). The dead-lettered message still carries its
 * own restaurantId key, so a human triaging the DLQ later can filter by
 * tenant the same way the main topics already can.
 *
 * There's no `handler` in `KAFKA_CONSUMER_OPTIONS` — that would force the
 * real handler (KafkaIngestHandlerProvider, backed by a DI-injected
 * `KafkaIngestService`) to exist before Nest has constructed anything,
 * the exact limitation OutboxWorkerService's own docs describe for its
 * pre-P2-26 `handlers` option. `registerHandler` + an explicit `start()`
 * call from that provider's own `onModuleInit` is the fix, same shape
 * OutboxWorkerService settled on.
 */
@Injectable()
export class KafkaConsumerService implements OnModuleDestroy {
  private readonly logger = new Logger(KafkaConsumerService.name);
  private readonly fromBeginning: boolean;
  private readonly maxAttempts: number;
  private consumer: Consumer | undefined;
  private handler: KafkaEventHandler | undefined;

  constructor(
    @Inject(KAFKA_CLIENT) private readonly kafka: Kafka,
    @Inject(KAFKA_PRODUCER) private readonly publisher: EventPublisher,
    @Inject(KAFKA_CONSUMER_OPTIONS) private readonly options: KafkaConsumerOptions,
  ) {
    this.fromBeginning = options.fromBeginning ?? false;
    this.maxAttempts = options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  }

  registerHandler(handler: KafkaEventHandler): void {
    this.handler = handler;
  }

  async onModuleDestroy(): Promise<void> {
    if (!this.consumer) return;
    await this.consumer.disconnect().catch((error: unknown) => {
      this.logger.warn(`consumer disconnect failed: ${error instanceof Error ? error.message : String(error)}`);
    });
  }

  async start(): Promise<void> {
    if (!this.handler) throw new Error("KafkaConsumerService.start() called with no handler registered");
    const dlqTopics = this.options.topics.map((topic) => `${topic}.dlq`);
    await ensureTopics(this.kafka, dlqTopics, DEFAULT_PARTITIONS_PER_TOPIC, this.logger);

    this.consumer = this.kafka.consumer({ groupId: this.options.groupId });
    await this.consumer.connect();
    await this.consumer.subscribe({ topics: [...this.options.topics], fromBeginning: this.fromBeginning });

    const handler = this.handler;
    await this.consumer.run({
      eachMessage: async ({ topic, message }) => {
        await this.processMessage(handler, topic, message.key?.toString() ?? "", message.value?.toString() ?? "");
      },
    });
    this.logger.log(`Kafka consumer started: groupId=${this.options.groupId} topics=${this.options.topics.join(",")}`);
  }

  private async processMessage(handler: KafkaEventHandler, topic: string, key: string, rawValue: string): Promise<void> {
    for (let attempt = 1; attempt <= this.maxAttempts; attempt++) {
      try {
        const envelope = JSON.parse(rawValue) as ConsumedEventEnvelope;
        await handler(envelope, topic);
        return;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (attempt >= this.maxAttempts) {
          this.logger.error(`message on ${topic} (key ${key}) dead-lettered after ${attempt} attempts: ${message}`);
          await this.sendToDeadLetter(topic, key, rawValue, message);
          kafkaConsumerDeadLetterTotal.inc({ topic });
          return;
        }
        this.logger.warn(`message on ${topic} (key ${key}) failed attempt ${attempt}: ${message}`);
        await sleep(backoffMs(attempt));
      }
    }
  }

  private async sendToDeadLetter(topic: string, key: string, rawValue: string, error: string): Promise<void> {
    const envelope = { originalTopic: topic, error, value: rawValue, deadLetteredAt: new Date().toISOString() };
    try {
      await this.publisher.publish(`${topic}.dlq`, key, JSON.stringify(envelope));
    } catch (publishError) {
      // Rule 16: never swallow silently — if even the DLQ publish fails
      // (the broker itself is down), the offset still commits (the
      // message is dropped from this consumer's perspective) rather than
      // retrying forever, but the loss is logged loudly rather than hidden.
      this.logger.error(
        `failed to publish dead-lettered message for ${topic} (key ${key}) -- message is lost from this consumer group: ${publishError instanceof Error ? publishError.message : String(publishError)}`,
      );
    }
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
