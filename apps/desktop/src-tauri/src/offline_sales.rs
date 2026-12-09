//! P2-45: completes a sale entirely from local data — prices the cart via
//! charges.rs (fed by menu_cache.rs's synced tax config), mints a P1-28
//! document number from device_identity.rs's own branch/terminal number,
//! and records both the invoice and its operation_log row in the one local
//! transaction rule 8 requires. The first real caller of operation_log's
//! `record_once` (P1-24's own docs note it had none yet) and of
//! document_number's series (P1-28's own docs note the same).
//!
//! Deliberately validates its preconditions (tax config synced, this
//! terminal paired) *before* opening the write transaction — they're reads
//! needed to construct what gets written, not part of the atomic write
//! itself, and `record_once`'s closure only ever gets a `&Transaction`
//! (never a `&mut Connection`), so anything needing its own nested
//! transaction — document_number::next_document_number included — has to
//! be inlined here against `tx` directly rather than called as a function.
use crate::charges::{self, ChargesConfig, PricingMode, RoundingMode};
use crate::device_identity::{self, DeviceIdentity};
use crate::discount_cache;
use crate::document_number;
use crate::manager_pin_offline::{self, PinVerifyOutcome};
use crate::menu_cache::{self, AppliedTaxRule, TaxConfig};
use crate::operation_log::{self, NewOperation, RecordOutcome};
use rusqlite::{Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::fmt;

#[derive(Debug)]
pub enum OfflineSaleError {
    Db(rusqlite::Error),
    NotPaired,
    TaxConfigNotSynced(String),
    UnknownPricingMode(String),
    InvalidAmount(String),
    CurrencyMismatch { expected: String, found: String },
    DocumentNumberFailed(String),
    /// P1-13: exactly one of percentBasisPoints/amountMinor, same rule
    /// DiscountsService.validateDiscountSpec enforces online.
    InvalidDiscountSpec(String),
}

impl fmt::Display for OfflineSaleError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            OfflineSaleError::Db(e) => write!(f, "offline sale storage error: {e}"),
            OfflineSaleError::NotPaired => write!(f, "this terminal has no stored branch/terminal number — pair it again"),
            OfflineSaleError::TaxConfigNotSynced(order_type) => write!(f, "no synced tax config for order type \"{order_type}\" — sync the menu first"),
            OfflineSaleError::UnknownPricingMode(mode) => write!(f, "unknown pricing mode: \"{mode}\""),
            OfflineSaleError::InvalidAmount(amount) => write!(f, "invalid amount: \"{amount}\""),
            OfflineSaleError::CurrencyMismatch { expected, found } => write!(f, "currency mismatch: expected {expected}, found {found}"),
            OfflineSaleError::DocumentNumberFailed(e) => write!(f, "could not mint a document number: {e}"),
            OfflineSaleError::InvalidDiscountSpec(reason) => write!(f, "invalid discount: {reason}"),
        }
    }
}

impl std::error::Error for OfflineSaleError {}

impl From<rusqlite::Error> for OfflineSaleError {
    fn from(e: rusqlite::Error) -> Self {
        OfflineSaleError::Db(e)
    }
}

impl From<charges::ChargesError> for OfflineSaleError {
    fn from(e: charges::ChargesError) -> Self {
        OfflineSaleError::InvalidAmount(e.to_string())
    }
}

impl From<document_number::DocumentNumberError> for OfflineSaleError {
    fn from(e: document_number::DocumentNumberError) -> Self {
        OfflineSaleError::DocumentNumberFailed(e.to_string())
    }
}

impl From<manager_pin_offline::OfflinePinError> for OfflineSaleError {
    fn from(e: manager_pin_offline::OfflinePinError) -> Self {
        // A storage/parse failure while checking approval, not a PIN
        // decision itself (Approved/Denied/Locked) -- those are handled
        // explicitly in resolve_discount, never via `?`.
        OfflineSaleError::Db(match e {
            manager_pin_offline::OfflinePinError::Db(inner) => inner,
            manager_pin_offline::OfflinePinError::Parse(detail) => rusqlite::Error::InvalidParameterName(detail),
        })
    }
}

#[derive(Debug, Deserialize, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CartLineModifierInput {
    pub modifier_option_id: String,
    pub name: String,
    pub unit_price_minor: String,
    pub currency: String,
    /// Which synced price list (and its version) priced this modifier — `None`
    /// for a free customization with no price list entry at all. Carried
    /// straight through into the synced sale payload so the server can
    /// record exactly what priced it (rule 3).
    #[serde(default)]
    pub price_list_id: Option<String>,
    #[serde(default)]
    pub price_list_version: Option<i64>,
}

#[derive(Debug, Deserialize, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CartLineInput {
    pub product_id: String,
    pub name: String,
    pub quantity: i64,
    pub unit_price_minor: String,
    pub currency: String,
    /// Unlike a modifier's, a sold item must always have been priced against a
    /// real, synced price list — never free (rule 6). `None` here means the
    /// product had no synced price at all, which the server rejects outright
    /// rather than inventing one (order_items.priceListId is NOT NULL).
    #[serde(default)]
    pub price_list_id: Option<String>,
    #[serde(default)]
    pub price_list_version: Option<i64>,
    #[serde(default)]
    pub modifiers: Vec<CartLineModifierInput>,
}

