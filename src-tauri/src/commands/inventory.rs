//! Per-unit laptop inventory.
//!
//! Every physical laptop is its own row. Bulk entry inserts many rows that
//! share a template, but each row remains independently editable afterwards.

use rusqlite::{params, params_from_iter, Connection, OptionalExtension, ToSql};
use serde::{Deserialize, Serialize};
use tauri::State;

use super::{audit, clean, like_pattern, paging, setup::ensure_db_open, Page};
use crate::db::now_iso;
use crate::error::{map_unique, AppError, AppResult};
use crate::money::Paisa;
use crate::state::{perm, AppState};
use crate::with_db;

// ---------------------------------------------------------------------------
// Shapes
// ---------------------------------------------------------------------------

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
pub struct UnitFilter {
    /// Only these laptops, used for printing labels.
    pub ids: Vec<i64>,
    pub search: Option<String>,
    pub statuses: Vec<String>,
    pub brand_ids: Vec<i64>,
    pub conditions: Vec<String>,
    pub batch_id: Option<i64>,
    pub min_price: Option<Paisa>,
    pub max_price: Option<Paisa>,
    pub sort: Option<String>,
    pub page: Option<i64>,
    pub page_size: Option<i64>,
}

#[derive(Debug, Serialize)]
pub struct UnitRow {
    pub id: i64,
    pub sku: String,
    pub serial_no: Option<String>,
    pub brand_id: i64,
    pub brand: String,
    pub series: String,
    pub model_name: Option<String>,
    pub cpu: Option<String>,
    pub cpu_gen: Option<String>,
    pub ram_gb: Option<i64>,
    pub storage_gb: Option<i64>,
    pub storage_type: Option<String>,
    pub display_size: Option<f64>,
    pub condition: String,
    pub status: String,
    pub location: Option<String>,
    /// Hidden from users without `cost.view`.
    pub cost_paisa: Option<Paisa>,
    pub price_paisa: Paisa,
    pub min_price_paisa: Option<Paisa>,
    pub purchase_date: Option<String>,
    pub created_at: String,
    /// Days held in stock - drives the dead-stock view.
    pub age_days: i64,
    pub title: String,
}

#[derive(Debug, Deserialize)]
#[serde(default)]
pub struct UnitInput {
    pub serial_no: Option<String>,
    pub brand_id: i64,
    /// Used instead of `brand_id` when adding from a file. A brand that does
    /// not exist yet is created.
    pub brand_name: Option<String>,
    pub series: String,
    pub model_name: Option<String>,
    pub cpu: Option<String>,
    pub cpu_gen: Option<String>,
    pub ram_gb: Option<i64>,
    pub ram_type: Option<String>,
    pub storage_gb: Option<i64>,
    pub storage_type: Option<String>,
    pub storage2_gb: Option<i64>,
    pub storage2_type: Option<String>,
    pub gpu: Option<String>,
    pub gpu_vram_gb: Option<i64>,
    pub display_size: Option<f64>,
    pub display_resolution: Option<String>,
    pub display_panel: Option<String>,
    pub touchscreen: bool,
    pub os: Option<String>,
    pub keyboard_backlit: bool,
    pub fingerprint: bool,
    pub battery_health_pct: Option<i64>,
    pub color: Option<String>,
    pub condition: String,
    pub condition_notes: Option<String>,
    pub release_year: Option<i64>,
    pub cost_paisa: Paisa,
    pub extra_cost_paisa: Paisa,
    pub price_paisa: Paisa,
    pub min_price_paisa: Paisa,
    pub location: Option<String>,
    pub warranty_type: Option<String>,
    pub warranty_days: i64,
    pub notes: Option<String>,
}

impl Default for UnitInput {
    fn default() -> Self {
        Self {
            serial_no: None,
            brand_id: 0,
            brand_name: None,
            series: String::new(),
            model_name: None,
            cpu: None,
            cpu_gen: None,
            ram_gb: None,
            ram_type: None,
            storage_gb: None,
            storage_type: None,
            storage2_gb: None,
            storage2_type: None,
            gpu: None,
            gpu_vram_gb: None,
            display_size: None,
            display_resolution: None,
            display_panel: None,
            touchscreen: false,
            os: None,
            keyboard_backlit: false,
            fingerprint: false,
            battery_health_pct: None,
            color: None,
            condition: "new".into(),
            condition_notes: None,
            release_year: None,
            cost_paisa: 0,
            extra_cost_paisa: 0,
            price_paisa: 0,
            min_price_paisa: 0,
            location: None,
            warranty_type: None,
            warranty_days: 0,
            notes: None,
        }
    }
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
pub struct BatchInput {
    pub purchase_date: Option<String>,
    pub supplier_name: Option<String>,
    pub supplier_phone: Option<String>,
    pub bill_no: Option<String>,
    pub notes: Option<String>,
}

const VALID_CONDITIONS: &[&str] = &[
    "new",
    "open_box",
    "refurbished",
    "used_a",
    "used_b",
    "used_c",
];

fn validate_unit(input: &UnitInput) -> AppResult<()> {
    let named = input.brand_name.as_ref().is_some_and(|n| !n.trim().is_empty());
    if input.brand_id <= 0 && !named {
        return Err(AppError::validation("Choose a brand for every laptop."));
    }
    if input.series.trim().is_empty() {
        return Err(AppError::validation(
            "Series or model is required for every laptop.",
        ));
    }
    if !VALID_CONDITIONS.contains(&input.condition.as_str()) {
        return Err(AppError::validation(format!(
            "\"{}\" is not a valid condition.",
            input.condition
        )));
    }
    if input.cost_paisa < 0 || input.price_paisa < 0 || input.min_price_paisa < 0 {
        return Err(AppError::validation("Amounts cannot be negative."));
    }
    if input.min_price_paisa > 0 && input.min_price_paisa > input.price_paisa {
        return Err(AppError::validation(
            "Minimum price cannot be higher than the selling price.",
        ));
    }
    if let Some(pct) = input.battery_health_pct {
        if !(0..=100).contains(&pct) {
            return Err(AppError::validation(
                "Battery health must be between 0 and 100%.",
            ));
        }
    }
    if let Some(year) = input.release_year {
        if !(1990..=2100).contains(&year) {
            return Err(AppError::validation("Release year looks wrong."));
        }
    }
    Ok(())
}

/// Find a brand by name, whatever its capitals, or add it.
fn brand_by_name(conn: &Connection, name: &str) -> AppResult<i64> {
    let found: Option<i64> = conn
        .query_row(
            "SELECT id FROM brands WHERE name = ?1 COLLATE NOCASE",
            params![name],
            |r| r.get(0),
        )
        .optional()?;
    match found {
        Some(id) => Ok(id),
        None => {
            conn.execute("INSERT INTO brands (name) VALUES (?1)", params![name])?;
            Ok(conn.last_insert_rowid())
        }
    }
}

/// The parts of a laptop that make up its one-line name.
pub struct TitleParts<'a> {
    pub brand: &'a str,
    pub series: &'a str,
    pub cpu: Option<&'a str>,
    pub cpu_gen: Option<&'a str>,
    pub ram_gb: Option<i64>,
    pub storage_gb: Option<i64>,
    pub storage_type: Option<&'a str>,
}

