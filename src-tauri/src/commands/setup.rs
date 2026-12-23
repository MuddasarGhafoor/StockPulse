//! First-run setup, shop settings and brand reference data.

use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use tauri::State;

use super::{audit, clean, employees_enabled};
use crate::db::{self, now_iso};
use crate::error::{map_unique, AppError, AppResult};
use crate::security;
use crate::state::{effective_permissions, AppState, Role, Session};
use crate::with_db;

/// Open and migrate the database if it is not already open.
///
/// The key lives in the OS credential vault, so this needs no user input —
/// the encryption is transparent to the shopkeeper.
pub fn ensure_db_open(state: &AppState) -> AppResult<()> {
    let mut guard = state
        .conn
        .lock()
        .map_err(|_| AppError::internal("database lock poisoned"))?;
    if guard.is_some() {
        return Ok(());
    }

    let path = db::db_path(&state.data_dir);
    let existing_key = security::db_key_exists(&state.data_dir);

    // A database file with no key means the key was lost (vault cleared, or the
    // file was copied from another machine). Say so plainly instead of
    // reporting a generic corruption error.
    if path.exists() && !existing_key {
        return Err(AppError::internal(
            "The database is encrypted but its key is missing from this machine's credential store. \
             Restore from a password-protected backup to recover your data.",
        ));
    }

    let key = security::get_or_create_db_key(&state.data_dir)?;
    let mut conn = db::open_encrypted(&path, &key)?;
    db::migrate(&mut conn)?;
    *guard = Some(conn);
    Ok(())
}

#[derive(Debug, Serialize)]
pub struct AppStatus {
    pub initialised: bool,
    pub shop_name: Option<String>,
    pub employees_enabled: bool,
    pub theme: String,
    pub accent: String,
    pub session: Option<Session>,
    pub schema_version: i32,
}

#[tauri::command]
pub fn app_status(state: State<'_, AppState>) -> AppResult<AppStatus> {
    ensure_db_open(&state)?;

    let session = state
        .session
        .lock()
        .map_err(|_| AppError::internal("session lock poisoned"))?
        .clone();

    with_db!(state, |conn| {
        let initialised = db::is_initialised(conn)?;
        let (shop_name, theme, accent) = if initialised {
            conn.query_row(
                "SELECT shop_name, theme, accent FROM shop_settings WHERE id = 1",
                [],
                |r| {
                    Ok((
                        Some(r.get::<_, String>(0)?),
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                    ))
                },
            )?
        } else {
            (None, "system".to_string(), "blue".to_string())
        };

        Ok(AppStatus {
            initialised,
            shop_name,
            employees_enabled: if initialised {
                employees_enabled(conn)?
            } else {
                false
            },
            theme,
            accent,
            session,
            schema_version: crate::db::schema::LATEST_VERSION,
        })
    })
}

#[derive(Debug, Deserialize)]
pub struct SetupInput {
    pub shop_name: String,
    pub address: Option<String>,
    pub city: Option<String>,
    pub phone: Option<String>,
    pub email: Option<String>,
    pub owner_full_name: String,
    pub owner_username: String,
    pub owner_password: String,
    pub employees_enabled: bool,
}

/// Create the shop profile and the owner account. Only ever runs once.
#[tauri::command]
pub fn complete_setup(state: State<'_, AppState>, input: SetupInput) -> AppResult<Session> {
    complete_setup_impl(&state, input)
}

pub fn complete_setup_impl(state: &AppState, input: SetupInput) -> AppResult<Session> {
    ensure_db_open(state)?;

    let shop_name = input.shop_name.trim().to_string();
    if shop_name.is_empty() {
        return Err(AppError::validation("Shop name is required."));
    }
    let username = input.owner_username.trim().to_string();
    if username.len() < 3 {
        return Err(AppError::validation(
            "Username must be at least 3 characters.",
        ));
    }
    let full_name = input.owner_full_name.trim().to_string();
    if full_name.is_empty() {
        return Err(AppError::validation("Your name is required."));
    }
    security::validate_password_strength(&input.owner_password)?;

    let hash = security::hash_password(&input.owner_password)?;
    let now = now_iso();

    let session = with_db!(state, |conn| {
        if db::is_initialised(conn)? {
            return Err(AppError::conflict("This shop is already set up."));
        }

        let tx = conn.transaction()?;
        tx.execute(
            "INSERT INTO shop_settings
                (id, shop_name, address, city, phone, email, employees_enabled,
                 warranty_terms, invoice_footer, created_at, updated_at)
             VALUES (1, ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9)",
            params![
                shop_name,
                clean(input.address.clone()),
                clean(input.city.clone()),
                clean(input.phone.clone()),
                clean(input.email.clone()),
                input.employees_enabled as i64,
                "Warranty covers manufacturing faults only. Physical damage, liquid damage and burnt \
                 components are not covered. Software issues are not covered.",
                "Thank you for your business!",
                now
            ],
        )?;

        tx.execute(
            "INSERT INTO users
                (username, full_name, password_hash, role, is_active, created_at, updated_at)
             VALUES (?1, ?2, ?3, 'owner', 1, ?4, ?4)",
            params![username, full_name, hash, now],
        )?;
        let user_id = tx.last_insert_rowid();
        tx.commit()?;

        let session = Session {
            user_id,
            username: username.clone(),
            full_name: full_name.clone(),
            role: Role::Owner,
            permissions: effective_permissions(Role::Owner, None),
        };
        audit(
            conn,
            Some(&session),
            "setup.complete",
            "shop",
            Some(1),
            Some(format!("shop: {shop_name}")),
        );
        Ok::<_, AppError>(session)
    })?;

    state.set_session(Some(session.clone()))?;
    Ok(session)
}

