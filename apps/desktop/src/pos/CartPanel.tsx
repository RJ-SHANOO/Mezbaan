import { useVirtualizer } from "@tanstack/react-virtual";
import { useRef, useState, type ReactElement } from "react";
import { fromMajorUnits } from "@mezbaan/domain";
import type { DiscountSettings, OfflineInvoice } from "../shared/offline-sale-client.js";
import type { VoidSettings } from "../shared/void-refund-client.js";
import { cartTotal, lineTotal, type CartLine } from "./cart.js";
import { formatMoney, formatPrice } from "./format-price.js";

/** P2-45: the checkout button's own state — owned by the caller (PosScreen),
 * since completing a sale needs cartLines plus a stable idempotency key
 * across retries, neither of which belongs to this presentational panel. */
export type CheckoutStatus = { kind: "idle" } | { kind: "checkingOut" } | { kind: "success"; invoice: OfflineInvoice } | { kind: "error"; message: string };

/** P1-13: a bill-level discount the cashier has chosen but not yet
 * submitted — exactly one of `percentBasisPoints`/`amountMinor`, same
 * shape `completeOfflineSale`'s own `discount` argument expects. */
export interface AppliedDiscount {
  percentBasisPoints?: number;
  amountMinor?: string;
  reasonCode: string;
}

interface CartPanelProps {
  lines: CartLine[];
  /** P1-13: replaces the old bare "Remove" — every removal is now a void,
   * recorded with a reason code (rule 6), with a manager's approval
   * required only once the line has already been fired (see
   * PosScreen's own handling). `null` while void reason codes haven't
   * synced yet, same "disable until settings are known" convention as
   * `discountSettings`. */
  voidSettings: VoidSettings | null;
  onVoidLine: (lineId: string, reasonCode: string) => void;
  onCheckout: () => void;
  checkoutStatus: CheckoutStatus;
  /** P3-05: offline fire-to-kitchen, relayed over the branch hub — see
   * PosScreen's handleFireToKitchen and offline-kitchen-ticket.ts. */
  firedLineIds: Set<string>;
  onFireToKitchen: () => void;
  rush: boolean;
  onRushChange: (rush: boolean) => void;
  hubConnected: boolean;
  /** P1-13: `null` while still loading (or if sync has never run) — the
   * discount button stays disabled until reason codes are available,
   * since a discount can't be applied without picking one. */
  discountSettings: DiscountSettings | null;
  discount: AppliedDiscount | null;
  onApplyDiscount: (discount: AppliedDiscount | null) => void;
}

/** Below this, every line renders directly (P2-12's original, unchanged) —
 * a typical order has at most a handful of lines, well under the overhead
 * virtualization would add. Above it (a large banquet/group order), only
 * the visible lines are mounted (P2-41). */
const VIRTUALIZE_THRESHOLD = 40;
const ESTIMATED_LINE_HEIGHT_PX = 72;

/** P1-13: replaces the old bare "Remove" button — a line can't be voided
 * without picking a reason code first (rule 6), same small-inline-toggle
 * shape as DiscountControl rather than a full modal (the manager-PIN step,
 * when one's needed, is the caller's own ManagerPinModal, opened once this
 * calls back with a reason code). */
function VoidLineControl({ voidSettings, onVoid, lineName }: { voidSettings: VoidSettings | null; onVoid: (reasonCode: string) => void; lineName: string }): ReactElement | null {
  const [open, setOpen] = useState(false);
  const [reasonCode, setReasonCode] = useState("");

  if (!voidSettings) return null;

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={`Void ${lineName}`}
        disabled={voidSettings.reasonCodes.length === 0}
        className="text-xs text-red-500 hover:underline disabled:opacity-50"
      >
        Void
      </button>
    );
  }

  return (
    <div className="flex items-center gap-1">
      <select value={reasonCode} onChange={(event) => setReasonCode(event.target.value)} className="rounded border border-slate-300 px-1 py-0.5 text-xs" autoFocus>
        <option value="">Reason…</option>
        {voidSettings.reasonCodes.map((code) => (
          <option key={code.code} value={code.code}>
            {code.label}
          </option>
        ))}
      </select>
      <button
        type="button"
        disabled={!reasonCode}
        onClick={() => {
          onVoid(reasonCode);
          setOpen(false);
          setReasonCode("");
        }}
        className="text-xs font-semibold text-red-500 hover:underline disabled:opacity-50"
      >
        Confirm
      </button>
      <button type="button" onClick={() => setOpen(false)} className="text-xs text-slate-400 hover:underline">
        Cancel
      </button>
    </div>
  );
}

