import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import { and, eq, gte, inArray, lt } from "drizzle-orm";
import { schema, withTenant, type Database } from "@mezbaan/db";
import { DATABASE } from "./db.module.js";
import { CONSUMPTION_MOVEMENT_TYPES, MS_PER_DAY } from "./stock-consumption.js";

export type TrendDirection = "increasing" | "decreasing" | "flat";

export interface DemandForecastRecord {
  storageLocationId: string;
  itemId: string;
  lookbackDays: number;
  horizonDays: number;
  recentDailyDemand: number;
  earlierDailyDemand: number;
  trendDirection: TrendDirection;
  forecastedDailyDemand: number;
  forecastedDemandOverHorizon: number;
}

export interface GetDemandForecastParams {
  restaurantId: string;
  storageLocationId: string;
  itemId: string;
  lookbackDays?: number;
  horizonDays?: number;
}

export interface LocationItemPair {
  storageLocationId: string;
  itemId: string;
}

const DEFAULT_LOOKBACK_DAYS = 60;
const DEFAULT_HORIZON_DAYS = 14;
const ITEM_NOT_FOUND = "Inventory item not found";
const LOCATION_NOT_FOUND = "Storage location not found";
/** A 10% move either way is treated as noise, not a real trend — a day-to-day
 * usage count is naturally lumpy (a busy Friday, a quiet Monday), and a
 * threshold this loose avoids reporting "increasing"/"decreasing" on every
 * call just because the two halves never land on the exact same number. */
const TREND_NOISE_THRESHOLD = 0.1;

/**
 * P4-15: demand forecasting from a item's own recent consumption history —
 * `lookbackDays` split into two equal halves (an earlier one and a more
 * recent one) to detect a trend, same `sale`/`wastage` consumption
 * definition P4-14's `ReorderSuggestionsService` already uses (both import
 * it from stock-consumption.ts, rather than one service exporting it for
 * the other — that would make the two import each other, a real circular
 * import that breaks at runtime).
 *
 * The forecast itself (`forecastedDailyDemand`) is deliberately just the
 * recent half's own daily rate carried forward — not a linear
 * extrapolation of the trend, which could run away to an implausible
 * number over a longer horizon from two single noisy data points. The
 * trend is reported (`trendDirection`) as context a human reads, not
 * amplified into the number a reorder decision is based on. This is a
 * simple statistical read of real history, not a predictive model — no
 * new dependency, nothing outside the approved stack (rule 8).
 */
@Injectable()
export class DemandForecastingService {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async getForecast(params: GetDemandForecastParams): Promise<DemandForecastRecord> {
    return withTenant(this.db, { restaurantId: params.restaurantId }, async (tx) => {
      await this.requireItem(tx, params.itemId);
      await this.requireLocation(tx, params.storageLocationId);

      const forecasts = await this.getForecastsInTx(tx, [{ storageLocationId: params.storageLocationId, itemId: params.itemId }], params.lookbackDays, params.horizonDays);
      return forecasts.get(key(params.storageLocationId, params.itemId))!;
    });
  }

  /** Batched for ReorderSuggestionsService's own "forecasted shortfall"
   * list, which needs this computed for however many (location, item)
   * pairs have a configured par level — one query for all of them, not
   * one per pair. Exposed (not private) so a caller already holding an
   * open `tx` can reuse it without this opening a second transaction. */
  async getForecastsInTx(tx: Database, pairs: LocationItemPair[], lookbackDays?: number, horizonDays?: number): Promise<Map<string, DemandForecastRecord>> {
    const result = new Map<string, DemandForecastRecord>();
    if (pairs.length === 0) return result;

    const effectiveLookbackDays = lookbackDays ?? DEFAULT_LOOKBACK_DAYS;
    const effectiveHorizonDays = horizonDays ?? DEFAULT_HORIZON_DAYS;
    const halfWindowDays = effectiveLookbackDays / 2;
    const now = Date.now();
    const since = new Date(now - effectiveLookbackDays * MS_PER_DAY);
    const recentBoundary = new Date(now - halfWindowDays * MS_PER_DAY);

    const locationIds = [...new Set(pairs.map((p) => p.storageLocationId))];
    const itemIds = [...new Set(pairs.map((p) => p.itemId))];

    const consumptionRows = await tx
      .select({ storageLocationId: schema.stockLedger.storageLocationId, itemId: schema.stockLedger.itemId, quantityDelta: schema.stockLedger.quantityDelta, createdAt: schema.stockLedger.createdAt })
      .from(schema.stockLedger)
      .where(
        and(
          inArray(schema.stockLedger.storageLocationId, locationIds),
          inArray(schema.stockLedger.itemId, itemIds),
          inArray(schema.stockLedger.movementType, CONSUMPTION_MOVEMENT_TYPES),
          gte(schema.stockLedger.createdAt, since),
          lt(schema.stockLedger.quantityDelta, 0),
        ),
      );

    const recentByKey = new Map<string, number>();
    const earlierByKey = new Map<string, number>();
    for (const row of consumptionRows) {
      const k = key(row.storageLocationId, row.itemId);
      const bucket = row.createdAt >= recentBoundary ? recentByKey : earlierByKey;
      bucket.set(k, (bucket.get(k) ?? 0) - row.quantityDelta);
    }

    for (const pair of pairs) {
      const k = key(pair.storageLocationId, pair.itemId);
      const recentDailyDemand = (recentByKey.get(k) ?? 0) / halfWindowDays;
      const earlierDailyDemand = (earlierByKey.get(k) ?? 0) / halfWindowDays;
      result.set(k, {
        storageLocationId: pair.storageLocationId,
        itemId: pair.itemId,
        lookbackDays: effectiveLookbackDays,
        horizonDays: effectiveHorizonDays,
        recentDailyDemand,
        earlierDailyDemand,
        trendDirection: trendOf(recentDailyDemand, earlierDailyDemand),
        forecastedDailyDemand: recentDailyDemand,
        forecastedDemandOverHorizon: recentDailyDemand * effectiveHorizonDays,
      });
    }
    return result;
  }

  private async requireItem(tx: Database, itemId: string): Promise<void> {
    const rows = await tx.select({ id: schema.inventoryItems.id }).from(schema.inventoryItems).where(eq(schema.inventoryItems.id, itemId));
    if (rows.length === 0) throw new NotFoundException(ITEM_NOT_FOUND);
  }

  private async requireLocation(tx: Database, locationId: string): Promise<void> {
    const rows = await tx.select({ id: schema.storageLocations.id }).from(schema.storageLocations).where(eq(schema.storageLocations.id, locationId));
    if (rows.length === 0) throw new NotFoundException(LOCATION_NOT_FOUND);
  }
}

function key(storageLocationId: string, itemId: string): string {
  return `${storageLocationId}:${itemId}`;
}

function trendOf(recent: number, earlier: number): TrendDirection {
  if (earlier === 0) return recent > 0 ? "increasing" : "flat";
  const change = (recent - earlier) / earlier;
  if (change > TREND_NOISE_THRESHOLD) return "increasing";
  if (change < -TREND_NOISE_THRESHOLD) return "decreasing";
  return "flat";
}