/// P1-13: a bill-level discount on the whole cart, exactly one of
/// `percent_basis_points`/`amount_minor` — same shape and the same
/// optional `manager_user_id`/`manager_pin` escalation fields as
/// `ApplyDiscountSchema` (packages/contracts/src/discounts.ts), so a
/// caller that gets `DiscountApprovalRequired` back can retry with the
/// exact same request plus those two fields filled in.
#[derive(Debug, Deserialize, Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct DiscountInput {
    #[serde(default)]
    pub percent_basis_points: Option<i64>,
    #[serde(default)]
    pub amount_minor: Option<String>,
    pub reason_code: String,
    #[serde(default)]
    pub manager_user_id: Option<String>,
    #[serde(default)]
    pub manager_pin: Option<String>,
}

#[derive(Debug, Serialize, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct OfflineInvoice {
    pub id: String,
    pub document_number: String,
    pub order_type: String,
    pub currency: String,
    pub subtotal_minor: String,
    pub service_charge_minor: String,
    pub tax_base_minor: String,
    pub tax_minor: String,
    /// P1-13: the actual minor-units amount a bill discount subtracted
    /// from the raw item subtotal, `None` when no discount was applied —
    /// same meaning as `invoices.billDiscountAppliedMinor`
    /// (packages/db/src/schema/invoices.ts).
    pub bill_discount_applied_minor: Option<String>,
    pub total_minor: String,
}

/// P2-45 (exit-gate hardening): what actually gets JSON-serialized into
/// `operation_log.payload` and later sent verbatim by sync_client.rs —
/// mirrors `packages/contracts`' `OfflineSaleCompletedPayloadSchema` field
/// for field (camelCase, same convention as every other wire struct in this
/// codebase). Deliberately carries the terminal's own already-computed
/// totals and tax breakdown (not just the raw cart lines) — the server
/// stores these as the recorded sale (rule 3/4) and independently
/// recalculates afterward, rather than re-deriving them from the lines a
/// second time itself.
#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct OfflineSaleSyncPayload {
    order_type: String,
    currency: String,
    lines: Vec<CartLineInput>,
    document_number: String,
    subtotal_minor: String,
    service_charge_minor: String,
    tax_minor: String,
    total_minor: String,
    pricing_mode: String,
    tax_rate_basis_points: i64,
    service_charge_rate_basis_points: Option<i64>,
    applied_tax_rules: Vec<AppliedTaxRule>,
    #[serde(skip_serializing_if = "Option::is_none")]
    discount_percent_basis_points: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    discount_amount_minor: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    discount_reason_code: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    discount_approved_by_user_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    bill_discount_applied_minor: Option<String>,
}

fn parse_minor(amount_minor: &str) -> Result<i128, OfflineSaleError> {
    amount_minor.parse::<i128>().map_err(|_| OfflineSaleError::InvalidAmount(amount_minor.to_string()))
}

/// Mirrors cart.ts's lineTotal/cartTotal exactly: a line's per-unit amount is
/// its own price plus every modifier's price, multiplied by quantity; the
/// subtotal is the sum across lines. Also enforces every line/modifier
/// shares `currency` — cart.ts gets this for free from Money's own
/// assertSameCurrency inside add()/sum(), so this mirrors that guarantee
/// rather than silently summing mismatched currencies.
fn compute_subtotal(currency: &str, lines: &[CartLineInput]) -> Result<i128, OfflineSaleError> {
    let mut total: i128 = 0;
    for line in lines {
        if line.currency != currency {
            return Err(OfflineSaleError::CurrencyMismatch { expected: currency.to_string(), found: line.currency.clone() });
        }
        let mut per_unit = parse_minor(&line.unit_price_minor)?;
        for modifier in &line.modifiers {
            if modifier.currency != currency {
                return Err(OfflineSaleError::CurrencyMismatch { expected: currency.to_string(), found: modifier.currency.clone() });
            }
            per_unit += parse_minor(&modifier.unit_price_minor)?;
        }
        total += per_unit * line.quantity as i128;
    }
    Ok(total)
}

fn parse_pricing_mode(raw: &str) -> Result<PricingMode, OfflineSaleError> {
    match raw {
        "inclusive" => Ok(PricingMode::Inclusive),
        "exclusive" => Ok(PricingMode::Exclusive),
        other => Err(OfflineSaleError::UnknownPricingMode(other.to_string())),
    }
}

fn to_charges_config(tax_config: &TaxConfig) -> Result<ChargesConfig, OfflineSaleError> {
    Ok(ChargesConfig {
        pricing_mode: parse_pricing_mode(&tax_config.pricing_mode)?,
        tax_rate_basis_points: tax_config.tax_rate_basis_points,
        service_charge_rate_basis_points: tax_config.service_charge_rate_basis_points,
        service_charge_is_taxable: tax_config.service_charge_is_taxable,
    })
}

