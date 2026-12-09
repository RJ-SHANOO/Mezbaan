// Originally written for P4-24's fault-injection run, reused as-is by P4-26's
// critical-path perf CI job -- one restaurant, branch, cashier + PIN, priced
// product and a POS device token, same shape as infra/k6/seed-fixture.mjs but
// parameterized by APP_DATABASE_URL/FIXTURE_OUTPUT/FIXTURE_LABEL so any caller
// can seed its own throwaway restaurant into whichever database it's pointed
// at and write the fixture to its own chosen output file, rather than each
// task duplicating a near-identical seed script.
import { writeFileSync } from "node:fs";
import { eq } from "drizzle-orm";

// Relative to this script's own location (infra/k6/) rather than a
// hardcoded absolute path -- the original P4-22 seed-fixture.mjs this was
// copied from hardcoded "E:/mezbaan/...", which only ever ran on this one
// Windows dev machine; this script also runs in CI (ubuntu-latest, P4-26),
// where that path doesn't exist.
const repoRoot = new URL("../../", import.meta.url);
const dbIndex = new URL("packages/db/dist/index.js", repoRoot).href;
const nestCore = (name) => new URL(`packages/nest-core/dist/${name}.js`, repoRoot).href;

const { createPool, createDb, withTenant, schema } = await import(dbIndex);
const { hashPassword } = await import(nestCore("password"));
const { generateOpaqueToken, hashOpaqueToken } = await import(nestCore("opaque-token"));

const APP_DATABASE_URL = process.env.APP_DATABASE_URL ?? "postgres://mezbaan_app:mezbaan_app_dev_password@localhost:5433/mezbaan";
const OUTPUT_FILE = process.env.FIXTURE_OUTPUT ?? new URL("fixture.json", import.meta.url).pathname.replace(/^\/([A-Za-z]):/, "$1:");
const LABEL = process.env.FIXTURE_LABEL ?? "P4-24 Fault Test";
const PIN = "1234";

const pool = createPool(APP_DATABASE_URL);
const db = createDb(pool);

async function main() {
  const [cashierRole] = await db.select().from(schema.roles).where(eq(schema.roles.key, "cashier"));
  if (!cashierRole) throw new Error("no seeded 'cashier' role found -- run db:seed against this database first");

  const { restaurant } = await withTenant(db, { restaurantId: null, isSuperAdmin: true }, async (tx) => {
    const [restaurant] = await tx.insert(schema.restaurants).values({ name: LABEL, slug: `p4-24-fault-test-${Date.now()}`, commissionRateBasisPoints: 500 }).returning();
    return { restaurant };
  });
  const restaurantId = restaurant.id;

  const fixture = await withTenant(db, { restaurantId }, async (tx) => {
    const [branch] = await tx.insert(schema.branches).values({ restaurantId, name: "Main", timezone: "Asia/Karachi" }).returning();
    const pinHash = await hashPassword(PIN);
    const [user] = await tx
      .insert(schema.users)
      .values({ restaurantId, roleId: cashierRole.id, branchId: branch.id, email: `fault-test-${Date.now()}@example.com`, passwordHash: "unused", displayName: "Fault Test Cashier" })
      .returning();
    await tx.insert(schema.managerPins).values({ restaurantId, userId: user.id, pinHash });

    const [category] = await tx.insert(schema.categories).values({ restaurantId, name: "Fault Test" }).returning();
    const [product] = await tx.insert(schema.products).values({ restaurantId, categoryId: category.id, name: "Fault Test Burger" }).returning();

    const [priceList] = await tx.insert(schema.priceLists).values({ restaurantId, name: "Fault Test Prices", currency: "PKR", status: "published", publishedAt: new Date() }).returning();
    await tx.insert(schema.priceListItems).values({ restaurantId, priceListId: priceList.id, productId: product.id, unitPriceMinor: 50000n });

    const rawToken = generateOpaqueToken(restaurantId);
    const [device] = await tx
      .insert(schema.devices)
      .values({ restaurantId, branchId: branch.id, label: "Fault Test Till", deviceType: "pos_terminal", tokenHash: hashOpaqueToken(rawToken) })
      .returning();

    return { branchId: branch.id, userId: user.id, productId: product.id, deviceToken: rawToken, deviceId: device.id };
  });

  const output = {
    restaurantId,
    branchId: fixture.branchId,
    userId: fixture.userId,
    pin: PIN,
    deviceToken: fixture.deviceToken,
    deviceId: fixture.deviceId,
    productId: fixture.productId,
  };

  writeFileSync(OUTPUT_FILE, JSON.stringify(output, null, 2));
  console.log(`Fixture written to ${OUTPUT_FILE} -- restaurant ${restaurantId}`);
}

main()
  .catch((err) => {
    console.error("SEED FAILED:", err);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
