//! Sign in, sign out and password changes.

use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use tauri::State;

use super::{audit, employees_enabled, meta, set_meta, setup::ensure_db_open};
use crate::db::now_iso;
use crate::error::{AppError, AppResult};
use crate::security;
use crate::state::{effective_permissions, AppState, Role, Session};
use crate::with_db;

#[tauri::command]
pub fn login(state: State<'_, AppState>, username: String, password: String) -> AppResult<Session> {
    login_impl(&state, username, password)
}

pub fn login_impl(state: &AppState, username: String, password: String) -> AppResult<Session> {
    ensure_db_open(state)?;
    let username = username.trim().to_string();

    let session = with_db!(state, |conn| {
        let row = conn
            .query_row(
                "SELECT id, username, full_name, password_hash, role, permissions_json, is_active,
                        must_change_password
                 FROM users WHERE username = ?1 COLLATE NOCASE",
                params![username],
                |r| {
                    Ok((
                        r.get::<_, i64>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, String>(3)?,
                        r.get::<_, String>(4)?,
                        r.get::<_, Option<String>>(5)?,
                        r.get::<_, i64>(6)?,
                        r.get::<_, i64>(7)? != 0,
                    ))
                },
            )
            .optional()?;

        // Verify against a dummy hash when the user does not exist so that a
        // wrong username and a wrong password take the same amount of time.
        let Some((id, uname, full_name, hash, role_str, perms, is_active, must_change)) = row
        else {
            let _ = security::verify_password(
                &password,
                "$argon2id$v=19$m=19456,t=2,p=1$c3RvY2twdWxzZXNhbHQ$0000000000000000000000000000000000000000000",
            );
            return Err(AppError::BadCredentials);
        };

        if !security::verify_password(&password, &hash) {
            audit(
                conn,
                None,
                "auth.login_failed",
                "user",
                Some(id),
                Some(format!("username: {uname}")),
            );
            return Err(AppError::BadCredentials);
        }

        if is_active == 0 {
            return Err(AppError::validation(
                "This account has been disabled. Ask the shop owner to re-enable it.",
            ));
        }

        let role = Role::parse(&role_str)?;
        if role != Role::Owner && !employees_enabled(conn)? {
            return Err(AppError::validation(
                "Staff accounts are switched off. Ask the shop owner to turn them on in Settings.",
            ));
        }

        conn.execute(
            "UPDATE users SET last_login_at = ?1 WHERE id = ?2",
            params![now_iso(), id],
        )?;

        let session = Session {
            user_id: id,
            username: uname,
            full_name,
            role,
            permissions: effective_permissions(role, perms.as_deref()),
            must_change_password: must_change,
            locked: false,
        };
        audit(conn, Some(&session), "auth.login", "user", Some(id), None);
        Ok::<_, AppError>(session)
    })?;

    state.set_session(Some(session.clone()))?;
    Ok(session)
}

#[tauri::command]
pub fn logout(state: State<'_, AppState>) -> AppResult<()> {
    if let Ok(session) = state.session_behind_lock() {
        let _ = with_db!(state, |conn| {
            audit(
                conn,
                Some(&session),
                "auth.logout",
                "user",
                Some(session.user_id),
                None,
            );
            Ok::<(), AppError>(())
        });
    }
    state.set_session(None)?;
    Ok(())
}

#[tauri::command]
pub fn current_user(state: State<'_, AppState>) -> AppResult<Option<Session>> {
    Ok(state
        .session
        .lock()
        .map_err(|_| AppError::internal("session lock poisoned"))?
        .clone())
}

/// Lock the screen. Every command refuses to work until the same person
/// enters their password.
#[tauri::command]
pub fn lock_app(state: State<'_, AppState>) -> AppResult<()> {
    lock_app_impl(&state)
}

pub fn lock_app_impl(state: &AppState) -> AppResult<()> {
    let mut session = state.session_behind_lock()?;
    session.locked = true;
    state.set_session(Some(session))
}

#[tauri::command]
pub fn unlock_app(state: State<'_, AppState>, password: String) -> AppResult<Session> {
    unlock_app_impl(&state, password)
}

pub fn unlock_app_impl(state: &AppState, password: String) -> AppResult<Session> {
    let mut session = state.session_behind_lock()?;
    with_db!(state, |conn| {
        if !is_password_of(conn, session.user_id, &password)? {
            audit(conn, Some(&session), "auth.unlock_failed", "user", Some(session.user_id), None);
            return Err(AppError::validation("That password is not correct."));
        }
        Ok::<_, AppError>(())
    })?;
    session.locked = false;
    state.set_session(Some(session.clone()))?;
    Ok(session)
}

fn is_password_of(conn: &Connection, user_id: i64, password: &str) -> AppResult<bool> {
    let hash: String = conn.query_row(
        "SELECT password_hash FROM users WHERE id = ?1",
        params![user_id],
        |r| r.get(0),
    )?;
    Ok(security::verify_password(password, &hash))
}

