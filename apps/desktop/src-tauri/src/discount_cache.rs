//! P1-13 (offline half): this restaurant's discount reason codes and its
//! own-authority limit, synced down from P1-27's signed snapshot so a
//! discount applied at an offline checkout can decide — with no network
//! call — whether it needs a manager's approval, the same decision
//! DiscountsService.resolveDiscount makes online
//! (packages/nest-core/src/discounts.service.ts).
use rusqlite::{Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::fmt;

#[derive(Debug)]
pub enum DiscountCacheError {
    Db(rusqlite::Error),
    Parse(String),
}

impl fmt::Display for DiscountCacheError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            DiscountCacheError::Db(e) => write!(f, "discount cache storage error: {e}"),
            DiscountCacheError::Parse(detail) => write!(f, "discount cache: couldn't parse snapshot content: {detail}"),
        }
    }
}

impl std::error::Error for DiscountCacheError {}

impl From<rusqlite::Error> for DiscountCacheError {
    fn from(e: rusqlite::Error) -> Self {
        DiscountCacheError::Db(e)
    }
}

#[derive(Deserialize)]
struct SnapshotDiscountReasonCode {
    code: String,
    label: String,
}

#[derive(Deserialize)]
struct SnapshotDiscountSettings {
    #[serde(rename = "reasonCodes", default)]
    reason_codes: Vec<SnapshotDiscountReasonCode>,
    #[serde(rename = "maxUnapprovedPercentBasisPoints")]
    max_unapproved_percent_basis_points: Option<i64>,
    #[serde(rename = "maxUnapprovedAmountMinor")]
    max_unapproved_amount_minor: Option<String>,
}

#[derive(Deserialize)]
struct SnapshotContent {
    #[serde(rename = "discountSettings")]
    discount_settings: Option<SnapshotDiscountSettings>,
}