/// P1-13: mirrors `manager_pin_offline::PinVerifyOutcome`'s own shape — a
/// discount needing approval isn't an error, it's one of several normal
/// outcomes a cashier's checkout attempt can land on, same reasoning
/// `verify_offline_pin`'s own typed result exists for rather than
/// distinguishing cases by matching an error string on the frontend.
pub enum DiscountOutcome {
    Resolved(ResolvedDiscount),
    ApprovalRequired,
    ApprovalDenied,
    ApprovalLocked,
}

struct ResolvedDiscount {
    /// The raw subtotal minus whatever the discount actually subtracted —
    /// this is what charges::compute_charges is then run against, mirroring
    /// InvoicesService.generate's own "subtotal = applyDiscount(subtotal)
    /// before computing tax" order of operations.
    discounted_subtotal: i128,
    bill_discount_applied_minor: Option<i128>,
    approved_by_user_id: Option<String>,
    percent_basis_points: Option<i64>,
    amount_minor: Option<String>,
    reason_code: Option<String>,
}

/// Mirrors DiscountsService.resolveDiscount (packages/nest-core/src/discounts.service.ts)
/// exactly: compute the discount against `subtotal`, decide whether it needs
/// a manager's approval against the synced limits, and verify one if so —
/// all with no network call. `discount: None` is the common case (no
/// discount applied) and returns `subtotal` untouched.
fn resolve_discount(conn: &Connection, subtotal: i128, discount: Option<&DiscountInput>) -> Result<DiscountOutcome, OfflineSaleError> {
    let Some(discount) = discount else {
        return Ok(DiscountOutcome::Resolved(ResolvedDiscount {
            discounted_subtotal: subtotal,
            bill_discount_applied_minor: None,
            approved_by_user_id: None,
            percent_basis_points: None,
            amount_minor: None,
            reason_code: None,
        }));
    };

    if discount.percent_basis_points.is_some() == discount.amount_minor.is_some() {
        return Err(OfflineSaleError::InvalidDiscountSpec("exactly one of percentBasisPoints or amountMinor must be given".to_string()));
    }

    let discount_applied = match discount.percent_basis_points {
        Some(percent) => {
            if !(1..=10_000).contains(&percent) {
                return Err(OfflineSaleError::InvalidDiscountSpec("percentBasisPoints must be between 1 and 10000 (0.01%–100%)".to_string()));
            }
            charges::apply_percentage_discount(subtotal, percent, RoundingMode::HalfUp)?.discount
        }
        None => {
            let amount_minor = discount.amount_minor.as_deref().ok_or_else(|| OfflineSaleError::InvalidDiscountSpec("amountMinor is required".to_string()))?;
            let amount = parse_minor(amount_minor)?;
            if amount <= 0 {
                return Err(OfflineSaleError::InvalidDiscountSpec("amountMinor must be greater than zero".to_string()));
            }
            charges::apply_fixed_discount(subtotal, amount)?.discount
        }
    };

    let limits = discount_cache::get_limits(conn)?;
    let needs_approval = discount_cache::needs_approval(&limits, discount.percent_basis_points, discount_applied);

    let approved_by_user_id = if needs_approval {
        let (Some(manager_user_id), Some(manager_pin)) = (&discount.manager_user_id, &discount.manager_pin) else {
            return Ok(DiscountOutcome::ApprovalRequired);
        };
        match manager_pin_offline::verify_pin_for_discount_approval(conn, manager_user_id, manager_pin)? {
            PinVerifyOutcome::Approved => Some(manager_user_id.clone()),
            PinVerifyOutcome::Denied => return Ok(DiscountOutcome::ApprovalDenied),
            PinVerifyOutcome::Locked => return Ok(DiscountOutcome::ApprovalLocked),
        }
    } else {
        None
    };

    Ok(DiscountOutcome::Resolved(ResolvedDiscount {
        discounted_subtotal: subtotal - discount_applied,
        bill_discount_applied_minor: Some(discount_applied),
        approved_by_user_id,
        percent_basis_points: discount.percent_basis_points,
        amount_minor: discount.amount_minor.clone(),
        reason_code: Some(discount.reason_code.clone()),
    }))
}

/// Already-created invoice for an idempotency key seen before — the retry
/// path still needs to hand the caller back the real document number, not
/// just "ok, nothing happened".
fn load_invoice_by_idempotency_key(conn: &Connection, idempotency_key: &str) -> Result<Option<OfflineInvoice>, OfflineSaleError> {
    conn.query_row(
        "SELECT id, document_number, order_type, currency, subtotal_minor, service_charge_minor, tax_base_minor, tax_minor, total_minor, bill_discount_applied_minor
         FROM offline_invoices WHERE idempotency_key = ?1",
        [idempotency_key],
        |row| {
            Ok(OfflineInvoice {
                id: row.get(0)?,
                document_number: row.get(1)?,
                order_type: row.get(2)?,
                currency: row.get(3)?,
                subtotal_minor: row.get(4)?,
                service_charge_minor: row.get(5)?,
                tax_base_minor: row.get(6)?,
                tax_minor: row.get(7)?,
                total_minor: row.get(8)?,
                bill_discount_applied_minor: row.get(9)?,
            })
        },
    )
    .optional()
    .map_err(OfflineSaleError::from)
}

