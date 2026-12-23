pub mod admin;
pub mod auth;
pub mod backup;
pub mod cash;
pub mod finance;
pub mod import;
pub mod insights;
pub mod inventory;
pub mod sales;
pub mod setup;
pub mod warranty;

use rusqlite::{Connection, OptionalExtension};
use serde::Serialize;

use crate::db::now_iso;
use crate::error::AppResult;
use crate::state::Session;

/// Write an audit entry. Auditing must never break the operation that
/// triggered it, so failures here are swallowed after being recorded.
pub fn audit(
    conn: &Connection,
    session: Option<&Session>,
    action: &str,
    entity_type: &str,
    entity_id: Option<i64>,
    details: Option<String>,
) {
    let (uid, uname) = match session {
        Some(s) => (Some(s.user_id), Some(s.username.clone())),
        None => (None, None),
    };
    let _ = conn.execute(
        "INSERT INTO audit_log (user_id, username, action, entity_type, entity_id, details, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        rusqlite::params![uid, uname, action, entity_type, entity_id, details, now_iso()],
    );
}

/// Claim the next number in one of the shop's counters and return the formatted
/// document reference. Must be called inside the caller's transaction so a
/// crash cannot burn an invoice number.
pub fn next_document_number(
    conn: &Connection,
    prefix_column: &str,
    counter_column: &str,
) -> AppResult<String> {
    let prefix: String = conn.query_row(
        &format!("SELECT {prefix_column} FROM shop_settings WHERE id = 1"),
        [],
        |r| r.get(0),
    )?;
    let number: i64 = conn.query_row(
        &format!("SELECT {counter_column} FROM shop_settings WHERE id = 1"),
        [],
        |r| r.get(0),
    )?;
    conn.execute(
        &format!("UPDATE shop_settings SET {counter_column} = {counter_column} + 1 WHERE id = 1"),
        [],
    )?;
    Ok(format!("{prefix}-{number:05}"))
}

/// Raise a notification, ignoring duplicates via `dedupe_key`.
pub fn push_notification(
    conn: &Connection,
    kind: &str,
    severity: &str,
    title: &str,
    body: Option<&str>,
    entity_type: Option<&str>,
    entity_id: Option<i64>,
    dedupe_key: &str,
) {
    let _ = conn.execute(
        "INSERT OR IGNORE INTO notifications
            (kind, severity, title, body, entity_type, entity_id, dedupe_key, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        rusqlite::params![
            kind,
            severity,
            title,
            body,
            entity_type,
            entity_id,
            dedupe_key,
            now_iso()
        ],
    );
}

/// Read one value from the key/value table.
pub fn meta(conn: &Connection, key: &str) -> AppResult<Option<String>> {
    Ok(conn
        .query_row("SELECT value FROM app_meta WHERE key = ?1", [key], |r| r.get(0))
        .optional()?)
}

/// Store one value in the key/value table, or remove it.
pub fn set_meta(conn: &Connection, key: &str, value: Option<&str>) -> AppResult<()> {
    match value {
        Some(value) => conn.execute(
            "INSERT INTO app_meta (key, value) VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            [key, value],
        )?,
        None => conn.execute("DELETE FROM app_meta WHERE key = ?1", [key])?,
    };
    Ok(())
}

/// Whether the employees module is switched on for this shop.
pub fn employees_enabled(conn: &Connection) -> AppResult<bool> {
    let value: Option<i64> = conn
        .query_row(
            "SELECT employees_enabled FROM shop_settings WHERE id = 1",
            [],
            |r| r.get(0),
        )
        .optional()?;
    Ok(value.unwrap_or(0) != 0)
}

/// A page of results plus the total count, so tables can paginate.
#[derive(Debug, Serialize)]
pub struct Page<T> {
    pub items: Vec<T>,
    pub total: i64,
    pub page: i64,
    pub page_size: i64,
}

impl<T> Page<T> {
    pub fn new(items: Vec<T>, total: i64, page: i64, page_size: i64) -> Self {
        Self {
            items,
            total,
            page,
            page_size,
        }
    }
}

/// Clamp paging inputs so a malformed request cannot ask for a million rows.
pub fn paging(page: Option<i64>, page_size: Option<i64>) -> (i64, i64, i64) {
    let page = page.unwrap_or(1).max(1);
    let size = page_size.unwrap_or(50).clamp(1, 500);
    let offset = (page - 1) * size;
    (page, size, offset)
}

/// Normalise optional text: trims, and turns empty strings into NULL.
pub fn clean(value: Option<String>) -> Option<String> {
    value
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
}

/// Build a `%term%` pattern with LIKE wildcards escaped.
pub fn like_pattern(term: &str) -> String {
    let escaped = term
        .replace('\\', "\\\\")
        .replace('%', "\\%")
        .replace('_', "\\_");
    format!("%{escaped}%")
}
