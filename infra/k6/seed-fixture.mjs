import { writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { eq } from "drizzle-orm";

const dbIndex = pathToFileURL("E:/mezbaan/packages/db/dist/index.js").href;
const nestCore = (name) => pathToFileURL(`E:/mezbaan/packages/nest-core/dist/${name}.js`).href;

const { createPool, createDb, withTenant, schema } = await import(dbIndex);
const { hashPassword } = await import(nestCore("password"));
const { generateOpaqueToken, hashOpaqueToken } = await import(nestCore("opaque-token"));

const APP_DATABASE_URL = "postgres://mezbaan_app:mezbaan_app_dev_password@localhost:5433/mezbaan";
const SYNC_TERMINAL_COUNT = 30; // P4-22's mass-reconnect smoke scale -- see docs/runbooks/load-test.md for why this is a scaled-down stand-in for the real ~200-400 figure.
const PIN = "1234";

const pool = createPool(APP_DATABASE_URL);
const db = createDb(pool);

async function main() {
  const [cashierRole] = await db.select().from(schema.roles).where(eq(schema.roles.key, "cashier"));
  if (!cashierRole) throw new Error("no seeded 'cashier' role found -- run pnpm db:seed first");

  const { restaurant } = await withTenant(db, { restaurantId: null, isSuperAdmin: true }, async (tx) => {
    const [restaurant] = await tx.insert(schema.restaurants).values({ name: "P4-22 Load Test", slug: `p4-22-load-test-${Date.now()}`, commissionRateBasisPoints: 500 }).returning();
    return { restaurant };
  });
  const restaurantId = restaurant.id;

  const fixture = await withTenant(db, { restaurantId }, async (tx) => {
    const [branch] = await tx.insert(schema.branches).values({ restaurantId, name: "Main", timezone: "Asia/Karachi" }).returning();
    const pinHash = await hashPassword(PIN);
    const [user] = await tx
      .insert(schema.users)
      .values({ restaurantId, roleId: cashierRole.id, branchId: branch.id, email: `load-test-${Date.now()}@example.com`, passwordHash: "unused", displayName: "Load Test Cashier" })
      .returning();
    await tx.insert(schema.managerPins).values({ restaurantId, userId: user.id, pinHash });

    const [category] = await tx.insert(schema.categories).values({ restaurantId, name: "Load Test" }).returning();
    const [product] = await tx.insert(schema.products).values({ restaurantId, categoryId: category.id, name: "Load Test Burger" }).returning();

    const [priceList] = await tx.insert(schema.priceLists).values({ restaurantId, name: "Load Test Prices", currency: "PKR", status: "published", publishedAt: new Date() }).returning();
    await tx.insert(schema.priceListItems).values({ restaurantId, priceListId: priceList.id, productId: product.id, unitPriceMinor: 50000n });

    const orderFlowRawToken = generateOpaqueToken(restaurantId);
    const [orderFlowDevice] = await tx
      .insert(schema.devices)
      .values({ restaurantId, branchId: branch.id, label: "Load Test Till", deviceType: "pos_terminal", tokenHash: hashOpaqueToken(orderFlowRawToken) })
      .returning();

    const syncDeviceTokens = [];
    for (let i = 0; i < SYNC_TERMINAL_COUNT; i++) {
      const rawToken = generateOpaqueToken(restaurantId);
      await tx.insert(schema.devices).values({ restaurantId, branchId: branch.id, label: `Reconnect Terminal ${i}`, deviceType: "pos_terminal", tokenHash: hashOpaqueToken(rawToken) });
      syncDeviceTokens.push(rawToken);
    }

    return { branchId: branch.id, userId: user.id, productId: product.id, orderFlowRawToken, orderFlowDeviceId: orderFlowDevice.id, syncDeviceTokens };
  });

  const output = {
    apiBaseUrl: process.env.API_BASE_URL ?? "http://localhost:3001",
    restaurantId,
    branchId: fixture.branchId,
    userId: fixture.userId,
    pin: PIN,
    deviceToken: fixture.orderFlowRawToken,
    deviceId: fixture.orderFlowDeviceId,
    productId: fixture.productId,
    syncDeviceTokens: fixture.syncDeviceTokens,
  };

  writeFileSync(new URL("fixture.json", import.meta.url), JSON.stringify(output, null, 2));
  console.log(`Fixture written to infra/k6/fixture.json -- restaurant ${restaurantId}, ${1 + SYNC_TERMINAL_COUNT} devices`);
}

main()
  .catch((err) => {
    console.error("SEED FAILED:", err);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