function CartLineContent({ line, voidSettings, onVoidLine, fired }: { line: CartLine; voidSettings: VoidSettings | null; onVoidLine: (reasonCode: string) => void; fired: boolean }): ReactElement {
  return (
    <>
      <div className="flex items-start justify-between gap-2">
        <span className="text-sm font-medium text-slate-700">
          {line.quantity}× {line.name}
          {fired && <span className="ml-2 rounded bg-emerald-100 px-1.5 py-0.5 text-xs font-semibold text-emerald-700">Fired</span>}
        </span>
        <VoidLineControl voidSettings={voidSettings} onVoid={onVoidLine} lineName={line.name} />
      </div>
      {line.modifiers.map((modifier) => (
        <span key={modifier.modifierOptionId} className="pl-3 text-xs text-slate-500">
          + {modifier.name} ({formatPrice(modifier.unitPriceMinor, modifier.currency)})
        </span>
      ))}
      <span className="text-xs text-slate-500">{formatMoney(lineTotal(line))}</span>
    </>
  );
}

function CartLineRow({ line, voidSettings, onVoidLine, fired }: { line: CartLine; voidSettings: VoidSettings | null; onVoidLine: (reasonCode: string) => void; fired: boolean }): ReactElement {
  return (
    <li role="listitem" className="flex flex-col gap-1 border-b border-slate-100 pb-2">
      <CartLineContent line={line} voidSettings={voidSettings} onVoidLine={onVoidLine} fired={fired} />
    </li>
  );
}

/** P1-13: the discount entry form — a small, self-contained toggle rather
 * than a modal, since (unlike manager-PIN approval) nothing about picking
 * a reason code or a percentage needs its own overlay. Commits nothing
 * until "Apply" — `onApplyDiscount(null)` on "Remove" is a plain, always-
 * allowed local-state clear (no server/Rust call), mirroring
 * DiscountsService's own removeBillDiscount being a separate, simpler
 * action from applying one. */
function DiscountControl({
  discountSettings,
  discount,
  onApplyDiscount,
  currency,
}: {
  discountSettings: DiscountSettings | null;
  discount: AppliedDiscount | null;
  onApplyDiscount: (discount: AppliedDiscount | null) => void;
  currency: string;
}): ReactElement | null {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<"percent" | "fixed">("percent");
  const [value, setValue] = useState("");
  const [reasonCode, setReasonCode] = useState("");

  if (!discountSettings) return null;

  if (discount) {
    const label = discount.percentBasisPoints !== undefined ? `${(discount.percentBasisPoints / 100).toFixed(2)}%` : formatPrice(discount.amountMinor ?? null, currency);
    return (
      <div className="flex items-center justify-between text-xs text-slate-600">
        <span>Discount: {label}</span>
        <button type="button" onClick={() => onApplyDiscount(null)} className="text-red-500 hover:underline">
          Remove
        </button>
      </div>
    );
  }

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="text-left text-xs text-brand-purple hover:underline" disabled={discountSettings.reasonCodes.length === 0}>
        {discountSettings.reasonCodes.length === 0 ? "No discount reason codes configured" : "+ Add discount"}
      </button>
    );
  }

  function handleApply(): void {
    if (!reasonCode || value.trim().length === 0) return;
    if (kind === "percent") {
      const percent = Number(value);
      if (!Number.isFinite(percent) || percent <= 0 || percent > 100) return;
      onApplyDiscount({ percentBasisPoints: Math.round(percent * 100), reasonCode });
    } else {
      let amountMinor: string;
      try {
        amountMinor = fromMajorUnits(value, currency).amountMinor.toString();
      } catch {
        return;
      }
      if (BigInt(amountMinor) <= 0n) return;
      onApplyDiscount({ amountMinor, reasonCode });
    }
    setOpen(false);
    setValue("");
  }

  return (
    <div className="flex flex-col gap-2 rounded-lg border border-slate-200 p-2">
      <div className="flex gap-2 text-xs">
        <label className="flex items-center gap-1">
          <input type="radio" checked={kind === "percent"} onChange={() => setKind("percent")} /> %
        </label>
        <label className="flex items-center gap-1">
          <input type="radio" checked={kind === "fixed"} onChange={() => setKind("fixed")} /> Amount
        </label>
      </div>
      <input
        value={value}
        onChange={(event) => setValue(event.target.value)}
        placeholder={kind === "percent" ? "e.g. 10" : "e.g. 5.00"}
        inputMode="decimal"
        className="rounded border border-slate-300 px-2 py-1 text-sm"
      />
      <select value={reasonCode} onChange={(event) => setReasonCode(event.target.value)} className="rounded border border-slate-300 px-2 py-1 text-sm">
        <option value="">Select a reason…</option>
        {discountSettings.reasonCodes.map((code) => (
          <option key={code.code} value={code.code}>
            {code.label}
          </option>
        ))}
      </select>
      <div className="flex gap-2">
        <button type="button" onClick={handleApply} className="flex-1 rounded bg-brand-purple px-2 py-1 text-xs font-semibold text-white">
          Apply
        </button>
        <button type="button" onClick={() => setOpen(false)} className="text-xs text-slate-500 hover:underline">
          Cancel
        </button>
      </div>
    </div>
  );
}

