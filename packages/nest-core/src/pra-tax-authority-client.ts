import { money, toMajorUnits } from "@mezbaan/domain";
import type { TaxAuthorityClient, TaxAuthoritySubmissionRequest, TaxAuthoritySubmissionResult } from "./tax-authority-client.js";

const BASE_URL: Record<"sandbox" | "production", string> = {
  sandbox: "https://ims.pral.com.pk/ims/sandbox/api/Live/PostData",
  production: "https://ims.pral.com.pk/ims/production/api/Live/PostData",
};

// PRA's own InvoiceModel enum (Technical Specification for Data Sharing
// through Software Fiscal Device with PRA, v1.2, section 7): 1=Cash,
// 2=Card, 3=Gift Voucher, 4=Loyalty Card, 5=Mixed, 6=Cheque. This codebase's
// own payment methods (cash/card/bank_transfer/wallet) don't map onto that
// 1:1 — bank_transfer and wallet have no exact counterpart, so both fall
// back to "Card" as the closest non-cash electronic bucket PRA's enum
// actually offers. A documented approximation, not a guess made silently.
const PAYMENT_MODE: Record<string, number> = {
  cash: 1,
  card: 2,
  bank_transfer: 2,
  wallet: 2,
};
const MIXED_PAYMENT_MODE = 5;

interface PraInvoiceResponse {
  InvoiceNumber?: string | number;
  Response?: string;
  Code?: string;
  Errors?: unknown;
}

function resolvePaymentMode(methods: string[]): number {
  const unique = Array.from(new Set(methods));
  if (unique.length > 1) return MIXED_PAYMENT_MODE;
  const method = unique[0];
  return (method !== undefined ? PAYMENT_MODE[method] : undefined) ?? MIXED_PAYMENT_MODE;
}

// yyyy-MM-dd HH:mm:ss — exactly the format the spec's own sample JSON uses
// ("2020-01-01 12:00:00"), not ISO 8601.
function formatPraDateTime(date: Date): string {
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function toMajorNumber(amountMinor: bigint, currency: string): number {
  return Number(toMajorUnits(money(amountMinor, currency)));
}

/**
 * PRA (Punjab Revenue Authority) — the e-IMS cloud API, confirmed directly
 * against PRAL's own "Technical Specification for Data Sharing through
 * Software Fiscal Device with PRA" (v1.2, hosted at e.pra.punjab.gov.pk),
 * not a third-party vendor-blog summary (see docs/task-log.md#p4-10 for why
 * that distinction mattered here). PRA also offers a locally-installed
 * Windows "software fiscal device" as an alternative integration path
 * (a self-hosted http://localhost:8524 service the POS calls, which itself
 * forwards to PRA) — deliberately not used here, since it would mean every
 * POS PC installing PRAL's own Windows service; this client instead calls
 * the documented cloud endpoint directly from apps/worker, matching this
 * codebase's existing server-side outbox architecture (one call, Bearer
 * token, over TLS 1.2+).
 *
 * Reports one aggregated line per invoice, not one per order_item: the
 * spec's own `Items[]` array wants a per-item TaxRate/TaxCharged, but this
 * codebase only computes one combined bill-level tax figure (packages/
 * domain's tax stacking is bill-wide, never decomposed back to a per-line
 * number) — apportioning that bill-level tax across lines would be new,
 * unverified math this task never asked for, and the spec itself only
 * requires "a list", not a reconciliation against child lines. Reporting
 * the invoice's own already-authoritative totals as one line is the honest
 * choice here, not a guess (rule 3: never re-derive a recorded sale).
 */
export class PraTaxAuthorityClient implements TaxAuthorityClient {
  async submitInvoice(request: TaxAuthoritySubmissionRequest): Promise<TaxAuthoritySubmissionResult> {
    if (!request.pctCode) {
      throw new Error(
        `PRA submission for invoice ${request.invoice.documentNumber} needs this branch's registration to have a pctCode (its own 2nd-Schedule classification code) set — none configured`,
      );
    }

    const currency = request.invoice.currency;
    const subtotalMajor = toMajorNumber(request.invoice.subtotalMinor, currency);
    const taxMajor = toMajorNumber(request.invoice.taxMinor, currency);
    const totalMajor = toMajorNumber(request.invoice.totalMinor, currency);
    const discountMajor = toMajorNumber(request.invoice.billDiscountAppliedMinor ?? 0n, currency);
    const taxRatePercent = request.invoice.taxRateBasisPoints / 100;

    const body = {
      InvoiceNumber: "",
      POSID: Number(request.posId),
      USIN: request.invoice.documentNumber,
      DateTime: formatPraDateTime(request.invoice.createdAt),
      // This codebase doesn't collect a POS customer's own PNTN/CNIC/phone for
      // a walk-in restaurant sale — left blank, same as the spec's own FAQ
      // treats an ordinary retail buyer (its compulsory/optional marking for
      // these fields didn't survive this document's own PDF extraction
      // cleanly enough to assert either way with confidence).
      BuyerPNTN: "",
      BuyerCNIC: "",
      BuyerName: "",
      BuyerPhoneNumber: "",
      TotalBillAmount: totalMajor,
      TotalQuantity: 1,
      TotalSaleValue: subtotalMajor,
      TotalTaxCharged: taxMajor,
      Discount: discountMajor,
      FurtherTax: 0,
      PaymentMode: resolvePaymentMode(request.invoice.paymentMethods),
      RefUSIN: null,
      InvoiceType: 1,
      Items: [
        {
          ItemCode: request.invoice.documentNumber,
          ItemName: "Restaurant services",
          Quantity: 1,
          PCTCode: request.pctCode,
          TaxRate: taxRatePercent,
          SaleValue: subtotalMajor,
          TotalAmount: totalMajor,
          TaxCharged: taxMajor,
          Discount: discountMajor,
          FurtherTax: 0,
          InvoiceType: 1,
          RefUSIN: null,
        },
      ],
    };

    let response: Response;
    try {
      response = await fetch(BASE_URL[request.environment], {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${request.apiToken}` },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      });
    } catch (error) {
      throw new Error(`PRA submission for invoice ${request.invoice.documentNumber} failed to reach the server: ${error instanceof Error ? error.message : String(error)}`);
    }

    const text = await response.text();
    let parsed: PraInvoiceResponse;
    try {
      parsed = JSON.parse(text) as PraInvoiceResponse;
    } catch {
      throw new Error(`PRA submission for invoice ${request.invoice.documentNumber} returned a non-JSON response (HTTP ${response.status}): ${text.slice(0, 500)}`);
    }

    if (!response.ok || parsed.Code !== "100" || parsed.Errors || !parsed.InvoiceNumber) {
      throw new Error(`PRA rejected invoice ${request.invoice.documentNumber}: ${parsed.Response ?? text} (code ${parsed.Code ?? response.status})`);
    }

    const authorityInvoiceNumber = String(parsed.InvoiceNumber);
    return {
      authorityInvoiceNumber,
      // The spec's own FAQ #4 gives this exact query-string URL as the
      // recommended QR-code target, not something this client invented.
      authorityQrPayload: `https://reg.pra.punjab.gov.pk/IMSFiscalReport/SearchPOSInvoice_Report.aspx?PRAInvNo=${authorityInvoiceNumber}`,
    };
  }
}
