import { invoke } from "@tauri-apps/api/core";
import type { CartLine } from "../pos/cart.js";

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

/** P2-45: the persisted result of a completed offline sale — every amount
 * is a decimal minor-units string, never a JS number. */
export interface OfflineInvoice {
  id: string;
  documentNumber: string;
  orderType: string;
  currency: string;
  subtotalMinor: string;
  serviceChargeMinor: string;
  taxBaseMinor: string;
  taxMinor: string;
  /** P1-13: the amount a bill discount subtracted, `null` when none was applied. */
  billDiscountAppliedMinor: string | null;
  totalMinor: string;
}

/** P1-13: exactly one of `percentBasisPoints`/`amountMinor` — mirrors
 * offline_sales.rs's own `DiscountInput`. `managerUserId`/`managerPin` are
 * only filled in on a retry, after a first attempt comes back
 * `discountApprovalRequired`. */
export interface DiscountInput {
  percentBasisPoints?: number;
  amountMinor?: string;
  reasonCode: string;
  managerUserId?: string;
  managerPin?: string;
}

/** Mirrors offline_sales.rs's `CompleteSaleOutcome` (adjacently tagged:
 * `{ outcome, data? }`) — a discount needing approval is a normal
 * checkout outcome, not a thrown error, so the caller can show a PIN
 * prompt and retry with the same request plus `managerUserId`/`managerPin`
 * filled in, exactly like the online discount endpoints' own retry shape. */
export type CompleteSaleResult =
  | { outcome: "completed"; data: OfflineInvoice }
  | { outcome: "discountApprovalRequired" }
  | { outcome: "discountApprovalDenied" }
  | { outcome: "discountApprovalLocked" };

export interface DiscountReasonCode {
  code: string;
  label: string;
}

export interface DiscountLimits {
  maxUnapprovedPercentBasisPoints: number | null;
  maxUnapprovedAmountMinor: string | null;
}

export interface DiscountSettings {
  reasonCodes: DiscountReasonCode[];
  limits: DiscountLimits;
}

/** P1-13: the discount button's own data — read once (e.g. when the
 * discount modal opens), not on every keystroke. The authoritative
 * needs-approval decision still happens inside `completeOfflineSale`
 * itself; this is only for deciding when to show a PIN prompt proactively. */
export function getDiscountSettings(): Promise<DiscountSettings> {
  return invoke<DiscountSettings>("get_discount_settings");
}

/** Mirrors discount_cache.rs's own `needs_approval` exactly, for the UI's
 * proactive PIN-prompt decision — the real enforcement is server-side
 * (Rust), this is UX only. */
export function discountNeedsApproval(limits: DiscountLimits, percentBasisPoints: number | undefined, discountAppliedMinor: bigint): boolean {
  if (percentBasisPoints !== undefined) {
    return limits.maxUnapprovedPercentBasisPoints === null || percentBasisPoints > limits.maxUnapprovedPercentBasisPoints;
  }
  if (limits.maxUnapprovedAmountMinor === null) return true;
  return discountAppliedMinor > BigInt(limits.maxUnapprovedAmountMinor);
}

function toWireLine(line: CartLine): CartLineWire {
  return {
    productId: line.productId,
    name: line.name,
    quantity: line.quantity,
    unitPriceMinor: line.unitPriceMinor,
    currency: line.currency,
    priceListId: line.priceListId,
    priceListVersion: line.priceListVersion,
    modifiers: line.modifiers.map((m) => ({
      modifierOptionId: m.modifierOptionId,
      name: m.name,
      unitPriceMinor: m.unitPriceMinor,
      currency: m.currency,
      priceListId: m.priceListId,
      priceListVersion: m.priceListVersion,
    })),
  };
}

/** P2-45: completes a sale entirely from local data (no network call) —
 * prices `lines` via the terminal's own cached tax config, mints a P1-28
 * document number, and persists the invoice locally. `idempotencyKey`
 * should be generated once per checkout attempt and reused across retries
 * (e.g. a double-click or a transient Tauri IPC error) — retrying the same
 * key returns the original invoice rather than creating a duplicate sale.
 *
 * P1-13: `discount` is optional and, when a discount exceeds this
 * restaurant's own-authority limit, the result's `outcome` is one of the
 * `discountApproval*` variants rather than `completed` — not a thrown
 * error. The caller's job on `discountApprovalRequired` is to show a PIN
 * prompt and call this again with the same arguments plus
 * `discount.managerUserId`/`discount.managerPin` filled in. */
export function completeOfflineSale(orderType: string, currency: string, lines: CartLine[], idempotencyKey: string, discount?: DiscountInput): Promise<CompleteSaleResult> {
  return invoke<CompleteSaleResult>("complete_offline_sale", { orderType, currency, lines: lines.map(toWireLine), idempotencyKey, discount });
}
