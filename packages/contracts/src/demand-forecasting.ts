import { z } from "zod";

export const TrendDirectionSchema = z.enum(["increasing", "decreasing", "flat"]);
export type TrendDirection = z.infer<typeof TrendDirectionSchema>;

export const GetDemandForecastQuerySchema = z.object({
  storageLocationId: z.string().uuid(),
  itemId: z.string().uuid(),
  /** Split into two equal halves (an earlier and a more recent one) to
   * detect a trend. Defaults to 60 days. */
  lookbackDays: z.coerce.number().int().min(2).max(365).optional(),
  /** How many days ahead the forecast projects. Defaults to 14. */
  horizonDays: z.coerce.number().int().min(1).max(365).optional(),
});
export type GetDemandForecastQuery = z.infer<typeof GetDemandForecastQuerySchema>;

export const DemandForecastSchema = z.object({
  storageLocationId: z.string().uuid(),
  itemId: z.string().uuid(),
  lookbackDays: z.number().int(),
  horizonDays: z.number().int(),
  /** Average daily consumption (sale + wastage) in the more recent half of
   * the lookback window. */
  recentDailyDemand: z.number(),
  /** Same, for the earlier half -- the baseline the trend is measured against. */
  earlierDailyDemand: z.number(),
  trendDirection: TrendDirectionSchema,
  /** The forecast itself: the recent half's own daily rate, carried forward
   * -- deliberately not a linear extrapolation of the trend, which could
   * run away to an implausible number over a longer horizon. The trend is
   * reported as context, not amplified into the number. */
  forecastedDailyDemand: z.number(),
  forecastedDemandOverHorizon: z.number(),
});
export type DemandForecast = z.infer<typeof DemandForecastSchema>;
