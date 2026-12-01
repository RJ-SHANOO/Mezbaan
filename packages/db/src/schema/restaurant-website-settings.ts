import { boolean, pgPolicy, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { restaurants } from "./restaurants.js";
import { tenantMatch } from "./rls.js";

/**
 * P4-03: a restaurant's own public, informational website — section 4's
 * "public site" audience, a different one from P4-01's QR ordering menu
 * (that one is for a customer already sitting at a table; this one is
 * for anyone, e.g. deciding whether to visit at all). `isPublished`
 * defaults false — a restaurant must explicitly turn its page on, the
 * same "unconfigured means the safer state" convention this schema keeps
 * using (discount/wastage limits, QR cashier approval). Scoped to the
 * restaurant as a whole, not per branch: `restaurants.slug` is already
 * the public identifier (it's in every login URL today), and a single
 * contact/description/hours set is enough for the one-page site this task
 * asks for — a documented gap, not an oversight, is that branches have no
 * address/hours of their own yet to show per location.
 */
export const restaurantWebsiteSettings = pgTable(
  "restaurant_website_settings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id),
    tagline: text("tagline"),
    description: text("description"),
    logoUrl: text("logo_url"),
    coverImageUrl: text("cover_image_url"),
    phone: text("phone"),
    email: text("email"),
    openingHours: text("opening_hours"),
    isPublished: boolean("is_published").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("restaurant_website_settings_restaurant_idx").on(table.restaurantId),
    pgPolicy("restaurant_website_settings_tenant_isolation", {
      for: "all",
      using: tenantMatch,
      withCheck: tenantMatch,
    }),
  ],
).enableRLS();
