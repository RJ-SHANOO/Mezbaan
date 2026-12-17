-- P1-13: the terminal's local cache of this restaurant's void and refund
-- reason codes (P1-27's snapshot, new top-level `voidSettings`/
-- `refundSettings` sections) — lets a void or refund decide, with no
-- server round-trip, whether a reason code is still valid. Same wholesale-
-- replace-on-sync convention as 0013_discount_settings.sql. Neither has an
-- own-authority limit table like discount's: a void only needs approval
-- once the line's already been fired (checked against local in-memory
-- fired-state, not a synced threshold) and a refund always needs approval
-- — there's nothing to cache beyond the reason codes themselves.
CREATE TABLE offline_void_reason_codes (
    code TEXT PRIMARY KEY,
    label TEXT NOT NULL
);

CREATE TABLE offline_refund_reason_codes (
    code TEXT PRIMARY KEY,
    label TEXT NOT NULL
);

-- P1-12/P1-13: whether this staff member's role actually has
-- pos.void.approve/billing.refund.approve, resolved server-side and synced
-- down alongside their PIN hash — same reasoning as can_approve_discount
-- (0013_discount_settings.sql).
ALTER TABLE offline_staff ADD COLUMN can_approve_void INTEGER NOT NULL DEFAULT 0;
ALTER TABLE offline_staff ADD COLUMN can_approve_refund INTEGER NOT NULL DEFAULT 0;
