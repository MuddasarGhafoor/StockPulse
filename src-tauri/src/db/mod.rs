pub mod schema;
pub mod seed;

use rusqlite::{Connection, OpenFlags};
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
    // Write beside the destination and rename at the end, so a failed backup
    // never destroys the good one it was meant to replace.
    let partial = with_suffix(dest, ".partial");
    remove_if_exists(&partial)?;

    let result = write_backup(conn, &partial, password)
        .and_then(|_| check_backup(&partial, password))
        .and_then(|_| Ok(std::fs::rename(&partial, dest)?));
    if result.is_err() {
        let _ = std::fs::remove_file(&partial);
    }
    result
}

fn write_backup(conn: &Connection, dest: &Path, password: &str) -> AppResult<()> {
    let dest_str = dest.to_string_lossy().replace('\'', "''");
    let pass = password.replace('\'', "''");
    let version: i32 = conn.query_row("PRAGMA user_version", [], |r| r.get(0))?;

    conn.execute(
        &format!("ATTACH DATABASE '{dest_str}' AS backup KEY '{pass}'"),
        [],
    )?;
    // sqlcipher_export copies every table but not `user_version`. Without it a
    // restored database looks brand new and the migrations run a second time.
    let result = conn
        .query_row("SELECT sqlcipher_export('backup')", [], |_| Ok(()))
        .and_then(|_| conn.execute_batch(&format!("PRAGMA backup.user_version = {version}")));
    conn.execute("DETACH DATABASE backup", [])?;
    result?;
    Ok(())
}

/// Prove a freshly written backup opens with its password and holds the shop.
fn check_backup(path: &Path, password: &str) -> AppResult<()> {
    let (backup, _) = open_backup(path, password)?;
    let healthy: String = backup.query_row("PRAGMA quick_check(1)", [], |r| r.get(0))?;
    if healthy != "ok" {
        return Err(AppError::internal("The backup could not be verified."));
    }
    Ok(())
}

