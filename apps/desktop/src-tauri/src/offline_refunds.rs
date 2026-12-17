//! P1-13: issues a refund offline against an already-completed local sale,
//! and lists this terminal's own recent sales for the order-history screen
//! to refund against. Unlike a void (cart_void.rs), a refund targets a
//! real, already-persisted `offline_invoices` row — but still never
//! touches stock (see OfflineRefundIssuedPayloadSchema's own docs for why:
//! no local recipe/stock-ledger access exists on this terminal).
//! Approval is always required, with no own-authority tier — same as
//! RefundsService.issue online.
use crate::manager_pin_offline::{self, PinVerifyOutcome};
use crate::operation_log::{self, NewOperation, RecordOutcome};
use crate::refund_cache;
use rusqlite::{Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::fmt;

#[derive(Debug)]
pub enum OfflineRefundError {
    Db(rusqlite::Error),
    InvalidAmount(String),
}

impl fmt::Display for OfflineRefundError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            OfflineRefundError::Db(e) => write!(f, "offline refund storage error: {e}"),
            OfflineRefundError::InvalidAmount(amount) => write!(f, "invalid refund amount: \"{amount}\""),
        }
    }
}

impl std::error::Error for OfflineRefundError {}

impl From<rusqlite::Error> for OfflineRefundError {
    fn from(e: rusqlite::Error) -> Self {
        OfflineRefundError::Db(e)
    }
}

impl From<manager_pin_offline::OfflinePinError> for OfflineRefundError {
    fn from(e: manager_pin_offline::OfflinePinError) -> Self {
        OfflineRefundError::Db(match e {
            manager_pin_offline::OfflinePinError::Db(inner) => inner,
            manager_pin_offline::OfflinePinError::Parse(detail) => rusqlite::Error::InvalidParameterName(detail),
        })
    }
}

fn parse_minor(amount_minor: &str) -> Result<i128, OfflineRefundError> {
    amount_minor.parse::<i128>().map_err(|_| OfflineRefundError::InvalidAmount(amount_minor.to_string()))
}

#[derive(Debug, Serialize, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct OfflineInvoiceSummary {
    pub id: String,
    pub document_number: String,
    pub order_type: String,
    pub currency: String,
    pub total_minor: String,
    pub created_at: String,
    pub refunded_minor: String,
    pub refundable_minor: String,
}

fn refunded_minor_for_invoice(conn: &Connection, document_number: &str) -> Result<i128, OfflineRefundError> {
    let mut stmt = conn.prepare("SELECT amount_minor FROM offline_refunds WHERE document_number = ?1")?;
    let rows = stmt.query_map([document_number], |row| row.get::<_, String>(0))?;
    let mut total: i128 = 0;
    for row in rows {
        total += parse_minor(&row?)?;
    }
    Ok(total)
}

/// This terminal's own locally-recorded sales from the last `since_days`
/// days, newest first — bounded so the history screen stays usable rather
/// than ever-growing (same reasoning as a business-day-scoped report
/// elsewhere in this codebase). Computing each row's refunded/refundable
/// balance is one extra query per invoice (N+1), acceptable here since a
/// single terminal's own recent invoice count is always small.
pub fn list_recent_invoices(conn: &Connection, since_days: i64) -> Result<Vec<OfflineInvoiceSummary>, OfflineRefundError> {
    let mut stmt = conn.prepare(
        "SELECT id, document_number, order_type, currency, total_minor, created_at
         FROM offline_invoices WHERE created_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', ?1) ORDER BY created_at DESC",
    )?;
    let modifier = format!("-{since_days} days");
    let rows = stmt.query_map([&modifier], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?, row.get::<_, String>(2)?, row.get::<_, String>(3)?, row.get::<_, String>(4)?, row.get::<_, String>(5)?))
    })?;

    let mut summaries = Vec::new();
    for row in rows {
        let (id, document_number, order_type, currency, total_minor, created_at) = row?;
        let refunded = refunded_minor_for_invoice(conn, &document_number)?;
        let total = parse_minor(&total_minor)?;
        summaries.push(OfflineInvoiceSummary {
            id,
            document_number,
            order_type,
            currency,
            total_minor,
            created_at,
            refunded_minor: refunded.to_string(),
            refundable_minor: (total - refunded).to_string(),
        });
    }
    Ok(summaries)
}

#[derive(Debug, Deserialize, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct IssueOfflineRefundInput {
    pub document_number: String,
    pub amount_minor: String,
    pub reason_code: String,
    /// Always required, unlike a discount's optional escalation or a
    /// void's conditional one — a refund always needs approval (rule: no
    /// own-authority tier, same as RefundsService.issue). The caller
    /// collects these before ever calling this command (a PIN form shown
    /// up front, not a retry-after-rejection flow).
    pub manager_user_id: String,
    pub manager_pin: String,
}

