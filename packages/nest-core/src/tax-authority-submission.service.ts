import { Inject, Injectable, Logger, NotFoundException, Optional } from "@nestjs/common";
import { desc, eq } from "drizzle-orm";
import { schema, withTenant, type Database } from "@mezbaan/db";
import type { TaxAuthority } from "@mezbaan/contracts";
import { DATABASE } from "./db.module.js";
import { TAX_AUTHORITY_CLIENTS, type TaxAuthorityClient } from "./tax-authority-client.js";
import { TaxAuthorityRegistrationsService } from "./tax-authority-registrations.service.js";

export interface SubmitInvoiceToTaxAuthorityParams {
  restaurantId: string;
  invoiceId: string;
}

const INVOICE_NOT_FOUND = "Invoice not found";

/**
 * P4-10: submits a generated invoice to its branch's registered provincial
 * tax authority, one append-only `tax_authority_invoice_submissions` row
 * per attempt (rule 4's spirit). A branch with no provinceCode or no active
 * registration is a documented no-op, not an error — most branches won't
 * have one configured yet, and that's a real, visible compliance gap for
 * whoever operates that branch, not something this service can fix by
 * guessing. A branch that IS registered but whose authority has no
 * TaxAuthorityClient implementation (true today for every authority — see
 * tax-authority-client.ts) throws instead: the obligation is real, only
 * the wire integration is missing, and the outbox's own retry/dead-letter
 * handling (rule 15) is what should keep surfacing that rather than this
 * service silently pretending the invoice was ever sent.
 *
 * Idempotent the same way P3-17/P4-04 already are: a prior "acknowledged"
 * row for this invoiceId means it was already successfully submitted, so a
 * re-delivered outbox event (the same retry machinery that makes a failed
 * attempt safe to retry) must never submit the same invoice to the
 * authority a second time.
 */
@Injectable()
export class TaxAuthoritySubmissionService {
  private readonly logger = new Logger(TaxAuthoritySubmissionService.name);

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly registrationsService: TaxAuthorityRegistrationsService,
    @Optional() @Inject(TAX_AUTHORITY_CLIENTS) private readonly clients?: Map<string, TaxAuthorityClient>,
  ) {}

  async submitForInvoice(params: SubmitInvoiceToTaxAuthorityParams): Promise<void> {
    const invoice = await withTenant(this.db, { restaurantId: params.restaurantId }, async (tx) => {
      const rows = await tx.select().from(schema.invoices).where(eq(schema.invoices.id, params.invoiceId));
      return rows[0];
    });
    if (!invoice) throw new NotFoundException(INVOICE_NOT_FOUND);

    const registration = await this.registrationsService.requireActive(params.restaurantId, invoice.branchId);
    if (!registration) {
      this.logger.warn(`invoice ${params.invoiceId}: branch ${invoice.branchId} has no active tax authority registration — skipping submission`);
      return;
    }

    const previous = await this.latestAttempt(params.restaurantId, params.invoiceId);
    if (previous?.status === "acknowledged") return;

    const client = this.clients?.get(registration.authority);
    const attemptNumber = (previous?.attemptNumber ?? 0) + 1;

    if (!client) {
      await this.recordAttempt(params.restaurantId, invoice.branchId, params.invoiceId, registration.authority, attemptNumber, {
        status: "failed",
        errorMessage: `no TaxAuthorityClient implemented for authority ${registration.authority} yet`,
      });
      throw new Error(`invoice ${params.invoiceId}: no TaxAuthorityClient implemented for authority ${registration.authority} yet`);
    }

    const paymentMethods = await this.paymentMethodsFor(params.restaurantId, params.invoiceId);

    try {
      const result = await client.submitInvoice({
        authority: registration.authority,
        environment: registration.environment,
        posId: registration.posId,
        apiToken: registration.apiToken,
        pctCode: registration.pctCode,
        invoice: {
          invoiceId: invoice.id,
          documentNumber: invoice.documentNumber,
          branchId: invoice.branchId,
          subtotalMinor: invoice.subtotalMinor,
          taxMinor: invoice.taxMinor,
          totalMinor: invoice.totalMinor,
          billDiscountAppliedMinor: invoice.billDiscountAppliedMinor,
          taxRateBasisPoints: invoice.taxRateBasisPoints,
          paymentMethods,
          currency: invoice.currency,
          createdAt: invoice.createdAt,
        },
      });
      await this.recordAttempt(params.restaurantId, invoice.branchId, params.invoiceId, registration.authority, attemptNumber, {
        status: "acknowledged",
        authorityInvoiceNumber: result.authorityInvoiceNumber,
        authorityQrPayload: result.authorityQrPayload,
      });
    } catch (error) {
      await this.recordAttempt(params.restaurantId, invoice.branchId, params.invoiceId, registration.authority, attemptNumber, {
        status: "failed",
        errorMessage: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
  }

  private async paymentMethodsFor(restaurantId: string, invoiceId: string): Promise<string[]> {
    return withTenant(this.db, { restaurantId }, async (tx) => {
      const rows = await tx.select({ method: schema.payments.method }).from(schema.payments).where(eq(schema.payments.invoiceId, invoiceId));
      return rows.map((row) => row.method);
    });
  }

  private async latestAttempt(restaurantId: string, invoiceId: string): Promise<{ attemptNumber: number; status: string } | undefined> {
    return withTenant(this.db, { restaurantId }, async (tx) => {
      const rows = await tx
        .select({ attemptNumber: schema.taxAuthorityInvoiceSubmissions.attemptNumber, status: schema.taxAuthorityInvoiceSubmissions.status })
        .from(schema.taxAuthorityInvoiceSubmissions)
        .where(eq(schema.taxAuthorityInvoiceSubmissions.invoiceId, invoiceId))
        .orderBy(desc(schema.taxAuthorityInvoiceSubmissions.attemptNumber))
        .limit(1);
      return rows[0];
    });
  }

  private async recordAttempt(
    restaurantId: string,
    branchId: string,
    invoiceId: string,
    authority: TaxAuthority,
    attemptNumber: number,
    outcome: { status: "acknowledged" | "failed"; authorityInvoiceNumber?: string; authorityQrPayload?: string; errorMessage?: string },
  ): Promise<void> {
    await withTenant(this.db, { restaurantId }, (tx) =>
      tx.insert(schema.taxAuthorityInvoiceSubmissions).values({
        restaurantId,
        branchId,
        invoiceId,
        authority,
        attemptNumber,
        status: outcome.status,
        authorityInvoiceNumber: outcome.authorityInvoiceNumber ?? null,
        authorityQrPayload: outcome.authorityQrPayload ?? null,
        errorMessage: outcome.errorMessage ?? null,
      }),
    );
  }
}
