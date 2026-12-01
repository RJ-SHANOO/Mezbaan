import { integer, pgPolicy, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { branches } from "./branches.js";
import { invoices } from "./invoices.js";
import { restaurants } from "./restaurants.js";
import { tenantMatch } from "./rls.js";

/**
 * P4-10: an append-only record of each attempt to submit an invoice to its
 * branch's provincial tax authority (rule 4's spirit — this is a
 * compliance record of what was actually sent and what came back, not a
 * mutable status field on the invoice itself). A retry writes a NEW row
 * with the next `attemptNumber` rather than overwriting the last one, so
 * the full history of every attempt survives; UPDATE/DELETE revoked in
 * app-role.ts, same enforcement as invoices/payments/refunds.
 * `authorityInvoiceNumber`/`authorityQrPayload` are only ever set on a
 * successful ("acknowledged") attempt — the receipt template's eventual
 * hook for printing the authority's QR code (not built yet — no concrete
 * authority client exists either, see docs/task-log.md#p4-10) would read
 * the latest acknowledged row for an invoiceId.
 */
export const taxAuthorityInvoiceSubmissions = pgTable(
  "tax_authority_invoice_submissions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id),
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id),
    invoiceId: uuid("invoice_id")
      .notNull()
      .references(() => invoices.id),
    authority: text("authority", { enum: ["PRA", "SRB", "KPRA", "BRA", "FBR_ICT"] }).notNull(),
    attemptNumber: integer("attempt_number").notNull(),
    status: text("status", { enum: ["acknowledged", "failed"] }).notNull(),
    authorityInvoiceNumber: text("authority_invoice_number"),
    authorityQrPayload: text("authority_qr_payload"),
    errorMessage: text("error_message"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("tax_authority_invoice_submissions_invoice_attempt_idx").on(table.invoiceId, table.attemptNumber),
    pgPolicy("tax_authority_invoice_submissions_tenant_isolation", {
      for: "all",
      using: tenantMatch,
      withCheck: tenantMatch,
    }),
  ],
).enableRLS();
