import { Inject, Injectable } from "@nestjs/common";
import { convertQuantity } from "@mezbaan/domain";
import { and, gte, inArray, lt } from "drizzle-orm";
import { schema, withTenant, type Database } from "@mezbaan/db";
import { DATABASE } from "./db.module.js";
import { DemandForecastingService, type TrendDirection } from "./demand-forecasting.service.js";
import { ParLevelsService, type LowStockItemRecord } from "./par-levels.service.js";
import { CONSUMPTION_MOVEMENT_TYPES, MS_PER_DAY } from "./stock-consumption.js";

export interface ReorderSuggestionRecord {
  storageLocationId: string;
  itemId: string;
  quantity: number;
  minQuantity: number;
  parQuantity: number;
  suggestedOrderQuantity: number;
  purchaseUnitId: string | null;
  suggestedOrderQuantityInPurchaseUnit: number | null;
  averageDailyUsage: number;
  daysOfStockRemaining: number | null;
  lookbackDays: number;
}

export interface GetReorderSuggestionsParams {
  restaurantId: string;
  branchId?: string;
  storageLocationId?: string;
  lookbackDays?: number;
}

export interface ForecastedReorderSuggestionRecord {
  storageLocationId: string;
  itemId: string;
  quantity: number;
  minQuantity: number;
  parQuantity: number;
  lookbackDays: number;
  horizonDays: number;
  forecastedDailyDemand: number;
  trendDirection: TrendDirection;
  projectedQuantityAfterHorizon: number;
  daysUntilShortfall: number | null;
  suggestedOrderQuantity: number;
  purchaseUnitId: string | null;
  suggestedOrderQuantityInPurchaseUnit: number | null;
}

export interface GetForecastedReorderSuggestionsParams {
  restaurantId: string;
  branchId?: string;
  storageLocationId?: string;
  lookbackDays?: number;
  horizonDays?: number;
}

const DEFAULT_LOOKBACK_DAYS = 30;

/**
 * P4-14: a reorder suggestion for every item at or below its own
 * configured par level — see par-levels.service.ts's own docs for why it
 * deliberately left this computation for "a later task, which also needs
 * sales history this table has nothing to do with." The suggested
 * quantity itself still comes from the par gap (`parQuantity - quantity`,
 * floored at zero) — sales history doesn't change *how much* to order,
 * only provides the usage-rate context (`averageDailyUsage`,
 * `daysOfStockRemaining`) that tells staff *how urgent* that gap actually
 * is. Deliberately does not predict future demand or decide anything on
 * its own — that's P4-15's own, later task ("demand forecasting... as
 * suggestions only"); this one just reads what already happened.
 *
 * Reuses `ParLevelsService.listLowStock` for the actual trigger condition
 * (at or below min) rather than re-deriving it — a second copy of that
 * logic here would be a second place for the two to drift apart.
 *
 * P4-15: `getForecastedShortfalls` is "demand forecasting... linked to
 * purchase suggestions" — a second, separate list (never merged into
 * `getSuggestions`' own trigger condition) for an item that isn't low
 * *yet* but is forecasted to be within a horizon, using
 * DemandForecastingService's own statistical read of recent consumption
 * history. Still just a suggestion, same as `getSuggestions` — nothing
 * here creates a purchase order or orders anything on its own.
 */
