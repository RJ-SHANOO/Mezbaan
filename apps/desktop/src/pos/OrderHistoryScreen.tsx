import { useCallback, useEffect, useState, type ReactElement } from "react";
import { fromMajorUnits } from "@mezbaan/domain";
import { useAuth } from "../shared/auth-context.js";
import { ManagerPinModal } from "../shared/ManagerPinModal.js";
import {
  getRefundSettings,
  issueOfflineRefund,
  listOfflineInvoices,
  type OfflineInvoiceSummary,
  type RefundSettings,
} from "../shared/void-refund-client.js";
import { formatPrice } from "./format-price.js";

/**
 * P1-13: the order-history/refund screen — the piece refunds needed that
 * didn't exist on desktop before (see P1-13's own docs: "refund needs an
 * order-history screen, refunds target an already-settled invoice"). Lists
 * this terminal's own locally-recorded sales (last 7 days,
 * offline_refunds.rs's own `list_recent_invoices`) and lets a cashier
 * issue a manager-approved refund against one — always approved (rule: no
 * own-authority tier for a refund, same as the online endpoint), bare
 * amount-based only (no item-level stock disposition — see
 * OfflineRefundIssuedPayloadSchema's own docs for why).
 */
export function OrderHistoryScreen({ onClose }: { onClose: () => void }): ReactElement {
  const { auth } = useAuth();
  const [invoices, setInvoices] = useState<OfflineInvoiceSummary[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refundSettings, setRefundSettings] = useState<RefundSettings | null>(null);
  const [selectedInvoiceId, setSelectedInvoiceId] = useState<string | null>(null);
  const [amount, setAmount] = useState("");
  const [reasonCode, setReasonCode] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [pinOpen, setPinOpen] = useState(false);
  const [pinError, setPinError] = useState<string | null>(null);
  const [pinSubmitting, setPinSubmitting] = useState(false);

  const reload = useCallback(() => {
    listOfflineInvoices()
      .then((rows) => {
        setInvoices(rows);
        setLoadError(null);
      })
      .catch((error: unknown) => setLoadError(error instanceof Error ? error.message : "Couldn't load recent sales."));
  }, []);

  useEffect(() => {
    reload();
    getRefundSettings()
      .then(setRefundSettings)
      .catch(() => {
        // Not synced yet — the reason-code select just stays empty below.
      });
  }, [reload]);

  const selectedInvoice = invoices?.find((invoice) => invoice.id === selectedInvoiceId) ?? null;

  function selectInvoice(invoice: OfflineInvoiceSummary): void {
    setSelectedInvoiceId(invoice.id);
    setAmount("");
    setReasonCode("");
    setFormError(null);
    setSuccessMessage(null);
  }

  /** Client-side only — the authoritative check is always
   * issue_offline_refund's own (rule: never trust a client-only decision
   * for enforcement, same reasoning discountNeedsApproval's own docs give). */
  function validateAndOpenPin(): void {
    if (!selectedInvoice) return;
    if (!reasonCode) {
      setFormError("Pick a reason first.");
      return;
    }
    let amountMinor: bigint;
    try {
      amountMinor = fromMajorUnits(amount, selectedInvoice.currency).amountMinor;
    } catch {
      setFormError("Enter a valid amount.");
      return;
    }
    if (amountMinor <= 0n) {
      setFormError("Enter a valid amount.");
      return;
    }
    if (amountMinor > BigInt(selectedInvoice.refundableMinor)) {
      setFormError(`Can't refund more than ${formatPrice(selectedInvoice.refundableMinor, selectedInvoice.currency)}.`);
      return;
    }
    setFormError(null);
    setPinOpen(true);
  }

  const handlePinSubmit = useCallback(
    (managerUserId: string, pin: string) => {
      if (!selectedInvoice || !auth) return;
      const amountMinor = fromMajorUnits(amount, selectedInvoice.currency).amountMinor.toString();
      setPinSubmitting(true);
      issueOfflineRefund(auth.staff.userId, crypto.randomUUID(), {
        documentNumber: selectedInvoice.documentNumber,
        amountMinor,
        reasonCode,
        managerUserId,
        managerPin: pin,
      })
        .then((result) => {
          if (result.outcome === "resolved") {
            setPinOpen(false);
            setPinError(null);
            setSuccessMessage(`Refunded ${formatPrice(result.data.amountMinor, result.data.currency)} against ${result.data.documentNumber}.`);
            setAmount("");
            setReasonCode("");
            reload();
            return;
          }
          if (result.outcome === "approvalDenied") {
            setPinError("Invalid manager PIN.");
            return;
          }
          if (result.outcome === "approvalLocked") {
            setPinError("Manager PIN is temporarily locked after too many failed attempts.");
            return;
          }
          // invoiceNotFound / reasonCodeInvalid / amountExceedsRefundable — a
          // stale client-side view, not a PIN problem; close the PIN step
          // and surface it on the form instead.
          setPinOpen(false);
          setFormError(
            result.outcome === "reasonCodeInvalid"
              ? "That refund reason is no longer valid — please pick another."
              : result.outcome === "amountExceedsRefundable"
                ? `Can't refund more than ${formatPrice(result.data.refundableMinor, selectedInvoice.currency)}.`
                : "This sale couldn't be found — it may not have synced yet.",
          );
          reload();
        })
        .catch((error: unknown) => {
          setPinOpen(false);
          setFormError(error instanceof Error ? error.message : "Couldn't issue this refund.");
        })
        .finally(() => setPinSubmitting(false));
    },
    [selectedInvoice, auth, amount, reasonCode, reload],
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
      <div className="flex max-h-[85vh] w-full max-w-2xl flex-col rounded-xl bg-white p-6 shadow-xl">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-semibold text-slate-800">Order History &amp; Refunds</h2>
          <button type="button" onClick={onClose} className="text-sm text-slate-500 hover:underline">
            Close
          </button>
        </div>

        {loadError && (
          <p className="mb-2 text-sm text-red-600" role="alert">
            {loadError}
          </p>
        )}
        {successMessage && (
          <p className="mb-2 rounded-lg bg-green-50 p-2 text-sm text-green-700" role="status">
            {successMessage}
          </p>
        )}

        <div className="flex flex-1 gap-4 overflow-hidden">
          <ul className="flex-1 overflow-y-auto" role="list" aria-label="Recent sales">
            {invoices?.length === 0 && <p className="text-sm text-slate-400">No sales recorded on this terminal in the last 7 days.</p>}
            {invoices?.map((invoice) => (
              <li key={invoice.id}>
                <button
                  type="button"
                  onClick={() => selectInvoice(invoice)}
                  aria-label={`Select invoice ${invoice.documentNumber}`}
                  className={`flex w-full flex-col gap-0.5 border-b border-slate-100 px-2 py-2 text-left text-sm hover:bg-slate-50 ${selectedInvoiceId === invoice.id ? "bg-slate-100" : ""}`}
                >
                  <span className="font-medium text-slate-800">{invoice.documentNumber}</span>
                  <span className="text-xs text-slate-500">
                    {formatPrice(invoice.totalMinor, invoice.currency)}
                    {invoice.refundedMinor !== "0" && ` — refunded ${formatPrice(invoice.refundedMinor, invoice.currency)}`}
                  </span>
                </button>
              </li>
            ))}
          </ul>

          {selectedInvoice && (
            <div className="flex w-64 flex-col gap-2 border-l border-slate-200 pl-4">
              <h3 className="text-sm font-semibold text-slate-800">{selectedInvoice.documentNumber}</h3>
              <p className="text-xs text-slate-500">Refundable: {formatPrice(selectedInvoice.refundableMinor, selectedInvoice.currency)}</p>

              {BigInt(selectedInvoice.refundableMinor) <= 0n ? (
                <p className="text-xs text-slate-400">Nothing left to refund on this sale.</p>
              ) : (
                <>
                  <input
                    value={amount}
                    onChange={(event) => setAmount(event.target.value)}
                    placeholder="Amount, e.g. 5.00"
                    inputMode="decimal"
                    aria-label="Refund amount"
                    className="rounded border border-slate-300 px-2 py-1 text-sm"
                  />
                  <select value={reasonCode} onChange={(event) => setReasonCode(event.target.value)} aria-label="Refund reason" className="rounded border border-slate-300 px-2 py-1 text-sm">
                    <option value="">Select a reason…</option>
                    {(refundSettings?.reasonCodes ?? []).map((code) => (
                      <option key={code.code} value={code.code}>
                        {code.label}
                      </option>
                    ))}
                  </select>
                  <button type="button" onClick={validateAndOpenPin} className="rounded-lg bg-brand-purple px-3 py-2 text-sm font-semibold text-white">
                    Issue Refund
                  </button>
                  {formError && (
                    <p className="text-xs text-red-600" role="alert">
                      {formError}
                    </p>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {pinOpen && (
        <ManagerPinModal title="Approve refund" error={pinError} submitting={pinSubmitting} onSubmit={handlePinSubmit} onCancel={() => setPinOpen(false)} />
      )}
    </div>
  );
}
