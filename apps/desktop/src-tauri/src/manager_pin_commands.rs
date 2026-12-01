//! P4-02 (desktop till login): the frontend's entry points for the offline
//! staff picker and PIN verification `manager_pin_offline.rs` already built
//! (P1-27b) with no UI caller until now. The *online* login path (a real
//! JWT from `POST /auth/pin-login`) is a plain `fetch` the frontend's own
//! `auth-client.ts` makes directly — nothing Rust-side needs to do for
//! that half, since it's just an HTTP call, not local storage.
use crate::db::DbState;
use crate::manager_pin_offline::{self, PinVerifyOutcome, StaffMember};
use tauri::State;

#[tauri::command]
pub fn list_offline_staff(db_state: State<DbState>) -> Result<Vec<StaffMember>, String> {
    let guard = db_state.0.lock().map_err(|e| e.to_string())?;
    let conn = guard.as_ref().ok_or_else(|| "local database unavailable".to_string())?;
    manager_pin_offline::list_staff(conn).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn verify_offline_pin(db_state: State<DbState>, user_id: String, pin: String) -> Result<PinVerifyOutcome, String> {
    let guard = db_state.0.lock().map_err(|e| e.to_string())?;
    let conn = guard.as_ref().ok_or_else(|| "local database unavailable".to_string())?;
    manager_pin_offline::verify_pin(conn, &user_id, &pin).map_err(|e| e.to_string())
}