@Injectable()
export class ReorderSuggestionsService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly parLevelsService: ParLevelsService,
    private readonly demandForecastingService: DemandForecastingService,
  ) {}

  async getSuggestions(params: GetReorderSuggestionsParams): Promise<ReorderSuggestionRecord[]> {
    const lookbackDays = params.lookbackDays ?? DEFAULT_LOOKBACK_DAYS;
    const lowStock = await this.parLevelsService.listLowStock({ restaurantId: params.restaurantId, branchId: params.branchId, storageLocationId: params.storageLocationId });
    if (lowStock.length === 0) return [];

    return withTenant(this.db, { restaurantId: params.restaurantId }, async (tx) => {
      const since = new Date(Date.now() - lookbackDays * MS_PER_DAY);
      const locationIds = [...new Set(lowStock.map((row) => row.storageLocationId))];
      const itemIds = [...new Set(lowStock.map((row) => row.itemId))];

      const consumptionRows = await tx
        .select({ storageLocationId: schema.stockLedger.storageLocationId, itemId: schema.stockLedger.itemId, quantityDelta: schema.stockLedger.quantityDelta })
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
      const consumedByKey = new Map<string, number>();
      for (const row of consumptionRows) {
        const key = `${row.storageLocationId}:${row.itemId}`;
        consumedByKey.set(key, (consumedByKey.get(key) ?? 0) - row.quantityDelta);
      }

      const { itemById, factorsByItemId } = await this.loadItemUnitInfo(tx, itemIds);

      return lowStock.map((row) => this.toSuggestion(row, lookbackDays, consumedByKey, itemById, factorsByItemId));
    });
  }

  /** P4-15: every item NOT currently low (it would already be in
   * `getSuggestions` otherwise) but whose forecasted consumption over
   * `horizonDays` projects it below its own `minQuantity` before that
   * horizon is up — an early warning a flat par-level check alone can't
   * give, since that only ever looks at *right now*. The suggested
   * quantity is `parQuantity - projectedQuantityAfterHorizon`, not
   * `parQuantity - quantity` (which would be zero or negative — this item
   * isn't low yet), since ordering only enough to cover today's gap would
   * leave nothing for the horizon's own forecasted consumption.
   */
  async getForecastedShortfalls(params: GetForecastedReorderSuggestionsParams): Promise<ForecastedReorderSuggestionRecord[]> {
    const all = await this.parLevelsService.listAllWithCurrentStock({ restaurantId: params.restaurantId, branchId: params.branchId, storageLocationId: params.storageLocationId });
    const notYetLow = all.filter((row) => row.quantity > row.minQuantity);
    if (notYetLow.length === 0) return [];

    return withTenant(this.db, { restaurantId: params.restaurantId }, async (tx) => {
      const pairs = notYetLow.map((row) => ({ storageLocationId: row.storageLocationId, itemId: row.itemId }));
      const forecasts = await this.demandForecastingService.getForecastsInTx(tx, pairs, params.lookbackDays, params.horizonDays);

      const itemIds = [...new Set(notYetLow.map((row) => row.itemId))];
      const { itemById, factorsByItemId } = await this.loadItemUnitInfo(tx, itemIds);

      const shortfalls: ForecastedReorderSuggestionRecord[] = [];
      for (const row of notYetLow) {
        const forecast = forecasts.get(`${row.storageLocationId}:${row.itemId}`)!;
        const projectedQuantityAfterHorizon = row.quantity - forecast.forecastedDemandOverHorizon;
        if (projectedQuantityAfterHorizon >= row.minQuantity) continue;

        const suggestedOrderQuantity = Math.max(row.parQuantity - projectedQuantityAfterHorizon, 0);
        const item = itemById.get(row.itemId);
        shortfalls.push({
          storageLocationId: row.storageLocationId,
          itemId: row.itemId,
          quantity: row.quantity,
          minQuantity: row.minQuantity,
          parQuantity: row.parQuantity,
          lookbackDays: forecast.lookbackDays,
          horizonDays: forecast.horizonDays,
          forecastedDailyDemand: forecast.forecastedDailyDemand,
          trendDirection: forecast.trendDirection,
          projectedQuantityAfterHorizon,
          daysUntilShortfall: forecast.forecastedDailyDemand > 0 ? (row.quantity - row.minQuantity) / forecast.forecastedDailyDemand : null,
          suggestedOrderQuantity,
          purchaseUnitId: item?.purchaseUnitId ?? null,
          suggestedOrderQuantityInPurchaseUnit: this.convertToPurchaseUnit(item, suggestedOrderQuantity, factorsByItemId),
        });
      }
      return shortfalls;
    });
  }

  private async loadItemUnitInfo(
    tx: Database,
    itemIds: string[],
  ): Promise<{ itemById: Map<string, { id: string; baseUnitId: string; purchaseUnitId: string | null }>; factorsByItemId: Map<string, Map<string, number>> }> {
    const itemRows = await tx.select({ id: schema.inventoryItems.id, baseUnitId: schema.inventoryItems.baseUnitId, purchaseUnitId: schema.inventoryItems.purchaseUnitId }).from(schema.inventoryItems).where(inArray(schema.inventoryItems.id, itemIds));
    const itemById = new Map(itemRows.map((row) => [row.id, row]));

    const conversionRows = await tx.select().from(schema.inventoryItemUnitConversions).where(inArray(schema.inventoryItemUnitConversions.itemId, itemIds));
    const factorsByItemId = new Map<string, Map<string, number>>();
    for (const row of conversionRows) {
      const factors = factorsByItemId.get(row.itemId) ?? new Map<string, number>();
      factors.set(row.unitId, row.factorToBaseUnit);
      factorsByItemId.set(row.itemId, factors);
    }
    return { itemById, factorsByItemId };
  }

  private convertToPurchaseUnit(
    item: { id: string; baseUnitId: string; purchaseUnitId: string | null } | undefined,
    baseQuantity: number,
    factorsByItemId: Map<string, Map<string, number>>,
  ): number | null {
    if (!item) return null;
    if (item.purchaseUnitId === null) return baseQuantity;
    try {
      return convertQuantity(baseQuantity, item.baseUnitId, item.purchaseUnitId, item.baseUnitId, factorsByItemId.get(item.id) ?? new Map());
    } catch {
      // No conversion configured for this unit pair — the base-unit
      // suggestion is still valid and returned regardless.
      return null;
    }
  }

  private toSuggestion(
    row: LowStockItemRecord,
    lookbackDays: number,
    consumedByKey: Map<string, number>,
    itemById: Map<string, { id: string; baseUnitId: string; purchaseUnitId: string | null }>,
    factorsByItemId: Map<string, Map<string, number>>,
  ): ReorderSuggestionRecord {
    const totalConsumed = consumedByKey.get(`${row.storageLocationId}:${row.itemId}`) ?? 0;
    const averageDailyUsage = totalConsumed / lookbackDays;
    const suggestedOrderQuantity = Math.max(row.parQuantity - row.quantity, 0);
    const item = itemById.get(row.itemId);

    return {
      storageLocationId: row.storageLocationId,
      itemId: row.itemId,
      quantity: row.quantity,
      minQuantity: row.minQuantity,
      parQuantity: row.parQuantity,
      suggestedOrderQuantity,
      purchaseUnitId: item?.purchaseUnitId ?? null,
      suggestedOrderQuantityInPurchaseUnit: this.convertToPurchaseUnit(item, suggestedOrderQuantity, factorsByItemId),
      averageDailyUsage,
      daysOfStockRemaining: averageDailyUsage > 0 ? row.quantity / averageDailyUsage : null,
      lookbackDays,
    };
  }
}