#[derive(Debug, Serialize, Deserialize)]
pub struct ShopSettings {
    pub shop_name: String,
    pub tagline: Option<String>,
    pub address: Option<String>,
    pub city: Option<String>,
    pub phone: Option<String>,
    pub phone_alt: Option<String>,
    pub email: Option<String>,
    pub ntn: Option<String>,
    pub logo_base64: Option<String>,
    pub currency_symbol: String,
    pub invoice_prefix: String,
    pub invoice_next_number: i64,
    pub sku_prefix: String,
    pub invoice_footer: Option<String>,
    pub warranty_terms: Option<String>,
    pub default_warranty_days: i64,
    pub tax_enabled: bool,
    pub default_tax_bp: i64,
    pub print_a4_enabled: bool,
    pub print_thermal_enabled: bool,
    pub default_print_format: String,
    pub employees_enabled: bool,
    pub low_stock_threshold: i64,
    pub aging_days: i64,
    pub theme: String,
    pub accent: String,
}

#[tauri::command]
pub fn get_settings(state: State<'_, AppState>) -> AppResult<ShopSettings> {
    ensure_db_open(&state)?;
    with_db!(state, |conn| {
        conn.query_row(
            "SELECT shop_name, tagline, address, city, phone, phone_alt, email, ntn, logo_base64,
                    currency_symbol, invoice_prefix, invoice_next_number, sku_prefix,
                    invoice_footer, warranty_terms, default_warranty_days,
                    tax_enabled, default_tax_bp,
                    print_a4_enabled, print_thermal_enabled, default_print_format,
                    employees_enabled, low_stock_threshold, aging_days, theme, accent
             FROM shop_settings WHERE id = 1",
            [],
            |r| {
                Ok(ShopSettings {
                    shop_name: r.get(0)?,
                    tagline: r.get(1)?,
                    address: r.get(2)?,
                    city: r.get(3)?,
                    phone: r.get(4)?,
                    phone_alt: r.get(5)?,
                    email: r.get(6)?,
                    ntn: r.get(7)?,
                    logo_base64: r.get(8)?,
                    currency_symbol: r.get(9)?,
                    invoice_prefix: r.get(10)?,
                    invoice_next_number: r.get(11)?,
                    sku_prefix: r.get(12)?,
                    invoice_footer: r.get(13)?,
                    warranty_terms: r.get(14)?,
                    default_warranty_days: r.get(15)?,
                    tax_enabled: r.get::<_, i64>(16)? != 0,
                    default_tax_bp: r.get(17)?,
                    print_a4_enabled: r.get::<_, i64>(18)? != 0,
                    print_thermal_enabled: r.get::<_, i64>(19)? != 0,
                    default_print_format: r.get(20)?,
                    employees_enabled: r.get::<_, i64>(21)? != 0,
                    low_stock_threshold: r.get(22)?,
                    aging_days: r.get(23)?,
                    theme: r.get(24)?,
                    accent: r.get(25)?,
                })
            },
        )
        .map_err(AppError::from)
    })
}