/// P1-13: a discount needing (or failing) manager approval is a normal
/// checkout outcome, not an error — same reasoning `DiscountOutcome`
/// above exists for. The frontend matches on this directly rather than
/// parsing an error string. Adjacently tagged for the frontend's own
/// `{ outcome: "...", data: ... }` shape — a unit variant serializes with
/// no `data` key at all, only `Completed` carries one.
#[derive(Debug, Serialize)]
#[serde(tag = "outcome", content = "data", rename_all = "camelCase")]
pub enum CompleteSaleOutcome {
    Completed(OfflineInvoice),
    DiscountApprovalRequired,
    DiscountApprovalDenied,
    DiscountApprovalLocked,
}

/// Prices `lines` for `order_type` and records a new invoice, with no
/// network call anywhere in this path. Rejects (never guesses) when this
/// terminal has no stored identity or `order_type`'s tax config was never
/// synced — silently assuming 0% tax or an unpaired device's identity would
/// risk under-reporting a real sale (rule 6). Retrying the same
/// `idempotency_key` returns the invoice already created under it rather
/// than creating a second one or erroring (rule 9).
pub fn complete_sale(
    conn: &mut Connection,
    order_type: &str,
    currency: &str,
    lines: &[CartLineInput],
    idempotency_key: &str,
    discount: Option<&DiscountInput>,
) -> Result<CompleteSaleOutcome, OfflineSaleError> {
    if let Some(existing) = load_invoice_by_idempotency_key(conn, idempotency_key)? {
        return Ok(CompleteSaleOutcome::Completed(existing));
    }

    // device_identity::load's own error type doesn't convert via `?` here (it
    // deliberately doesn't expose its inner rusqlite::Error) — a read failure
    // is rare enough that collapsing it into the same "not paired, pair
    // again" message is a reasonable, actionable simplification.
    let identity: DeviceIdentity = device_identity::load(conn).map_err(|_| OfflineSaleError::NotPaired)?.ok_or(OfflineSaleError::NotPaired)?;
    let tax_config = menu_cache::get_tax_config(conn, order_type)?.ok_or_else(|| OfflineSaleError::TaxConfigNotSynced(order_type.to_string()))?;
    let charges_config = to_charges_config(&tax_config)?;

    let subtotal = compute_subtotal(currency, lines)?;
    // P1-13: a bill discount reduces the taxable base — same order of
    // operations as InvoicesService.generate's own "subtotal =
    // applyDiscount(subtotal)" before computing tax/service charge.
    let resolved_discount = match resolve_discount(conn, subtotal, discount)? {
        DiscountOutcome::Resolved(resolved) => resolved,
        DiscountOutcome::ApprovalRequired => return Ok(CompleteSaleOutcome::DiscountApprovalRequired),
        DiscountOutcome::ApprovalDenied => return Ok(CompleteSaleOutcome::DiscountApprovalDenied),
        DiscountOutcome::ApprovalLocked => return Ok(CompleteSaleOutcome::DiscountApprovalLocked),
    };
    let result = charges::compute_charges(resolved_discount.discounted_subtotal, &charges_config, RoundingMode::HalfUp)?;

    // Minted *before* operation_log::record_once, now that document_number::
    // next_document_number can be called directly here — this module's own
    // sequence-and-write transaction and that function's own transaction run
    // sequentially (back-to-back on the same &mut Connection, never nested),
    // so there's no borrow conflict. The sync payload below needs the number
    // before record_once's fixed NewOperation can be built; a crash between
    // the two can only ever waste a sequence number, never reuse one (rule
    // 10 only promises no collision, not a gap-free series).
    let document_number = document_number::next_document_number(conn, identity.branch_number, identity.terminal_number)?;

    let bill_discount_applied_minor_str = resolved_discount.bill_discount_applied_minor.map(|v| v.to_string());

    let operation_id = operation_log::new_operation_id();
    let sync_payload = OfflineSaleSyncPayload {
        order_type: order_type.to_string(),
        currency: currency.to_string(),
        lines: lines.to_vec(),
        document_number: document_number.clone(),
        subtotal_minor: result.subtotal.to_string(),
        service_charge_minor: result.service_charge.to_string(),
        tax_minor: result.tax.to_string(),
        total_minor: result.total.to_string(),
        pricing_mode: tax_config.pricing_mode.clone(),
        tax_rate_basis_points: tax_config.tax_rate_basis_points,
        service_charge_rate_basis_points: tax_config.service_charge_rate_basis_points,
        applied_tax_rules: tax_config.applied_tax_rules.clone(),
        discount_percent_basis_points: resolved_discount.percent_basis_points,
        discount_amount_minor: resolved_discount.amount_minor.clone(),
        discount_reason_code: resolved_discount.reason_code.clone(),
        discount_approved_by_user_id: resolved_discount.approved_by_user_id.clone(),
        bill_discount_applied_minor: bill_discount_applied_minor_str.clone(),
    };
    let payload = serde_json::to_string(&sync_payload).expect("sale payload always serializes");
    let operation = NewOperation { id: operation_id.clone(), idempotency_key: idempotency_key.to_string(), operation_type: "offline_sale.completed".to_string(), payload };

    let outcome = operation_log::record_once::<OfflineInvoice, OfflineSaleError, _>(conn, operation, |tx| {
        let invoice = OfflineInvoice {
            id: operation_id.clone(),
            document_number: document_number.clone(),
            order_type: order_type.to_string(),
            currency: currency.to_string(),
            subtotal_minor: result.subtotal.to_string(),
            service_charge_minor: result.service_charge.to_string(),
            tax_base_minor: result.tax_base.to_string(),
            tax_minor: result.tax.to_string(),
            bill_discount_applied_minor: bill_discount_applied_minor_str.clone(),
            total_minor: result.total.to_string(),
        };

        tx.execute(
            "INSERT INTO offline_invoices (id, idempotency_key, document_number, order_type, currency, subtotal_minor, service_charge_minor, tax_base_minor, tax_minor, total_minor, created_at,
                                            discount_percent_basis_points, discount_amount_minor, discount_reason_code, discount_approved_by_user_id, bill_discount_applied_minor)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), ?11, ?12, ?13, ?14, ?15)",
            (
                &invoice.id,
                idempotency_key,
                &invoice.document_number,
                &invoice.order_type,
                &invoice.currency,
                &invoice.subtotal_minor,
                &invoice.service_charge_minor,
                &invoice.tax_base_minor,
                &invoice.tax_minor,
                &invoice.total_minor,
                resolved_discount.percent_basis_points,
                &resolved_discount.amount_minor,
                &resolved_discount.reason_code,
                &resolved_discount.approved_by_user_id,
                &invoice.bill_discount_applied_minor,
            ),
        )?;

        for line in lines {
            tx.execute(
                "INSERT INTO offline_invoice_items (invoice_id, product_id, name, quantity, unit_price_minor, currency) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                (&invoice.id, &line.product_id, &line.name, line.quantity, &line.unit_price_minor, &line.currency),
            )?;
            let item_id = tx.last_insert_rowid();
            for modifier in &line.modifiers {
                tx.execute(
                    "INSERT INTO offline_invoice_item_modifiers (item_id, modifier_option_id, name, unit_price_minor, currency) VALUES (?1, ?2, ?3, ?4, ?5)",
                    (item_id, &modifier.modifier_option_id, &modifier.name, &modifier.unit_price_minor, &modifier.currency),
                )?;
            }
        }

        Ok(invoice)
    })?;

    match outcome {
        RecordOutcome::Recorded(invoice) => Ok(CompleteSaleOutcome::Completed(invoice)),
        // A concurrent/overlapping retry raced us between the lookup above and
        // record_once's own idempotency check — the row is there now either way.
        RecordOutcome::AlreadyRecorded => Ok(CompleteSaleOutcome::Completed(load_invoice_by_idempotency_key(conn, idempotency_key)?.ok_or(OfflineSaleError::NotPaired)?)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_conn() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(include_str!("../migrations/0001_init.sql")).unwrap();
        conn.execute_batch(include_str!("../migrations/0002_operation_log.sql")).unwrap();
        conn.execute_batch(include_str!("../migrations/0003_manager_pin_offline.sql")).unwrap();
        conn.execute_batch(include_str!("../migrations/0004_document_number_sequence.sql")).unwrap();
        conn.execute_batch(include_str!("../migrations/0005_menu_cache.sql")).unwrap();
        conn.execute_batch(include_str!("../migrations/0006_modifier_cache.sql")).unwrap();
        conn.execute_batch(include_str!("../migrations/0011_tax_config_cache.sql")).unwrap();
        conn.execute_batch(include_str!("../migrations/0012_offline_sales.sql")).unwrap();
        conn.execute_batch(include_str!("../migrations/0013_discount_settings.sql")).unwrap();
        conn.execute_batch(include_str!("../migrations/0014_offline_invoice_discount.sql")).unwrap();
        conn
    }

    fn paired(conn: &Connection) {
        device_identity::save(conn, DeviceIdentity { branch_number: 1, terminal_number: 2, restaurant_id: Some("test-restaurant".to_string()) }).unwrap();
    }

    fn synced_tax_config(conn: &Connection, order_type: &str, tax_rate_basis_points: i64, service_charge_rate_basis_points: Option<i64>, service_charge_is_taxable: Option<bool>) {
        conn.execute(
            "INSERT INTO tax_config (order_type, pricing_mode, tax_rate_basis_points, service_charge_rate_basis_points, service_charge_is_taxable) VALUES (?1, 'exclusive', ?2, ?3, ?4)",
            (order_type, tax_rate_basis_points, service_charge_rate_basis_points, service_charge_is_taxable),
        )
        .unwrap();
    }

    fn line(unit_price_minor: &str, quantity: i64) -> CartLineInput {
        CartLineInput {
            product_id: "prod-1".into(),
            name: "Cheeseburger".into(),
            quantity,
            unit_price_minor: unit_price_minor.into(),
            currency: "PKR".into(),
            price_list_id: Some("pl-1".into()),
            price_list_version: Some(1),
            modifiers: vec![],
        }
    }

    /// Unwraps the happy path directly to an `OfflineInvoice` — tests that
    /// care about a discount-approval outcome instead match on the
    /// `CompleteSaleOutcome` directly, same as the frontend will.
    fn completed(result: Result<CompleteSaleOutcome, OfflineSaleError>) -> OfflineInvoice {
        match result.unwrap() {
            CompleteSaleOutcome::Completed(invoice) => invoice,
            other => panic!("expected the sale to complete, got a different outcome instead: {other:?}"),
        }
    }

    #[test]
    fn completes_a_sale_and_persists_the_invoice_and_its_items() {
        let mut conn = test_conn();
        paired(&conn);
        synced_tax_config(&conn, "dine_in", 1000, None, None);

        let lines = vec![line("1500", 2)]; // 3000 subtotal @ 10% tax
        let invoice = completed(complete_sale(&mut conn, "dine_in", "PKR", &lines, "idem-1", None));

        assert_eq!(invoice.document_number, "B1-T2-000001");
        assert_eq!(invoice.subtotal_minor, "3000");
        assert_eq!(invoice.tax_minor, "300");
        assert_eq!(invoice.total_minor, "3300");

        let item_count: i64 = conn.query_row("SELECT count(*) FROM offline_invoice_items WHERE invoice_id = ?1", [&invoice.id], |r| r.get(0)).unwrap();
        assert_eq!(item_count, 1);
    }

    #[test]
    fn a_modifier_adds_to_the_per_unit_price_before_multiplying_by_quantity() {
        let mut conn = test_conn();
        paired(&conn);
        synced_tax_config(&conn, "dine_in", 0, None, None);

        let mut with_modifier = line("1000", 3);
        with_modifier.modifiers = vec![CartLineModifierInput {
            modifier_option_id: "mod-1".into(),
            name: "Extra Cheese".into(),
            unit_price_minor: "100".into(),
            currency: "PKR".into(),
            price_list_id: Some("pl-1".into()),
            price_list_version: Some(1),
        }];

        let invoice = completed(complete_sale(&mut conn, "dine_in", "PKR", &[with_modifier], "idem-2", None));
        assert_eq!(invoice.subtotal_minor, "3300"); // (1000 + 100) * 3

        let modifier_count: i64 = conn.query_row("SELECT count(*) FROM offline_invoice_item_modifiers", [], |r| r.get(0)).unwrap();
        assert_eq!(modifier_count, 1);
    }

    #[test]
    fn rejects_an_unpaired_terminal_rather_than_guessing_a_document_number() {
        let mut conn = test_conn();
        synced_tax_config(&conn, "dine_in", 1000, None, None);

        let result = complete_sale(&mut conn, "dine_in", "PKR", &[line("1500", 1)], "idem-3", None);
        assert!(matches!(result, Err(OfflineSaleError::NotPaired)));
    }

    #[test]
    fn rejects_an_order_type_whose_tax_config_was_never_synced_rather_than_assuming_zero_tax() {
        let mut conn = test_conn();
        paired(&conn);

        let result = complete_sale(&mut conn, "delivery", "PKR", &[line("1500", 1)], "idem-4", None);
        assert!(matches!(result, Err(OfflineSaleError::TaxConfigNotSynced(order_type)) if order_type == "delivery"));
    }

    #[test]
    fn retrying_the_same_idempotency_key_returns_the_original_invoice_rather_than_creating_a_second_one() {
        let mut conn = test_conn();
        paired(&conn);
        synced_tax_config(&conn, "dine_in", 1000, None, None);

        let first = completed(complete_sale(&mut conn, "dine_in", "PKR", &[line("1500", 1)], "idem-5", None));
        let second = completed(complete_sale(&mut conn, "dine_in", "PKR", &[line("9999", 7)], "idem-5", None)); // deliberately different lines

        assert_eq!(first, second);

        let invoice_count: i64 = conn.query_row("SELECT count(*) FROM offline_invoices", [], |r| r.get(0)).unwrap();
        assert_eq!(invoice_count, 1);
    }

    #[test]
    fn two_sales_in_a_row_get_strictly_increasing_document_numbers() {
        let mut conn = test_conn();
        paired(&conn);
        synced_tax_config(&conn, "dine_in", 0, None, None);

        let first = completed(complete_sale(&mut conn, "dine_in", "PKR", &[line("1000", 1)], "idem-6", None));
        let second = completed(complete_sale(&mut conn, "dine_in", "PKR", &[line("1000", 1)], "idem-7", None));

        assert_eq!(first.document_number, "B1-T2-000001");
        assert_eq!(second.document_number, "B1-T2-000002");
    }

    #[test]
    fn service_charge_rate_is_honored_from_the_synced_tax_config() {
        let mut conn = test_conn();
        paired(&conn);
        synced_tax_config(&conn, "dine_in", 0, Some(1000), Some(false)); // 10% service charge, not taxable

        let invoice = completed(complete_sale(&mut conn, "dine_in", "PKR", &[line("10000", 1)], "idem-8", None));
        assert_eq!(invoice.service_charge_minor, "1000");
        assert_eq!(invoice.total_minor, "11000");
    }

    /// P2-45 (exit-gate hardening): the operation_log row is what actually
    /// gets synced to the server — this is the real wire contract with
    /// packages/contracts' OfflineSaleCompletedPayloadSchema, so it's worth
    /// asserting the exact JSON shape directly, not just the returned
    /// OfflineInvoice (which only reflects what's stored locally).
    #[test]
    fn the_synced_payload_is_a_camelcase_object_with_the_document_number_totals_and_price_list_refs() {
        let mut conn = test_conn();
        paired(&conn);
        synced_tax_config(&conn, "takeaway", 1000, None, None);

        let invoice = completed(complete_sale(&mut conn, "takeaway", "PKR", &[line("1500", 2)], "idem-payload-shape", None));

        let payload_json: String = conn.query_row("SELECT payload FROM operation_log WHERE idempotency_key = 'idem-payload-shape'", [], |r| r.get(0)).unwrap();
        let payload: serde_json::Value = serde_json::from_str(&payload_json).unwrap();

        assert_eq!(payload["orderType"], "takeaway");
        assert_eq!(payload["currency"], "PKR");
        assert_eq!(payload["documentNumber"], invoice.document_number);
        assert_eq!(payload["subtotalMinor"], "3000");
        assert_eq!(payload["taxMinor"], "300");
        assert_eq!(payload["totalMinor"], "3300");
        assert_eq!(payload["pricingMode"], "exclusive");
        assert_eq!(payload["taxRateBasisPoints"], 1000);

        let first_line = &payload["lines"][0];
        assert_eq!(first_line["productId"], "prod-1");
        assert_eq!(first_line["priceListId"], "pl-1");
        assert_eq!(first_line["priceListVersion"], 1);
    }

    // P1-13: bill-level discount on an offline sale.

    fn hex_encode(bytes: &[u8]) -> String {
        bytes.iter().map(|b| format!("{b:02x}")).collect()
    }

    fn seed_manager(conn: &Connection, user_id: &str, pin: &str, can_approve_discount: bool) {
        let salt = [9u8; 16];
        let derived = manager_pin_offline::scrypt_derive(pin, &salt, 64).unwrap();
        let hash = format!("{}:{}", hex_encode(&salt), hex_encode(&derived));
        conn.execute(
            "INSERT INTO offline_staff (user_id, display_name, email, role_key, branch_id, status, pin_hash, snapshot_version, can_approve_discount)
             VALUES (?1, 'Manager', 'm@example.test', 'branch_manager', NULL, 'active', ?2, 'v1', ?3)",
            (user_id, &hash, can_approve_discount as i64),
        )
        .unwrap();
    }

    fn seed_discount_limits(conn: &Connection, max_percent: Option<i64>, max_amount: Option<&str>) {
        conn.execute(
            "INSERT INTO offline_discount_limits (id, max_unapproved_percent_basis_points, max_unapproved_amount_minor) VALUES (1, ?1, ?2)",
            (max_percent, max_amount),
        )
        .unwrap();
    }

    fn discount(percent: Option<i64>, amount: Option<&str>, reason_code: &str) -> DiscountInput {
        DiscountInput {
            percent_basis_points: percent,
            amount_minor: amount.map(|s| s.to_string()),
            reason_code: reason_code.to_string(),
            manager_user_id: None,
            manager_pin: None,
        }
    }

    #[test]
    fn a_percentage_discount_within_the_limit_applies_with_no_approval_needed() {
        let mut conn = test_conn();
        paired(&conn);
        synced_tax_config(&conn, "dine_in", 1000, None, None); // 10% tax
        seed_discount_limits(&conn, Some(2000), None); // up to 20% needs no approval

        // subtotal 3000, 10% discount = 300 -> discounted subtotal 2700, tax 270, total 2970
        let invoice = completed(complete_sale(&mut conn, "dine_in", "PKR", &[line("1500", 2)], "idem-discount-1", Some(&discount(Some(1000), None, "loyalty"))));

        assert_eq!(invoice.bill_discount_applied_minor, Some("300".to_string()));
        assert_eq!(invoice.subtotal_minor, "2700");
        assert_eq!(invoice.tax_minor, "270");
        assert_eq!(invoice.total_minor, "2970");
    }

    #[test]
    fn a_fixed_amount_discount_reduces_the_subtotal_before_tax() {
        let mut conn = test_conn();
        paired(&conn);
        synced_tax_config(&conn, "dine_in", 1000, None, None);
        seed_discount_limits(&conn, None, Some("100000"));

        let invoice = completed(complete_sale(&mut conn, "dine_in", "PKR", &[line("1500", 2)], "idem-discount-2", Some(&discount(None, Some("500"), "manager_comp"))));

        assert_eq!(invoice.bill_discount_applied_minor, Some("500".to_string()));
        assert_eq!(invoice.subtotal_minor, "2500");
        assert_eq!(invoice.tax_minor, "250");
    }

    #[test]
    fn a_discount_exceeding_the_limit_with_no_manager_fields_is_rejected_as_needing_approval() {
        let mut conn = test_conn();
        paired(&conn);
        synced_tax_config(&conn, "dine_in", 1000, None, None);
        seed_discount_limits(&conn, Some(1000), None); // max 10% without approval

        let result = complete_sale(&mut conn, "dine_in", "PKR", &[line("1500", 2)], "idem-discount-3", Some(&discount(Some(2000), None, "manager_comp")));
        assert!(matches!(result, Ok(CompleteSaleOutcome::DiscountApprovalRequired)));

        // Nothing was recorded — the caller is meant to retry with manager fields filled in.
        let invoice_count: i64 = conn.query_row("SELECT count(*) FROM offline_invoices", [], |r| r.get(0)).unwrap();
        assert_eq!(invoice_count, 0);
    }

    #[test]
    fn an_over_limit_discount_with_a_correct_approving_managers_pin_is_approved_and_recorded() {
        let mut conn = test_conn();
        paired(&conn);
        synced_tax_config(&conn, "dine_in", 1000, None, None);
        seed_discount_limits(&conn, Some(1000), None);
        seed_manager(&conn, "manager-1", "4321", true);

        let mut over_limit = discount(Some(2000), None, "manager_comp");
        over_limit.manager_user_id = Some("manager-1".to_string());
        over_limit.manager_pin = Some("4321".to_string());

        let invoice = completed(complete_sale(&mut conn, "dine_in", "PKR", &[line("1500", 2)], "idem-discount-4", Some(&over_limit)));
        assert_eq!(invoice.bill_discount_applied_minor, Some("600".to_string())); // 20% of 3000

        let approved_by: Option<String> =
            conn.query_row("SELECT discount_approved_by_user_id FROM offline_invoices WHERE id = ?1", [&invoice.id], |r| r.get(0)).unwrap();
        assert_eq!(approved_by, Some("manager-1".to_string()));
    }

    #[test]
    fn an_over_limit_discount_with_the_wrong_pin_is_denied_and_nothing_is_recorded() {
        let mut conn = test_conn();
        paired(&conn);
        synced_tax_config(&conn, "dine_in", 1000, None, None);
        seed_discount_limits(&conn, Some(1000), None);
        seed_manager(&conn, "manager-1", "4321", true);

        let mut over_limit = discount(Some(2000), None, "manager_comp");
        over_limit.manager_user_id = Some("manager-1".to_string());
        over_limit.manager_pin = Some("0000".to_string());

        let result = complete_sale(&mut conn, "dine_in", "PKR", &[line("1500", 2)], "idem-discount-5", Some(&over_limit));
        assert!(matches!(result, Ok(CompleteSaleOutcome::DiscountApprovalDenied)));

        let invoice_count: i64 = conn.query_row("SELECT count(*) FROM offline_invoices", [], |r| r.get(0)).unwrap();
        assert_eq!(invoice_count, 0);
    }

    /// The real security property this whole feature exists to enforce: a
    /// correct PIN alone isn't enough — it has to belong to someone whose
    /// role actually has pos.discount.approve (synced as
    /// `can_approve_discount`). Otherwise any staff member who'd ever set a
    /// PIN for themselves could self-approve their own over-limit discount.
    #[test]
    fn a_correct_pin_belonging_to_someone_without_approval_permission_is_denied() {
        let mut conn = test_conn();
        paired(&conn);
        synced_tax_config(&conn, "dine_in", 1000, None, None);
        seed_discount_limits(&conn, Some(1000), None);
        seed_manager(&conn, "cashier-1", "1111", false); // correct PIN, but can't approve

        let mut over_limit = discount(Some(2000), None, "manager_comp");
        over_limit.manager_user_id = Some("cashier-1".to_string());
        over_limit.manager_pin = Some("1111".to_string());

        let result = complete_sale(&mut conn, "dine_in", "PKR", &[line("1500", 2)], "idem-discount-6", Some(&over_limit));
        assert!(matches!(result, Ok(CompleteSaleOutcome::DiscountApprovalDenied)));
    }

    #[test]
    fn no_configured_limit_at_all_means_every_discount_needs_approval() {
        let mut conn = test_conn();
        paired(&conn);
        synced_tax_config(&conn, "dine_in", 0, None, None);
        // No seed_discount_limits call at all -- nothing synced yet.

        let result = complete_sale(&mut conn, "dine_in", "PKR", &[line("1500", 2)], "idem-discount-7", Some(&discount(Some(100), None, "loyalty")));
        assert!(matches!(result, Ok(CompleteSaleOutcome::DiscountApprovalRequired)));
    }

    #[test]
    fn the_discount_fields_appear_in_the_synced_payload() {
        let mut conn = test_conn();
        paired(&conn);
        synced_tax_config(&conn, "dine_in", 1000, None, None);
        seed_discount_limits(&conn, Some(2000), None);

        completed(complete_sale(&mut conn, "dine_in", "PKR", &[line("1500", 2)], "idem-discount-8", Some(&discount(Some(1000), None, "loyalty"))));

        let payload_json: String = conn.query_row("SELECT payload FROM operation_log WHERE idempotency_key = 'idem-discount-8'", [], |r| r.get(0)).unwrap();
        let payload: serde_json::Value = serde_json::from_str(&payload_json).unwrap();

        assert_eq!(payload["discountPercentBasisPoints"], 1000);
        assert_eq!(payload["discountReasonCode"], "loyalty");
        assert_eq!(payload["billDiscountAppliedMinor"], "300");
    }
}
