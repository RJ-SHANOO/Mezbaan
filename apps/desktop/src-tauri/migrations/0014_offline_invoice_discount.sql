-- P1-13: a bill-level discount applied to a completed offline sale.
-- Separate from 0013_discount_settings.sql because this one depends on
-- 0012_offline_sales.sql's `offline_invoices` table already existing —
-- keeping it in its own file lets a test that only cares about the
-- discount-settings cache (no offline_invoices in play at all) apply
-- 0013 without needing 0012 as well.
-- discount_amount_minor/bill_discount_applied_minor are both decimal
-- minor-units strings, same convention as every other money column here.
ALTER TABLE offline_invoices ADD COLUMN discount_percent_basis_points INTEGER;
ALTER TABLE offline_invoices ADD COLUMN discount_amount_minor TEXT;
ALTER TABLE offline_invoices ADD COLUMN discount_reason_code TEXT;
ALTER TABLE offline_invoices ADD COLUMN discount_approved_by_user_id TEXT;
ALTER TABLE offline_invoices ADD COLUMN bill_discount_applied_minor TEXT;
