import { Inject, Injectable } from "@nestjs/common";
import { convertQuantity } from "@mezbaan/domain";
import { and, gte, inArray, lt } from "drizzle-orm";
import { schema, withTenant, type Database } from "@mezbaan/db";
import { DATABASE } from "./db.module.js";
import { ParLevelsService, type LowStockItemRecord } from "./par-levels.service.js";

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

const DEFAULT_LOOKBACK_DAYS = 30;
const MS_PER_DAY = 86_400_000;
/** Which movements count as "consumption" for the usage-rate estimate — a
 * sale leaving the building and a wastage write-off both permanently
 * remove stock the same way; a transfer/adjustment/count doesn't represent
 * demand at all, so it's deliberately excluded. */
const CONSUMPTION_MOVEMENT_TYPES = ["sale", "wastage"] as const;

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
 */
@Injectable()
export class ReorderSuggestionsService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly parLevelsService: ParLevelsService,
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

      const itemRows = await tx.select({ id: schema.inventoryItems.id, baseUnitId: schema.inventoryItems.baseUnitId, purchaseUnitId: schema.inventoryItems.purchaseUnitId }).from(schema.inventoryItems).where(inArray(schema.inventoryItems.id, itemIds));
      const itemById = new Map(itemRows.map((row) => [row.id, row]));

      const conversionRows = await tx.select().from(schema.inventoryItemUnitConversions).where(inArray(schema.inventoryItemUnitConversions.itemId, itemIds));
      const factorsByItemId = new Map<string, Map<string, number>>();
      for (const row of conversionRows) {
        const factors = factorsByItemId.get(row.itemId) ?? new Map<string, number>();
        factors.set(row.unitId, row.factorToBaseUnit);
        factorsByItemId.set(row.itemId, factors);
      }

      return lowStock.map((row) => this.toSuggestion(row, lookbackDays, consumedByKey, itemById, factorsByItemId));
    });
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

    let suggestedOrderQuantityInPurchaseUnit: number | null = null;
    if (item) {
      if (item.purchaseUnitId === null) {
        suggestedOrderQuantityInPurchaseUnit = suggestedOrderQuantity;
      } else {
        try {
          suggestedOrderQuantityInPurchaseUnit = convertQuantity(suggestedOrderQuantity, item.baseUnitId, item.purchaseUnitId, item.baseUnitId, factorsByItemId.get(row.itemId) ?? new Map());
        } catch {
          // No conversion configured for this unit pair — the base-unit
          // suggestion above is still valid and returned regardless.
          suggestedOrderQuantityInPurchaseUnit = null;
        }
      }
    }

    return {
      storageLocationId: row.storageLocationId,
      itemId: row.itemId,
      quantity: row.quantity,
      minQuantity: row.minQuantity,
      parQuantity: row.parQuantity,
      suggestedOrderQuantity,
      purchaseUnitId: item?.purchaseUnitId ?? null,
      suggestedOrderQuantityInPurchaseUnit,
      averageDailyUsage,
      daysOfStockRemaining: averageDailyUsage > 0 ? row.quantity / averageDailyUsage : null,
      lookbackDays,
    };
  }
}