/** P2-12: the running cart — line items with their modifiers and a total,
 * computed through packages/domain (rule 5), never by hand.
 *
 * P2-41: past `VIRTUALIZE_THRESHOLD` lines, only the visible ones are
 * mounted via `@tanstack/react-virtual`, measuring each line's real
 * rendered height (`measureElement`) rather than assuming a fixed one —
 * a line's height varies with how many modifiers it carries. */
export function CartPanel({
  lines,
  voidSettings,
  onVoidLine,
  onCheckout,
  checkoutStatus,
  firedLineIds,
  onFireToKitchen,
  rush,
  onRushChange,
  hubConnected,
  discountSettings,
  discount,
  onApplyDiscount,
}: CartPanelProps): ReactElement {
  const total = cartTotal(lines);
  const hasUnfiredLines = lines.some((line) => !firedLineIds.has(line.lineId));
  const scrollRef = useRef<HTMLUListElement>(null);
  const rowVirtualizer = useVirtualizer({
    count: lines.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ESTIMATED_LINE_HEIGHT_PX,
    overscan: 6,
  });

  if (lines.length === 0) {
    return (
      <aside className="flex w-72 flex-col gap-2 rounded-lg bg-white p-3" aria-label="Cart">
        <p className="text-sm text-slate-400">Cart is empty.</p>
        <CheckoutStatusNote status={checkoutStatus} />
      </aside>
    );
  }

  const virtualize = lines.length >= VIRTUALIZE_THRESHOLD;

  return (
    <aside className="flex w-72 flex-col gap-2 rounded-lg bg-white p-3" aria-label="Cart">
      {virtualize ? (
        <ul ref={scrollRef} className="flex max-h-[70vh] flex-col gap-2 overflow-y-auto" role="list" style={{ position: "relative", height: rowVirtualizer.getTotalSize() }}>
          {rowVirtualizer.getVirtualItems().map((virtualRow) => {
            const line = lines[virtualRow.index]!;
            return (
              <li
                key={line.lineId}
                role="listitem"
                ref={rowVirtualizer.measureElement}
                data-index={virtualRow.index}
                className="flex flex-col gap-1 border-b border-slate-100 pb-2"
                style={{ position: "absolute", top: 0, left: 0, width: "100%", transform: `translateY(${virtualRow.start}px)` }}
              >
                <CartLineContent line={line} voidSettings={voidSettings} onVoidLine={(reasonCode) => onVoidLine(line.lineId, reasonCode)} fired={firedLineIds.has(line.lineId)} />
              </li>
            );
          })}
        </ul>
      ) : (
        <ul className="flex flex-col gap-2" role="list">
          {lines.map((line) => (
            <CartLineRow key={line.lineId} line={line} voidSettings={voidSettings} onVoidLine={(reasonCode) => onVoidLine(line.lineId, reasonCode)} fired={firedLineIds.has(line.lineId)} />
          ))}
        </ul>
      )}
      <div className="flex items-center justify-between border-t border-slate-200 pt-2 text-sm font-semibold text-slate-800">
        <span>Total</span>
        <span>{total ? formatMoney(total) : "—"}</span>
      </div>
      {total && <DiscountControl discountSettings={discountSettings} discount={discount} onApplyDiscount={onApplyDiscount} currency={total.currency} />}
      <label className="flex items-center gap-2 text-xs text-slate-600">
        <input type="checkbox" checked={rush} onChange={(event) => onRushChange(event.target.checked)} />
        Mark as rush
      </label>
      <button
        type="button"
        onClick={onFireToKitchen}
        disabled={!hasUnfiredLines}
        aria-label="Fire to kitchen"
        className="rounded-lg border border-brand-purple px-3 py-2 text-sm font-semibold text-brand-purple disabled:opacity-50"
      >
        Fire to kitchen
      </button>
      {!hubConnected && (
        <p className="text-xs text-amber-600" role="status">
          Hub not connected — fired tickets won&apos;t reach the kitchen display right now.
        </p>
      )}
      <button
        type="button"
        onClick={onCheckout}
        disabled={checkoutStatus.kind === "checkingOut"}
        aria-label="Checkout"
        className="rounded-lg bg-brand-purple px-3 py-2 text-sm font-semibold text-white disabled:opacity-50"
      >
        {checkoutStatus.kind === "checkingOut" ? "Completing sale…" : "Checkout"}
      </button>
      <CheckoutStatusNote status={checkoutStatus} />
    </aside>
  );
}

/** P2-45: the checkout button's own result — a successful sale clears the
 * cart (see PosScreen), so this is what still shows once `lines` is empty
 * again: the document number the cashier hands the customer. */
function CheckoutStatusNote({ status }: { status: CheckoutStatus }): ReactElement | null {
  if (status.kind === "success") {
    return (
      <p className="rounded-lg bg-green-50 p-2 text-xs text-green-700" role="status">
        Sale completed — {status.invoice.documentNumber}. Total: {formatPrice(status.invoice.totalMinor, status.invoice.currency)}
      </p>
    );
  }
  if (status.kind === "error") {
    return (
      <p className="text-xs text-red-600" role="alert">
        {status.message}
      </p>
    );
  }
  return null;
}
