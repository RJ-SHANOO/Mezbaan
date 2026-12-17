//! P1-13: the frontend's entry points for the order-history/refund screen —
//! listing this terminal's own recent sales and issuing a refund against one.
use crate::db::DbState;
use crate::offline_refunds::{self, IssueOfflineRefundInput, IssueOfflineRefundOutcome, OfflineInvoiceSummary};
use crate::refund_cache::{self, RefundReasonCode};
use tauri::State;

const RECENT_INVOICE_WINDOW_DAYS: i64 = 7;

#[tauri::command]
pub fn list_offline_invoices(db_state: State<DbState>) -> Result<Vec<OfflineInvoiceSummary>, String> {
    let guard = db_state.0.lock().map_err(|e| e.to_string())?;
    let conn = guard.as_ref().ok_or_else(|| "local database unavailable".to_string())?;
    offline_refunds::list_recent_invoices(conn, RECENT_INVOICE_WINDOW_DAYS).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn issue_offline_refund(db_state: State<DbState>, actor_user_id: String, idempotency_key: String, input: IssueOfflineRefundInput) -> Result<IssueOfflineRefundOutcome, String> {
    let mut guard = db_state.0.lock().map_err(|e| e.to_string())?;
    let conn = guard.as_mut().ok_or_else(|| "local database unavailable".to_string())?;
    offline_refunds::issue_offline_refund(conn, &actor_user_id, &idempotency_key, &input).map_err(|e| e.to_string())
}

/// The refund form's own data — reason codes to pick from, read once.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RefundSettings {
    pub reason_codes: Vec<RefundReasonCode>,
}

#[tauri::command]
pub fn get_refund_settings(db_state: State<DbState>) -> Result<RefundSettings, String> {
    let guard = db_state.0.lock().map_err(|e| e.to_string())?;
    let conn = guard.as_ref().ok_or_else(|| "local database unavailable".to_string())?;
    let reason_codes = refund_cache::list_reason_codes(conn).map_err(|e| e.to_string())?;
    Ok(RefundSettings { reason_codes })
}