/// Human-readable one-line description, used on invoices and in search
/// results: "HP ProBook 450 G8 / Intel Core i5 11th Gen / 8GB RAM / 512GB SSD".
pub fn build_title(unit: &TitleParts) -> String {
    let filled = |text: Option<&str>| text.map(str::trim).filter(|t| !t.is_empty()).map(String::from);
    let size = |gb: i64| {
        if gb >= 1024 && gb % 1024 == 0 {
            format!("{}TB", gb / 1024)
        } else {
            format!("{gb}GB")
        }
    };

    let mut parts = vec![format!("{} {}", unit.brand, unit.series)];
    if let Some(cpu) = filled(unit.cpu) {
        // "11th" reads better as "11th Gen"; a name like "Apple M1" already
        // says its generation.
        match filled(unit.cpu_gen) {
            Some(gen) if !cpu.to_lowercase().contains(&gen.to_lowercase()) => {
                let ordinal = ["st", "nd", "rd", "th"].iter().any(|end| gen.ends_with(end));
                parts.push(format!("{cpu} {gen}{}", if ordinal { " Gen" } else { "" }));
            }
            _ => parts.push(cpu),
        }
    }
    if let Some(ram) = unit.ram_gb {
        parts.push(format!("{} RAM", size(ram)));
    }
    if let Some(storage) = unit.storage_gb {
        match filled(unit.storage_type) {
            Some(kind) => parts.push(format!("{} {kind}", size(storage))),
            None => parts.push(size(storage)),
        }
    }
    parts.join(" / ")
}

/// Columns read by [`unit_row`], in order. Needs `laptop_units u` and `brands b`.
const UNIT_COLUMNS: &str = "u.id, u.sku, u.serial_no, u.brand_id, b.name, u.series, u.model_name,
    u.cpu, u.cpu_gen, u.ram_gb, u.storage_gb, u.storage_type, u.display_size,
    u.condition, u.status, u.location, u.cost_paisa, u.price_paisa,
    u.min_price_paisa, u.purchase_date, u.created_at,
    CAST(julianday(date('now', 'localtime')) - julianday(date(u.created_at)) AS INTEGER)";

fn unit_row(r: &rusqlite::Row<'_>, show_cost: bool) -> rusqlite::Result<UnitRow> {
    let brand: String = r.get(4)?;
    let series: String = r.get(5)?;
    let cpu: Option<String> = r.get(7)?;
    let cpu_gen: Option<String> = r.get(8)?;
    let ram: Option<i64> = r.get(9)?;
    let storage: Option<i64> = r.get(10)?;
    let storage_type: Option<String> = r.get(11)?;
    Ok(UnitRow {
        id: r.get(0)?,
        sku: r.get(1)?,
        serial_no: r.get(2)?,
        brand_id: r.get(3)?,
        title: build_title(&TitleParts {
            brand: &brand,
            series: &series,
            cpu: cpu.as_deref(),
            cpu_gen: cpu_gen.as_deref(),
            ram_gb: ram,
            storage_gb: storage,
            storage_type: storage_type.as_deref(),
        }),
        brand,
        series,
        model_name: r.get(6)?,
        cpu,
        cpu_gen,
        ram_gb: ram,
        storage_gb: storage,
        storage_type,
        display_size: r.get(12)?,
        condition: r.get(13)?,
        status: r.get(14)?,
        location: r.get(15)?,
        cost_paisa: if show_cost { Some(r.get(16)?) } else { None },
        price_paisa: r.get(17)?,
        min_price_paisa: if show_cost { Some(r.get(18)?) } else { None },
        purchase_date: r.get(19)?,
        created_at: r.get(20)?,
        age_days: r.get::<_, Option<i64>>(21)?.unwrap_or(0),
    })
}

// ---------------------------------------------------------------------------
// Listing
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn list_units(state: State<'_, AppState>, filter: UnitFilter) -> AppResult<Page<UnitRow>> {
    list_units_impl(&state, filter)
}

