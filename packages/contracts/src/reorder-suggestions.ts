import { z } from "zod";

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
