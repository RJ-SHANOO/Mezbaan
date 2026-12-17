import { and, eq } from "drizzle-orm";
import { createDb, createPool, schema, withTenant } from "@mezbaan/db";
import { hashPassword } from "../password.js";

const PLATFORM_RESTAURANT_SLUG = "platform-admin";
const PLATFORM_RESTAURANT_NAME = "Platform Admin";

/**
 * One-time (or password-rotation) setup for a Super Admin account — run by
 * hand via `pnpm --filter @mezbaan/nest-core create-super-admin`, never
 * exposed as an HTTP endpoint (there's no session that's allowed to call
 * "create another super admin" except a human with database access).
 *
 * `users.restaurantId` is NOT NULL (an RLS tenant table — see
 * packages/db/src/schema/users.ts), so the account still has to live under
 * *some* restaurant row; a dedicated "Platform Admin" pseudo-restaurant
 * (created here if missing, commissionRateBasisPoints: 0 since it never
 * sells anything) is that home. AuthService.issueSession grants the real
 * platform-wide session (restaurantId: null, isSuperAdmin: true) the moment
 * this user logs in — their seeded roleKey is what triggers that, not which
 * restaurant row they're filed under.
 */
async function main(): Promise<void> {
  const connectionString = process.env.DATABASE_URL ?? process.env.APP_DATABASE_URL;
  const email = process.env.SUPER_ADMIN_EMAIL;
  const password = process.env.SUPER_ADMIN_PASSWORD;
  const displayName = process.env.SUPER_ADMIN_NAME ?? "Super Admin";

  if (!connectionString) {
    throw new Error("Set DATABASE_URL (or APP_DATABASE_URL) to the Postgres connection string.");
  }
  if (!email || !password) {
    throw new Error("Set SUPER_ADMIN_EMAIL and SUPER_ADMIN_PASSWORD.");
  }
  if (password.length < 8) {
    throw new Error("SUPER_ADMIN_PASSWORD must be at least 8 characters.");
  }

  const pool = createPool(connectionString);
  const db = createDb(pool);

  try {
    const passwordHash = await hashPassword(password);

    await withTenant(db, { restaurantId: null, isSuperAdmin: true }, async (tx) => {
      const roleRows = await tx.select({ id: schema.roles.id }).from(schema.roles).where(eq(schema.roles.key, "super_admin"));
      const superAdminRole = roleRows[0];
      if (!superAdminRole) {
        throw new Error("The 'super_admin' role is not seeded — run `pnpm db:seed` first.");
      }

      let restaurantRows = await tx.select({ id: schema.restaurants.id }).from(schema.restaurants).where(eq(schema.restaurants.slug, PLATFORM_RESTAURANT_SLUG));
      if (restaurantRows.length === 0) {
        restaurantRows = await tx
          .insert(schema.restaurants)
          .values({ name: PLATFORM_RESTAURANT_NAME, slug: PLATFORM_RESTAURANT_SLUG, commissionRateBasisPoints: 0 })
          .returning({ id: schema.restaurants.id });
      }
      const restaurant = restaurantRows[0];
      if (!restaurant) throw new Error("create-super-admin: restaurant lookup/insert returned no row");

      const existingRows = await tx
        .select({ id: schema.users.id })
        .from(schema.users)
        .where(and(eq(schema.users.restaurantId, restaurant.id), eq(schema.users.email, email)));
      const existing = existingRows[0];

      if (existing) {
        await tx.update(schema.users).set({ passwordHash, displayName, status: "active", updatedAt: new Date() }).where(eq(schema.users.id, existing.id));
        console.log(`Updated existing super admin "${email}" (restaurantSlug: "${PLATFORM_RESTAURANT_SLUG}").`);
      } else {
        await tx.insert(schema.users).values({
          restaurantId: restaurant.id,
          branchId: null,
          roleId: superAdminRole.id,
          email,
          passwordHash,
          displayName,
          status: "active",
        });
        console.log(`Created super admin "${email}" (restaurantSlug: "${PLATFORM_RESTAURANT_SLUG}").`);
      }
    });

    console.log("Log in at /login with restaurantSlug = \"platform-admin\" and this email/password.");
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
