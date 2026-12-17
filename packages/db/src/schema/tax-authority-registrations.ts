import { boolean, pgPolicy, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { branches } from "./branches.js";
import { restaurants } from "./restaurants.js";
import { tenantMatch } from "./rls.js";

/**
 * P4-10: one row per branch, registered with the provincial tax authority
 * that applies to it — Pakistan taxes restaurant food/beverage service
 * provincially, not federally (Punjab -> PRA, Sindh -> SRB, KPK -> KPRA,
 * Balochistan -> BRA, Islamabad -> FBR under the ICT services rate), so a
 * multi-branch restaurant can need more than one authority at once, keyed
 * by each branch's own `branches.provinceCode`. `posId`/`apiToken` are the
 * credentials the authority issues after registration; `apiToken` must be
 * sent back to the authority on every invoice submission, so unlike a
 * device/session token (hashed — the app only ever needs to compare it,
 * never read it back) this is stored as a real, readable secret. Never
 * returned in a GET response and never logged (rule 20) — the same
 * write-only-after-set treatment this codebase already gives a manager
 * PIN. `environment` defaults to "sandbox" so a branch can never submit to
 * a live authority endpoint by accident before someone deliberately flips
 * it to "production".
 */
export const taxAuthorityRegistrations = pgTable(
  "tax_authority_registrations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id),
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id),
    authority: text("authority", { enum: ["PRA", "SRB", "KPRA", "BRA", "FBR_ICT"] }).notNull(),
    posId: text("pos_id").notNull(),
    apiToken: text("api_token").notNull(),
    // The authority's own tariff/classification code for this branch's service
    // (PRA calls it PCTCode, from its 2nd Schedule) — nullable and owner-supplied,
    // never guessed: the schedule names several similarly-numbered headings in
    // the same 98.01 family, and a wrong classification code is a real compliance
    // defect, not a cosmetic one. A submission refuses to proceed without it,
    // same treatment as a missing registration.
    pctCode: text("pct_code"),
    environment: text("environment", { enum: ["sandbox", "production"] })
      .notNull()
      .default("sandbox"),
    isActive: boolean("is_active").notNull().default(true),
    registeredByUserId: uuid("registered_by_user_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    // One registration per branch — a branch operates in exactly one province.
    uniqueIndex("tax_authority_registrations_branch_idx").on(table.branchId),
    pgPolicy("tax_authority_registrations_tenant_isolation", {
      for: "all",
      using: tenantMatch,
      withCheck: tenantMatch,
    }),
  ],
).enableRLS();
