import { invoke } from "@tauri-apps/api/core";

/** P1-13: a cart line voided before checkout — mirrors cart_void.rs's own
 * `VoidCartLineInput`. `managerUserId`/`managerPin` are only filled in on a
 * retry, after a first attempt (for an already-fired line) comes back
 * `approvalRequired`, same retry shape as a discount. */
export interface VoidCartLineInput {
  productName: string;
  quantity: number;
  fired: boolean;
  reasonCode: string;
  managerUserId?: string;
  managerPin?: string;
}

/** Mirrors cart_void.rs's `VoidCartLineOutcome` (adjacently tagged). */
export type VoidCartLineResult =
  | { outcome: "resolved"; data: { approvedByUserId: string | null } }
  | { outcome: "reasonCodeInvalid" }
  | { outcome: "approvalRequired" }
  | { outcome: "approvalDenied" }
  | { outcome: "approvalLocked" };

export interface VoidReasonCode {
  code: string;
  label: string;
}

export interface VoidSettings {
  reasonCodes: VoidReasonCode[];
}

export function getVoidSettings(): Promise<VoidSettings> {
  return invoke<VoidSettings>("get_void_settings");
}

export function voidCartLine(actorUserId: string, idempotencyKey: string, input: VoidCartLineInput): Promise<VoidCartLineResult> {
  return invoke<VoidCartLineResult>("void_cart_line", { actorUserId, idempotencyKey, input });
}

/** P1-13: this terminal's own locally-recorded sales (last 7 days), for the
 * order-history/refund screen. */
export interface OfflineInvoiceSummary {
  id: string;
  documentNumber: string;
  orderType: string;
  currency: string;
  totalMinor: string;
  createdAt: string;
  refundedMinor: string;
  refundableMinor: string;
}

export function listOfflineInvoices(): Promise<OfflineInvoiceSummary[]> {
  return invoke<OfflineInvoiceSummary[]>("list_offline_invoices");
}

export interface RefundReasonCode {
  code: string;
  label: string;
}

export interface RefundSettings {
  reasonCodes: RefundReasonCode[];
}

export function getRefundSettings(): Promise<RefundSettings> {
  return invoke<RefundSettings>("get_refund_settings");
}

/** Mirrors offline_refunds.rs's own `IssueOfflineRefundInput` —
 * `managerUserId`/`managerPin` are always required (not a retry-after-
 * rejection flow like a void's): a refund always needs approval, so the
 * caller collects them up front, same as the online refund endpoint. */
export interface IssueOfflineRefundInput {
  documentNumber: string;
  amountMinor: string;
  reasonCode: string;
  managerUserId: string;
  managerPin: string;
}

export interface IssuedRefund {
  id: string;
  documentNumber: string;
  amountMinor: string;
  currency: string;
  refundableMinorRemaining: string;
}

/** Mirrors offline_refunds.rs's `IssueOfflineRefundOutcome` (adjacently tagged). */
export type IssueOfflineRefundResult =
  | { outcome: "resolved"; data: IssuedRefund }
  | { outcome: "invoiceNotFound" }
  | { outcome: "reasonCodeInvalid" }
  | { outcome: "amountExceedsRefundable"; data: { refundableMinor: string } }
  | { outcome: "approvalDenied" }
  | { outcome: "approvalLocked" };

export function issueOfflineRefund(actorUserId: string, idempotencyKey: string, input: IssueOfflineRefundInput): Promise<IssueOfflineRefundResult> {
  return invoke<IssueOfflineRefundResult>("issue_offline_refund", { actorUserId, idempotencyKey, input });
}
