import { sql } from "drizzle-orm";
import { bigint, boolean, pgPolicy, pgTable, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { restaurants } from "./restaurants.js";
import { tenantMatch } from "./rls.js";
import { users } from "./users.js";

/**
 * P4-04: whether a restaurant's optional loyalty program is on, and the two
 * rates that drive it — same one-row-per-restaurant "settings value, not a
 * historical record" shape as receipt_settings/tax_settings.
 * `isEnabled` defaults false (same "unconfigured means the safer/off state"
 * convention as discount/wastage limits and QR cashier approval) — nothing
 * earns or can be redeemed until a restaurant explicitly turns this on.
 * Both rates are minor-currency-unit amounts (rule 5): `earnRateMinorPerPoint`
 * is how much must be spent to earn one point, `redemptionValueMinorPerPoint`
 * is how much one point is worth when redeemed — kept as two independent
 * rates (not a single "1 point = X currency" constant) so a restaurant can
 * run a program where redeeming is worth less than what was spent to earn it.
 */
export const loyaltySettings = pgTable(
  "loyalty_settings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id),
    isEnabled: boolean("is_enabled").notNull().default(false),
    earnRateMinorPerPoint: bigint("earn_rate_minor_per_point", { mode: "bigint" }).notNull().default(sql`100`),
    redemptionValueMinorPerPoint: bigint("redemption_value_minor_per_point", { mode: "bigint" }).notNull().default(sql`100`),
    updatedByUserId: uuid("updated_by_user_id").references(() => users.id),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("loyalty_settings_restaurant_idx").on(table.restaurantId),
    pgPolicy("loyalty_settings_tenant_isolation", {
      for: "all",
      using: tenantMatch,
      withCheck: tenantMatch,
    }),
  ],
).enableRLS();
