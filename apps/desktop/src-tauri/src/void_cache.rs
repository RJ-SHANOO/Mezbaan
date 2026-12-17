//! P1-13 (offline half): this restaurant's void reason codes, synced down
//! from P1-27's signed snapshot so a pre-checkout cart-line void can check
//! a reason code is still valid with no network call — the same "only
//! active codes are worth syncing" reasoning as discount_cache.rs. No
//! limits table like discount's: a void's approval requirement comes from
//! local fired-state, not a synced threshold.
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use std::fmt;

#[derive(Debug)]
pub enum VoidCacheError {
    Db(rusqlite::Error),
    Parse(String),
}

impl fmt::Display for VoidCacheError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            VoidCacheError::Db(e) => write!(f, "void cache storage error: {e}"),
            VoidCacheError::Parse(detail) => write!(f, "void cache: couldn't parse snapshot content: {detail}"),
        }
    }
}

impl std::error::Error for VoidCacheError {}

impl From<rusqlite::Error> for VoidCacheError {
    fn from(e: rusqlite::Error) -> Self {
        VoidCacheError::Db(e)
    }
}

#[derive(Deserialize)]
struct SnapshotVoidReasonCode {
    code: String,
    label: String,
}

#[derive(Deserialize)]
struct SnapshotVoidSettings {
    #[serde(rename = "reasonCodes", default)]
    reason_codes: Vec<SnapshotVoidReasonCode>,
}

#[derive(Deserialize)]
struct SnapshotContent {
    #[serde(rename = "voidSettings")]
    void_settings: Option<SnapshotVoidSettings>,
}

/// Wholesale replace (rule 11) — never a merge, same as
/// discount_cache::ingest_snapshot. A snapshot with no `voidSettings` at
/// all (an older server) leaves the existing cache untouched.
pub fn ingest_snapshot(conn: &mut Connection, content_json: &str) -> Result<usize, VoidCacheError> {
    let content: SnapshotContent = serde_json::from_str(content_json).map_err(|e| VoidCacheError::Parse(e.to_string()))?;
    let Some(settings) = content.void_settings else {
        return Ok(0);
    };

    let tx = conn.transaction()?;
    tx.execute("DELETE FROM offline_void_reason_codes", [])?;
    for code in &settings.reason_codes {
        tx.execute("INSERT INTO offline_void_reason_codes (code, label) VALUES (?1, ?2)", (&code.code, &code.label))?;
    }
    let count = settings.reason_codes.len();
    tx.commit()?;
    Ok(count)
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct VoidReasonCode {
    pub code: String,
    pub label: String,
}

pub fn list_reason_codes(conn: &Connection) -> rusqlite::Result<Vec<VoidReasonCode>> {
    let mut stmt = conn.prepare("SELECT code, label FROM offline_void_reason_codes ORDER BY label")?;
    let rows = stmt.query_map([], |row| Ok(VoidReasonCode { code: row.get(0)?, label: row.get(1)? }))?;
    rows.collect()
}

/// Whether `code` is still a known, synced reason code — the Rust-side
/// mirror of VoidsService.requireActiveReasonCode's own check.
pub fn is_valid_reason_code(conn: &Connection, code: &str) -> rusqlite::Result<bool> {
    conn.query_row("SELECT EXISTS(SELECT 1 FROM offline_void_reason_codes WHERE code = ?1)", [code], |row| row.get(0))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_conn() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(include_str!("../migrations/0003_manager_pin_offline.sql")).unwrap();
        conn.execute_batch(include_str!("../migrations/0015_void_refund_settings.sql")).unwrap();
        conn
    }

    #[test]
    fn ingest_snapshot_replaces_reason_codes_wholesale() {
        let mut conn = test_conn();
        conn.execute("INSERT INTO offline_void_reason_codes (code, label) VALUES ('stale', 'Stale')", []).unwrap();

        let content = r#"{"voidSettings":{"reasonCodes":[{"code":"customer_changed_mind","label":"Customer changed mind"}]}}"#;
        let count = ingest_snapshot(&mut conn, content).unwrap();
        assert_eq!(count, 1);

        let codes = list_reason_codes(&conn).unwrap();
        assert_eq!(codes, vec![VoidReasonCode { code: "customer_changed_mind".to_string(), label: "Customer changed mind".to_string() }]);
    }

    #[test]
    fn missing_void_settings_in_the_snapshot_leaves_the_existing_cache_untouched() {
        let mut conn = test_conn();
        ingest_snapshot(&mut conn, r#"{"voidSettings":{"reasonCodes":[{"code":"a","label":"A"}]}}"#).unwrap();
        ingest_snapshot(&mut conn, r#"{}"#).unwrap();

        assert_eq!(list_reason_codes(&conn).unwrap().len(), 1);
    }

    #[test]
    fn is_valid_reason_code_checks_against_the_synced_set() {
        let mut conn = test_conn();
        ingest_snapshot(&mut conn, r#"{"voidSettings":{"reasonCodes":[{"code":"a","label":"A"}]}}"#).unwrap();

        assert!(is_valid_reason_code(&conn, "a").unwrap());
        assert!(!is_valid_reason_code(&conn, "made-up").unwrap());
    }
}
