//! P1-13: voids a cart line before checkout. There is no persisted
//! order/order_item for an in-progress offline cart (see offline_sales.rs's
//! own docs) — a void here has no stock effect and nothing locally to mark
//! voided, so this only ever writes one operation_log row, synced to the
//! server purely so the void is recorded and attributed (rule 6; see
//! CartVoidSyncService). Approval is required only when `fired` is true —
//! the same firedAt-only gate VoidsService.voidItem enforces online.
use crate::manager_pin_offline::{self, PinVerifyOutcome};
use crate::operation_log::{self, NewOperation, RecordOutcome};
use crate::void_cache;
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use std::fmt;

#[derive(Debug)]
pub enum CartVoidError {
    Db(rusqlite::Error),
}

impl fmt::Display for CartVoidError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            CartVoidError::Db(e) => write!(f, "cart void storage error: {e}"),
        }
    }
}

impl std::error::Error for CartVoidError {}

impl From<rusqlite::Error> for CartVoidError {
    fn from(e: rusqlite::Error) -> Self {
        CartVoidError::Db(e)
    }
}

impl From<manager_pin_offline::OfflinePinError> for CartVoidError {
    fn from(e: manager_pin_offline::OfflinePinError) -> Self {
        // Same reasoning as offline_sales.rs's own From<OfflinePinError> impl
        // — a storage/parse failure while checking approval, never the
        // Approved/Denied/Locked decision itself.
        CartVoidError::Db(match e {
            manager_pin_offline::OfflinePinError::Db(inner) => inner,
            manager_pin_offline::OfflinePinError::Parse(detail) => rusqlite::Error::InvalidParameterName(detail),
        })
    }
}

#[derive(Debug, Deserialize, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct VoidCartLineInput {
    pub product_name: String,
    pub quantity: i64,
    pub fired: bool,
    pub reason_code: String,
    #[serde(default)]
    pub manager_user_id: Option<String>,
    #[serde(default)]
    pub manager_pin: Option<String>,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct VoidedLine {
    pub approved_by_user_id: Option<String>,
}

