-- P1-13: the terminal's local cache of this restaurant's discount reason
-- codes and own-authority limit (P1-27's snapshot, new top-level
-- `discountSettings` section) — lets a discount applied at checkout decide,
-- with no server round-trip, whether it needs a manager's approval. Same
-- wholesale-replace-on-sync convention as 0005_menu_cache.sql/
-- 0011_tax_config_cache.sql.
CREATE TABLE offline_discount_reason_codes (
    code TEXT PRIMARY KEY,
    label TEXT NOT NULL
);

-- Single row (id is always 1) — the limit is restaurant-wide, not per
-- order type or branch (packages/db/src/schema/discount-limit-settings.ts).
CREATE TABLE offline_discount_limits (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    max_unapproved_percent_basis_points INTEGER,
    max_unapproved_amount_minor TEXT
);

-- P1-12/P1-13: whether this staff member's role actually has
-- pos.discount.approve, resolved server-side (PermissionsService) and
-- synced down alongside their PIN hash — the offline PIN check
-- (manager_pin_offline.rs) deliberately checks only the PIN itself, not
-- role permissions, so a sensitive action's own offline approval flow has
-- to check this separately rather than trusting "a valid PIN" alone to
-- mean "an authorized approver". Defaults to 0 for existing staff synced
-- before this column existed.
ALTER TABLE offline_staff ADD COLUMN can_approve_discount INTEGER NOT NULL DEFAULT 0;
