-- P1-13: a refund issued offline against an already-completed local
-- invoice. Keyed by `document_number` (FK into offline_invoices' own
-- unique column), not invoice_id — this table only ever needs to compute
-- "how much of this invoice has already been refunded locally", and
-- document_number is also what OfflineRefundIssuedPayloadSchema sends the
-- server, since the terminal's own offline_invoices.id is never shared
-- with it (see offline_sales.rs's own docs). Append-only by convention,
-- same as offline_invoices — this crate never defines an update/delete.
CREATE TABLE offline_refunds (
    id TEXT PRIMARY KEY,
    idempotency_key TEXT NOT NULL UNIQUE,
    document_number TEXT NOT NULL REFERENCES offline_invoices (document_number),
    amount_minor TEXT NOT NULL,
    currency TEXT NOT NULL,
    reason_code TEXT NOT NULL,
    actor_user_id TEXT NOT NULL,
    approved_by_user_id TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE INDEX offline_refunds_document_number_idx ON offline_refunds (document_number);
