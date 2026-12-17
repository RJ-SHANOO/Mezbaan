import type { MenuCategory, MenuProduct, ModifierGroup, TaxConfig } from "../shared/menu-client.js";

export const DEMO_CATEGORIES: MenuCategory[] = [
  { id: "cat-starters", name: "Starters", sortOrder: 1 },
  { id: "cat-mains", name: "Main Course", sortOrder: 2 },
  { id: "cat-beverages", name: "Beverages", sortOrder: 3 },
];

export const DEMO_PRODUCTS: MenuProduct[] = [
  {
    id: "prod-fries",
    categoryId: "cat-starters",
    name: "Fries",
    sku: "STR-001",
    barcode: "8964000111111",
    imageUrl: null,
    sortOrder: 1,
    unitPriceMinor: "35000",
    currency: "PKR",
    priceListId: "demo-price-list",
    priceListVersion: 1,
  },
  {
    id: "prod-wings",
    categoryId: "cat-starters",
    name: "Chicken Wings",
    sku: "STR-002",
    barcode: "8964000111112",
    imageUrl: null,
    sortOrder: 2,
    unitPriceMinor: "45000",
    currency: "PKR",
    priceListId: "demo-price-list",
    priceListVersion: 1,
  },
  {
    id: "prod-chicken-burger",
    categoryId: "cat-mains",
    name: "Chicken Burger",
    sku: "MAIN-001",
    barcode: "8964000111113",
    imageUrl: null,
    sortOrder: 1,
    unitPriceMinor: "65000",
    currency: "PKR",
    priceListId: "demo-price-list",
    priceListVersion: 1,
  },
  {
    id: "prod-zinger-burger",
    categoryId: "cat-mains",
    name: "Zinger Burger",
    sku: "MAIN-002",
    barcode: "8964000111114",
    imageUrl: null,
    sortOrder: 2,
    unitPriceMinor: "75000",
    currency: "PKR",
    priceListId: "demo-price-list",
    priceListVersion: 1,
  },
  {
    id: "prod-cola",
    categoryId: "cat-beverages",
    name: "Cola (500ml)",
    sku: "BEV-001",
    barcode: "8964000111115",
    imageUrl: null,
    sortOrder: 1,
    unitPriceMinor: "15000",
    currency: "PKR",
    priceListId: "demo-price-list",
    priceListVersion: 1,
  },
  {
    id: "prod-water",
    categoryId: "cat-beverages",
    name: "Mineral Water",
    sku: "BEV-002",
    barcode: "8964000111116",
    imageUrl: null,
    sortOrder: 2,
    unitPriceMinor: "10000",
    currency: "PKR",
    priceListId: "demo-price-list",
    priceListVersion: 1,
  },
];

/** Only the two burgers have modifiers, so the demo shows both the
 * "tap and add straight to the cart" path (fries, drinks) and the "tap and
 * choose first" path (ModifierPicker) a real menu actually has. */
export const DEMO_MODIFIER_GROUPS: Record<string, ModifierGroup[]> = {
  "prod-chicken-burger": [
    {
      id: "mg-size",
      name: "Size",
      minSelections: 1,
      maxSelections: 1,
      sortOrder: 1,
      options: [
        { id: "mo-regular", name: "Regular", sortOrder: 1, unitPriceMinor: "0", currency: "PKR", priceListId: "demo-price-list", priceListVersion: 1 },
        { id: "mo-large", name: "Large", sortOrder: 2, unitPriceMinor: "15000", currency: "PKR", priceListId: "demo-price-list", priceListVersion: 1 },
      ],
    },
    {
      id: "mg-addons",
      name: "Add-ons",
      minSelections: 0,
      maxSelections: 3,
      sortOrder: 2,
      options: [
        { id: "mo-cheese", name: "Extra Cheese", sortOrder: 1, unitPriceMinor: "5000", currency: "PKR", priceListId: "demo-price-list", priceListVersion: 1 },
        { id: "mo-patty", name: "Extra Patty", sortOrder: 2, unitPriceMinor: "20000", currency: "PKR", priceListId: "demo-price-list", priceListVersion: 1 },
        { id: "mo-side-fries", name: "Side Fries", sortOrder: 3, unitPriceMinor: "10000", currency: "PKR", priceListId: "demo-price-list", priceListVersion: 1 },
      ],
    },
  ],
  "prod-zinger-burger": [
    {
      id: "mg-size-2",
      name: "Size",
      minSelections: 1,
      maxSelections: 1,
      sortOrder: 1,
      options: [
        { id: "mo-regular-2", name: "Regular", sortOrder: 1, unitPriceMinor: "0", currency: "PKR", priceListId: "demo-price-list", priceListVersion: 1 },
        { id: "mo-large-2", name: "Large", sortOrder: 2, unitPriceMinor: "15000", currency: "PKR", priceListId: "demo-price-list", priceListVersion: 1 },
      ],
    },
  ],
};

/** Punjab Revenue Authority's own rate on restaurant services (CLAUDE.md
 * P4-10's launch-market research) — exclusive pricing, a 10% service
 * charge added on top and not itself taxed. */
export const DEMO_TAX_CONFIG: TaxConfig = {
  orderType: "takeaway",
  pricingMode: "exclusive",
  taxRateBasisPoints: 1600,
  appliedTaxRules: [{ name: "Punjab Sales Tax (PRA)", rateBasisPoints: 1600 }],
  serviceChargeRateBasisPoints: 1000,
  serviceChargeIsTaxable: false,
};

export const DEMO_STAFF = [
  { userId: "staff-ali", displayName: "Ali Raza (Cashier)", roleKey: "cashier" },
  { userId: "staff-sara", displayName: "Sara Khan (Manager)", roleKey: "branch_manager" },
];

export const DEMO_RESTAURANT_NAME = "Mezbaan Grill";
