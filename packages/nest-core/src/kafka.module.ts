import { Logger, Module, type DynamicModule } from "@nestjs/common";
import { Kafka, type Producer, type SASLOptions } from "kafkajs";

export const KAFKA_PRODUCER = Symbol("KAFKA_PRODUCER");
/** P4-17: the raw client, for anything that needs its own consumer/admin
 * instance (KafkaConsumerService, KafkaLagMonitorService) rather than just
 * the producer — keeps brokers/clientId/timeouts configured in exactly
 * one place. */
export const KAFKA_CLIENT = Symbol("KAFKA_CLIENT");

/** Narrow interface OutboxRelayService depends on, not the kafkajs client
 * directly — lets a test inject a fake publisher with no real broker,
 * same reasoning TAX_AUTHORITY_CLIENTS and REDIS are injected as tokens
 * rather than concrete classes. */
export interface EventPublisher {
  publish(topic: string, key: string, value: string): Promise<void>;
}

export interface KafkaModuleOptions {
  brokers: string[];
  clientId: string;
  /** Created once, idempotently, at module startup — a known, fixed set
   * (P4-16: "orders", "billing", "inventory", "sync") rather than relying
   * on implicit auto-create, which would hand every topic a default
   * (usually single) partition count regardless of how this is actually
   * keyed. */
  topics: readonly string[];
  partitionsPerTopic?: number;
  /** Unset in dev (the broker has no SASL enabled there). A production
   * broker with SASL/SCRAM turned on rejects every connection without
   * this — kafkajs has no implicit fallback. */
  sasl?: SASLOptions;
}

const CONNECTION_TIMEOUT_MS = 5_000;
const REQUEST_TIMEOUT_MS = 10_000;
export const DEFAULT_PARTITIONS_PER_TOPIC = 6;

class KafkaEventPublisher implements EventPublisher {
  private readonly logger = new Logger(KafkaEventPublisher.name);
  private readonly producer: Producer;
  private connecting: Promise<void> | undefined;

  constructor(producer: Producer) {
    this.producer = producer;
  }

  async publish(topic: string, key: string, value: string): Promise<void> {
    await this.ensureConnected();
    await this.producer.send({ topic, messages: [{ key, value }] });
  }

  private ensureConnected(): Promise<void> {
    if (!this.connecting) {
      this.connecting = this.producer.connect().catch((error: unknown) => {
        // Allow the next publish() call to retry connecting from scratch —
        // a permanently-cached rejected promise would wedge every future
        // publish attempt even after the broker recovers.
        this.connecting = undefined;
        throw error;
      });
    }
    return this.connecting;
  }

  async disconnect(): Promise<void> {
    try {
      await this.producer.disconnect();
    } catch (error) {
      this.logger.warn(`producer disconnect failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

/**
 * P4-16: the first real consumer of section 3's "Events (Phase 4): Redpanda
 * through the Kafka API" stack entry. Mirrors RedisModule/StorageModule's
 * own shape (a Symbol token, a `forRoot` static factory, global). Topic
 * creation and the producer's first connection both happen fire-and-forget
 * here, logged on failure but never blocking app startup (rule 14 — a
 * broker outage must never block anything else); OutboxRelayService's own
 * retry/backoff/dead-letter machinery is what actually recovers once
 * Redpanda comes back, the same as it recovers from any other publish
 * failure.
 */
@Module({})
export class KafkaModule {
  static forRoot(options: KafkaModuleOptions): DynamicModule {
    const logger = new Logger(KafkaModule.name);
    const kafka = new Kafka({
      clientId: options.clientId,
      brokers: options.brokers,
      connectionTimeout: CONNECTION_TIMEOUT_MS,
      requestTimeout: REQUEST_TIMEOUT_MS,
      sasl: options.sasl,
    });

    const producer = kafka.producer({ allowAutoTopicCreation: false });
    const publisher = new KafkaEventPublisher(producer);

    ensureTopics(kafka, options.topics, options.partitionsPerTopic ?? DEFAULT_PARTITIONS_PER_TOPIC, logger).catch((error: unknown) => {
      logger.error(`failed to ensure Redpanda topics exist: ${error instanceof Error ? error.message : String(error)}`);
    });

    return {
      module: KafkaModule,
      providers: [
        { provide: KAFKA_PRODUCER, useValue: publisher },
        { provide: KAFKA_CLIENT, useValue: kafka },
      ],
      exports: [KAFKA_PRODUCER, KAFKA_CLIENT],
      global: true,
    };
  }
}

/** Exported so KafkaConsumerModule (P4-17) can create its own `.dlq`
 * topics the same idempotent way, using the shared `KAFKA_CLIENT`
 * instance rather than opening a second connection with its own config. */
export async function ensureTopics(kafka: Kafka, topics: readonly string[], numPartitions: number, logger: Logger): Promise<void> {
  const admin = kafka.admin();
  try {
    await admin.connect();
    await admin.createTopics({
      waitForLeaders: false,
      topics: topics.map((topic) => ({ topic, numPartitions, replicationFactor: 1 })),
    });
  } catch (error) {
    // createTopics() itself doesn't throw for a topic that already exists
    // (it's reported in the resolved result, not an exception) — anything
    // that reaches here is a real connectivity/permission problem, logged
    // by the caller above.
    throw error;
  } finally {
    await admin.disconnect().catch(() => {
      logger.warn("admin client disconnect failed");
    });
  }
}
