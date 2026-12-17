import { describe, expect, it } from "vitest";
import { SnapshotContentSchema, SyncSnapshotResponseSchema } from "./sync-snapshot.js";

const emptyDiscountSettings = { reasonCodes: [], maxUnapprovedPercentBasisPoints: null, maxUnapprovedAmountMinor: null };
const emptyVoidSettings = { reasonCodes: [] };
const emptyRefundSettings = { reasonCodes: [] };

const emptyMenu = {
  branchId: "11111111-1111-1111-8111-111111111112",
  categories: [],
  products: [],
  variants: [],
  prices: [],
  modifierGroups: [],
  modifierOptions: [],
  productModifierGroups: [],
  taxConfig: [],
};

describe("SnapshotContentSchema", () => {
  it("accepts a well-formed snapshot with a staff member who has no PIN set", () => {
    const content = {
      restaurantId: "11111111-1111-1111-8111-111111111111",
      restaurantName: "Mezbaan Grill",
      branches: [{ id: "11111111-1111-1111-8111-111111111112", name: "Main", timezone: "Asia/Karachi", status: "active" }],
      staff: [
        {
          id: "11111111-1111-1111-8111-111111111113",
          displayName: "Owner",
          email: "o@example.test",
          roleKey: "owner",
          branchId: null,
          status: "active",
          pinHash: null,
          canApproveDiscount: true,
          canApproveVoid: true,
          canApproveRefund: true,
        },
      ],
      menu: emptyMenu,
      discountSettings: emptyDiscountSettings,
      voidSettings: emptyVoidSettings,
      refundSettings: emptyRefundSettings,
    };
    expect(SnapshotContentSchema.parse(content)).toEqual(content);
  });

  it("accepts discount settings with reason codes and a configured limit", () => {
    const content = {
      restaurantId: "11111111-1111-1111-8111-111111111111",
      restaurantName: "Mezbaan Grill",
      branches: [],
      staff: [],
      menu: emptyMenu,
      discountSettings: { reasonCodes: [{ code: "loyalty", label: "Loyalty" }], maxUnapprovedPercentBasisPoints: 1000, maxUnapprovedAmountMinor: "50000" },
      voidSettings: emptyVoidSettings,
      refundSettings: emptyRefundSettings,
    };
    expect(SnapshotContentSchema.parse(content)).toEqual(content);
  });

  it("accepts a menu with a resolved price for a product and rejects one with both productId and variantId set", () => {
    const menu = {
      branchId: "11111111-1111-1111-8111-111111111112",
      categories: [{ id: "11111111-1111-1111-8111-111111111114", name: "Burgers", sortOrder: 0 }],
      products: [
        {
          id: "11111111-1111-1111-8111-111111111115",
          categoryId: "11111111-1111-1111-8111-111111111114",
          name: "Cheeseburger",
          sku: null,
          barcode: null,
          imageUrl: null,
          sortOrder: 0,
        },
      ],
      variants: [],
      prices: [
        {
          productId: "11111111-1111-1111-8111-111111111115",
          orderType: "dine_in",
          unitPriceMinor: "1500",
          currency: "PKR",
          priceListId: "11111111-1111-1111-8111-111111111116",
          priceListVersion: 1,
        },
      ],
      modifierGroups: [],
      modifierOptions: [],
      productModifierGroups: [],
      taxConfig: [],
    };
    expect(SnapshotContentSchema.parse({ restaurantId: "11111111-1111-1111-8111-111111111111", restaurantName: "Mezbaan Grill", branches: [], staff: [], menu, discountSettings: emptyDiscountSettings, voidSettings: emptyVoidSettings, refundSettings: emptyRefundSettings }).menu).toEqual(menu);

    const badPrice = { ...menu.prices[0], variantId: "11111111-1111-1111-8111-111111111117" };
    expect(() =>
      SnapshotContentSchema.parse({ restaurantId: "11111111-1111-1111-8111-111111111111", restaurantName: "Mezbaan Grill", branches: [], staff: [], menu: { ...menu, prices: [badPrice] }, discountSettings: emptyDiscountSettings, voidSettings: emptyVoidSettings, refundSettings: emptyRefundSettings }),
    ).toThrow();
  });

  it("accepts modifier groups/options attached to a product, with a resolved price for an option (P2-12)", () => {
    const menu = {
      ...emptyMenu,
      modifierGroups: [{ id: "11111111-1111-1111-8111-111111111120", name: "Toppings", minSelections: 0, maxSelections: null, sortOrder: 0 }],
      modifierOptions: [{ id: "11111111-1111-1111-8111-111111111121", modifierGroupId: "11111111-1111-1111-8111-111111111120", name: "Extra Cheese", sortOrder: 0 }],
      productModifierGroups: [{ productId: "11111111-1111-1111-8111-111111111115", modifierGroupId: "11111111-1111-1111-8111-111111111120", sortOrder: 0 }],
      prices: [
        {
          modifierOptionId: "11111111-1111-1111-8111-111111111121",
          orderType: "dine_in",
          unitPriceMinor: "150",
          currency: "PKR",
          priceListId: "11111111-1111-1111-8111-111111111116",
          priceListVersion: 1,
        },
      ],
    };
    expect(SnapshotContentSchema.parse({ restaurantId: "11111111-1111-1111-8111-111111111111", restaurantName: "Mezbaan Grill", branches: [], staff: [], menu, discountSettings: emptyDiscountSettings, voidSettings: emptyVoidSettings, refundSettings: emptyRefundSettings }).menu).toEqual(menu);

    const badPrice = { ...menu.prices[0], productId: "11111111-1111-1111-8111-111111111115" };
    expect(() =>
      SnapshotContentSchema.parse({ restaurantId: "11111111-1111-1111-8111-111111111111", restaurantName: "Mezbaan Grill", branches: [], staff: [], menu: { ...menu, prices: [badPrice] }, discountSettings: emptyDiscountSettings, voidSettings: emptyVoidSettings, refundSettings: emptyRefundSettings }),
    ).toThrow();
  });
});

describe("SyncSnapshotResponseSchema", () => {
  it("accepts a versioned, signed response envelope", () => {
    const response = { version: "2026-01-01T00:00:00.000Z", contentJson: "{}", signature: "base64signature" };
    expect(SyncSnapshotResponseSchema.parse(response)).toEqual(response);
  });
});
