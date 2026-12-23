pub mod schema;
pub mod seed;

use rusqlite::Connection;
use std::path::{Path, PathBuf};

use crate::error::{AppError, AppResult};
use crate::security::DbKey;

pub const DB_FILE_NAME: &str = "stockpulse.db";

pub fn db_path(data_dir: &Path) -> PathBuf {
    data_dir.join(DB_FILE_NAME)
}

/// Open the encrypted database, applying the key before any other statement.
///
/// SQLCipher requires `PRAGMA key` to be the first thing executed on the
/// connection; anything else first would try to read the header as plaintext.
pub fn open_encrypted(path: &Path, key: &DbKey) -> AppResult<Connection> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }

    let conn = Connection::open(path)?;
    conn.pragma_update(None, "key", key.as_pragma_value())
        .map_err(|_| AppError::DatabaseLocked)?;

    // Touching the schema proves the key was correct. On a wrong key SQLCipher
    // reports "file is not a database" rather than a dedicated error.
    let ok: Result<i64, _> = conn.query_row("SELECT count(*) FROM sqlite_master", [], |r| r.get(0));
    if ok.is_err() {
        return Err(AppError::DatabaseLocked);
    }

    conn.execute_batch(
        "PRAGMA foreign_keys = ON;
         PRAGMA journal_mode = WAL;
         PRAGMA synchronous = FULL;
         PRAGMA busy_timeout = 5000;",
    )?;

    Ok(conn)
}

/// Apply any migrations the database has not seen yet.
pub fn migrate(conn: &mut Connection) -> AppResult<()> {
    let current: i32 = conn.query_row("PRAGMA user_version", [], |r| r.get(0))?;

    if current > schema::LATEST_VERSION {
        return Err(AppError::internal(format!(
            "This database was created by a newer version of StockPulse (schema v{current}). \
             Please update the application before opening it."
        )));
    }

    for migration in schema::MIGRATIONS {
        if migration.version <= current {
            continue;
        }
        let tx = conn.transaction()?;
        tx.execute_batch(migration.sql)?;
        // PRAGMA does not accept bound parameters.
        tx.pragma_update(None, "user_version", migration.version)?;
        tx.commit()?;
    }

    Ok(())
}

/// True once the setup wizard has created the shop profile and owner account.
pub fn is_initialised(conn: &Connection) -> AppResult<bool> {
    let has_table: i64 = conn.query_row(
        "SELECT count(*) FROM sqlite_master WHERE type='table' AND name='shop_settings'",
        [],
        |r| r.get(0),
    )?;
    if has_table == 0 {
        return Ok(false);
    }
    let shops: i64 = conn.query_row("SELECT count(*) FROM shop_settings", [], |r| r.get(0))?;
    let users: i64 = conn.query_row("SELECT count(*) FROM users", [], |r| r.get(0))?;
    Ok(shops > 0 && users > 0)
}

/// Re-encrypt a copy of the database under a user-chosen password.
///
/// The live database is locked with a machine-bound key, which would make a
/// backup useless on a replacement PC. Backups therefore carry their own
/// password so a shop can restore onto new hardware.
pub fn export_encrypted_copy(conn: &Connection, dest: &Path, password: &str) -> AppResult<()> {
    if dest.exists() {
        std::fs::remove_file(dest)?;
    }
    let dest_str = dest.to_string_lossy().replace('\'', "''");
    let pass = password.replace('\'', "''");

    conn.execute(
        &format!("ATTACH DATABASE '{dest_str}' AS backup KEY '{pass}'"),
        [],
    )?;
    let result = conn.query_row("SELECT sqlcipher_export('backup')", [], |_| Ok(()));
    conn.execute("DETACH DATABASE backup", [])?;
    result?;
    Ok(())
}

/// Read a password-protected backup and copy it over the live database.
pub fn import_encrypted_copy(
    live_path: &Path,
    backup_path: &Path,
    password: &str,
    live_key: &DbKey,
) -> AppResult<()> {
    let src = Connection::open(backup_path)?;
    src.pragma_update(None, "key", password)
        .map_err(|_| AppError::validation("Incorrect backup password."))?;
    src.query_row("SELECT count(*) FROM sqlite_master", [], |r| {
        r.get::<_, i64>(0)
    })
    .map_err(|_| AppError::validation("Incorrect backup password, or the file is not a StockPulse backup."))?;

    // Write to a temporary file first so a failure never destroys the live data.
    let staging = live_path.with_extension("restore-tmp");
    if staging.exists() {
        std::fs::remove_file(&staging)?;
    }
    let staging_str = staging.to_string_lossy().replace('\'', "''");
    let key_pragma = live_key.as_pragma_value();

    src.execute(
        &format!("ATTACH DATABASE '{staging_str}' AS restored KEY \"{key_pragma}\""),
        [],
    )?;
    let exported = src.query_row("SELECT sqlcipher_export('restored')", [], |_| Ok(()));
    src.execute("DETACH DATABASE restored", [])?;
    exported?;
    drop(src);

    // Swap in the restored copy.
    let _ = std::fs::remove_file(live_path.with_extension("db-wal"));
    let _ = std::fs::remove_file(live_path.with_extension("db-shm"));
    std::fs::rename(&staging, live_path)?;
    Ok(())
}

/// `SELECT ... WHERE id = ?` helper returning `NotFound` instead of an Option.
pub fn require_found<T>(value: Option<T>, what: &str) -> AppResult<T> {
    value.ok_or_else(|| AppError::not_found(format!("{what} was not found.")))
}

/// Current timestamp in the ISO-8601 form used throughout the schema.
pub fn now_iso() -> String {
    chrono::Local::now().format("%Y-%m-%dT%H:%M:%S").to_string()
}

/// Today's date as `YYYY-MM-DD`.
pub fn today_iso() -> String {
    chrono::Local::now().format("%Y-%m-%d").to_string()
}
