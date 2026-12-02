/**
 * P4-14/P4-15: shared between ReorderSuggestionsService and
 * DemandForecastingService so the two can never silently drift apart on
 * what "a day" or "consumption" means — pulled into its own module
 * (rather than one service exporting it for the other to import) because
 * that would make the two services import each other, a real circular
 * import that broke at runtime (NestJS's own decorator metadata needs
 * each class fully defined before the other references it).
 */
export const MS_PER_DAY = 86_400_000;

/** Which stock_ledger movement types count as "consumption" for a usage-rate
 * or demand-forecast estimate — a sale leaving the building and a wastage
 * write-off both permanently remove stock the same way; a transfer/
 * adjustment/count doesn't represent demand at all, so it's deliberately
 * excluded. */
export const CONSUMPTION_MOVEMENT_TYPES = ["sale", "wastage"] as const;