/// Open a backup and work out its schema version, refusing anything that is
/// not a StockPulse shop.
fn open_backup(path: &Path, password: &str) -> AppResult<(Connection, i32)> {
    let wrong = || {
        AppError::validation("Incorrect backup password, or the file is not a StockPulse backup.")
    };
    // No CREATE flag: a missing file must be an error, not a new empty database.
    let src = Connection::open_with_flags(
        path,
        OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .map_err(|_| AppError::validation("That backup file could not be opened."))?;
    src.pragma_update(None, "key", password).map_err(|_| wrong())?;
    src.query_row("SELECT count(*) FROM sqlite_master", [], |r| {
        r.get::<_, i64>(0)
    })
    .map_err(|_| wrong())?;

    let tables: i64 = src.query_row(
        "SELECT count(*) FROM sqlite_master WHERE type = 'table'
           AND name IN ('shop_settings', 'users', 'laptop_units', 'sales', 'audit_log')",
        [],
        |r| r.get(0),
    )?;
    if tables != 5 || !is_initialised(&src)? {
        return Err(AppError::validation(
            "That file is not a StockPulse backup, or it holds no shop.",
        ));
    }

    let mut version: i32 = src.query_row("PRAGMA user_version", [], |r| r.get(0))?;
    if version == 0 {
        // Backups made before the version was copied across are all schema 1.
        version = 1;
    }
    if version > schema::LATEST_VERSION {
        return Err(AppError::validation(
            "This backup was made by a newer version of StockPulse. Update the app, then restore it.",
        ));
    }
    Ok((src, version))
}

/// The shop's data as it was before a restore, kept so it can be put back.
pub struct PreviousData {
    live: PathBuf,
    kept: Option<PathBuf>,
}

impl PreviousData {
    /// Undo the swap: throw away the restored copy and bring the old file back.
    pub fn put_back(&self) -> AppResult<()> {
        remove_if_exists(&with_suffix(&self.live, "-wal"))?;
        remove_if_exists(&with_suffix(&self.live, "-shm"))?;
        if let Some(kept) = &self.kept {
            std::fs::rename(kept, &self.live)?;
            let wal = with_suffix(kept, "-wal");
            if wal.exists() {
                std::fs::rename(wal, with_suffix(&self.live, "-wal"))?;
            }
        }
        Ok(())
    }
}

/// Read a password-protected backup and put it in place of the live database.
///
/// The live connection must be closed first. The backup is copied, upgraded and
/// checked in a separate file, so nothing is touched until it is known to be
/// good, and the replaced database is kept beside the new one.
pub fn import_encrypted_copy(
    live_path: &Path,
    backup_path: &Path,
    password: &str,
    live_key: &DbKey,
) -> AppResult<PreviousData> {
    let staging = with_suffix(live_path, ".restoring");
    let clear_staging = || {
        for suffix in ["", "-wal", "-shm", "-journal"] {
            let _ = std::fs::remove_file(with_suffix(&staging, suffix));
        }
    };
    clear_staging();

    let prepared = prepare_restore(&staging, backup_path, password, live_key);
    if prepared.is_err() {
        clear_staging();
        prepared?;
    }

    let kept = if live_path.exists() {
        let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S");
        let kept = live_path.with_file_name(format!("stockpulse-before-restore-{stamp}.db"));
        std::fs::rename(live_path, &kept)?;
        // The write-ahead log can hold sales the main file does not have yet.
        let wal = with_suffix(live_path, "-wal");
        if wal.exists() {
            std::fs::rename(wal, with_suffix(&kept, "-wal"))?;
        }
        Some(kept)
    } else {
        remove_if_exists(&with_suffix(live_path, "-wal"))?;
        None
    };
    remove_if_exists(&with_suffix(live_path, "-shm"))?;

    let previous = PreviousData {
        live: live_path.to_path_buf(),
        kept,
    };
    if let Err(e) = std::fs::rename(&staging, live_path) {
        previous.put_back()?;
        clear_staging();
        return Err(e.into());
    }
    Ok(previous)
}

fn prepare_restore(
    staging: &Path,
    backup_path: &Path,
    password: &str,
    live_key: &DbKey,
) -> AppResult<()> {
    let (src, version) = open_backup(backup_path, password)?;
    // The backup is opened without permission to create files, and an attached
    // database follows the same rule, so the empty file has to exist already.
    std::fs::File::create(staging)?;
    let staging_str = staging.to_string_lossy().replace('\'', "''");
    let key_pragma = live_key.as_pragma_value();

    src.execute(
        &format!("ATTACH DATABASE '{staging_str}' AS restored KEY \"{key_pragma}\""),
        [],
    )?;
    let exported = src
        .query_row("SELECT sqlcipher_export('restored')", [], |_| Ok(()))
        .and_then(|_| src.execute_batch(&format!("PRAGMA restored.user_version = {version}")));
    src.execute("DETACH DATABASE restored", [])?;
    exported?;
    drop(src);

    // Upgrade and check the copy before it goes anywhere near the live file.
    let mut copy = open_encrypted(staging, live_key)?;
    migrate(&mut copy)?;
    let healthy: String = copy.query_row("PRAGMA quick_check(1)", [], |r| r.get(0))?;
    if healthy != "ok" {
        return Err(AppError::validation("That backup file is damaged."));
    }
    copy.close().map_err(|(_, e)| AppError::Database(e))?;
    Ok(())
}

/// `shop.db` + `-wal` gives `shop.db-wal`, the way SQLite names its side files.
fn with_suffix(path: &Path, suffix: &str) -> PathBuf {
    let mut name = path.as_os_str().to_os_string();
    name.push(suffix);
    PathBuf::from(name)
}

fn remove_if_exists(path: &Path) -> AppResult<()> {
    match std::fs::remove_file(path) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e.into()),
    }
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
