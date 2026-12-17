//! P1-13 (offline half): this restaurant's refund reason codes — same
//! reasoning and shape as void_cache.rs, for refunds instead of voids.
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use std::fmt;

#[derive(Debug)]
pub enum RefundCacheError {
    Db(rusqlite::Error),
    Parse(String),
}

impl fmt::Display for RefundCacheError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            RefundCacheError::Db(e) => write!(f, "refund cache storage error: {e}"),
            RefundCacheError::Parse(detail) => write!(f, "refund cache: couldn't parse snapshot content: {detail}"),
        }
    }
}

impl std::error::Error for RefundCacheError {}

impl From<rusqlite::Error> for RefundCacheError {
    fn from(e: rusqlite::Error) -> Self {
        RefundCacheError::Db(e)
    }
}

#[derive(Deserialize)]
struct SnapshotRefundReasonCode {
    code: String,
    label: String,
}

#[derive(Deserialize)]
struct SnapshotRefundSettings {
    #[serde(rename = "reasonCodes", default)]
    reason_codes: Vec<SnapshotRefundReasonCode>,
}

#[derive(Deserialize)]
struct SnapshotContent {
    #[serde(rename = "refundSettings")]
    refund_settings: Option<SnapshotRefundSettings>,
}

/// Wholesale replace (rule 11) — never a merge, same as void_cache::ingest_snapshot.
pub fn ingest_snapshot(conn: &mut Connection, content_json: &str) -> Result<usize, RefundCacheError> {
    let content: SnapshotContent = serde_json::from_str(content_json).map_err(|e| RefundCacheError::Parse(e.to_string()))?;
    let Some(settings) = content.refund_settings else {
        return Ok(0);
    };

    let tx = conn.transaction()?;
    tx.execute("DELETE FROM offline_refund_reason_codes", [])?;
    for code in &settings.reason_codes {
        tx.execute("INSERT INTO offline_refund_reason_codes (code, label) VALUES (?1, ?2)", (&code.code, &code.label))?;
    }
    let count = settings.reason_codes.len();
    tx.commit()?;
    Ok(count)
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RefundReasonCode {
    pub code: String,
    pub label: String,
}

pub fn list_reason_codes(conn: &Connection) -> rusqlite::Result<Vec<RefundReasonCode>> {
    let mut stmt = conn.prepare("SELECT code, label FROM offline_refund_reason_codes ORDER BY label")?;
    let rows = stmt.query_map([], |row| Ok(RefundReasonCode { code: row.get(0)?, label: row.get(1)? }))?;
    rows.collect()
}

/// The Rust-side mirror of RefundsService.requireActiveReasonCode's own check.
pub fn is_valid_reason_code(conn: &Connection, code: &str) -> rusqlite::Result<bool> {
    conn.query_row("SELECT EXISTS(SELECT 1 FROM offline_refund_reason_codes WHERE code = ?1)", [code], |row| row.get(0))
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
        conn.execute("INSERT INTO offline_refund_reason_codes (code, label) VALUES ('stale', 'Stale')", []).unwrap();

        let content = r#"{"refundSettings":{"reasonCodes":[{"code":"item_quality","label":"Item quality issue"}]}}"#;
        let count = ingest_snapshot(&mut conn, content).unwrap();
        assert_eq!(count, 1);

        let codes = list_reason_codes(&conn).unwrap();
        assert_eq!(codes, vec![RefundReasonCode { code: "item_quality".to_string(), label: "Item quality issue".to_string() }]);
    }

    #[test]
    fn missing_refund_settings_in_the_snapshot_leaves_the_existing_cache_untouched() {
        let mut conn = test_conn();
        ingest_snapshot(&mut conn, r#"{"refundSettings":{"reasonCodes":[{"code":"a","label":"A"}]}}"#).unwrap();
        ingest_snapshot(&mut conn, r#"{}"#).unwrap();

        assert_eq!(list_reason_codes(&conn).unwrap().len(), 1);
    }

    #[test]
    fn is_valid_reason_code_checks_against_the_synced_set() {
        let mut conn = test_conn();
        ingest_snapshot(&mut conn, r#"{"refundSettings":{"reasonCodes":[{"code":"a","label":"A"}]}}"#).unwrap();

        assert!(is_valid_reason_code(&conn, "a").unwrap());
        assert!(!is_valid_reason_code(&conn, "made-up").unwrap());
    }
}