/// Wholesale replace (rule 11: for settings-like data, the server's version
/// wins) — never a merge, same as manager_pin_offline::ingest_snapshot and
/// menu_cache::ingest_snapshot. A snapshot with no `discountSettings` at all
/// (an older server, or a parse this version doesn't recognize) leaves the
/// existing cache untouched rather than wiping it.
pub fn ingest_snapshot(conn: &mut Connection, content_json: &str) -> Result<usize, DiscountCacheError> {
    let content: SnapshotContent = serde_json::from_str(content_json).map_err(|e| DiscountCacheError::Parse(e.to_string()))?;
    let Some(settings) = content.discount_settings else {
        return Ok(0);
    };

    let tx = conn.transaction()?;
    tx.execute("DELETE FROM offline_discount_reason_codes", [])?;
    for code in &settings.reason_codes {
        tx.execute(
            "INSERT INTO offline_discount_reason_codes (code, label) VALUES (?1, ?2)",
            (&code.code, &code.label),
        )?;
    }
    tx.execute(
        "INSERT INTO offline_discount_limits (id, max_unapproved_percent_basis_points, max_unapproved_amount_minor)
         VALUES (1, ?1, ?2)
         ON CONFLICT(id) DO UPDATE SET max_unapproved_percent_basis_points = excluded.max_unapproved_percent_basis_points,
                                        max_unapproved_amount_minor = excluded.max_unapproved_amount_minor",
        (settings.max_unapproved_percent_basis_points, &settings.max_unapproved_amount_minor),
    )?;
    let count = settings.reason_codes.len();
    tx.commit()?;
    Ok(count)
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DiscountReasonCode {
    pub code: String,
    pub label: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DiscountLimits {
    pub max_unapproved_percent_basis_points: Option<i64>,
    pub max_unapproved_amount_minor: Option<String>,
}

pub fn list_reason_codes(conn: &Connection) -> rusqlite::Result<Vec<DiscountReasonCode>> {
    let mut stmt = conn.prepare("SELECT code, label FROM offline_discount_reason_codes ORDER BY label")?;
    let rows = stmt.query_map([], |row| Ok(DiscountReasonCode { code: row.get(0)?, label: row.get(1)? }))?;
    rows.collect()
}

pub fn get_limits(conn: &Connection) -> rusqlite::Result<DiscountLimits> {
    let found = conn
        .query_row(
            "SELECT max_unapproved_percent_basis_points, max_unapproved_amount_minor FROM offline_discount_limits WHERE id = 1",
            [],
            |row| Ok(DiscountLimits { max_unapproved_percent_basis_points: row.get(0)?, max_unapproved_amount_minor: row.get(1)? }),
        )
        .optional()?;
    Ok(found.unwrap_or(DiscountLimits { max_unapproved_percent_basis_points: None, max_unapproved_amount_minor: None }))
}

/// Mirrors DiscountsService.resolveDiscount's own needsApproval logic exactly
/// (packages/nest-core/src/discounts.service.ts): a null limit means every
/// discount of that type needs approval — never silently permissive.
pub fn needs_approval(limits: &DiscountLimits, percent_basis_points: Option<i64>, discount_amount_minor: i128) -> bool {
    match percent_basis_points {
        Some(percent) => match limits.max_unapproved_percent_basis_points {
            None => true,
            Some(max) => percent > max,
        },
        None => match &limits.max_unapproved_amount_minor {
            None => true,
            Some(max) => match max.parse::<i128>() {
                Ok(max_val) => discount_amount_minor > max_val,
                Err(_) => true,
            },
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_conn() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(include_str!("../migrations/0003_manager_pin_offline.sql")).unwrap();
        conn.execute_batch(include_str!("../migrations/0013_discount_settings.sql")).unwrap();
        conn
    }

    #[test]
    fn ingest_snapshot_replaces_reason_codes_and_limits_wholesale() {
        let mut conn = test_conn();
        conn.execute("INSERT INTO offline_discount_reason_codes (code, label) VALUES ('stale', 'Stale')", []).unwrap();

        let content = r#"{"discountSettings":{"reasonCodes":[{"code":"loyalty","label":"Loyalty"}],"maxUnapprovedPercentBasisPoints":1000,"maxUnapprovedAmountMinor":"50000"}}"#;
        let count = ingest_snapshot(&mut conn, content).unwrap();
        assert_eq!(count, 1);

        let codes = list_reason_codes(&conn).unwrap();
        assert_eq!(codes, vec![DiscountReasonCode { code: "loyalty".to_string(), label: "Loyalty".to_string() }]);

        let limits = get_limits(&conn).unwrap();
        assert_eq!(limits.max_unapproved_percent_basis_points, Some(1000));
        assert_eq!(limits.max_unapproved_amount_minor, Some("50000".to_string()));
    }

    #[test]
    fn ingest_snapshot_re_running_updates_limits_rather_than_erroring_on_the_singleton_row() {
        let mut conn = test_conn();
        ingest_snapshot(&mut conn, r#"{"discountSettings":{"reasonCodes":[],"maxUnapprovedPercentBasisPoints":1000,"maxUnapprovedAmountMinor":null}}"#).unwrap();
        ingest_snapshot(&mut conn, r#"{"discountSettings":{"reasonCodes":[],"maxUnapprovedPercentBasisPoints":2000,"maxUnapprovedAmountMinor":null}}"#).unwrap();

        let limits = get_limits(&conn).unwrap();
        assert_eq!(limits.max_unapproved_percent_basis_points, Some(2000));
    }

    #[test]
    fn missing_discount_settings_in_the_snapshot_leaves_the_existing_cache_untouched() {
        let mut conn = test_conn();
        ingest_snapshot(&mut conn, r#"{"discountSettings":{"reasonCodes":[{"code":"a","label":"A"}],"maxUnapprovedPercentBasisPoints":500,"maxUnapprovedAmountMinor":null}}"#).unwrap();
        ingest_snapshot(&mut conn, r#"{}"#).unwrap();

        let codes = list_reason_codes(&conn).unwrap();
        assert_eq!(codes.len(), 1);
    }

    #[test]
    fn get_limits_with_nothing_synced_yet_defaults_to_always_needing_approval() {
        let conn = test_conn();
        let limits = get_limits(&conn).unwrap();
        assert_eq!(limits.max_unapproved_percent_basis_points, None);
        assert_eq!(limits.max_unapproved_amount_minor, None);
        assert!(needs_approval(&limits, Some(100), 0));
        assert!(needs_approval(&limits, None, 1));
    }

    #[test]
    fn needs_approval_matches_the_servers_own_two_branch_check() {
        let limits = DiscountLimits { max_unapproved_percent_basis_points: Some(1000), max_unapproved_amount_minor: Some("50000".to_string()) };

        assert!(!needs_approval(&limits, Some(1000), 0)); // exactly at the limit is fine
        assert!(needs_approval(&limits, Some(1001), 0)); // one basis point over needs approval
        assert!(!needs_approval(&limits, None, 50_000));
        assert!(needs_approval(&limits, None, 50_001));
    }
}
