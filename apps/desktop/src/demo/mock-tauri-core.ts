import { add, applyFixedDiscount, applyPercentageDiscount, computeCharges, money, multiply, sum, toMajorUnits, type Money } from "@mezbaan/domain";
import { DEMO_CATEGORIES, DEMO_MODIFIER_GROUPS, DEMO_PRODUCTS, DEMO_RESTAURANT_NAME, DEMO_STAFF, DEMO_TAX_CONFIG } from "./fixtures.js";

/**
 * Demo-only stand-in for `@tauri-apps/api/core`'s `invoke` — aliased in by
 * vite.config.demo.ts so the real POS screens (PosScreen/CartPanel/
 * ModifierPicker, all genuinely unmodified) can run in a plain browser tab
 * for a walkthrough, with no Rust/Tauri runtime and no real device paired.
 * Every command below answers with fixture data; nothing here is shipped —
 * the real app keeps using the real `@tauri-apps/api/core` untouched.
 */

// @tauri-apps/plugin-updater's own bundle imports these two alongside
// `invoke` (UpdateChecker.tsx's `check()` call) — aliasing the whole module
// means esbuild needs *some* export under these names to pre-bundle at all,
// even though the real check() call itself fails harmlessly at runtime here
// (no Tauri bridge in a plain browser) and never actually touches either.
export class Channel<T = unknown> {
  onmessage: (response: T) => void = () => {};
}
export class Resource {
  close(): Promise<void> {
    return Promise.resolve();
  }
}

interface CartLineModifierWire {
  modifierOptionId: string;
  name: string;
  unitPriceMinor: string;
  currency: string;
  priceListId: string | null;
  priceListVersion: number | null;
}

interface CartLineWire {
  productId: string;
  name: string;
  quantity: number;
  unitPriceMinor: string;
  currency: string;
  priceListId: string | null;
  priceListVersion: number | null;
  modifiers: CartLineModifierWire[];
}

let documentSequence = 1;

function lineTotal(line: CartLineWire): Money {
  const unit = money(BigInt(line.unitPriceMinor), line.currency);
  // Not `sum()` — a line's modifiers are often empty, and sum() rejects an
  // empty array (there's no currency-less "zero" it could return instead).
  const modifiersTotal = line.modifiers.reduce((acc, m) => add(acc, money(BigInt(m.unitPriceMinor), m.currency)), money(0n, line.currency));
  return multiply(add(unit, modifiersTotal), line.quantity);
}

/** Mirrors DiscountLimitsSettings (P1-13) — kept here, not just inside
 * get_discount_settings, since complete_offline_sale's own approval check
 * below has to enforce the exact same numbers the UI was shown. */
const DEMO_DISCOUNT_LIMITS = { maxUnapprovedPercentBasisPoints: 1000, maxUnapprovedAmountMinor: null as string | null };

interface DiscountWire {
  percentBasisPoints?: number;
  amountMinor?: string;
  reasonCode: string;
  managerUserId?: string;
  managerPin?: string;
}

/** Same decision discountNeedsApproval (offline-sale-client.ts) makes for
 * the UI's own proactive PIN prompt — re-checked here because this is the
 * one place a real terminal's Rust side would actually enforce it. */
function discountNeedsApproval(discount: DiscountWire): boolean {
  if (discount.percentBasisPoints !== undefined) {
    return DEMO_DISCOUNT_LIMITS.maxUnapprovedPercentBasisPoints === null || discount.percentBasisPoints > DEMO_DISCOUNT_LIMITS.maxUnapprovedPercentBasisPoints;
  }
  if (DEMO_DISCOUNT_LIMITS.maxUnapprovedAmountMinor === null) return true;
  return BigInt(discount.amountMinor ?? "0") > BigInt(DEMO_DISCOUNT_LIMITS.maxUnapprovedAmountMinor);
}

