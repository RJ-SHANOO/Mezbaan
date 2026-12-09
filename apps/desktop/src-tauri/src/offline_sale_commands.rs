//! P2-45: the frontend's one entry point for completing a sale entirely
//! from local data — the checkout button's call, with no network call
//! anywhere in this path.
use crate::db::DbState;
use crate::discount_cache::{self, DiscountLimits, DiscountReasonCode};
use crate::offline_sales::{self, CartLineInput, CompleteSaleOutcome, DiscountInput};
use tauri::State;

#[tauri::command]
pub fn complete_offline_sale(
    db_state: State<DbState>,
    order_type: String,
    currency: String,
    lines: Vec<CartLineInput>,
    idempotency_key: String,
    discount: Option<DiscountInput>,
) -> Result<CompleteSaleOutcome, String> {
    let mut guard = db_state.0.lock().map_err(|e| e.to_string())?;
    let conn = guard.as_mut().ok_or_else(|| "local database unavailable".to_string())?;
    offline_sales::complete_sale(conn, &order_type, &currency, &lines, &idempotency_key, discount.as_ref()).map_err(|e| e.to_string())
}

/// P1-13: the discount button's own data — reason codes to pick from, plus
/// the own-authority limit so the UI can decide, before even calling
/// checkout, whether to prompt for a manager's PIN. Read-only; the
/// authoritative needs-approval check still happens inside
/// `complete_offline_sale` itself (never trust a client-only decision for
/// enforcement, only for UX).
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscountSettings {
    pub reason_codes: Vec<DiscountReasonCode>,
    pub limits: DiscountLimits,
}

#[tauri::command]
pub fn get_discount_settings(db_state: State<DbState>) -> Result<DiscountSettings, String> {
    let guard = db_state.0.lock().map_err(|e| e.to_string())?;
    let conn = guard.as_ref().ok_or_else(|| "local database unavailable".to_string())?;
    let reason_codes = discount_cache::list_reason_codes(conn).map_err(|e| e.to_string())?;
    let limits = discount_cache::get_limits(conn).map_err(|e| e.to_string())?;
    Ok(DiscountSettings { reason_codes, limits })
}