/// Mirrors offline_sales.rs's own `CompleteSaleOutcome`/`DiscountOutcome`
/// shape — a void needing (or failing) approval is a normal outcome, not a
/// thrown error.
#[derive(Debug, Serialize)]
#[serde(tag = "outcome", content = "data", rename_all = "camelCase")]
pub enum VoidCartLineOutcome {
    Resolved(VoidedLine),
    ReasonCodeInvalid,
    ApprovalRequired,
    ApprovalDenied,
    ApprovalLocked,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct CartLineVoidedSyncPayload {
    product_name: String,
    quantity: i64,
    fired: bool,
    reason_code: String,
    actor_user_id: String,
    approved_by_user_id: Option<String>,
}

/// Retrying the same `idempotency_key` is a plain no-op second call
/// (RecordOutcome::AlreadyRecorded) — there's no business row to look up
/// and hand back, unlike complete_sale's own invoice, so the caller just
/// gets the same resolved outcome it would have gotten the first time,
/// recomputed fresh (cheap: no DB write either way on a retry).
pub fn void_cart_line(conn: &mut Connection, actor_user_id: &str, idempotency_key: &str, input: &VoidCartLineInput) -> Result<VoidCartLineOutcome, CartVoidError> {
    if !void_cache::is_valid_reason_code(conn, &input.reason_code)? {
        return Ok(VoidCartLineOutcome::ReasonCodeInvalid);
    }

    let approved_by_user_id = if input.fired {
        let (Some(manager_user_id), Some(manager_pin)) = (&input.manager_user_id, &input.manager_pin) else {
            return Ok(VoidCartLineOutcome::ApprovalRequired);
        };
        match manager_pin_offline::verify_pin_for_void_approval(conn, manager_user_id, manager_pin)? {
            PinVerifyOutcome::Approved => Some(manager_user_id.clone()),
            PinVerifyOutcome::Denied => return Ok(VoidCartLineOutcome::ApprovalDenied),
            PinVerifyOutcome::Locked => return Ok(VoidCartLineOutcome::ApprovalLocked),
        }
    } else {
        None
    };

    let sync_payload = CartLineVoidedSyncPayload {
        product_name: input.product_name.clone(),
        quantity: input.quantity,
        fired: input.fired,
        reason_code: input.reason_code.clone(),
        actor_user_id: actor_user_id.to_string(),
        approved_by_user_id: approved_by_user_id.clone(),
    };
    let payload = serde_json::to_string(&sync_payload).expect("void payload always serializes");
    let operation = NewOperation { id: operation_log::new_operation_id(), idempotency_key: idempotency_key.to_string(), operation_type: "cart_line.voided".to_string(), payload };

    let outcome = operation_log::record_once::<VoidedLine, CartVoidError, _>(conn, operation, |_tx| Ok(VoidedLine { approved_by_user_id: approved_by_user_id.clone() }))?;

    match outcome {
        RecordOutcome::Recorded(voided) => Ok(VoidCartLineOutcome::Resolved(voided)),
        RecordOutcome::AlreadyRecorded => Ok(VoidCartLineOutcome::Resolved(VoidedLine { approved_by_user_id })),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_conn() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(include_str!("../migrations/0002_operation_log.sql")).unwrap();
        conn.execute_batch(include_str!("../migrations/0003_manager_pin_offline.sql")).unwrap();
        conn.execute_batch(include_str!("../migrations/0013_discount_settings.sql")).unwrap();
        conn.execute_batch(include_str!("../migrations/0015_void_refund_settings.sql")).unwrap();
        conn
    }

    fn hex_encode(bytes: &[u8]) -> String {
        bytes.iter().map(|b| format!("{b:02x}")).collect()
    }

    fn seed_manager(conn: &Connection, user_id: &str, pin: &str, can_approve_void: bool) {
        let salt = [5u8; 16];
        let derived = manager_pin_offline::scrypt_derive(pin, &salt, 64).unwrap();
        let hash = format!("{}:{}", hex_encode(&salt), hex_encode(&derived));
        conn.execute(
            "INSERT INTO offline_staff (user_id, display_name, email, role_key, branch_id, status, pin_hash, snapshot_version, can_approve_void)
             VALUES (?1, 'Manager', 'm@example.test', 'branch_manager', NULL, 'active', ?2, 'v1', ?3)",
            (user_id, &hash, can_approve_void as i64),
        )
        .unwrap();
    }

    fn seed_reason_code(conn: &Connection, code: &str) {
        conn.execute("INSERT INTO offline_void_reason_codes (code, label) VALUES (?1, ?1)", [code]).unwrap();
    }

    fn input(fired: bool, reason_code: &str) -> VoidCartLineInput {
        VoidCartLineInput { product_name: "Cheeseburger".into(), quantity: 1, fired, reason_code: reason_code.to_string(), manager_user_id: None, manager_pin: None }
    }

    #[test]
    fn an_unknown_reason_code_is_rejected() {
        let mut conn = test_conn();
        let outcome = void_cart_line(&mut conn, "cashier-1", "idem-1", &input(false, "made-up")).unwrap();
        assert!(matches!(outcome, VoidCartLineOutcome::ReasonCodeInvalid));
    }

    #[test]
    fn a_pre_fire_void_needs_no_approval() {
        let mut conn = test_conn();
        seed_reason_code(&conn, "changed_mind");
        let outcome = void_cart_line(&mut conn, "cashier-1", "idem-2", &input(false, "changed_mind")).unwrap();
        assert!(matches!(outcome, VoidCartLineOutcome::Resolved(VoidedLine { approved_by_user_id: None })));

        let logged_type: String = conn.query_row("SELECT operation_type FROM operation_log WHERE idempotency_key = 'idem-2'", [], |r| r.get(0)).unwrap();
        assert_eq!(logged_type, "cart_line.voided");
    }

    #[test]
    fn a_fired_line_with_no_manager_fields_needs_approval() {
        let mut conn = test_conn();
        seed_reason_code(&conn, "changed_mind");
        let outcome = void_cart_line(&mut conn, "cashier-1", "idem-3", &input(true, "changed_mind")).unwrap();
        assert!(matches!(outcome, VoidCartLineOutcome::ApprovalRequired));

        let logged_count: i64 = conn.query_row("SELECT count(*) FROM operation_log", [], |r| r.get(0)).unwrap();
        assert_eq!(logged_count, 0);
    }

    #[test]
    fn a_fired_line_with_a_correct_approving_managers_pin_is_approved_and_recorded() {
        let mut conn = test_conn();
        seed_reason_code(&conn, "changed_mind");
        seed_manager(&conn, "manager-1", "4321", true);

        let mut fired = input(true, "changed_mind");
        fired.manager_user_id = Some("manager-1".to_string());
        fired.manager_pin = Some("4321".to_string());

        let outcome = void_cart_line(&mut conn, "cashier-1", "idem-4", &fired).unwrap();
        match outcome {
            VoidCartLineOutcome::Resolved(voided) => assert_eq!(voided.approved_by_user_id, Some("manager-1".to_string())),
            other => panic!("expected the void to resolve as approved, got {other:?}"),
        }
    }

    #[test]
    fn a_correct_pin_belonging_to_someone_without_approval_permission_is_denied() {
        let mut conn = test_conn();
        seed_reason_code(&conn, "changed_mind");
        seed_manager(&conn, "cashier-1", "1111", false);

        let mut fired = input(true, "changed_mind");
        fired.manager_user_id = Some("cashier-1".to_string());
        fired.manager_pin = Some("1111".to_string());

        let outcome = void_cart_line(&mut conn, "cashier-1", "idem-5", &fired).unwrap();
        assert!(matches!(outcome, VoidCartLineOutcome::ApprovalDenied));
    }

    #[test]
    fn retrying_the_same_idempotency_key_does_not_duplicate_the_log_row() {
        let mut conn = test_conn();
        seed_reason_code(&conn, "changed_mind");
        void_cart_line(&mut conn, "cashier-1", "idem-6", &input(false, "changed_mind")).unwrap();
        void_cart_line(&mut conn, "cashier-1", "idem-6", &input(false, "changed_mind")).unwrap();

        let logged_count: i64 = conn.query_row("SELECT count(*) FROM operation_log WHERE idempotency_key = 'idem-6'", [], |r| r.get(0)).unwrap();
        assert_eq!(logged_count, 1);
    }
}
