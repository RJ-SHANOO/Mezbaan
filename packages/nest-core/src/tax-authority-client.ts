import type { TaxAuthority, TaxAuthorityEnvironment } from "@mezbaan/contracts";

export interface TaxAuthoritySubmissionInvoice {
  invoiceId: string;
  documentNumber: string;
  branchId: string;
  subtotalMinor: bigint;
  taxMinor: bigint;
  totalMinor: bigint;
  // The bill-level discount already folded into subtotalMinor (invoices.billDiscountAppliedMinor)
  // — carried separately so a client can report it as its own figure, same reasoning the schema
  // itself keeps it apart from subtotalMinor.
  billDiscountAppliedMinor: bigint | null;
  // The combined rate subtotalMinor/taxMinor were actually taxed at (invoices.taxRateBasisPoints)
  // — rule 3: a client reports this number, it never re-derives or guesses one of its own.
  taxRateBasisPoints: number;
  // Every payment method recorded against this invoice (payments.method), in no particular
  // order — more than one distinct value means a real split payment.
  paymentMethods: string[];
  currency: string;
  createdAt: Date;
}

export interface TaxAuthoritySubmissionRequest {
  authority: TaxAuthority;
  environment: TaxAuthorityEnvironment;
  posId: string;
  apiToken: string;
  // The authority's own tariff/classification code for this registration
  // (tax_authority_registrations.pctCode) — owner-supplied, null until set.
  pctCode: string | null;
  invoice: TaxAuthoritySubmissionInvoice;
}

export interface TaxAuthoritySubmissionResult {
  authorityInvoiceNumber: string;
  authorityQrPayload: string;
}

/**
 * P4-10: the real wire integration — exactly one `submitInvoice` call per
 * authority, built once that authority's current official technical spec
 * (field names, auth mechanism, endpoint, offline/retry tolerance) has been
 * confirmed directly against PRA/SRB/KPRA/BRA/FBR documentation, not a
 * third-party vendor-blog summary (see docs/task-log.md#p4-10 for why that
 * distinction matters here). This interface and TAX_AUTHORITY_CLIENTS are
 * the seam a concrete implementation plugs into later — nothing currently
 * registered here talks to a real authority endpoint.
 */
export interface TaxAuthorityClient {
  submitInvoice(request: TaxAuthoritySubmissionRequest): Promise<TaxAuthoritySubmissionResult>;
}

/** A map keyed by authority, injected so a concrete client can be registered per
 * authority without this package needing to know about every provincial API.
 * Defaults to an empty map (see tax-authority-submission.module) — a registration
 * for an authority with no client throws a clear, named error rather than
 * pretending to succeed; the outbox's own retry/dead-letter handling (rule 15)
 * is what surfaces that until a real client is shipped for that authority. */
export const TAX_AUTHORITY_CLIENTS = Symbol("TAX_AUTHORITY_CLIENTS");