pub fn list_units_impl(state: &AppState, filter: UnitFilter) -> AppResult<Page<UnitRow>> {
    ensure_db_open(state)?;
    let session = state.current_session()?;
    session.require(perm::INVENTORY_VIEW)?;
    let show_cost = session.can(perm::COST_VIEW);

    let (page, size, offset) = paging(filter.page, filter.page_size);

    let mut where_parts: Vec<String> = vec!["1 = 1".into()];
    let mut args: Vec<Box<dyn ToSql>> = Vec::new();

    if let Some(term) = clean(filter.search.clone()) {
        where_parts.push(
            "(u.sku LIKE ?  ESCAPE '\\' OR u.serial_no LIKE ? ESCAPE '\\' \
              OR u.series LIKE ? ESCAPE '\\' OR u.model_name LIKE ? ESCAPE '\\' \
              OR b.name LIKE ? ESCAPE '\\' OR u.cpu LIKE ? ESCAPE '\\')"
                .into(),
        );
        let pattern = like_pattern(&term);
        for _ in 0..6 {
            args.push(Box::new(pattern.clone()));
        }
    }

    if !filter.statuses.is_empty() {
        let holes = vec!["?"; filter.statuses.len()].join(",");
        where_parts.push(format!("u.status IN ({holes})"));
        for s in &filter.statuses {
            args.push(Box::new(s.clone()));
        }
    }
    if !filter.ids.is_empty() {
        let holes = vec!["?"; filter.ids.len()].join(",");
        where_parts.push(format!("u.id IN ({holes})"));
        for id in &filter.ids {
            args.push(Box::new(*id));
        }
    }
    if !filter.brand_ids.is_empty() {
        let holes = vec!["?"; filter.brand_ids.len()].join(",");
        where_parts.push(format!("u.brand_id IN ({holes})"));
        for b in &filter.brand_ids {
            args.push(Box::new(*b));
        }
    }
    if !filter.conditions.is_empty() {
        let holes = vec!["?"; filter.conditions.len()].join(",");
        where_parts.push(format!("u.condition IN ({holes})"));
        for c in &filter.conditions {
            args.push(Box::new(c.clone()));
        }
    }
    if let Some(batch) = filter.batch_id {
        where_parts.push("u.batch_id = ?".into());
        args.push(Box::new(batch));
    }
    if let Some(min) = filter.min_price {
        where_parts.push("u.price_paisa >= ?".into());
        args.push(Box::new(min));
    }
    if let Some(max) = filter.max_price {
        where_parts.push("u.price_paisa <= ?".into());
        args.push(Box::new(max));
    }

    // Whitelisted sort keys - the value never reaches SQL directly.
    // Every ordering ends in `u.id` so rows added in the same second still have
    // a total order; without it pagination can repeat or skip a laptop.
    let order = match filter.sort.as_deref().unwrap_or("newest") {
        "oldest" => "u.created_at ASC, u.id ASC",
        "price_asc" => "u.price_paisa ASC, u.id ASC",
        "price_desc" => "u.price_paisa DESC, u.id DESC",
        "brand" => "b.name COLLATE NOCASE ASC, u.series COLLATE NOCASE ASC, u.id ASC",
        "age" => "u.created_at ASC, u.id ASC",
        "sku" => "u.sku ASC",
        _ => "u.created_at DESC, u.id DESC",
    };
    let where_sql = where_parts.join(" AND ");

    with_db!(state, |conn| {
        let total: i64 = conn.query_row(
            &format!(
                "SELECT count(*) FROM laptop_units u JOIN brands b ON b.id = u.brand_id
                 WHERE {where_sql}"
            ),
            params_from_iter(args.iter().map(|a| a.as_ref())),
            |r| r.get(0),
        )?;

        let sql = format!(
            "SELECT {UNIT_COLUMNS}
             FROM laptop_units u
             JOIN brands b ON b.id = u.brand_id
             WHERE {where_sql}
             ORDER BY {order}
             LIMIT {size} OFFSET {offset}"
        );

        let mut stmt = conn.prepare(&sql)?;
        let items = stmt
            .query_map(
                params_from_iter(args.iter().map(|a| a.as_ref())),
                |r| unit_row(r, show_cost),
            )?
            .collect::<Result<Vec<_>, _>>()?;

        Ok(Page::new(items, total, page, size))
    })
}

/// Look a laptop up by the exact code on its label or case: serial or SKU.
/// Returns nothing rather than a near match, so a scan can never pick the
/// wrong laptop.
#[tauri::command]
pub fn find_unit_by_code(state: State<'_, AppState>, code: String) -> AppResult<Option<UnitRow>> {
    find_unit_by_code_impl(&state, code)
}

pub fn find_unit_by_code_impl(state: &AppState, code: String) -> AppResult<Option<UnitRow>> {
    ensure_db_open(state)?;
    let session = state.current_session()?;
    session.require(perm::INVENTORY_VIEW)?;
    let show_cost = session.can(perm::COST_VIEW);
    let Some(code) = clean(Some(code)) else {
        return Ok(None);
    };

    with_db!(state, |conn| {
        Ok(conn
            .query_row(
                &format!(
                    "SELECT {UNIT_COLUMNS}
                     FROM laptop_units u JOIN brands b ON b.id = u.brand_id
                     WHERE u.serial_no = ?1 COLLATE NOCASE OR u.sku = ?1 COLLATE NOCASE
                     ORDER BY (u.status = 'in_stock') DESC, u.id DESC LIMIT 1"
                ),
                params![code],
                |r| unit_row(r, show_cost),
            )
            .optional()?)
    })
}

