use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::Mutex;

use crate::error::{AppError, AppResult};

/// Fine-grained capabilities. Roles map onto these, and an owner can override
/// individual entries per user when the employees module is enabled.
pub mod perm {
    pub const POS_SELL: &str = "pos.sell";
    pub const POS_DISCOUNT: &str = "pos.discount";
    pub const POS_BELOW_MIN: &str = "pos.below_min_price";
    pub const INVENTORY_VIEW: &str = "inventory.view";
    pub const INVENTORY_EDIT: &str = "inventory.edit";
    pub const INVENTORY_DELETE: &str = "inventory.delete";
    pub const PRICE_CHANGE: &str = "price.change";
    pub const COST_VIEW: &str = "cost.view";
    pub const RETURNS_PROCESS: &str = "returns.process";
    pub const DAMAGES_MANAGE: &str = "damages.manage";
    pub const EXPENSES_MANAGE: &str = "expenses.manage";
    pub const BILLS_MANAGE: &str = "bills.manage";
    pub const MAINTENANCE_MANAGE: &str = "maintenance.manage";
    pub const REPORTS_VIEW: &str = "reports.view";
    pub const REPORTS_PROFIT: &str = "reports.profit";
    pub const EMPLOYEES_MANAGE: &str = "employees.manage";
    pub const SETTINGS_MANAGE: &str = "settings.manage";
    pub const BACKUP_MANAGE: &str = "backup.manage";
    pub const AUDIT_VIEW: &str = "audit.view";
    pub const SALES_VOID: &str = "sales.void";
    pub const CASH_CLOSE: &str = "cash.close";

    pub const ALL: &[&str] = &[
        POS_SELL,
        POS_DISCOUNT,
        POS_BELOW_MIN,
        INVENTORY_VIEW,
        INVENTORY_EDIT,
        INVENTORY_DELETE,
        PRICE_CHANGE,
        COST_VIEW,
        RETURNS_PROCESS,
        DAMAGES_MANAGE,
        EXPENSES_MANAGE,
        BILLS_MANAGE,
        MAINTENANCE_MANAGE,
        REPORTS_VIEW,
        REPORTS_PROFIT,
        EMPLOYEES_MANAGE,
        SETTINGS_MANAGE,
        BACKUP_MANAGE,
        AUDIT_VIEW,
        SALES_VOID,
        CASH_CLOSE,
    ];

    /// A manager runs the shop day to day but does not control accounts,
    /// app settings or backups.
    pub const MANAGER: &[&str] = &[
        POS_SELL,
        POS_DISCOUNT,
        POS_BELOW_MIN,
        INVENTORY_VIEW,
        INVENTORY_EDIT,
        INVENTORY_DELETE,
        PRICE_CHANGE,
        COST_VIEW,
        RETURNS_PROCESS,
        DAMAGES_MANAGE,
        EXPENSES_MANAGE,
        BILLS_MANAGE,
        MAINTENANCE_MANAGE,
        REPORTS_VIEW,
        REPORTS_PROFIT,
        SALES_VOID,
        CASH_CLOSE,
    ];

    /// A salesman sells and looks things up. No costs, no profit, no price edits.
    pub const SALESMAN: &[&str] = &[POS_SELL, INVENTORY_VIEW, RETURNS_PROCESS, MAINTENANCE_MANAGE];
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Role {
    Owner,
    Manager,
    Salesman,
}

impl Role {
    pub fn as_str(&self) -> &'static str {
        match self {
            Role::Owner => "owner",
            Role::Manager => "manager",
            Role::Salesman => "salesman",
        }
    }

    pub fn parse(s: &str) -> AppResult<Role> {
        match s {
            "owner" => Ok(Role::Owner),
            "manager" => Ok(Role::Manager),
            "salesman" => Ok(Role::Salesman),
            other => Err(AppError::validation(format!("unknown role: {other}"))),
        }
    }

    pub fn defaults(&self) -> &'static [&'static str] {
        match self {
            Role::Owner => perm::ALL,
            Role::Manager => perm::MANAGER,
            Role::Salesman => perm::SALESMAN,
        }
    }
}