#[derive(Debug, Serialize, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct IssuedRefund {
    pub id: String,
    pub document_number: String,
    pub amount_minor: String,
    pub currency: String,
    pub refundable_minor_remaining: String,
}

/// Wrapped in its own struct (rather than inline enum-variant fields) so
/// its field serializes as `refundableMinor` unambiguously, same
/// convention every other outcome payload in this crate already follows
/// (e.g. `VoidedLine`, `OfflineInvoice`).
#[derive(Debug, Serialize, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RefundableBalance {
    pub refundable_minor: String,
}

#[derive(Debug, Serialize)]
#[serde(tag = "outcome", content = "data", rename_all = "camelCase")]
pub enum IssueOfflineRefundOutcome {
    Resolved(IssuedRefund),
    /// This document number has no locally-recorded invoice — can't
    /// happen through the history screen's own flow (it only ever offers
    /// a refund against an invoice it just listed), kept as a real outcome
    /// rather than a panic in case of a stale/cached document number.
    InvoiceNotFound,
    ReasonCodeInvalid,
    AmountExceedsRefundable(RefundableBalance),
    ApprovalDenied,
    ApprovalLocked,
}

fn load_invoice_summary(conn: &Connection, document_number: &str) -> Result<Option<(String, String)>, OfflineRefundError> {
    conn.query_row("SELECT currency, total_minor FROM offline_invoices WHERE document_number = ?1", [document_number], |row| Ok((row.get(0)?, row.get(1)?)))
        .optional()
        .map_err(OfflineRefundError::from)
}

