//! Staff accounts, the audit trail, backups and demo data.

use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use tauri::State;

use super::{audit, clean, paging, setup::ensure_db_open, Page};
use crate::db::{self, now_iso};
use crate::error::{map_unique, AppError, AppResult};
use crate::money::Paisa;
use crate::security;
use crate::state::{effective_permissions, perm, AppState, Role, Session};
use crate::with_db;

// ---------------------------------------------------------------------------
// Users / employees
// ---------------------------------------------------------------------------

#[derive(Debug, Serialize)]
pub struct UserRow {
    pub id: i64,
    pub username: String,
    pub full_name: String,
    pub role: String,
    pub phone: Option<String>,
    pub cnic: Option<String>,
    pub address: Option<String>,
    pub city: Option<String>,
    pub position: Option<String>,
    pub salary_paisa: Paisa,
    pub hire_date: Option<String>,
    pub is_active: bool,
    pub last_login_at: Option<String>,
    pub permissions: Vec<String>,
    pub sales_count: i64,
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
pub struct UserInput {
    pub username: String,
    pub full_name: String,
    pub password: Option<String>,
    pub role: String,
    pub phone: Option<String>,
    pub cnic: Option<String>,
    pub address: Option<String>,
    pub city: Option<String>,
    pub position: Option<String>,
    pub salary_paisa: Paisa,
    pub hire_date: Option<String>,
    pub is_active: bool,
    /// Explicit permission overrides, e.g. `{"price.change": true}`.
    pub permission_overrides: Option<std::collections::HashMap<String, bool>>,
}

/// What each role may do before any per-person changes, for the permission
/// editor. The lists live only here, so the screen can never disagree.
#[tauri::command]
pub fn role_defaults() -> std::collections::HashMap<&'static str, Vec<&'static str>> {
    [Role::Owner, Role::Manager, Role::Salesman]
        .iter()
        .map(|role| (role.as_str(), role.defaults().to_vec()))
        .collect()
}

#[tauri::command]
pub fn list_users(state: State<'_, AppState>) -> AppResult<Vec<UserRow>> {
    list_users_impl(&state)
}

pub fn list_users_impl(state: &AppState) -> AppResult<Vec<UserRow>> {
    ensure_db_open(state)?;
    state.current_session()?.require(perm::EMPLOYEES_MANAGE)?;

    with_db!(state, |conn| {
        let mut stmt = conn.prepare(
            "SELECT u.id, u.username, u.full_name, u.role, u.phone, u.cnic, u.address, u.city,
                    u.position, u.salary_paisa, u.hire_date, u.is_active, u.last_login_at,
                    u.permissions_json,
                    (SELECT count(*) FROM sales s WHERE s.sold_by = u.id)
             FROM users u ORDER BY (u.role <> 'owner'), u.full_name COLLATE NOCASE",
        )?;
        let rows = stmt
            .query_map([], |r| {
                let role_str: String = r.get(3)?;
                let overrides: Option<String> = r.get(13)?;
                let role = Role::parse(&role_str).unwrap_or(Role::Salesman);
                Ok(UserRow {
                    id: r.get(0)?,
                    username: r.get(1)?,
                    full_name: r.get(2)?,
                    role: role_str,
                    phone: r.get(4)?,
                    cnic: r.get(5)?,
                    address: r.get(6)?,
                    city: r.get(7)?,
                    position: r.get(8)?,
                    salary_paisa: r.get(9)?,
                    hire_date: r.get(10)?,
                    is_active: r.get::<_, i64>(11)? != 0,
                    last_login_at: r.get(12)?,
                    permissions: effective_permissions(role, overrides.as_deref()),
                    sales_count: r.get(14)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    })
}

fn validate_user(input: &UserInput) -> AppResult<Role> {
    if input.username.trim().len() < 3 {
        return Err(AppError::validation(
            "Username must be at least 3 characters.",
        ));
    }
    if input.full_name.trim().is_empty() {
        return Err(AppError::validation("Full name is required."));
    }
    let role = Role::parse(&input.role)?;
    if role == Role::Owner {
        return Err(AppError::validation(
            "There can only be one owner account. Choose Manager or Salesman.",
        ));
    }
    if input.salary_paisa < 0 {
        return Err(AppError::validation("Salary cannot be negative."));
    }
    Ok(role)
}

/// Someone who manages staff without being the owner must not be able to raise
/// anybody, themselves included, above their own level.
fn check_can_grant(session: &Session, before: &[String], after: &[String]) -> AppResult<()> {
    if session.role != Role::Owner
        && after.iter().any(|p| !before.contains(p) && !session.can(p))
    {
        return Err(AppError::validation(
            "You can only give permissions that you have yourself.",
        ));
    }
    Ok(())
}

/// The target's role and permissions, once it is clear the signed-in person is
/// allowed to manage that account.
fn manageable_user(
    conn: &rusqlite::Connection,
    session: &Session,
    id: i64,
) -> AppResult<(Role, Vec<String>)> {
    let row: Option<(String, Option<String>)> = conn
        .query_row(
            "SELECT role, permissions_json FROM users WHERE id = ?1",
            params![id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let (role, overrides) = db::require_found(row, "User")?;
    let role = Role::parse(&role)?;
    let permissions = effective_permissions(role, overrides.as_deref());
    if session.role != Role::Owner && permissions.iter().any(|p| !session.can(p)) {
        return Err(AppError::validation(
            "This person has more access than you, so only the owner can change the account.",
        ));
    }
    Ok((role, permissions))
}

#[tauri::command]
pub fn create_user(state: State<'_, AppState>, input: UserInput) -> AppResult<i64> {
    create_user_impl(&state, input)
}

pub fn create_user_impl(state: &AppState, input: UserInput) -> AppResult<i64> {
    let session = state.current_session()?;
    session.require(perm::EMPLOYEES_MANAGE)?;
    let role = validate_user(&input)?;

    let password = input
        .password
        .clone()
        .ok_or_else(|| AppError::validation("Set a password for this account."))?;
    security::validate_password_strength(&password)?;
    let hash = security::hash_password(&password)?;

    let overrides = input
        .permission_overrides
        .as_ref()
        .map(serde_json::to_string)
        .transpose()?;
    check_can_grant(&session, &[], &effective_permissions(role, overrides.as_deref()))?;

    with_db!(state, |conn| {
        let now = now_iso();
        conn.execute(
            "INSERT INTO users
                (username, full_name, password_hash, role, phone, cnic, address, city,
                 position, salary_paisa, hire_date, is_active, must_change_password,
                 permissions_json, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, 1, ?13, ?14, ?14)",
            params![
                input.username.trim(),
                input.full_name.trim(),
                hash,
                input.role,
                clean(input.phone.clone()),
                clean(input.cnic.clone()),
                clean(input.address.clone()),
                clean(input.city.clone()),
                clean(input.position.clone()),
                input.salary_paisa,
                clean(input.hire_date.clone()),
                input.is_active as i64,
                overrides,
                now,
            ],
        )
        .map_err(|e| {
            map_unique(
                e,
                &format!("The username \"{}\" is already taken.", input.username.trim()),
            )
        })?;
        let id = conn.last_insert_rowid();
        audit(
            conn,
            Some(&session),
            "user.create",
            "user",
            Some(id),
            Some(input.username.trim().to_string()),
        );
        Ok(id)
    })
}

#[tauri::command]
pub fn update_user(state: State<'_, AppState>, id: i64, input: UserInput) -> AppResult<()> {
    update_user_impl(&state, id, input)
}

pub fn update_user_impl(state: &AppState, id: i64, input: UserInput) -> AppResult<()> {
    let session = state.current_session()?;
    session.require(perm::EMPLOYEES_MANAGE)?;

    let new_hash = match input.password.as_deref().filter(|p| !p.is_empty()) {
        Some(_) if id == session.user_id => {
            return Err(AppError::validation(
                "Change your own password from My account.",
            ))
        }
        Some(password) => {
            security::validate_password_strength(password)?;
            Some(security::hash_password(password)?)
        }
        None => None,
    };

    with_db!(state, |conn| {
        let (role_now, before) = manageable_user(conn, &session, id)?;

        // The owner account keeps its role and stays enabled - otherwise a shop
        // could lock itself out of its own data.
        if role_now == Role::Owner {
            if input.full_name.trim().is_empty() {
                return Err(AppError::validation("Full name is required."));
            }
            conn.execute(
                "UPDATE users SET full_name = ?1, phone = ?2, address = ?3, city = ?4,
                    updated_at = ?5
                 WHERE id = ?6",
                params![
                    input.full_name.trim(),
                    clean(input.phone.clone()),
                    clean(input.address.clone()),
                    clean(input.city.clone()),
                    now_iso(),
                    id,
                ],
            )?;
            return Ok(());
        }

        let role = validate_user(&input)?;
        // No list sent means "leave the permissions as they are".
        let overrides: Option<String> = match &input.permission_overrides {
            Some(map) => Some(serde_json::to_string(map)?),
            None => conn.query_row(
                "SELECT permissions_json FROM users WHERE id = ?1",
                params![id],
                |r| r.get(0),
            )?,
        };
        let after = effective_permissions(role, overrides.as_deref());
        check_can_grant(&session, &before, &after)?;
        if id == session.user_id {
            let same = before.len() == after.len() && before.iter().all(|p| after.contains(p));
            if role != role_now || !same || !input.is_active {
                return Err(AppError::validation(
                    "You cannot change your own role, permissions or access.",
                ));
            }
        }

        let tx = conn.transaction()?;
        tx.execute(
            "UPDATE users SET username = ?1, full_name = ?2, role = ?3, phone = ?4, cnic = ?5,
                address = ?6, city = ?7, position = ?8, salary_paisa = ?9, hire_date = ?10,
                is_active = ?11, permissions_json = ?12, updated_at = ?13
             WHERE id = ?14",
            params![
                input.username.trim(),
                input.full_name.trim(),
                input.role,
                clean(input.phone.clone()),
                clean(input.cnic.clone()),
                clean(input.address.clone()),
                clean(input.city.clone()),
                clean(input.position.clone()),
                input.salary_paisa,
                clean(input.hire_date.clone()),
                input.is_active as i64,
                overrides,
                now_iso(),
                id,
            ],
        )
        .map_err(|e| map_unique(e, "That username is already taken."))?;
        if let Some(hash) = &new_hash {
            tx.execute(
                "UPDATE users SET password_hash = ?1, must_change_password = 1 WHERE id = ?2",
                params![hash, id],
            )?;
        }
        tx.commit()?;

        audit(conn, Some(&session), "user.update", "user", Some(id), None);
        Ok(())
    })
}

#[tauri::command]
pub fn reset_user_password(
    state: State<'_, AppState>,
    id: i64,
    new_password: String,
) -> AppResult<()> {
    reset_user_password_impl(&state, id, new_password)
}

pub fn reset_user_password_impl(
    state: &AppState,
    id: i64,
    new_password: String,
) -> AppResult<()> {
    let session = state.current_session()?;
    session.require(perm::EMPLOYEES_MANAGE)?;
    if id == session.user_id {
        return Err(AppError::validation(
            "Change your own password from My account.",
        ));
    }
    security::validate_password_strength(&new_password)?;
    let hash = security::hash_password(&new_password)?;

    with_db!(state, |conn| {
        manageable_user(conn, &session, id)?;
        conn.execute(
            "UPDATE users SET password_hash = ?1, must_change_password = 1, updated_at = ?2
             WHERE id = ?3",
            params![hash, now_iso(), id],
        )?;
        audit(
            conn,
            Some(&session),
            "user.password_reset",
            "user",
            Some(id),
            None,
        );
        Ok(())
    })
}

/// Remove an account. Returns false when it was disabled instead, because the
/// person already appears on sales or other records that must keep their name.
#[tauri::command]
pub fn delete_user(state: State<'_, AppState>, id: i64) -> AppResult<bool> {
    delete_user_impl(&state, id)
}

pub fn delete_user_impl(state: &AppState, id: i64) -> AppResult<bool> {
    let session = state.current_session()?;
    session.require(perm::EMPLOYEES_MANAGE)?;
    if session.user_id == id {
        return Err(AppError::validation("You cannot delete your own account."));
    }

    with_db!(state, |conn| {
        let (role, _) = manageable_user(conn, &session, id)?;
        if role == Role::Owner {
            return Err(AppError::validation("The owner account cannot be deleted."));
        }

        // Every table that names a user has a foreign key to it, so the
        // database itself knows whether anything still points at this person.
        match conn.execute("DELETE FROM users WHERE id = ?1", params![id]) {
            Ok(_) => {
                audit(conn, Some(&session), "user.delete", "user", Some(id), None);
                Ok(true)
            }
            Err(e) if e.sqlite_error_code() == Some(rusqlite::ErrorCode::ConstraintViolation) => {
                conn.execute(
                    "UPDATE users SET is_active = 0, updated_at = ?1 WHERE id = ?2",
                    params![now_iso(), id],
                )?;
                audit(conn, Some(&session), "user.deactivate", "user", Some(id), None);
                Ok(false)
            }
            Err(e) => Err(e.into()),
        }
    })
}

// ---------------------------------------------------------------------------
// Audit trail
// ---------------------------------------------------------------------------

#[derive(Debug, Serialize)]
pub struct AuditRow {
    pub id: i64,
    pub username: Option<String>,
    pub action: String,
    pub entity_type: Option<String>,
    pub entity_id: Option<i64>,
    pub details: Option<String>,
    pub created_at: String,
}

#[tauri::command]
pub fn list_audit_log(
    state: State<'_, AppState>,
    page: Option<i64>,
    page_size: Option<i64>,
) -> AppResult<Page<AuditRow>> {
    ensure_db_open(&state)?;
    state.current_session()?.require(perm::AUDIT_VIEW)?;
    let (page_no, size, offset) = paging(page, page_size);

    with_db!(state, |conn| {
        let total: i64 = conn.query_row("SELECT count(*) FROM audit_log", [], |r| r.get(0))?;
        let mut stmt = conn.prepare(&format!(
            "SELECT id, username, action, entity_type, entity_id, details, created_at
             FROM audit_log ORDER BY id DESC LIMIT {size} OFFSET {offset}"
        ))?;
        let items = stmt
            .query_map([], |r| {
                Ok(AuditRow {
                    id: r.get(0)?,
                    username: r.get(1)?,
                    action: r.get(2)?,
                    entity_type: r.get(3)?,
                    entity_id: r.get(4)?,
                    details: r.get(5)?,
                    created_at: r.get(6)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(Page::new(items, total, page_no, size))
    })
}

// ---------------------------------------------------------------------------
// Backup and restore
// ---------------------------------------------------------------------------

pub(super) fn check_backup_password(password: &str) -> AppResult<()> {
    if password.chars().count() < 6 {
        return Err(AppError::validation(
            "Use a backup password of at least 6 characters. You will need it to restore.",
        ));
    }
    Ok(())
}

/// The folder has to exist, and must not be the app's own: saving over the live
/// database would destroy the very data being backed up.
pub(super) fn check_backup_folder(state: &AppState, folder: &Path) -> AppResult<()> {
    if !folder.is_dir() {
        return Err(AppError::validation("The backup folder could not be found."));
    }
    let same = match (folder.canonicalize(), state.data_dir.canonicalize()) {
        (Ok(folder), Ok(data)) => folder == data,
        _ => false,
    };
    if same {
        return Err(AppError::validation(
            "Choose a folder outside StockPulse's own data folder.",
        ));
    }
    Ok(())
}

/// Write a password-protected copy of the database.
///
/// The live file is locked to this machine, so backups carry their own password
/// and can be restored onto a replacement PC.
#[tauri::command(async)]
pub fn create_backup(
    state: State<'_, AppState>,
    destination: String,
    password: String,
) -> AppResult<String> {
    create_backup_impl(&state, destination, password)
}

pub fn create_backup_impl(
    state: &AppState,
    destination: String,
    password: String,
) -> AppResult<String> {
    let session = state.current_session()?;
    session.require(perm::BACKUP_MANAGE)?;
    check_backup_password(&password)?;

    let dest = PathBuf::from(&destination);
    check_backup_folder(state, dest.parent().unwrap_or(Path::new("")))?;

    with_db!(state, |conn| {
        db::export_encrypted_copy(conn, &dest, &password)?;
        audit(
            conn,
            Some(&session),
            "backup.create",
            "database",
            None,
            Some(destination.clone()),
        );
        Ok(destination)
    })
}

/// Replace the live database with a backup. The app must be re-opened
/// afterwards, so this signs the user out.
#[tauri::command(async)]
pub fn restore_backup(
    state: State<'_, AppState>,
    source: String,
    password: String,
) -> AppResult<()> {
    restore_backup_impl(&state, source, password)
}

pub fn restore_backup_impl(state: &AppState, source: String, password: String) -> AppResult<()> {
    let session = state.current_session()?;
    session.require(perm::BACKUP_MANAGE)?;
    replace_with_backup(state, &source, &password)
}

/// Swap the backup in, reopen the database and sign everyone out. If the
/// restored copy cannot be opened, the previous data goes back.
pub(super) fn replace_with_backup(state: &AppState, source: &str, password: &str) -> AppResult<()> {
    let src = PathBuf::from(source);
    if !src.exists() {
        return Err(AppError::validation("That backup file does not exist."));
    }
    // Before anything is closed or a new key is made for it.
    db::check_backup(&src, password)?;

    let live_path = db::db_path(&state.data_dir);
    let key = security::get_or_create_db_key(&state.data_dir)?;

    // Close the live connection before the file is swapped underneath it.
    {
        let mut guard = state
            .conn
            .lock()
            .map_err(|_| AppError::internal("database lock poisoned"))?;
        *guard = None;
    }

    let previous = match db::import_encrypted_copy(&live_path, &src, password, &key) {
        Ok(previous) => previous,
        Err(e) => {
            // Nothing was replaced, so reopen what was there before.
            let _ = ensure_db_open(state);
            return Err(e);
        }
    };

    if let Err(e) = ensure_db_open(state) {
        previous.put_back()?;
        ensure_db_open(state)?;
        return Err(e);
    }

    state.set_session(None)?;
    with_db!(state, |conn| {
        audit(conn, None, "backup.restore", "database", None, Some(source.to_string()));
        Ok(())
    })
}

// ---------------------------------------------------------------------------
// Demo data
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn seed_demo_data(state: State<'_, AppState>) -> AppResult<String> {
    let session = state.current_session()?;
    session.require(perm::SETTINGS_MANAGE)?;

    with_db!(state, |conn| {
        let summary = db::seed::seed_demo(conn, session.user_id)?;
        audit(conn, Some(&session), "demo.seed", "database", None, None);
        Ok(summary)
    })
}

#[tauri::command]
pub fn wipe_demo_data(state: State<'_, AppState>) -> AppResult<()> {
    wipe_demo_data_impl(&state)
}

pub fn wipe_demo_data_impl(state: &AppState) -> AppResult<()> {
    let session = state.current_session()?;
    session.require(perm::SETTINGS_MANAGE)?;

    with_db!(state, |conn| {
        db::seed::wipe_all_data(conn)?;
        audit(conn, Some(&session), "demo.wipe", "database", None, None);
        Ok(())
    })
}
