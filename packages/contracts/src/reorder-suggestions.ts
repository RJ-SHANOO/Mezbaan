import { z } from "zod";
import { TrendDirectionSchema } from "./demand-forecasting.js";

export const ListReorderSuggestionsQuerySchema = z.object({
  branchId: z.string().uuid().optional(),
  storageLocationId: z.string().uuid().optional(),
  /** How far back to look at sale/wastage movements for the usage-rate
   * estimate. Defaults to 30 days. */
  lookbackDays: z.coerce.number().int().min(1).max(365).optional(),
});
export type ListReorderSuggestionsQuery = z.infer<typeof ListReorderSuggestionsQuerySchema>;

export const ReorderSuggestionSchema = z.object({
  storageLocationId: z.string().uuid(),
  itemId: z.string().uuid(),
  quantity: z.number(),
  minQuantity: z.number(),
  parQuantity: z.number(),
  /** parQuantity - quantity, floored at zero -- in the item's own base unit. */
  suggestedOrderQuantity: z.number(),
  purchaseUnitId: z.string().uuid().nullable(),
  /** The same suggestion converted into the item's own purchase unit, if one
   * is configured and the conversion succeeds -- null otherwise (a
   * documented gap, never a reason to withhold the base-unit suggestion). */
  suggestedOrderQuantityInPurchaseUnit: z.number().nullable(),
  /** Average units consumed per day over the lookback window (sale +
   * wastage movements), in the item's own base unit. Zero when nothing
   * moved in that window. */
  averageDailyUsage: z.number(),
  /** quantity / averageDailyUsage -- null when averageDailyUsage is zero,
   * since "how many days until this runs out" has no answer without any
   * recent usage to extrapolate from. */
  daysOfStockRemaining: z.number().nullable(),
  lookbackDays: z.number().int(),
});
export type ReorderSuggestion = z.infer<typeof ReorderSuggestionSchema>;

export const ListForecastedReorderSuggestionsQuerySchema = z.object({
  branchId: z.string().uuid().optional(),
  storageLocationId: z.string().uuid().optional(),
  lookbackDays: z.coerce.number().int().min(2).max(365).optional(),
  horizonDays: z.coerce.number().int().min(1).max(365).optional(),
});
export type ListForecastedReorderSuggestionsQuery = z.infer<typeof ListForecastedReorderSuggestionsQuerySchema>;

/** P4-15: an item that is NOT currently at or below its own par level (it
 * would already show up in /reorder-suggestions if it were) but whose
 * forecasted consumption over `horizonDays` projects it below `minQuantity`
 * before that horizon is up -- an early warning a flat par-level check
 * alone can't give, since it only ever looks at *right now*. */
export const ForecastedReorderSuggestionSchema = z.object({
  storageLocationId: z.string().uuid(),
  itemId: z.string().uuid(),
  quantity: z.number(),
  minQuantity: z.number(),
  parQuantity: z.number(),
  lookbackDays: z.number().int(),
  horizonDays: z.number().int(),
  forecastedDailyDemand: z.number(),
  trendDirection: TrendDirectionSchema,
  /** quantity - forecastedDailyDemand * horizonDays -- may be negative,
   * meaning the forecast projects running out entirely within the horizon,
   * not just dipping below minQuantity. */
  projectedQuantityAfterHorizon: z.number(),
  /** (quantity - minQuantity) / forecastedDailyDemand -- null when
   * forecastedDailyDemand is zero, since there's no forecasted risk to put
   * a date on. */
  daysUntilShortfall: z.number().nullable(),
  /** parQuantity - projectedQuantityAfterHorizon, floored at zero -- how
   * much ordering now would need to cover both reaching par *and* the
   * horizon's own forecasted consumption, not just today's gap (today's
   * gap is zero, this item isn't low yet). */
  suggestedOrderQuantity: z.number(),
  purchaseUnitId: z.string().uuid().nullable(),
  suggestedOrderQuantityInPurchaseUnit: z.number().nullable(),
});
export type ForecastedReorderSuggestion = z.infer<typeof ForecastedReorderSuggestionSchema>;
