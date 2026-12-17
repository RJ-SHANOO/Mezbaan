//! P1-13: the frontend's entry points for voiding a cart line before checkout.
use crate::cart_void::{self, VoidCartLineInput, VoidCartLineOutcome};
use crate::db::DbState;
use crate::void_cache::{self, VoidReasonCode};
use tauri::State;

#[tauri::command]
pub fn void_cart_line(db_state: State<DbState>, actor_user_id: String, idempotency_key: String, input: VoidCartLineInput) -> Result<VoidCartLineOutcome, String> {
    let mut guard = db_state.0.lock().map_err(|e| e.to_string())?;
    let conn = guard.as_mut().ok_or_else(|| "local database unavailable".to_string())?;
    cart_void::void_cart_line(conn, &actor_user_id, &idempotency_key, &input).map_err(|e| e.to_string())
}

/// P1-13: the void button's own data — reason codes to pick from, read
/// once. No limits/approval threshold here, unlike discount's own
/// settings — a void's approval requirement comes from whether the line
/// was already fired, not a synced limit.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VoidSettings {
    pub reason_codes: Vec<VoidReasonCode>,
}

#[tauri::command]
pub fn get_void_settings(db_state: State<DbState>) -> Result<VoidSettings, String> {
    let guard = db_state.0.lock().map_err(|e| e.to_string())?;
    let conn = guard.as_ref().ok_or_else(|| "local database unavailable".to_string())?;
    let reason_codes = void_cache::list_reason_codes(conn).map_err(|e| e.to_string())?;
    Ok(VoidSettings { reason_codes })
}