/// Effective permissions = role defaults, with explicit per-user overrides
/// applied on top. Owners always keep everything so a shop cannot lock itself out.
pub fn effective_permissions(role: Role, overrides_json: Option<&str>) -> Vec<String> {
    if role == Role::Owner {
        return perm::ALL.iter().map(|s| s.to_string()).collect();
    }

    let mut set: Vec<String> = role.defaults().iter().map(|s| s.to_string()).collect();

    if let Some(raw) = overrides_json {
        if let Ok(map) = serde_json::from_str::<std::collections::HashMap<String, bool>>(raw) {
            for (key, granted) in map {
                let known = perm::ALL.contains(&key.as_str());
                if !known {
                    continue;
                }
                let present = set.iter().any(|p| p == &key);
                if granted && !present {
                    set.push(key);
                } else if !granted && present {
                    set.retain(|p| p != &key);
                }
            }
        }
    }
    set
}

#[derive(Debug, Clone, Serialize)]
pub struct Session {
    pub user_id: i64,
    pub username: String,
    pub full_name: String,
    pub role: Role,
    pub permissions: Vec<String>,
    /// Signed in with a password someone else chose. Nothing else works until
    /// it is replaced.
    pub must_change_password: bool,
    /// The screen is locked: the person is still signed in, but nothing works
    /// until they enter their password again.
    pub locked: bool,
}

impl Session {
    pub fn can(&self, permission: &str) -> bool {
        self.permissions.iter().any(|p| p == permission)
    }

    pub fn require(&self, permission: &str) -> AppResult<()> {
        if self.can(permission) {
            Ok(())
        } else {
            Err(AppError::Forbidden)
        }
    }
}

/// Shared application state. The connection is wrapped in a mutex rather than
/// pooled: a shop counter is single-user and SQLite writes serialise anyway.
pub struct AppState {
    pub data_dir: PathBuf,
    pub conn: Mutex<Option<Connection>>,
    pub session: Mutex<Option<Session>>,
}

impl AppState {
    pub fn new(data_dir: PathBuf) -> Self {
        Self {
            data_dir,
            conn: Mutex::new(None),
            session: Mutex::new(None),
        }
    }

    /// The signed-in user, allowed to use the app.
    pub fn current_session(&self) -> AppResult<Session> {
        let session = self.signed_in()?;
        if session.must_change_password {
            return Err(AppError::PasswordChangeRequired);
        }
        Ok(session)
    }

    /// The signed-in user, even if they still have to choose a password.
    pub fn signed_in(&self) -> AppResult<Session> {
        let session = self.session_behind_lock()?;
        if session.locked {
            return Err(AppError::Locked);
        }
        Ok(session)
    }

    /// The signed-in user, even while the screen is locked. Only for unlocking,
    /// signing out and work the app does by itself.
    pub fn session_behind_lock(&self) -> AppResult<Session> {
        self.session
            .lock()
            .map_err(|_| AppError::internal("session lock poisoned"))?
            .clone()
            .ok_or(AppError::NotAuthenticated)
    }

    pub fn set_session(&self, session: Option<Session>) -> AppResult<()> {
        let mut guard = self
            .session
            .lock()
            .map_err(|_| AppError::internal("session lock poisoned"))?;
        *guard = session;
        Ok(())
    }
}

/// Run `f` with the open database connection, or fail if the app is locked.
///
/// Every command funnels through here so there is a single place where
/// "database not open yet" is handled.
#[macro_export]
macro_rules! with_db {
    ($state:expr, |$conn:ident| $body:block) => {{
        let mut guard = $state
            .conn
            .lock()
            .map_err(|_| $crate::error::AppError::internal("database lock poisoned"))?;
        let $conn = guard
            .as_mut()
            .ok_or($crate::error::AppError::DatabaseLocked)?;
        $body
    }};
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn owner_keeps_everything_even_with_overrides() {
        let perms = effective_permissions(Role::Owner, Some(r#"{"settings.manage": false}"#));
        assert!(perms.contains(&perm::SETTINGS_MANAGE.to_string()));
    }

    #[test]
    fn overrides_add_and_remove_for_staff() {
        let perms = effective_permissions(
            Role::Salesman,
            Some(r#"{"price.change": true, "pos.sell": false}"#),
        );
        assert!(perms.contains(&perm::PRICE_CHANGE.to_string()));
        assert!(!perms.contains(&perm::POS_SELL.to_string()));
    }

    #[test]
    fn unknown_permission_keys_are_ignored() {
        let perms = effective_permissions(Role::Salesman, Some(r#"{"make.tea": true}"#));
        assert!(!perms.iter().any(|p| p == "make.tea"));
    }

    #[test]
    fn salesman_cannot_see_costs_by_default() {
        let perms = effective_permissions(Role::Salesman, None);
        assert!(!perms.contains(&perm::COST_VIEW.to_string()));
        assert!(!perms.contains(&perm::REPORTS_PROFIT.to_string()));
    }
}