#[derive(Debug, Serialize)]
pub struct UnitDetail {
    #[serde(flatten)]
    pub row: UnitRow,
    pub ram_type: Option<String>,
    pub storage2_gb: Option<i64>,
    pub storage2_type: Option<String>,
    pub gpu: Option<String>,
    pub gpu_vram_gb: Option<i64>,
    pub display_resolution: Option<String>,
    pub display_panel: Option<String>,
    pub touchscreen: bool,
    pub os: Option<String>,
    pub keyboard_backlit: bool,
    pub fingerprint: bool,
    pub battery_health_pct: Option<i64>,
    pub color: Option<String>,
    pub condition_notes: Option<String>,
    pub release_year: Option<i64>,
    pub extra_cost_paisa: Option<Paisa>,
    pub warranty_type: String,
    pub warranty_days: i64,
    pub supplier_name: Option<String>,
    pub batch_id: Option<i64>,
    pub batch_ref: Option<String>,
    pub notes: Option<String>,
    /// Present once the unit has been sold.
    pub sold_invoice_no: Option<String>,
    pub sold_date: Option<String>,
}

#[tauri::command]
pub fn get_unit(state: State<'_, AppState>, id: i64) -> AppResult<UnitDetail> {
    ensure_db_open(&state)?;
    let session = state.current_session()?;
    session.require(perm::INVENTORY_VIEW)?;
    let show_cost = session.can(perm::COST_VIEW);

    with_db!(state, |conn| {
        let detail = conn
            .query_row(
                &format!("SELECT {UNIT_COLUMNS},
                        u.ram_type, u.storage2_gb, u.storage2_type, u.gpu, u.gpu_vram_gb,
                        u.display_resolution, u.display_panel, u.touchscreen, u.os,
                        u.keyboard_backlit, u.fingerprint, u.battery_health_pct, u.color,
                        u.condition_notes, u.release_year, u.extra_cost_paisa,
                        u.warranty_type, u.warranty_days, u.supplier_name, u.batch_id,
                        sb.batch_ref, u.notes,
                        (SELECT s.invoice_no FROM sale_items si JOIN sales s ON s.id = si.sale_id
                          WHERE si.unit_id = u.id AND si.is_returned = 0
                          ORDER BY si.id DESC LIMIT 1),
                        (SELECT s.sale_date FROM sale_items si JOIN sales s ON s.id = si.sale_id
                          WHERE si.unit_id = u.id AND si.is_returned = 0
                          ORDER BY si.id DESC LIMIT 1)
                 FROM laptop_units u
                 JOIN brands b ON b.id = u.brand_id
                 LEFT JOIN stock_batches sb ON sb.id = u.batch_id
                 WHERE u.id = ?1"),
                params![id],
                |r| {
                    Ok(UnitDetail {
                        row: unit_row(r, show_cost)?,
                        ram_type: r.get(22)?,
                        storage2_gb: r.get(23)?,
                        storage2_type: r.get(24)?,
                        gpu: r.get(25)?,
                        gpu_vram_gb: r.get(26)?,
                        display_resolution: r.get(27)?,
                        display_panel: r.get(28)?,
                        touchscreen: r.get::<_, i64>(29)? != 0,
                        os: r.get(30)?,
                        keyboard_backlit: r.get::<_, i64>(31)? != 0,
                        fingerprint: r.get::<_, i64>(32)? != 0,
                        battery_health_pct: r.get(33)?,
                        color: r.get(34)?,
                        condition_notes: r.get(35)?,
                        release_year: r.get(36)?,
                        extra_cost_paisa: if show_cost { Some(r.get(37)?) } else { None },
                        warranty_type: r.get(38)?,
                        warranty_days: r.get(39)?,
                        supplier_name: r.get(40)?,
                        batch_id: r.get(41)?,
                        batch_ref: r.get(42)?,
                        notes: r.get(43)?,
                        sold_invoice_no: r.get(44)?,
                        sold_date: r.get(45)?,
                    })
                },
            )
            .optional()?;

        crate::db::require_found(detail, "Laptop")
    })
}

// ---------------------------------------------------------------------------
// Bulk creation
// ---------------------------------------------------------------------------

#[derive(Debug, Serialize)]
pub struct BulkResult {
    pub created: i64,
    pub batch_id: Option<i64>,
    pub batch_ref: Option<String>,
    pub ids: Vec<i64>,
    pub skus: Vec<String>,
}

/// Insert many units in one transaction. The frontend expands its template into
/// concrete rows, so each unit here is already fully specified and may differ
/// from its siblings in any field.
#[tauri::command]
pub fn create_units_bulk(
    state: State<'_, AppState>,
    batch: Option<BatchInput>,
    units: Vec<UnitInput>,
) -> AppResult<BulkResult> {
    create_units_bulk_impl(&state, batch, units)
}

pub fn create_units_bulk_impl(
    state: &AppState,
    batch: Option<BatchInput>,
    units: Vec<UnitInput>,
) -> AppResult<BulkResult> {
    let session = state.current_session()?;
    session.require(perm::INVENTORY_EDIT)?;

    if units.is_empty() {
        return Err(AppError::validation("Add at least one laptop."));
    }
    if units.len() > 2000 {
        return Err(AppError::validation(
            "Add at most 2000 laptops at a time.",
        ));
    }
    for unit in &units {
        validate_unit(unit)?;
    }

    // Duplicate serials inside the same submission would only be caught one at
    // a time by the database; check up front so the user sees it immediately.
    let mut seen = std::collections::HashSet::new();
    for unit in &units {
        if let Some(serial) = clean(unit.serial_no.clone()) {
            let key = serial.to_lowercase();
            if !seen.insert(key) {
                return Err(AppError::validation(format!(
                    "Serial number \"{serial}\" is repeated in this batch."
                )));
            }
        }
    }

    let now = now_iso();

    with_db!(state, |conn| {
        let tx = conn.transaction()?;

        // Reject serials that already exist in stock before inserting anything.
        for unit in &units {
            if let Some(serial) = clean(unit.serial_no.clone()) {
                let exists: Option<String> = tx
                    .query_row(
                        "SELECT sku FROM laptop_units WHERE serial_no = ?1 COLLATE NOCASE",
                        params![serial],
                        |r| r.get(0),
                    )
                    .optional()?;
                if let Some(sku) = exists {
                    return Err(AppError::conflict(format!(
                        "Serial number \"{serial}\" is already recorded on {sku}."
                    )));
                }
            }
        }

        // Optional purchase batch.
        let (batch_id, batch_ref) = match &batch {
            Some(b) => {
                let reference =
                    super::next_document_number(&tx, "'BATCH'", "batch_next_number")?;
                tx.execute(
                    "INSERT INTO stock_batches
                        (batch_ref, purchase_date, supplier_name, supplier_phone, bill_no, notes,
                         created_by, created_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                    params![
                        reference,
                        b.purchase_date
                            .clone()
                            .unwrap_or_else(crate::db::today_iso),
                        clean(b.supplier_name.clone()),
                        clean(b.supplier_phone.clone()),
                        clean(b.bill_no.clone()),
                        clean(b.notes.clone()),
                        session.user_id,
                        now
                    ],
                )?;
                (Some(tx.last_insert_rowid()), Some(reference))
            }
            None => (None, None),
        };

        let purchase_date = batch
            .as_ref()
            .and_then(|b| b.purchase_date.clone())
            .unwrap_or_else(crate::db::today_iso);
        let supplier = batch.as_ref().and_then(|b| clean(b.supplier_name.clone()));

        let mut new_brands: std::collections::HashMap<String, i64> = Default::default();
        let mut ids = Vec::with_capacity(units.len());
        let mut skus = Vec::with_capacity(units.len());
        for unit in &units {
            let sku = super::next_document_number(&tx, "sku_prefix", "sku_next_number")?;
            let brand_id = match clean(unit.brand_name.clone()) {
                Some(name) if unit.brand_id <= 0 => match new_brands.get(&name.to_lowercase()) {
                    Some(id) => *id,
                    None => {
                        let id = brand_by_name(&tx, &name)?;
                        new_brands.insert(name.to_lowercase(), id);
                        id
                    }
                },
                _ => unit.brand_id,
            };

            tx.execute(
                "INSERT INTO laptop_units (
                    sku, serial_no, brand_id, series, model_name, cpu, cpu_gen,
                    ram_gb, ram_type, storage_gb, storage_type, storage2_gb, storage2_type,
                    gpu, gpu_vram_gb, display_size, display_resolution, display_panel, touchscreen,
                    os, keyboard_backlit, fingerprint, battery_health_pct, color,
                    condition, condition_notes, release_year,
                    cost_paisa, extra_cost_paisa, price_paisa, min_price_paisa,
                    status, location, batch_id, purchase_date, supplier_name,
                    warranty_type, warranty_days, notes, created_at, updated_at, created_by
                 ) VALUES (
                    ?1, ?2, ?3, ?4, ?5, ?6, ?7,
                    ?8, ?9, ?10, ?11, ?12, ?13,
                    ?14, ?15, ?16, ?17, ?18, ?19,
                    ?20, ?21, ?22, ?23, ?24,
                    ?25, ?26, ?27,
                    ?28, ?29, ?30, ?31,
                    'in_stock', ?32, ?33, ?34, ?35,
                    ?36, ?37, ?38, ?39, ?39, ?40
                 )",
                params![
                    sku,
                    clean(unit.serial_no.clone()),
                    brand_id,
                    unit.series.trim(),
                    clean(unit.model_name.clone()),
                    clean(unit.cpu.clone()),
                    clean(unit.cpu_gen.clone()),
                    unit.ram_gb,
                    clean(unit.ram_type.clone()),
                    unit.storage_gb,
                    clean(unit.storage_type.clone()),
                    unit.storage2_gb,
                    clean(unit.storage2_type.clone()),
                    clean(unit.gpu.clone()),
                    unit.gpu_vram_gb,
                    unit.display_size,
                    clean(unit.display_resolution.clone()),
                    clean(unit.display_panel.clone()),
                    unit.touchscreen as i64,
                    clean(unit.os.clone()),
                    unit.keyboard_backlit as i64,
                    unit.fingerprint as i64,
                    unit.battery_health_pct,
                    clean(unit.color.clone()),
                    unit.condition,
                    clean(unit.condition_notes.clone()),
                    unit.release_year,
                    unit.cost_paisa,
                    unit.extra_cost_paisa,
                    unit.price_paisa,
                    unit.min_price_paisa,
                    clean(unit.location.clone()),
                    batch_id,
                    purchase_date,
                    supplier,
                    unit.warranty_type.clone().unwrap_or_else(|| "none".into()),
                    unit.warranty_days.max(0),
                    clean(unit.notes.clone()),
                    now,
                    session.user_id,
                ],
            )
            .map_err(|e| {
                map_unique(
                    e,
                    "One of these serial numbers is already recorded in stock.",
                )
            })?;
            ids.push(tx.last_insert_rowid());
            skus.push(sku);
        }

        tx.commit()?;

        audit(
            conn,
            Some(&session),
            "inventory.bulk_create",
            "laptop_units",
            batch_id,
            Some(format!("{} unit(s) added", units.len())),
        );

        Ok(BulkResult {
            created: units.len() as i64,
            batch_id,
            batch_ref,
            ids,
            skus,
        })
    })
}

// ---------------------------------------------------------------------------
// Editing
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn update_unit(state: State<'_, AppState>, id: i64, input: UnitInput) -> AppResult<()> {
    update_unit_impl(&state, id, input)
}

pub fn update_unit_impl(state: &AppState, id: i64, mut input: UnitInput) -> AppResult<()> {
    let session = state.current_session()?;
    session.require(perm::INVENTORY_EDIT)?;

    with_db!(state, |conn| {
        let current: Option<(String, Paisa, Paisa, Paisa, Paisa)> = conn
            .query_row(
                "SELECT status, price_paisa, cost_paisa, min_price_paisa, extra_cost_paisa
                 FROM laptop_units WHERE id = ?1",
                params![id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
            )
            .optional()?;
        let (status, old_price, old_cost, old_min, old_extra) =
            crate::db::require_found(current, "Laptop")?;

        // Someone who cannot see these amounts sends zeros for them, which must
        // not wipe out the real ones.
        if !session.can(perm::COST_VIEW) {
            input.cost_paisa = old_cost;
            input.extra_cost_paisa = old_extra;
            input.min_price_paisa = old_min;
        }
        validate_unit(&input)?;

        if status == "sold" {
            return Err(AppError::conflict(
                "This laptop has been sold. Process a return before editing it.",
            ));
        }

        if let Some(serial) = clean(input.serial_no.clone()) {
            let taken: Option<String> = conn
                .query_row(
                    "SELECT sku FROM laptop_units WHERE serial_no = ?1 COLLATE NOCASE AND id <> ?2",
                    params![serial, id],
                    |r| r.get(0),
                )
                .optional()?;
            if let Some(sku) = taken {
                return Err(AppError::conflict(format!(
                    "Serial number \"{serial}\" is already recorded on {sku}."
                )));
            }
        }

        // Price and cost edits need their own permission and are recorded.
        let price_changed = old_price != input.price_paisa
            || old_cost != input.cost_paisa
            || old_extra != input.extra_cost_paisa
            || old_min != input.min_price_paisa;
        if price_changed {
            session.require(perm::PRICE_CHANGE)?;
        }

        let tx = conn.transaction()?;
        tx.execute(
            "UPDATE laptop_units SET
                serial_no = ?1, brand_id = ?2, series = ?3, model_name = ?4, cpu = ?5, cpu_gen = ?6,
                ram_gb = ?7, ram_type = ?8, storage_gb = ?9, storage_type = ?10,
                storage2_gb = ?11, storage2_type = ?12, gpu = ?13, gpu_vram_gb = ?14,
                display_size = ?15, display_resolution = ?16, display_panel = ?17, touchscreen = ?18,
                os = ?19, keyboard_backlit = ?20, fingerprint = ?21, battery_health_pct = ?22,
                color = ?23, condition = ?24, condition_notes = ?25, release_year = ?26,
                cost_paisa = ?27, extra_cost_paisa = ?28, price_paisa = ?29, min_price_paisa = ?30,
                location = ?31, warranty_type = ?32, warranty_days = ?33, notes = ?34,
                updated_at = ?35
             WHERE id = ?36",
            params![
                clean(input.serial_no.clone()),
                input.brand_id,
                input.series.trim(),
                clean(input.model_name.clone()),
                clean(input.cpu.clone()),
                clean(input.cpu_gen.clone()),
                input.ram_gb,
                clean(input.ram_type.clone()),
                input.storage_gb,
                clean(input.storage_type.clone()),
                input.storage2_gb,
                clean(input.storage2_type.clone()),
                clean(input.gpu.clone()),
                input.gpu_vram_gb,
                input.display_size,
                clean(input.display_resolution.clone()),
                clean(input.display_panel.clone()),
                input.touchscreen as i64,
                clean(input.os.clone()),
                input.keyboard_backlit as i64,
                input.fingerprint as i64,
                input.battery_health_pct,
                clean(input.color.clone()),
                input.condition,
                clean(input.condition_notes.clone()),
                input.release_year,
                input.cost_paisa,
                input.extra_cost_paisa,
                input.price_paisa,
                input.min_price_paisa,
                clean(input.location.clone()),
                input.warranty_type.clone().unwrap_or_else(|| "none".into()),
                input.warranty_days.max(0),
                clean(input.notes.clone()),
                now_iso(),
                id,
            ],
        )
        .map_err(|e| map_unique(e, "That serial number is already recorded on another laptop."))?;

        let now = now_iso();
        for (field, old, new) in [
            ("price", old_price, input.price_paisa),
            ("cost", old_cost, input.cost_paisa),
            ("min_price", old_min, input.min_price_paisa),
        ] {
            if old != new {
                tx.execute(
                    "INSERT INTO price_changes (unit_id, field, old_paisa, new_paisa, reason, changed_by, changed_at)
                     VALUES (?1, ?2, ?3, ?4, 'Edited from laptop details', ?5, ?6)",
                    params![id, field, old, new, session.user_id, now],
                )?;
            }
        }
        tx.commit()?;

        audit(conn, Some(&session), "inventory.update", "laptop_unit", Some(id), None);
        Ok(())
    })
}

#[tauri::command]
pub fn delete_unit(state: State<'_, AppState>, id: i64) -> AppResult<()> {
    let session = state.current_session()?;
    session.require(perm::INVENTORY_DELETE)?;

    with_db!(state, |conn| {
        // A unit that appears on an invoice must stay for the audit trail.
        let sold: i64 = conn.query_row(
            "SELECT count(*) FROM sale_items WHERE unit_id = ?1",
            params![id],
            |r| r.get(0),
        )?;
        if sold > 0 {
            return Err(AppError::conflict(
                "This laptop appears on an invoice and cannot be deleted. \
                 Mark it as damaged or written off instead.",
            ));
        }

        let sku: Option<String> = conn
            .query_row(
                "SELECT sku FROM laptop_units WHERE id = ?1",
                params![id],
                |r| r.get(0),
            )
            .optional()?;
        let sku = crate::db::require_found(sku, "Laptop")?;

        conn.execute("DELETE FROM price_changes WHERE unit_id = ?1", params![id])?;
        conn.execute("DELETE FROM damages WHERE unit_id = ?1", params![id])?;
        conn.execute("DELETE FROM laptop_units WHERE id = ?1", params![id])?;

        audit(
            conn,
            Some(&session),
            "inventory.delete",
            "laptop_unit",
            Some(id),
            Some(sku),
        );
        Ok(())
    })
}

#[tauri::command]
pub fn change_unit_price(
    state: State<'_, AppState>,
    id: i64,
    new_price_paisa: Paisa,
    reason: Option<String>,
) -> AppResult<()> {
    change_unit_price_impl(&state, id, new_price_paisa, reason)
}

pub fn change_unit_price_impl(
    state: &AppState,
    id: i64,
    new_price_paisa: Paisa,
    reason: Option<String>,
) -> AppResult<()> {
    let session = state.current_session()?;
    session.require(perm::PRICE_CHANGE)?;
    if new_price_paisa < 0 {
        return Err(AppError::validation("Price cannot be negative."));
    }

    with_db!(state, |conn| {
        let row: Option<(Paisa, Paisa, String)> = conn
            .query_row(
                "SELECT price_paisa, min_price_paisa, status FROM laptop_units WHERE id = ?1",
                params![id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()?;
        let (old, min_price, status) = crate::db::require_found(row, "Laptop")?;
        if status == "sold" || status == "written_off" {
            return Err(AppError::conflict(
                "This laptop is no longer in stock, so its price cannot be changed.",
            ));
        }
        if new_price_paisa < min_price {
            return Err(AppError::validation(
                "That is below this laptop's minimum price. Lower the minimum price first.",
            ));
        }
        if old == new_price_paisa {
            return Ok(());
        }

        let now = now_iso();
        let tx = conn.transaction()?;
        tx.execute(
            "UPDATE laptop_units SET price_paisa = ?1, updated_at = ?2 WHERE id = ?3",
            params![new_price_paisa, now, id],
        )?;
        tx.execute(
            "INSERT INTO price_changes (unit_id, field, old_paisa, new_paisa, reason, changed_by, changed_at)
             VALUES (?1, 'price', ?2, ?3, ?4, ?5, ?6)",
            params![id, old, new_price_paisa, clean(reason), session.user_id, now],
        )?;
        tx.commit()?;

        audit(conn, Some(&session), "inventory.price_change", "laptop_unit", Some(id), None);
        Ok(())
    })
}

#[derive(Debug, Serialize)]
pub struct PriceChange {
    pub id: i64,
    pub unit_id: i64,
    pub sku: String,
    pub title: String,
    pub field: String,
    pub old_paisa: Paisa,
    pub new_paisa: Paisa,
    pub reason: Option<String>,
    pub changed_by: Option<String>,
    pub changed_at: String,
}

#[tauri::command]
pub fn list_price_changes(
    state: State<'_, AppState>,
    unit_id: Option<i64>,
    page: Option<i64>,
    page_size: Option<i64>,
) -> AppResult<Page<PriceChange>> {
    list_price_changes_impl(&state, unit_id, page, page_size)
}

pub fn list_price_changes_impl(
    state: &AppState,
    unit_id: Option<i64>,
    page: Option<i64>,
    page_size: Option<i64>,
) -> AppResult<Page<PriceChange>> {
    ensure_db_open(state)?;
    let session = state.current_session()?;
    session.require(perm::INVENTORY_VIEW)?;

    let (page_no, size, offset) = paging(page, page_size);
    let mut where_parts = vec!["1 = 1"];
    if unit_id.is_some() {
        where_parts.push("pc.unit_id = ?1");
    }
    // The history of costs and minimum prices is as private as the amounts.
    if !session.can(perm::COST_VIEW) {
        where_parts.push("pc.field = 'price'");
    }
    let filter_sql = format!("WHERE {}", where_parts.join(" AND "));

    with_db!(state, |conn| {
        let args: Vec<Box<dyn ToSql>> = match unit_id {
            Some(id) => vec![Box::new(id)],
            None => vec![],
        };

        let total: i64 = conn.query_row(
            &format!("SELECT count(*) FROM price_changes pc {filter_sql}"),
            params_from_iter(args.iter().map(|a| a.as_ref())),
            |r| r.get(0),
        )?;

        let mut stmt = conn.prepare(&format!(
            "SELECT pc.id, pc.unit_id, u.sku, b.name || ' ' || u.series, pc.field,
                    pc.old_paisa, pc.new_paisa, pc.reason, us.full_name, pc.changed_at
             FROM price_changes pc
             JOIN laptop_units u ON u.id = pc.unit_id
             JOIN brands b ON b.id = u.brand_id
             LEFT JOIN users us ON us.id = pc.changed_by
             {filter_sql}
             ORDER BY pc.changed_at DESC
             LIMIT {size} OFFSET {offset}"
        ))?;
        let items = stmt
            .query_map(params_from_iter(args.iter().map(|a| a.as_ref())), |r| {
                Ok(PriceChange {
                    id: r.get(0)?,
                    unit_id: r.get(1)?,
                    sku: r.get(2)?,
                    title: r.get(3)?,
                    field: r.get(4)?,
                    old_paisa: r.get(5)?,
                    new_paisa: r.get(6)?,
                    reason: r.get(7)?,
                    changed_by: r.get(8)?,
                    changed_at: r.get(9)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;

        Ok(Page::new(items, total, page_no, size))
    })
}

#[derive(Debug, Serialize)]
pub struct BatchRow {
    pub id: i64,
    pub batch_ref: String,
    pub purchase_date: String,
    pub supplier_name: Option<String>,
    pub bill_no: Option<String>,
    pub unit_count: i64,
    /// Hidden from users without `cost.view`.
    pub total_cost_paisa: Option<Paisa>,
    pub notes: Option<String>,
}

#[tauri::command]
pub fn list_batches(state: State<'_, AppState>) -> AppResult<Vec<BatchRow>> {
    ensure_db_open(&state)?;
    let session = state.current_session()?;
    session.require(perm::INVENTORY_VIEW)?;
    let show_cost = session.can(perm::COST_VIEW);

    with_db!(state, |conn| {
        let mut stmt = conn.prepare(
            "SELECT sb.id, sb.batch_ref, sb.purchase_date, sb.supplier_name, sb.bill_no,
                    (SELECT count(*) FROM laptop_units u WHERE u.batch_id = sb.id),
                    COALESCE((SELECT sum(u.cost_paisa + u.extra_cost_paisa)
                              FROM laptop_units u WHERE u.batch_id = sb.id), 0),
                    sb.notes
             FROM stock_batches sb
             ORDER BY sb.purchase_date DESC, sb.id DESC",
        )?;
        let rows = stmt
            .query_map([], |r| {
                Ok(BatchRow {
                    id: r.get(0)?,
                    batch_ref: r.get(1)?,
                    purchase_date: r.get(2)?,
                    supplier_name: r.get(3)?,
                    bill_no: r.get(4)?,
                    unit_count: r.get(5)?,
                    total_cost_paisa: if show_cost { Some(r.get(6)?) } else { None },
                    notes: r.get(7)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    })
}

/// Distinct values used to populate filter dropdowns, so the UI only offers
/// options that actually exist in this shop's stock.
#[derive(Debug, Serialize)]
pub struct FilterOptions {
    pub cpus: Vec<String>,
    pub locations: Vec<String>,
    pub storage_types: Vec<String>,
    pub ram_sizes: Vec<i64>,
    pub price_min: Paisa,
    pub price_max: Paisa,
}

#[tauri::command]
pub fn inventory_filters(state: State<'_, AppState>) -> AppResult<FilterOptions> {
    ensure_db_open(&state)?;
    state.current_session()?.require(perm::INVENTORY_VIEW)?;

    with_db!(state, |conn| {
        let text_column = |column: &str| -> AppResult<Vec<String>> {
            let mut stmt = conn.prepare(&format!(
                "SELECT DISTINCT {column} FROM laptop_units
                 WHERE {column} IS NOT NULL AND trim({column}) <> ''
                 ORDER BY {column} COLLATE NOCASE"
            ))?;
            let values = stmt
                .query_map([], |r| r.get::<_, String>(0))?
                .collect::<Result<Vec<_>, _>>()?;
            Ok(values)
        };

        let mut ram_stmt = conn.prepare(
            "SELECT DISTINCT ram_gb FROM laptop_units WHERE ram_gb IS NOT NULL ORDER BY ram_gb",
        )?;
        let ram_sizes = ram_stmt
            .query_map([], |r| r.get::<_, i64>(0))?
            .collect::<Result<Vec<_>, _>>()?;

        let (price_min, price_max) = conn.query_row(
            "SELECT COALESCE(min(price_paisa), 0), COALESCE(max(price_paisa), 0)
             FROM laptop_units WHERE status = 'in_stock'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;

        Ok(FilterOptions {
            cpus: text_column("cpu")?,
            locations: text_column("location")?,
            storage_types: text_column("storage_type")?,
            ram_sizes,
            price_min,
            price_max,
        })
    })
}

#[cfg(test)]
mod tests {
    use super::{build_title, TitleParts};

    #[test]
    fn titles_read_naturally() {
        let mut unit = TitleParts {
            brand: "HP",
            series: "ProBook 450 G8",
            cpu: Some("Intel Core i5"),
            cpu_gen: Some("11th"),
            ram_gb: Some(8),
            storage_gb: Some(1024),
            storage_type: Some("NVMe SSD"),
        };
        assert_eq!(
            build_title(&unit),
            "HP ProBook 450 G8 / Intel Core i5 11th Gen / 8GB RAM / 1TB NVMe SSD"
        );
        (unit.cpu, unit.cpu_gen, unit.storage_type) = (Some("Apple M1"), Some("M1"), Some(" "));
        assert_eq!(build_title(&unit), "HP ProBook 450 G8 / Apple M1 / 8GB RAM / 1TB");
        (unit.cpu, unit.ram_gb, unit.storage_gb) = (None, None, None);
        assert_eq!(build_title(&unit), "HP ProBook 450 G8");
    }
}
