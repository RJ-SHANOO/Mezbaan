import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import { Gauge } from "prom-client";
import { Kafka } from "kafkajs";
import { metricsRegistry } from "./metrics.js";
import { KAFKA_CLIENT } from "./kafka.module.js";

export const KAFKA_LAG_MONITOR_OPTIONS = Symbol("KAFKA_LAG_MONITOR_OPTIONS");

export interface KafkaLagMonitorOptions {
  groupId: string;
  topics: readonly string[];
  autoStart?: boolean;
  pollIntervalMs?: number;
}

const DEFAULT_POLL_INTERVAL_MS = 30_000;

export const kafkaConsumerLag = new Gauge({
  name: "kafka_consumer_lag_messages",
  help: "Messages not yet committed by a consumer group, summed across a topic's partitions (high watermark minus committed offset)",
  labelNames: ["topic", "group_id"],
  registers: [metricsRegistry],
});

/**
 * P4-17's "lag monitoring" requirement: per topic, the gap between the
 * latest message Redpanda holds (the high watermark) and what
 * `groupId`'s consumer has actually committed — a growing gap is the
 * signal that a consumer is falling behind or stuck, long before anyone
 * would otherwise notice (the same role P1-32's slow-query dashboard
 * plays for Postgres). Exposed via the same shared `metricsRegistry`
 * every other Prometheus metric in this codebase already registers to,
 * so it shows up on `/metrics` with no separate scrape config.
 *
 * A brand new consumer group with no committed offset yet reports its
 * full backlog as lag (treated as 0 committed, not skipped) — that's a
 * real, honest number, not a gap in the metric.
 */
@Injectable()
export class KafkaLagMonitorService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(KafkaLagMonitorService.name);
  private readonly autoStart: boolean;
  private readonly pollIntervalMs: number;
  private timer: NodeJS.Timeout | undefined;
  private stopped = false;

  constructor(
    @Inject(KAFKA_CLIENT) private readonly kafka: Kafka,
    @Inject(KAFKA_LAG_MONITOR_OPTIONS) private readonly options: KafkaLagMonitorOptions,
  ) {
    this.autoStart = options.autoStart ?? false;
    this.pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  }

  onModuleInit(): void {
    if (!this.autoStart) return;
    this.pollAndScheduleNext();
  }

  onModuleDestroy(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
  }

  private pollAndScheduleNext(): void {
    this.pollOnce()
      .catch((error: unknown) => {
        this.logger.error(`lag poll cycle failed: ${error instanceof Error ? error.message : String(error)}`);
      })
      .finally(() => {
        if (this.stopped) return;
        this.timer = setTimeout(() => this.pollAndScheduleNext(), this.pollIntervalMs);
      });
  }

  async pollOnce(): Promise<void> {
    const admin = this.kafka.admin();
    try {
      await admin.connect();
      for (const topic of this.options.topics) {
        const lag = await this.lagForTopic(admin, topic);
        kafkaConsumerLag.set({ topic, group_id: this.options.groupId }, lag);
      }
    } finally {
      await admin.disconnect().catch(() => {
        this.logger.warn("admin client disconnect failed");
      });
    }
  }

  private async lagForTopic(admin: ReturnType<Kafka["admin"]>, topic: string): Promise<number> {
    const highWatermarks = await admin.fetchTopicOffsets(topic);
    const committed = await admin.fetchOffsets({ groupId: this.options.groupId, topics: [topic] });
    const committedByPartition = new Map<number, string>();
    for (const entry of committed) {
      for (const partition of entry.partitions) {
        committedByPartition.set(partition.partition, partition.offset);
      }
    }

    let totalLag = 0;
    for (const watermark of highWatermarks) {
      const high = Number(watermark.offset);
      const committedOffset = committedByPartition.get(watermark.partition);
      // "-1" is kafkajs's own convention for "this group has never committed
      // on this partition" — treated as 0, not skipped, so a brand new
      // consumer group's full backlog shows up as real lag immediately.
      const current = committedOffset === undefined || committedOffset === "-1" ? 0 : Number(committedOffset);
      totalLag += Math.max(high - current, 0);
    }
    return totalLag;
  }
}
