import { Logger, Module, type DynamicModule } from "@nestjs/common";
import { createClient, type ClickHouseClient } from "@clickhouse/client";

export const CLICKHOUSE_CLIENT = Symbol("CLICKHOUSE_CLIENT");

export interface ClickHouseModuleOptions {
  url: string;
  username: string;
  password: string;
  database: string;
}

const INVOICE_LINE_ITEM_FACTS_DDL = `
  CREATE TABLE IF NOT EXISTS invoice_line_item_facts (
    restaurant_id String,
    branch_id String,
    invoice_id String,
    order_item_id String,
    product_id Nullable(String),
    variant_id Nullable(String),
    category_id Nullable(String),
    quantity Int32,
    net_line_minor Int64,
    currency String,
    business_date Date,
    created_at DateTime64(3),
    ingested_at DateTime64(3) DEFAULT now64(3)
  )
  ENGINE = ReplacingMergeTree(ingested_at)
  PARTITION BY toYYYYMM(business_date)
  ORDER BY (restaurant_id, branch_id, business_date, invoice_id, order_item_id)
`;

/**
 * P4-18: the first real consumer of section 3's "Analytics (Phase 4):
 * ClickHouse" stack entry. Mirrors KafkaModule/RedisModule/StorageModule's
 * own shape (a Symbol token, a `forRoot` static factory, global). Table
 * creation is fire-and-forget at startup, logged on failure but never
 * blocking app startup (rule 14 — an analytics store outage must never
 * block anything else, the same reasoning KafkaModule's own topic
 * creation already follows).
 *
 * PostgreSQL stays the only financial record (rule 4) — nothing written
 * here is ever authoritative. If this table is ever wrong or lost, it is
 * rebuilt by replaying the "billing" Kafka topic from the beginning
 * (the same "rebuild from the real source of truth" philosophy
 * StockLevelsService.rebuild already uses for stock_levels), never by
 * hand-correcting a row.
 *
 * Tenant isolation here is application-enforced (every query below
 * filters by `restaurant_id` explicitly) rather than PostgreSQL RLS —
 * ClickHouse has no equivalent mechanism. This is a conscious deviation
 * from rule 2's literal "every tenant table has PostgreSQL row-level
 * security," which only ever described the main PostgreSQL database;
 * ClickHouse is a new, read-only analytics store this very task
 * introduces, holding no data that doesn't already exist, RLS-protected,
 * in PostgreSQL.
 */
@Module({})
export class ClickHouseModule {
  static forRoot(options: ClickHouseModuleOptions): DynamicModule {
    const logger = new Logger(ClickHouseModule.name);
    const client = createClient({
      url: options.url,
      username: options.username,
      password: options.password,
      database: options.database,
      request_timeout: 10_000,
    });

    client.command({ query: INVOICE_LINE_ITEM_FACTS_DDL }).catch((error: unknown) => {
      logger.error(`failed to ensure invoice_line_item_facts exists: ${error instanceof Error ? error.message : String(error)}`);
    });

    return {
      module: ClickHouseModule,
      providers: [{ provide: CLICKHOUSE_CLIENT, useValue: client }],
      exports: [CLICKHOUSE_CLIENT],
      global: true,
    };
  }
}

export type { ClickHouseClient };