function handleCompleteOfflineSale(args: Record<string, unknown>): unknown {
  const lines = args["lines"] as CartLineWire[];
  const currency = args["currency"] as string;
  const orderType = args["orderType"] as string;
  const discount = args["discount"] as DiscountWire | undefined;

  // A manager hasn't approved this yet — hand it back to the cashier's own
  // PIN-prompt retry, same "not an error, a normal checkout outcome" shape
  // the real complete_offline_sale command uses.
  if (discount && discountNeedsApproval(discount) && !(discount.managerUserId && discount.managerPin)) {
    return { outcome: "discountApprovalRequired" };
  }

  const subtotal = sum(lines.map(lineTotal));
  let billAfterDiscount = subtotal;
  let billDiscountAppliedMinor: string | null = null;
  if (discount) {
    const result =
      discount.percentBasisPoints !== undefined
        ? applyPercentageDiscount(subtotal, discount.percentBasisPoints)
        : applyFixedDiscount(subtotal, money(BigInt(discount.amountMinor ?? "0"), currency));
    billAfterDiscount = result.afterDiscount;
    billDiscountAppliedMinor = result.discount.amountMinor.toString();
  }

  const charges = computeCharges(billAfterDiscount, {
    pricingMode: DEMO_TAX_CONFIG.pricingMode,
    taxRateBasisPoints: DEMO_TAX_CONFIG.taxRateBasisPoints,
    serviceChargeRateBasisPoints: DEMO_TAX_CONFIG.serviceChargeRateBasisPoints,
    serviceChargeIsTaxable: DEMO_TAX_CONFIG.serviceChargeIsTaxable,
  });

  const documentNumber = `B1-T1-${String(documentSequence++).padStart(6, "0")}`;
  console.log(
    `[demo] Receipt ${documentNumber} (${orderType}): subtotal ${toMajorUnits(charges.subtotal)}, service charge ${toMajorUnits(charges.serviceCharge)}, tax ${toMajorUnits(charges.tax)}, total ${toMajorUnits(charges.total)} ${currency}` +
      (discount ? ` (manager-approved discount: ${discount.reasonCode})` : ""),
  );

  return {
    outcome: "completed",
    data: {
      id: crypto.randomUUID(),
      documentNumber,
      orderType,
      currency,
      subtotalMinor: charges.subtotal.amountMinor.toString(),
      serviceChargeMinor: charges.serviceCharge.amountMinor.toString(),
      taxBaseMinor: charges.taxBase.amountMinor.toString(),
      taxMinor: charges.tax.amountMinor.toString(),
      billDiscountAppliedMinor,
      totalMinor: charges.total.amountMinor.toString(),
    },
  };
}

const NOW = new Date().toISOString();

const HANDLERS: Record<string, (args: Record<string, unknown>) => unknown> = {
  get_device_token: () => "demo-device-token",
  get_device_identity: () => null,
  get_restaurant_name: () => DEMO_RESTAURANT_NAME,
  list_offline_staff: () => DEMO_STAFF,
  verify_offline_pin: () => "approved",
  get_menu_categories: () => DEMO_CATEGORIES,
  get_menu_products: (args) => {
    const categoryId = args["categoryId"] as string | null;
    const search = (args["search"] as string | null)?.toLowerCase() ?? null;
    return DEMO_PRODUCTS.filter((p) => (categoryId ? p.categoryId === categoryId : true)).filter((p) => (search ? p.name.toLowerCase().includes(search) : true));
  },
  find_menu_product_by_barcode: (args) => DEMO_PRODUCTS.find((p) => p.barcode === args["barcode"]) ?? null,
  get_modifier_groups_for_product: (args) => DEMO_MODIFIER_GROUPS[args["productId"] as string] ?? [],
  sync_menu: () => NOW,
  get_menu_sync_version: () => NOW,
  get_tax_config: () => DEMO_TAX_CONFIG,
  get_discount_settings: () => ({ reasonCodes: [{ code: "promo", label: "Promotion" }], limits: DEMO_DISCOUNT_LIMITS }),
  complete_offline_sale: (args) => handleCompleteOfflineSale(args),
  // P1-13: void/refund demo stand-ins — always resolve cleanly (no PIN
  // enforcement in the demo walkthrough) rather than left unhandled, which
  // would resolve to `undefined` and crash the real outcome-matching code
  // that expects a real `{ outcome, data? }` shape back.
  get_void_settings: () => ({ reasonCodes: [{ code: "changed_mind", label: "Customer changed mind" }] }),
  void_cart_line: () => ({ outcome: "resolved", data: { approvedByUserId: null } }),
  get_refund_settings: () => ({ reasonCodes: [{ code: "item_quality", label: "Item quality issue" }] }),
  // No demo sale is ever persisted anywhere this could read back from, so
  // there's nothing to list — the Order History screen shows its own
  // "no sales recorded" empty state, same as a real idle terminal.
  list_offline_invoices: () => [],
  issue_offline_refund: () => ({ outcome: "invoiceNotFound" }),
  get_sync_status: () => ({ pendingCount: 0, lastSuccessfulSyncAt: NOW, online: true }),
  confirm_boot_successful: () => undefined,
  mark_clean_shutdown: () => undefined,
  rollback_status: () => ({ attempt: 0, shouldRollBack: false, rollbackTargetVersion: null }),
  discover_hubs: () => [],
  get_print_queue_status: () => ({ pendingCount: 0, deadLetterCount: 0 }),
  list_usb_printer_candidates: () => [],
  load_printer_config: () => null,
};

export async function invoke<T>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
  const handler = HANDLERS[cmd];
  if (!handler) {
    console.warn(`[demo] unhandled Tauri command "${cmd}" — returning undefined`, args);
    return undefined as T;
  }
  return handler(args) as T;
}
