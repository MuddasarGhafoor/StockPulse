//! Automatic backups, and restoring onto a computer that has no shop yet.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use tauri::State;

use super::admin::{check_backup_folder, check_backup_password, replace_with_backup};
use super::{audit, clean, meta, push_notification, set_meta, setup::ensure_db_open};
use crate::db::{self, now_iso, today_iso};
use crate::error::{AppError, AppResult};
use crate::state::{perm, AppState};
use crate::with_db;

const ENABLED: &str = "auto_backup.enabled";
const FOLDER: &str = "auto_backup.folder";
/// Readable only through the encrypted database it protects a copy of.
const PASSWORD: &str = "auto_backup.password";
const KEEP: &str = "auto_backup.keep";
const LAST_RUN: &str = "auto_backup.last_run";
const LAST_ERROR: &str = "auto_backup.last_error";

const FILE_START: &str = "StockPulse-auto-";
const FILE_END: &str = ".spbak";
const DEFAULT_KEEP: i64 = 14;
/// Today's file is replaced with a fresh one this often while the app is open.
const REFRESH_HOURS: i64 = 3;

#[derive(Debug, Serialize)]
pub struct AutoBackup {
    pub enabled: bool,
    pub folder: Option<String>,
    pub keep: i64,
    pub has_password: bool,
    pub last_run: Option<String>,
    pub last_error: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct AutoBackupInput {
    pub enabled: bool,
    pub folder: Option<String>,
    /// Left empty to keep the saved one.
    pub password: Option<String>,
    pub keep: i64,
}

fn load(conn: &rusqlite::Connection) -> AppResult<AutoBackup> {
    Ok(AutoBackup {
        enabled: meta(conn, ENABLED)?.as_deref() == Some("1"),
        folder: meta(conn, FOLDER)?,
        keep: meta(conn, KEEP)?.and_then(|k| k.parse().ok()).unwrap_or(DEFAULT_KEEP),
        has_password: meta(conn, PASSWORD)?.is_some(),
        last_run: meta(conn, LAST_RUN)?,
        last_error: meta(conn, LAST_ERROR)?,
    })
}

#[tauri::command]
pub fn get_auto_backup(state: State<'_, AppState>) -> AppResult<AutoBackup> {
    get_auto_backup_impl(&state)
}

pub fn get_auto_backup_impl(state: &AppState) -> AppResult<AutoBackup> {
    state.current_session()?.require(perm::BACKUP_MANAGE)?;
    with_db!(state, |conn| { load(conn) })
}

#[tauri::command]
pub fn set_auto_backup(state: State<'_, AppState>, input: AutoBackupInput) -> AppResult<AutoBackup> {
    set_auto_backup_impl(&state, input)
}

pub fn set_auto_backup_impl(state: &AppState, input: AutoBackupInput) -> AppResult<AutoBackup> {
    let session = state.current_session()?;
    session.require(perm::BACKUP_MANAGE)?;
    if !(1..=365).contains(&input.keep) {
        return Err(AppError::validation("Keep between 1 and 365 backups."));
    }
    let folder = clean(input.folder);
    let password = input.password.filter(|p| !p.is_empty());
    if let Some(password) = &password {
        check_backup_password(password)?;
    }

    with_db!(state, |conn| {
        if input.enabled {
            let Some(folder) = &folder else {
                return Err(AppError::validation("Choose a folder for the backups."));
            };
            check_backup_folder(state, Path::new(folder))?;
            if password.is_none() && meta(conn, PASSWORD)?.is_none() {
                return Err(AppError::validation("Choose a password for the backups."));
            }
        }
        let tx = conn.transaction()?;
        set_meta(&tx, ENABLED, Some(if input.enabled { "1" } else { "0" }))?;
        set_meta(&tx, FOLDER, folder.as_deref())?;
        set_meta(&tx, KEEP, Some(&input.keep.to_string()))?;
        if let Some(password) = &password {
            set_meta(&tx, PASSWORD, Some(password))?;
        }
        set_meta(&tx, LAST_ERROR, None)?;
        tx.commit()?;
        audit(
            conn,
            Some(&session),
            "backup.automatic",
            "database",
            None,
            Some(if input.enabled { "on" } else { "off" }.into()),
        );
        load(conn)
    })
}

/// Make the automatic backup if it is time for one, or right away with `now`.
/// Returns the file that was written. Runs off the main thread, because
/// writing a backup takes a moment.
#[tauri::command(async)]
pub fn run_auto_backup(state: State<'_, AppState>, now: bool) -> AppResult<Option<String>> {
    run_auto_backup_impl(&state, now)
}

pub fn run_auto_backup_impl(state: &AppState, now: bool) -> AppResult<Option<String>> {
    if now {
        state.current_session()?.require(perm::BACKUP_MANAGE)?;
    } else {
        // An idle, locked shop is the best moment for a backup.
        state.session_behind_lock()?;
    }

    with_db!(state, |conn| {
        let settings = load(conn)?;
        if !settings.enabled || (!now && !is_due(settings.last_run.as_deref())) {
            return Ok(None);
        }
        let folder = PathBuf::from(settings.folder.unwrap_or_default());
        let password = meta(conn, PASSWORD)?.unwrap_or_default();
        let file = folder.join(format!("{FILE_START}{}{FILE_END}", today_iso()));

        let result = check_backup_folder(state, &folder)
            .and_then(|_| check_backup_password(&password))
            .and_then(|_| db::export_encrypted_copy(conn, &file, &password));
        match result {
            Ok(()) => {
                set_meta(conn, LAST_RUN, Some(&now_iso()))?;
                set_meta(conn, LAST_ERROR, None)?;
                remove_old(&folder, settings.keep as usize);
                Ok(Some(file.to_string_lossy().into_owned()))
            }
            Err(e) => {
                set_meta(conn, LAST_ERROR, Some(&e.to_string()))?;
                push_notification(
                    conn,
                    "backup_failed",
                    "critical",
                    "Automatic backup failed",
                    Some(&format!("{e} Check Settings, Data.")),
                    None,
                    None,
                    &format!("backup_failed:{}", today_iso()),
                );
                Err(e)
            }
        }
    })
}

fn is_due(last_run: Option<&str>) -> bool {
    let parsed = last_run
        .and_then(|t| chrono::NaiveDateTime::parse_from_str(t, "%Y-%m-%dT%H:%M:%S").ok());
    let Some(last) = parsed else { return true };
    let now = chrono::Local::now().naive_local();
    // A clock that was set back must not stop the backups.
    last.date() != now.date() || last > now || now - last >= chrono::Duration::hours(REFRESH_HOURS)
}

/// Only files named exactly like ours are ever removed.
fn is_auto_backup(name: &str) -> bool {
    name.strip_prefix(FILE_START)
        .and_then(|rest| rest.strip_suffix(FILE_END))
        .is_some_and(|date| {
            date.len() == 10 && chrono::NaiveDate::parse_from_str(date, "%Y-%m-%d").is_ok()
        })
}

fn remove_old(folder: &Path, keep: usize) {
    let Ok(entries) = std::fs::read_dir(folder) else { return };
    let mut names: Vec<String> = entries
        .flatten()
        .filter_map(|e| e.file_name().into_string().ok())
        .filter(|name| is_auto_backup(name))
        .collect();
    names.sort_unstable_by(|a, b| b.cmp(a));
    for name in names.iter().skip(keep.max(1)) {
        let _ = std::fs::remove_file(folder.join(name));
    }
}

/// Restore without signing in, for a new computer or a database that can no
/// longer be opened. A working shop is never replaced this way.
#[tauri::command(async)]
pub fn restore_first_run(state: State<'_, AppState>, source: String, password: String) -> AppResult<()> {
    restore_first_run_impl(&state, source, password)
}

pub fn restore_first_run_impl(state: &AppState, source: String, password: String) -> AppResult<()> {
    match ensure_db_open(state) {
        Ok(()) => {
            let in_use = with_db!(state, |conn| { db::is_initialised(conn) })?;
            if in_use {
                return Err(AppError::conflict(
                    "This shop is already set up. Sign in and restore from Settings instead.",
                ));
            }
        }
        Err(AppError::DatabaseLocked | AppError::KeyMissing) => {}
        Err(e) => return Err(e),
    }
    replace_with_backup(state, &source, &password)
}

#[cfg(test)]
mod tests {
    use super::is_auto_backup;

    #[test]
    fn only_our_own_files_count_as_automatic_backups() {
        assert!(is_auto_backup("StockPulse-auto-2026-12-23.spbak"));
        for other in [
            "stockpulse-backup-2026-12-23.spbak",
            "StockPulse-auto-2026-12-23 (1).spbak",
            "StockPulse-auto-2026-99-23.spbak",
            "StockPulse-auto-important.spbak",
            "StockPulse-auto-2026-12-23.spbak.partial",
        ] {
            assert!(!is_auto_backup(other), "{other}");
        }
    }
}