#[tauri::command]
pub fn update_settings(state: State<'_, AppState>, input: ShopSettings) -> AppResult<ShopSettings> {
    let session = state.current_session()?;
    session.require(crate::state::perm::SETTINGS_MANAGE)?;

    if input.shop_name.trim().is_empty() {
        return Err(AppError::validation("Shop name is required."));
    }
    // At least one print format has to stay on, or nothing can be printed.
    if !input.print_a4_enabled && !input.print_thermal_enabled {
        return Err(AppError::validation(
            "Enable at least one print format (A4 or thermal).",
        ));
    }
    let default_format = if input.default_print_format == "thermal" && input.print_thermal_enabled {
        "thermal"
    } else if input.print_a4_enabled {
        "a4"
    } else {
        "thermal"
    };
    if input.default_tax_bp < 0 || input.default_tax_bp > crate::money::BP_FULL {
        return Err(AppError::validation("Tax rate must be between 0 and 100%."));
    }

    with_db!(state, |conn| {
        conn.execute(
            "UPDATE shop_settings SET
                shop_name = ?1, tagline = ?2, address = ?3, city = ?4, phone = ?5,
                phone_alt = ?6, email = ?7, ntn = ?8, logo_base64 = ?9,
                currency_symbol = ?10, invoice_prefix = ?11, sku_prefix = ?12,
                invoice_footer = ?13, warranty_terms = ?14, default_warranty_days = ?15,
                tax_enabled = ?16, default_tax_bp = ?17,
                print_a4_enabled = ?18, print_thermal_enabled = ?19, default_print_format = ?20,
                employees_enabled = ?21, low_stock_threshold = ?22, aging_days = ?23,
                theme = ?24, accent = ?25, updated_at = ?26
             WHERE id = 1",
            params![
                input.shop_name.trim(),
                clean(input.tagline.clone()),
                clean(input.address.clone()),
                clean(input.city.clone()),
                clean(input.phone.clone()),
                clean(input.phone_alt.clone()),
                clean(input.email.clone()),
                clean(input.ntn.clone()),
                clean(input.logo_base64.clone()),
                input.currency_symbol.trim(),
                input.invoice_prefix.trim(),
                input.sku_prefix.trim(),
                clean(input.invoice_footer.clone()),
                clean(input.warranty_terms.clone()),
                input.default_warranty_days.max(0),
                input.tax_enabled as i64,
                input.default_tax_bp,
                input.print_a4_enabled as i64,
                input.print_thermal_enabled as i64,
                default_format,
                input.employees_enabled as i64,
                input.low_stock_threshold.max(0),
                input.aging_days.max(1),
                input.theme,
                input.accent,
                now_iso(),
            ],
        )?;
        audit(conn, Some(&session), "settings.update", "shop", Some(1), None);
        Ok::<(), AppError>(())
    })?;

    get_settings(state)
}

#[derive(Debug, Serialize)]
pub struct Brand {
    pub id: i64,
    pub name: String,
    pub is_active: bool,
    pub unit_count: i64,
}

#[tauri::command]
pub fn list_brands(state: State<'_, AppState>) -> AppResult<Vec<Brand>> {
    list_brands_impl(&state)
}

pub fn list_brands_impl(state: &AppState) -> AppResult<Vec<Brand>> {
    ensure_db_open(state)?;
    with_db!(state, |conn| {
        let mut stmt = conn.prepare(
            "SELECT b.id, b.name, b.is_active,
                    (SELECT count(*) FROM laptop_units u WHERE u.brand_id = b.id)
             FROM brands b
             ORDER BY b.name COLLATE NOCASE",
        )?;
        let rows = stmt
            .query_map([], |r| {
                Ok(Brand {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    is_active: r.get::<_, i64>(2)? != 0,
                    unit_count: r.get(3)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    })
}

#[tauri::command]
pub fn create_brand(state: State<'_, AppState>, name: String) -> AppResult<i64> {
    let session = state.current_session()?;
    session.require(crate::state::perm::INVENTORY_EDIT)?;
    let name = name.trim().to_string();
    if name.is_empty() {
        return Err(AppError::validation("Brand name is required."));
    }

    with_db!(state, |conn| {
        conn.execute("INSERT INTO brands (name) VALUES (?1)", params![name])
            .map_err(|e| map_unique(e, &format!("The brand \"{name}\" already exists.")))?;
        Ok(conn.last_insert_rowid())
    })
}

#[tauri::command]
pub fn update_brand(
    state: State<'_, AppState>,
    id: i64,
    name: String,
    is_active: bool,
) -> AppResult<()> {
    let session = state.current_session()?;
    session.require(crate::state::perm::INVENTORY_EDIT)?;
    let name = name.trim().to_string();
    if name.is_empty() {
        return Err(AppError::validation("Brand name is required."));
    }

    with_db!(state, |conn| {
        // Refuse to hide a brand that stock still points at, otherwise those
        // units would drop out of brand filters with no way back.
        if !is_active {
            let in_use: i64 = conn.query_row(
                "SELECT count(*) FROM laptop_units WHERE brand_id = ?1 AND status = 'in_stock'",
                params![id],
                |r| r.get(0),
            )?;
            if in_use > 0 {
                return Err(AppError::conflict(format!(
                    "{in_use} laptop(s) in stock still use this brand. Sell or reassign them first."
                )));
            }
        }
        let changed = conn.execute(
            "UPDATE brands SET name = ?1, is_active = ?2 WHERE id = ?3",
            params![name, is_active as i64, id],
        )
        .map_err(|e| map_unique(e, &format!("The brand \"{name}\" already exists.")))?;
        if changed == 0 {
            return Err(AppError::not_found("Brand was not found."));
        }
        Ok(())
    })
}

/// Look up a user row and build the session for it.
pub fn load_session(conn: &rusqlite::Connection, user_id: i64) -> AppResult<Session> {
    let row = conn
        .query_row(
            "SELECT id, username, full_name, role, permissions_json FROM users WHERE id = ?1",
            params![user_id],
            |r| {
                Ok((
                    r.get::<_, i64>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, Option<String>>(4)?,
                ))
            },
        )
        .optional()?;

    let (id, username, full_name, role_str, perms) =
        db::require_found(row, "User")?;
    let role = Role::parse(&role_str)?;
    Ok(Session {
        user_id: id,
        username,
        full_name,
        role,
        permissions: effective_permissions(role, perms.as_deref()),
    })
}
