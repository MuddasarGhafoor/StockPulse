//! Password hashing and management of the SQLCipher database key.

use argon2::{
    password_hash::{rand_core::OsRng, PasswordHash, PasswordHasher, PasswordVerifier, SaltString},
    Algorithm, Argon2, Params, Version,
};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use rand::RngCore;
use std::path::Path;

use crate::error::{AppError, AppResult};

const KEYRING_SERVICE: &str = "StockPulse";
const KEYRING_ENTRY: &str = "database-key";

/// Argon2id tuned for a desktop machine: 19 MiB, 2 passes, 1 lane.
/// Comfortably fast for a login (<100ms) while staying expensive to brute-force.
fn argon2() -> Argon2<'static> {
    let params = Params::new(19 * 1024, 2, 1, None).expect("valid argon2 params");
    Argon2::new(Algorithm::Argon2id, Version::V0x13, params)
}

pub fn hash_password(password: &str) -> AppResult<String> {
    let salt = SaltString::generate(&mut OsRng);
    argon2()
        .hash_password(password.as_bytes(), &salt)
        .map(|h| h.to_string())
        .map_err(|e| AppError::internal(format!("could not hash password: {e}")))
}

pub fn verify_password(password: &str, stored_hash: &str) -> bool {
    match PasswordHash::new(stored_hash) {
        Ok(parsed) => argon2()
            .verify_password(password.as_bytes(), &parsed)
            .is_ok(),
        Err(_) => false,
    }
}

/// Basic strength rules. Deliberately modest - shop staff need to be able to
/// type these quickly at a counter - but enough to stop `1234`.
pub fn validate_password_strength(password: &str) -> AppResult<()> {
    if password.chars().count() < 6 {
        return Err(AppError::validation(
            "Password must be at least 6 characters long.",
        ));
    }
    if password.chars().all(|c| c.is_ascii_digit()) && password.chars().count() < 8 {
        return Err(AppError::validation(
            "An all-numbers password must be at least 8 digits. Add a letter to use a shorter one.",
        ));
    }
    Ok(())
}

/// Letters and digits that cannot be mistaken for each other on paper.
const CODE_LETTERS: &[u8; 32] = b"23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

/// A random code such as `7KQ2-M9XA-...`: 20 characters, 100 bits.
pub fn new_recovery_code() -> String {
    let mut bytes = [0u8; 20];
    rand::rngs::OsRng.fill_bytes(&mut bytes);
    let letters: Vec<char> =
        bytes.iter().map(|b| CODE_LETTERS[usize::from(b % 32)] as char).collect();
    letters.chunks(4).map(|c| c.iter().collect::<String>()).collect::<Vec<_>>().join("-")
}

/// Drop everything people add or change when typing a code from paper.
pub fn clean_recovery_code(code: &str) -> String {
    code.chars()
        .filter(char::is_ascii_alphanumeric)
        .map(|c| c.to_ascii_uppercase())
        .collect()
}

/// The 32-byte key that encrypts the whole database, hex-encoded for
/// `PRAGMA key = "x'...'"` so SQLCipher uses it as a raw key (no KDF pass).
#[derive(Clone)]
pub struct DbKey(String);

impl DbKey {
    pub fn as_pragma_value(&self) -> String {
        format!("x'{}'", self.0)
    }
}

impl std::fmt::Debug for DbKey {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("DbKey(<redacted>)")
    }
}

fn keyring_entry() -> AppResult<keyring::Entry> {
    keyring::Entry::new(KEYRING_SERVICE, KEYRING_ENTRY)
        .map_err(|e| AppError::Keyring(e.to_string()))
}

/// Where the key falls back to when the OS credential vault is unavailable.
/// Kept beside the database, which is already inside the per-user AppData
/// directory, so it inherits that folder's protection.
fn fallback_key_path(data_dir: &Path) -> std::path::PathBuf {
    data_dir.join("stockpulse.key")
}

/// Fetch the database key, creating one on first run.
///
/// Primary storage is the OS credential vault (Windows Credential Manager).
/// Some locked-down or domain-joined machines block it, so we fall back to a
/// file next to the database rather than refusing to start.
pub fn get_or_create_db_key(data_dir: &Path) -> AppResult<DbKey> {
    // Two callers on a fresh install must not each invent a different key.
    static ONE_AT_A_TIME: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _guard = ONE_AT_A_TIME.lock().unwrap_or_else(|e| e.into_inner());

    // Only a vault that clearly holds no key may be written to. One that failed
    // to answer could still hold the key of an existing database.
    let mut vault_is_empty = false;
    if let Ok(entry) = keyring_entry() {
        match entry.get_password() {
            Ok(existing) if !existing.trim().is_empty() => return Ok(DbKey(existing)),
            Ok(_) | Err(keyring::Error::NoEntry) => vault_is_empty = true,
            Err(_) => {}
        }
    }

    let fallback = fallback_key_path(data_dir);
    if fallback.exists() {
        let raw = std::fs::read_to_string(&fallback)?;
        let key = raw.trim().to_string();
        if !key.is_empty() {
            return Ok(DbKey(key));
        }
    }

    // No key anywhere - this is a fresh install. Generate one.
    let mut bytes = [0u8; 32];
    rand::rngs::OsRng.fill_bytes(&mut bytes);
    let hex_key: String = bytes.iter().map(|b| format!("{b:02x}")).collect();

    let mut stored_in_vault = false;
    if vault_is_empty {
        if let Ok(entry) = keyring_entry() {
            stored_in_vault = entry.set_password(&hex_key).is_ok();
        }
    }
    if !stored_in_vault {
        std::fs::create_dir_all(data_dir)?;
        std::fs::write(&fallback, &hex_key)?;
    }

    Ok(DbKey(hex_key))
}

/// True when a key already exists - used to tell "fresh install" apart from
/// "key was lost", which would otherwise look identical (both fail to decrypt).
pub fn db_key_exists(data_dir: &Path) -> bool {
    if let Ok(entry) = keyring_entry() {
        if matches!(entry.get_password(), Ok(k) if !k.trim().is_empty()) {
            return true;
        }
    }
    fallback_key_path(data_dir).exists()
}

/// Encode arbitrary bytes for storage in a TEXT column (used for logos).
pub fn to_base64(bytes: &[u8]) -> String {
    B64.encode(bytes)
}

pub fn from_base64(text: &str) -> AppResult<Vec<u8>> {
    B64.decode(text)
        .map_err(|e| AppError::validation(format!("invalid base64 data: {e}")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hashes_and_verifies() {
        let hash = hash_password("shop-owner-1").unwrap();
        assert!(verify_password("shop-owner-1", &hash));
        assert!(!verify_password("shop-owner-2", &hash));
        // The hash must never contain the password itself.
        assert!(!hash.contains("shop-owner-1"));
    }

    #[test]
    fn rejects_weak_passwords() {
        assert!(validate_password_strength("1234").is_err());
        assert!(validate_password_strength("123456").is_err()); // all digits, too short
        assert!(validate_password_strength("12345678").is_ok());
        assert!(validate_password_strength("shop12").is_ok());
    }
}