// ---------------------------------------------------------------------------
// Recovery code: the owner's way back in after forgetting the password
// ---------------------------------------------------------------------------

const RECOVERY_HASH: &str = "owner.recovery_hash";
const RECOVERY_CREATED: &str = "owner.recovery_created";

/// Replace the recovery code and return the new one, which is never readable
/// again: only its hash is kept.
fn replace_recovery_code(conn: &Connection) -> AppResult<String> {
    let code = security::new_recovery_code();
    let hash = security::hash_password(&security::clean_recovery_code(&code))?;
    set_meta(conn, RECOVERY_HASH, Some(&hash))?;
    set_meta(conn, RECOVERY_CREATED, Some(&now_iso()))?;
    Ok(code)
}

#[tauri::command]
pub fn create_recovery_code(state: State<'_, AppState>, password: String) -> AppResult<String> {
    create_recovery_code_impl(&state, password)
}

pub fn create_recovery_code_impl(state: &AppState, password: String) -> AppResult<String> {
    let session = state.current_session()?;
    if session.role != Role::Owner {
        return Err(AppError::Forbidden);
    }
    with_db!(state, |conn| {
        if !is_password_of(conn, session.user_id, &password)? {
            return Err(AppError::validation("Your current password is incorrect."));
        }
        let tx = conn.transaction()?;
        let code = replace_recovery_code(&tx)?;
        tx.commit()?;
        audit(conn, Some(&session), "auth.recovery_code", "user", Some(session.user_id), None);
        Ok(code)
    })
}

/// When the current recovery code was made, if there is one.
#[tauri::command]
pub fn recovery_code_date(state: State<'_, AppState>) -> AppResult<Option<String>> {
    if state.current_session()?.role != Role::Owner {
        return Err(AppError::Forbidden);
    }
    with_db!(state, |conn| { meta(conn, RECOVERY_CREATED) })
}

#[derive(Debug, Serialize)]
pub struct Recovered {
    pub session: Session,
    /// The used code no longer works; this one takes its place.
    pub new_code: String,
}

#[tauri::command]
pub fn recover_owner(
    state: State<'_, AppState>,
    code: String,
    new_password: String,
) -> AppResult<Recovered> {
    recover_owner_impl(&state, code, new_password)
}

pub fn recover_owner_impl(state: &AppState, code: String, new_password: String) -> AppResult<Recovered> {
    ensure_db_open(state)?;
    security::validate_password_strength(&new_password)?;

    let (username, new_code) = with_db!(state, |conn| {
        let Some(hash) = meta(conn, RECOVERY_HASH)? else {
            return Err(AppError::validation("No recovery code was made for this shop."));
        };
        if !security::verify_password(&security::clean_recovery_code(&code), &hash) {
            audit(conn, None, "auth.recovery_failed", "user", None, None);
            return Err(AppError::validation("That recovery code is not correct."));
        }
        let (id, username): (i64, String) = conn.query_row(
            "SELECT id, username FROM users WHERE role = 'owner' ORDER BY id LIMIT 1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        let new_hash = security::hash_password(&new_password)?;
        let tx = conn.transaction()?;
        tx.execute(
            "UPDATE users SET password_hash = ?1, must_change_password = 0, is_active = 1,
                updated_at = ?2 WHERE id = ?3",
            params![new_hash, now_iso(), id],
        )?;
        let new_code = replace_recovery_code(&tx)?;
        tx.commit()?;
        audit(conn, None, "auth.recovered", "user", Some(id), Some(format!("username: {username}")));
        Ok::<_, AppError>((username, new_code))
    })?;

    Ok(Recovered {
        session: login_impl(state, username, new_password)?,
        new_code,
    })
}

#[tauri::command]
pub fn change_password(
    state: State<'_, AppState>,
    current_password: String,
    new_password: String,
) -> AppResult<Session> {
    change_password_impl(&state, current_password, new_password)
}

pub fn change_password_impl(
    state: &AppState,
    current_password: String,
    new_password: String,
) -> AppResult<Session> {
    let mut session = state.signed_in()?;
    security::validate_password_strength(&new_password)?;
    if new_password == current_password {
        return Err(AppError::validation(
            "The new password must be different from the current one.",
        ));
    }

    with_db!(state, |conn| {
        if !is_password_of(conn, session.user_id, &current_password)? {
            return Err(AppError::validation("Your current password is incorrect."));
        }

        let new_hash = security::hash_password(&new_password)?;
        conn.execute(
            "UPDATE users SET password_hash = ?1, must_change_password = 0, updated_at = ?2
             WHERE id = ?3",
            params![new_hash, now_iso(), session.user_id],
        )?;
        audit(
            conn,
            Some(&session),
            "auth.password_changed",
            "user",
            Some(session.user_id),
            None,
        );
        Ok::<_, AppError>(())
    })?;

    session.must_change_password = false;
    state.set_session(Some(session.clone()))?;
    Ok(session)
}