fn load_refund_by_idempotency_key(conn: &Connection, idempotency_key: &str) -> Result<Option<IssuedRefund>, OfflineRefundError> {
    let found: Option<(String, String, String, String)> = conn
        .query_row(
            "SELECT id, document_number, amount_minor, currency FROM offline_refunds WHERE idempotency_key = ?1",
            [idempotency_key],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
        )
        .optional()?;
    let Some((id, document_number, amount_minor, currency)) = found else {
        return Ok(None);
    };
    let refunded_so_far = refunded_minor_for_invoice(conn, &document_number)?;
    let (_, total_minor) = load_invoice_summary(conn, &document_number)?.unwrap_or((currency.clone(), "0".to_string()));
    let total = parse_minor(&total_minor)?;
    Ok(Some(IssuedRefund { id, document_number, amount_minor, currency, refundable_minor_remaining: (total - refunded_so_far).to_string() }))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct OfflineRefundIssuedSyncPayload {
    document_number: String,
    amount_minor: String,
    reason_code: String,
    actor_user_id: String,
    approved_by_user_id: String,
}

/// Retrying the same `idempotency_key` returns the refund already created
/// under it rather than creating a second one (rule 9) — same convention
/// as offline_sales.rs's own complete_sale.
pub fn issue_offline_refund(conn: &mut Connection, actor_user_id: &str, idempotency_key: &str, input: &IssueOfflineRefundInput) -> Result<IssueOfflineRefundOutcome, OfflineRefundError> {
    if let Some(existing) = load_refund_by_idempotency_key(conn, idempotency_key)? {
        return Ok(IssueOfflineRefundOutcome::Resolved(existing));
    }

    let Some((currency, total_minor)) = load_invoice_summary(conn, &input.document_number)? else {
        return Ok(IssueOfflineRefundOutcome::InvoiceNotFound);
    };

    if !refund_cache::is_valid_reason_code(conn, &input.reason_code)? {
        return Ok(IssueOfflineRefundOutcome::ReasonCodeInvalid);
    }

    let amount = parse_minor(&input.amount_minor)?;
    if amount <= 0 {
        return Err(OfflineRefundError::InvalidAmount(input.amount_minor.clone()));
    }

    let refunded_so_far = refunded_minor_for_invoice(conn, &input.document_number)?;
    let total = parse_minor(&total_minor)?;
    let refundable = total - refunded_so_far;
    if amount > refundable {
        return Ok(IssueOfflineRefundOutcome::AmountExceedsRefundable(RefundableBalance { refundable_minor: refundable.to_string() }));
    }

    match manager_pin_offline::verify_pin_for_refund_approval(conn, &input.manager_user_id, &input.manager_pin)? {
        PinVerifyOutcome::Approved => {}
        PinVerifyOutcome::Denied => return Ok(IssueOfflineRefundOutcome::ApprovalDenied),
        PinVerifyOutcome::Locked => return Ok(IssueOfflineRefundOutcome::ApprovalLocked),
    }

    let id = operation_log::new_operation_id();
    let sync_payload = OfflineRefundIssuedSyncPayload {
        document_number: input.document_number.clone(),
        amount_minor: amount.to_string(),
        reason_code: input.reason_code.clone(),
        actor_user_id: actor_user_id.to_string(),
        approved_by_user_id: input.manager_user_id.clone(),
    };
    let payload = serde_json::to_string(&sync_payload).expect("refund payload always serializes");
    let operation = NewOperation { id: id.clone(), idempotency_key: idempotency_key.to_string(), operation_type: "offline_refund.issued".to_string(), payload };

    let document_number = input.document_number.clone();
    let reason_code = input.reason_code.clone();
    let manager_user_id = input.manager_user_id.clone();
    let currency_for_write = currency.clone();
    let amount_str = amount.to_string();
    let refundable_remaining = (refundable - amount).to_string();

    let outcome = operation_log::record_once::<IssuedRefund, OfflineRefundError, _>(conn, operation, |tx| {
        tx.execute(
            "INSERT INTO offline_refunds (id, idempotency_key, document_number, amount_minor, currency, reason_code, actor_user_id, approved_by_user_id, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
            (&id, idempotency_key, &document_number, &amount_str, &currency_for_write, &reason_code, actor_user_id, &manager_user_id),
        )?;
        Ok(IssuedRefund { id: id.clone(), document_number: document_number.clone(), amount_minor: amount_str.clone(), currency: currency_for_write.clone(), refundable_minor_remaining: refundable_remaining.clone() })
    })?;

    match outcome {
        RecordOutcome::Recorded(issued) => Ok(IssueOfflineRefundOutcome::Resolved(issued)),
        // A concurrent/overlapping retry raced us between the lookup above and
        // record_once's own idempotency check — the row is there now either way.
        RecordOutcome::AlreadyRecorded => Ok(IssueOfflineRefundOutcome::Resolved(load_refund_by_idempotency_key(conn, idempotency_key)?.unwrap_or(IssuedRefund {
            id: String::new(),
            document_number: input.document_number.clone(),
            amount_minor: amount.to_string(),
            currency,
            refundable_minor_remaining: refundable.to_string(),
        }))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::device_identity::{self, DeviceIdentity};
    use crate::offline_sales::{self, CartLineInput};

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
        conn.execute_batch(include_str!("../migrations/0015_void_refund_settings.sql")).unwrap();
        conn.execute_batch(include_str!("../migrations/0016_offline_refunds.sql")).unwrap();
        conn
    }

    fn hex_encode(bytes: &[u8]) -> String {
        bytes.iter().map(|b| format!("{b:02x}")).collect()
    }

    fn seed_manager(conn: &Connection, user_id: &str, pin: &str, can_approve_refund: bool) {
        let salt = [8u8; 16];
        let derived = manager_pin_offline::scrypt_derive(pin, &salt, 64).unwrap();
        let hash = format!("{}:{}", hex_encode(&salt), hex_encode(&derived));
        conn.execute(
            "INSERT INTO offline_staff (user_id, display_name, email, role_key, branch_id, status, pin_hash, snapshot_version, can_approve_refund)
             VALUES (?1, 'Manager', 'm@example.test', 'branch_manager', NULL, 'active', ?2, 'v1', ?3)",
            (user_id, &hash, can_approve_refund as i64),
        )
        .unwrap();
    }

    fn seed_reason_code(conn: &Connection, code: &str) {
        conn.execute("INSERT INTO offline_refund_reason_codes (code, label) VALUES (?1, ?1)", [code]).unwrap();
    }

    fn seed_invoice(conn: &mut Connection) -> String {
        device_identity::save(conn, DeviceIdentity { branch_number: 1, terminal_number: 1, restaurant_id: Some("r1".to_string()) }).unwrap();
        conn.execute("INSERT INTO tax_config (order_type, pricing_mode, tax_rate_basis_points) VALUES ('takeaway', 'exclusive', 0)", []).unwrap();
        let line = CartLineInput { product_id: "p1".into(), name: "Cheeseburger".into(), quantity: 1, unit_price_minor: "1000".into(), currency: "PKR".into(), price_list_id: Some("pl1".into()), price_list_version: Some(1), modifiers: vec![] };
        let outcome = offline_sales::complete_sale(conn, "takeaway", "PKR", &[line], "sale-idem-1", None).unwrap();
        match outcome {
            offline_sales::CompleteSaleOutcome::Completed(invoice) => invoice.document_number,
            other => panic!("expected the seed sale to complete, got {other:?}"),
        }
    }

    fn input(document_number: &str, amount_minor: &str, reason_code: &str, manager_user_id: &str, manager_pin: &str) -> IssueOfflineRefundInput {
        IssueOfflineRefundInput { document_number: document_number.to_string(), amount_minor: amount_minor.to_string(), reason_code: reason_code.to_string(), manager_user_id: manager_user_id.to_string(), manager_pin: manager_pin.to_string() }
    }

    #[test]
    fn refunding_an_unknown_document_number_is_rejected() {
        let mut conn = test_conn();
        seed_reason_code(&conn, "item_quality");
        seed_manager(&conn, "manager-1", "4321", true);

        let outcome = issue_offline_refund(&mut conn, "cashier-1", "idem-1", &input("B1-T1-999999", "500", "item_quality", "manager-1", "4321")).unwrap();
        assert!(matches!(outcome, IssueOfflineRefundOutcome::InvoiceNotFound));
    }

    #[test]
    fn a_full_refund_with_a_correct_approving_managers_pin_succeeds() {
        let mut conn = test_conn();
        let document_number = seed_invoice(&mut conn);
        seed_reason_code(&conn, "item_quality");
        seed_manager(&conn, "manager-1", "4321", true);

        let outcome = issue_offline_refund(&mut conn, "cashier-1", "idem-2", &input(&document_number, "1000", "item_quality", "manager-1", "4321")).unwrap();
        match outcome {
            IssueOfflineRefundOutcome::Resolved(refund) => {
                assert_eq!(refund.amount_minor, "1000");
                assert_eq!(refund.refundable_minor_remaining, "0");
            }
            other => panic!("expected the refund to resolve, got {other:?}"),
        }
    }

    #[test]
    fn a_second_refund_exceeding_what_remains_is_rejected() {
        let mut conn = test_conn();
        let document_number = seed_invoice(&mut conn);
        seed_reason_code(&conn, "item_quality");
        seed_manager(&conn, "manager-1", "4321", true);

        issue_offline_refund(&mut conn, "cashier-1", "idem-3", &input(&document_number, "700", "item_quality", "manager-1", "4321")).unwrap();
        let second = issue_offline_refund(&mut conn, "cashier-1", "idem-4", &input(&document_number, "700", "item_quality", "manager-1", "4321")).unwrap();

        match second {
            IssueOfflineRefundOutcome::AmountExceedsRefundable(balance) => assert_eq!(balance.refundable_minor, "300"),
            other => panic!("expected the second refund to be rejected, got {other:?}"),
        }
    }

    #[test]
    fn a_correct_pin_belonging_to_someone_without_approval_permission_is_denied() {
        let mut conn = test_conn();
        let document_number = seed_invoice(&mut conn);
        seed_reason_code(&conn, "item_quality");
        seed_manager(&conn, "cashier-1", "1111", false);

        let outcome = issue_offline_refund(&mut conn, "cashier-1", "idem-5", &input(&document_number, "500", "item_quality", "cashier-1", "1111")).unwrap();
        assert!(matches!(outcome, IssueOfflineRefundOutcome::ApprovalDenied));
    }

    #[test]
    fn retrying_the_same_idempotency_key_returns_the_original_refund_rather_than_creating_a_second_one() {
        let mut conn = test_conn();
        let document_number = seed_invoice(&mut conn);
        seed_reason_code(&conn, "item_quality");
        seed_manager(&conn, "manager-1", "4321", true);

        let first = issue_offline_refund(&mut conn, "cashier-1", "idem-6", &input(&document_number, "300", "item_quality", "manager-1", "4321")).unwrap();
        let second = issue_offline_refund(&mut conn, "cashier-1", "idem-6", &input(&document_number, "300", "item_quality", "manager-1", "4321")).unwrap();

        let (IssueOfflineRefundOutcome::Resolved(a), IssueOfflineRefundOutcome::Resolved(b)) = (first, second) else { panic!("expected both attempts to resolve") };
        assert_eq!(a, b);

        let refund_count: i64 = conn.query_row("SELECT count(*) FROM offline_refunds", [], |r| r.get(0)).unwrap();
        assert_eq!(refund_count, 1);
    }

    #[test]
    fn list_recent_invoices_reports_the_refundable_balance_after_a_partial_refund() {
        let mut conn = test_conn();
        let document_number = seed_invoice(&mut conn);
        seed_reason_code(&conn, "item_quality");
        seed_manager(&conn, "manager-1", "4321", true);
        issue_offline_refund(&mut conn, "cashier-1", "idem-7", &input(&document_number, "400", "item_quality", "manager-1", "4321")).unwrap();

        let invoices = list_recent_invoices(&conn, 7).unwrap();
        let invoice = invoices.iter().find(|i| i.document_number == document_number).unwrap();
        assert_eq!(invoice.total_minor, "1000");
        assert_eq!(invoice.refunded_minor, "400");
        assert_eq!(invoice.refundable_minor, "600");
    }
}
