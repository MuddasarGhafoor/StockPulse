//! Sign in, sign out and password changes.

use rusqlite::{params, OptionalExtension};
use tauri::State;

use super::{audit, setup::ensure_db_open};
use crate::db::now_iso;
use crate::error::{AppError, AppResult};
use crate::security;
use crate::state::{effective_permissions, AppState, Role, Session};
use crate::with_db;

#[tauri::command]
pub fn login(state: State<'_, AppState>, username: String, password: String) -> AppResult<Session> {
    ensure_db_open(&state)?;
    let username = username.trim().to_string();

    let session = with_db!(state, |conn| {
        let row = conn
            .query_row(
                "SELECT id, username, full_name, password_hash, role, permissions_json, is_active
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
                    ))
                },
            )
            .optional()?;

        // Verify against a dummy hash when the user does not exist so that a
        // wrong username and a wrong password take the same amount of time.
        let Some((id, uname, full_name, hash, role_str, perms, is_active)) = row else {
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

        conn.execute(
            "UPDATE users SET last_login_at = ?1 WHERE id = ?2",
            params![now_iso(), id],
        )?;

        let role = Role::parse(&role_str)?;
        let session = Session {
            user_id: id,
            username: uname,
            full_name,
            role,
            permissions: effective_permissions(role, perms.as_deref()),
        };
        audit(conn, Some(&session), "auth.login", "user", Some(id), None);
        Ok::<_, AppError>(session)
    })?;

    state.set_session(Some(session.clone()))?;
    Ok(session)
}

#[tauri::command]
pub fn logout(state: State<'_, AppState>) -> AppResult<()> {
    if let Ok(session) = state.current_session() {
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

#[tauri::command]
pub fn change_password(
    state: State<'_, AppState>,
    current_password: String,
    new_password: String,
) -> AppResult<()> {
    let session = state.current_session()?;
    security::validate_password_strength(&new_password)?;

    with_db!(state, |conn| {
        let hash: String = conn.query_row(
            "SELECT password_hash FROM users WHERE id = ?1",
            params![session.user_id],
            |r| r.get(0),
        )?;
        if !security::verify_password(&current_password, &hash) {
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
        Ok(())
    })
}
