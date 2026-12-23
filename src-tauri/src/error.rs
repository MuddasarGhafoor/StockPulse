use serde::{Serialize, Serializer};

/// Every failure the frontend can observe. `code` lets the UI branch on a
/// specific case (e.g. show the login form again) instead of matching strings.
#[derive(Debug, thiserror::Error)]
pub enum AppError {
    #[error("{0}")]
    Validation(String),

    #[error("{0}")]
    NotFound(String),

    #[error("{0}")]
    Conflict(String),

    #[error("You are not signed in.")]
    NotAuthenticated,

    #[error("Choose your own password before you continue.")]
    PasswordChangeRequired,

    #[error("StockPulse is locked. Enter your password to continue.")]
    Locked,

    #[error("Your account does not have permission to do this.")]
    Forbidden,

    #[error("Incorrect username or password.")]
    BadCredentials,

    #[error("The database is locked. Enter the correct password to unlock it.")]
    DatabaseLocked,

    #[error(
        "The database is encrypted but its key is missing from this computer. \
         Restore from a password-protected backup to recover your data."
    )]
    KeyMissing,

    #[error("database error: {0}")]
    Database(#[from] rusqlite::Error),

    #[error("secure key storage error: {0}")]
    Keyring(String),

    #[error("{0}")]
    Internal(String),
}

impl AppError {
    pub fn code(&self) -> &'static str {
        match self {
            AppError::Validation(_) => "VALIDATION",
            AppError::NotFound(_) => "NOT_FOUND",
            AppError::Conflict(_) => "CONFLICT",
            AppError::NotAuthenticated => "NOT_AUTHENTICATED",
            AppError::PasswordChangeRequired => "PASSWORD_CHANGE_REQUIRED",
            AppError::Locked => "LOCKED",
            AppError::Forbidden => "FORBIDDEN",
            AppError::BadCredentials => "BAD_CREDENTIALS",
            AppError::DatabaseLocked => "DB_LOCKED",
            AppError::KeyMissing => "DB_KEY_MISSING",
            AppError::Database(_) => "DATABASE",
            AppError::Keyring(_) => "KEYRING",
            AppError::Internal(_) => "INTERNAL",
        }
    }

    pub fn validation(msg: impl Into<String>) -> Self {
        AppError::Validation(msg.into())
    }

    pub fn not_found(msg: impl Into<String>) -> Self {
        AppError::NotFound(msg.into())
    }

    pub fn conflict(msg: impl Into<String>) -> Self {
        AppError::Conflict(msg.into())
    }

    pub fn internal(msg: impl Into<String>) -> Self {
        AppError::Internal(msg.into())
    }
}

/// Serialised as `{ code, message }` so the frontend gets a structured error.
impl Serialize for AppError {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        use serde::ser::SerializeStruct;
        let mut s = serializer.serialize_struct("AppError", 2)?;
        s.serialize_field("code", self.code())?;
        s.serialize_field("message", &self.to_string())?;
        s.end()
    }
}

impl From<std::io::Error> for AppError {
    fn from(e: std::io::Error) -> Self {
        AppError::Internal(e.to_string())
    }
}

impl From<serde_json::Error> for AppError {
    fn from(e: serde_json::Error) -> Self {
        AppError::Internal(e.to_string())
    }
}

pub type AppResult<T> = Result<T, AppError>;

/// Translate a UNIQUE-constraint violation into a friendly message.
pub fn map_unique(e: rusqlite::Error, friendly: &str) -> AppError {
    let text = e.to_string();
    if text.contains("UNIQUE constraint failed") {
        AppError::Conflict(friendly.to_string())
    } else {
        AppError::Database(e)
    }
}
