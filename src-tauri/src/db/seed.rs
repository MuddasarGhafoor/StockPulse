//! Demo data.
//!
//! Fills an empty shop with realistic Pakistani laptop-retail data so the app
//! can be tested, and demonstrated to a prospective buyer, without hand entry.
//! Everything it writes is removed again by [`wipe_all_data`].

use rusqlite::{params, Connection};

use crate::error::{AppError, AppResult};
use crate::money::Paisa;

/// (brand, series, cpu, gen, ram, storage, storage type, screen, condition, cost, price)
type Spec = (
    &'static str,
    &'static str,
    &'static str,
    &'static str,
    i64,
    i64,
    &'static str,
    f64,
    &'static str,
    Paisa,
    Paisa,
);

const CATALOG: &[Spec] = &[
    ("HP", "ProBook 450 G8", "Intel Core i5", "11th", 8, 512, "NVMe SSD", 15.6, "used_a", 78_000_00, 95_000_00),
    ("HP", "EliteBook 840 G7", "Intel Core i7", "10th", 16, 512, "NVMe SSD", 14.0, "used_a", 105_000_00, 128_000_00),
    ("HP", "Pavilion 15", "Intel Core i5", "12th", 8, 512, "NVMe SSD", 15.6, "new", 128_000_00, 152_000_00),
    ("Dell", "Latitude 5410", "Intel Core i5", "10th", 8, 256, "NVMe SSD", 14.0, "used_b", 62_000_00, 78_000_00),
    ("Dell", "Latitude 7420", "Intel Core i7", "11th", 16, 512, "NVMe SSD", 14.0, "used_a", 118_000_00, 145_000_00),
    ("Dell", "Inspiron 15 3520", "Intel Core i3", "12th", 8, 256, "NVMe SSD", 15.6, "new", 88_000_00, 108_000_00),
    ("Dell", "XPS 13 9310", "Intel Core i7", "11th", 16, 512, "NVMe SSD", 13.3, "refurbished", 165_000_00, 199_000_00),
    ("Lenovo", "ThinkPad T480", "Intel Core i5", "8th", 16, 512, "NVMe SSD", 14.0, "used_b", 58_000_00, 74_000_00),
    ("Lenovo", "ThinkPad X1 Carbon Gen 9", "Intel Core i7", "11th", 16, 1024, "NVMe SSD", 14.0, "used_a", 175_000_00, 215_000_00),
    ("Lenovo", "IdeaPad Slim 3", "AMD Ryzen 5", "5000", 8, 512, "NVMe SSD", 15.6, "new", 95_000_00, 118_000_00),
    ("Apple", "MacBook Air M1", "Apple M1", "M1", 8, 256, "SSD", 13.3, "used_a", 168_000_00, 205_000_00),
    ("Apple", "MacBook Pro 14 M2 Pro", "Apple M2 Pro", "M2", 16, 512, "SSD", 14.2, "new", 445_000_00, 520_000_00),
    ("ASUS", "VivoBook 15", "Intel Core i5", "12th", 8, 512, "NVMe SSD", 15.6, "new", 112_000_00, 136_000_00),
    ("ASUS", "TUF Gaming F15", "Intel Core i7", "12th", 16, 512, "NVMe SSD", 15.6, "new", 215_000_00, 258_000_00),
    ("Acer", "Aspire 5", "Intel Core i5", "11th", 8, 512, "NVMe SSD", 15.6, "open_box", 92_000_00, 112_000_00),
    ("MSI", "GF63 Thin", "Intel Core i5", "11th", 16, 512, "NVMe SSD", 15.6, "used_a", 145_000_00, 178_000_00),
];

const LOCATIONS: &[&str] = &["Counter", "Rack A", "Rack B", "Store Room", "Display"];
const SUPPLIERS: &[&str] = &[
    "Hafeez Centre - Al-Madina Computers",
    "Hall Road Traders",
    "Karachi Electronics Market",
    "Imported Lot (Dubai)",
];

/// Tiny deterministic pseudo-random generator, so demo data is varied but
/// reproducible and needs no extra dependency.
struct Rng(u64);

impl Rng {
    fn next(&mut self) -> u64 {
        // xorshift64*
        let mut x = self.0;
        x ^= x >> 12;
        x ^= x << 25;
        x ^= x >> 27;
        self.0 = x;
        x.wrapping_mul(0x2545_F491_4F6C_DD1D)
    }

    fn below(&mut self, n: u64) -> u64 {
        if n == 0 {
            0
        } else {
            self.next() % n
        }
    }

    fn pick<'a, T>(&mut self, items: &'a [T]) -> &'a T {
        &items[self.below(items.len() as u64) as usize]
    }
}

pub fn seed_demo(conn: &mut Connection, user_id: i64) -> AppResult<String> {
    let already: i64 = conn.query_row("SELECT count(*) FROM laptop_units", [], |r| r.get(0))?;
    if already > 0 {
        return Err(AppError::conflict(
            "This shop already has stock. Clear all data first if you want demo data.",
        ));
    }

    let mut rng = Rng(0x5EED_5A1E_C0FF_EE01);
    let now = super::now_iso();
    let tx = conn.transaction()?;

    // ---- Stock ------------------------------------------------------------
    let mut unit_ids: Vec<(i64, Paisa, Paisa)> = Vec::new();
    let mut batch_ids = Vec::new();

    for batch_index in 0..4 {
        let days_ago = 150 - batch_index * 35;
        let purchase_date: String = tx.query_row(
            "SELECT date('now', 'localtime', '-' || ?1 || ' days')",
            params![days_ago],
            |r| r.get(0),
        )?;
        let batch_ref = format!("BATCH-{:05}", batch_index + 1);
        let supplier = *rng.pick(SUPPLIERS);

        tx.execute(
            "INSERT INTO stock_batches
                (batch_ref, purchase_date, supplier_name, bill_no, notes, created_by, created_at)
             VALUES (?1, ?2, ?3, ?4, 'Demo purchase batch', ?5, ?6)",
            params![
                batch_ref,
                purchase_date,
                supplier,
                format!("BILL-{}", 4200 + batch_index),
                user_id,
                now
            ],
        )?;
        let batch_id = tx.last_insert_rowid();
        batch_ids.push(batch_id);

        // 8-12 laptops per batch.
        let count = 8 + rng.below(5);
        for _ in 0..count {
            let spec = rng.pick(CATALOG);
            let (brand, series, cpu, gen, ram, storage, storage_type, screen, condition, cost, price) =
                *spec;

            let brand_id: i64 = tx.query_row(
                "SELECT id FROM brands WHERE name = ?1 COLLATE NOCASE",
                params![brand],
                |r| r.get(0),
            )?;

            // Vary the RAM and storage a little, as a real mixed lot would.
            let ram_gb = if rng.below(4) == 0 { ram * 2 } else { ram };
            let storage_gb = if rng.below(5) == 0 { storage * 2 } else { storage };
            let bump = (rng.below(9) as i64 - 4) * 1_000_00;
            let unit_cost = (cost + bump).max(20_000_00);
            let unit_price = (price + bump).max(unit_cost + 5_000_00);

            let sku_no: i64 = tx.query_row(
                "SELECT sku_next_number FROM shop_settings WHERE id = 1",
                [],
                |r| r.get(0),
            )?;
            let sku_prefix: String = tx.query_row(
                "SELECT sku_prefix FROM shop_settings WHERE id = 1",
                [],
                |r| r.get(0),
            )?;
            tx.execute(
                "UPDATE shop_settings SET sku_next_number = sku_next_number + 1 WHERE id = 1",
                [],
            )?;
            let sku = format!("{sku_prefix}-{sku_no:05}");

            let serial = format!(
                "{}{}{}",
                &brand[..2].to_uppercase(),
                5 + rng.below(4),
                rng.below(90_000_000) + 10_000_000
            );
            let warranty_days = if condition == "new" { 365 } else { 90 };

            tx.execute(
                "INSERT INTO laptop_units (
                    sku, serial_no, brand_id, series, cpu, cpu_gen, ram_gb, ram_type,
                    storage_gb, storage_type, display_size, display_resolution, os,
                    battery_health_pct, color, condition, release_year,
                    cost_paisa, price_paisa, min_price_paisa, status, location,
                    batch_id, purchase_date, supplier_name, warranty_type, warranty_days,
                    created_at, updated_at, created_by
                 ) VALUES (
                    ?1, ?2, ?3, ?4, ?5, ?6, ?7, 'DDR4',
                    ?8, ?9, ?10, '1920x1080', 'Windows 11',
                    ?11, ?12, ?13, ?14,
                    ?15, ?16, ?17, 'in_stock', ?18,
                    ?19, ?20, ?21, 'shop', ?22,
                    ?23, ?23, ?24
                 )",
                params![
                    sku,
                    serial,
                    brand_id,
                    series,
                    cpu,
                    gen,
                    ram_gb,
                    storage_gb,
                    storage_type,
                    screen,
                    if condition == "new" { 100 } else { 72 + rng.below(25) as i64 },
                    rng.pick(&["Black", "Silver", "Grey"]),
                    condition,
                    2020 + rng.below(5) as i64,
                    unit_cost,
                    unit_price,
                    unit_cost + 3_000_00,
                    rng.pick(LOCATIONS),
                    batch_id,
                    purchase_date,
                    supplier,
                    warranty_days,
                    purchase_date.clone(),
                    user_id,
                ],
            )?;
            unit_ids.push((tx.last_insert_rowid(), unit_cost, unit_price));
        }
    }

    tx.execute(
        "UPDATE shop_settings SET batch_next_number = ?1 WHERE id = 1",
        params![batch_ids.len() as i64 + 1],
    )?;

    // ---- Sales over the last ~90 days --------------------------------------
    let mut sold = 0usize;
    let mut invoice_seq: i64 = tx.query_row(
        "SELECT invoice_next_number FROM shop_settings WHERE id = 1",
        [],
        |r| r.get(0),
    )?;
    let invoice_prefix: String = tx.query_row(
        "SELECT invoice_prefix FROM shop_settings WHERE id = 1",
        [],
        |r| r.get(0),
    )?;

    let names = [
        "Ahmed Raza", "Bilal Hussain", "Sana Tariq", "Usman Ghani", "Ayesha Noor",
        "Hamza Iqbal", "Fatima Zahra", "Kashif Mehmood", "Zainab Ali", "Tahir Mahmood",
    ];
    let methods = ["cash", "cash", "cash", "bank", "jazzcash", "easypaisa"];

    // Sell roughly 45% of stock.
    let target = unit_ids.len() * 45 / 100;
    for i in 0..target {
        let (unit_id, cost, price) = unit_ids[i];
        let days_ago = rng.below(90) as i64;
        let sale_date: String = tx.query_row(
            "SELECT date('now', 'localtime', '-' || ?1 || ' days')",
            params![days_ago],
            |r| r.get(0),
        )?;

        // Most sales get a small negotiated discount, as they do in practice.
        let discount = if rng.below(3) == 0 {
            0
        } else {
            (rng.below(6) as i64 + 1) * 1_000_00
        };
        let line_total = price - discount;
        let invoice_no = format!("{invoice_prefix}-{invoice_seq:05}");
        invoice_seq += 1;

        let name = *rng.pick(&names);
        let phone = format!("03{}{}", rng.below(10), rng.below(90_000_000) + 10_000_000);

        tx.execute(
            "INSERT INTO sales (
                invoice_no, sale_date, customer_name, customer_phone,
                subtotal_paisa, discount_paisa, tax_paisa, total_paisa, cost_total_paisa,
                paid_paisa, change_paisa, payment_method, status, sold_by, created_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, 0, 0, ?5, ?6, ?5, 0, ?7, 'completed', ?8, ?9)",
            params![
                invoice_no,
                sale_date,
                name,
                phone,
                line_total,
                cost,
                rng.pick(&methods),
                user_id,
                now
            ],
        )?;
        let sale_id = tx.last_insert_rowid();

        let (sku, serial, description): (String, Option<String>, String) = tx.query_row(
            "SELECT u.sku, u.serial_no, b.name || ' ' || u.series
             FROM laptop_units u JOIN brands b ON b.id = u.brand_id WHERE u.id = ?1",
            params![unit_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )?;

        tx.execute(
            "INSERT INTO sale_items (
                sale_id, unit_id, description, sku, serial_no,
                unit_price_paisa, discount_paisa, tax_paisa, line_total_paisa, cost_paisa,
                warranty_days, warranty_until
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 0, ?8, ?9, 90, date(?10, '+90 days'))",
            params![
                sale_id, unit_id, description, sku, serial, price, discount, line_total, cost,
                sale_date
            ],
        )?;
        tx.execute(
            "UPDATE laptop_units SET status = 'sold', updated_at = ?1 WHERE id = ?2",
            params![now, unit_id],
        )?;
        sold += 1;
    }
    tx.execute(
        "UPDATE shop_settings SET invoice_next_number = ?1 WHERE id = 1",
        params![invoice_seq],
    )?;

    // ---- A damaged unit ----------------------------------------------------
    if let Some((unit_id, cost, _)) = unit_ids.get(target + 1).copied() {
        tx.execute(
            "INSERT INTO damages
                (unit_id, reported_date, damage_type, severity, description,
                 estimated_loss_paisa, action, reported_by, created_at)
             VALUES (?1, date('now', 'localtime', '-12 days'), 'Physical', 'major',
                     'Screen cracked while moving stock in the store room.',
                     ?2, 'repair', ?3, ?4)",
            params![unit_id, cost / 4, user_id, now],
        )?;
        tx.execute(
            "UPDATE laptop_units SET status = 'damaged' WHERE id = ?1",
            params![unit_id],
        )?;
    }

    // ---- Expenses ----------------------------------------------------------
    let expense_rows: &[(&str, Paisa, &str)] = &[
        ("Rent", 85_000_00, "Monthly shop rent"),
        ("Electricity", 24_500_00, "K-Electric bill"),
        ("Internet", 4_500_00, "Fibre connection"),
        ("Transport", 3_200_00, "Stock pickup from Hafeez Centre"),
        ("Tea & Refreshment", 2_800_00, "Shop refreshments"),
        ("Marketing", 12_000_00, "Facebook ads for used laptops"),
    ];
    for month_offset in 0..3 {
        for (category, amount, description) in expense_rows {
            let category_id: Option<i64> = tx
                .query_row(
                    "SELECT id FROM expense_categories WHERE name = ?1 COLLATE NOCASE",
                    params![category],
                    |r| r.get(0),
                )
                .ok();
            let date: String = tx.query_row(
                "SELECT date('now', 'localtime', 'start of month', '-' || ?1 || ' months', '+4 days')",
                params![month_offset],
                |r| r.get(0),
            )?;
            tx.execute(
                "INSERT INTO expenses
                    (category_id, expense_date, amount_paisa, description, payment_method,
                     created_by, created_at)
                 VALUES (?1, ?2, ?3, ?4, 'cash', ?5, ?6)",
                params![category_id, date, amount, description, user_id, now],
            )?;
        }
    }

    // ---- Bills -------------------------------------------------------------
    tx.execute(
        "INSERT INTO bills (title, bill_type, provider, period, due_date, amount_paisa,
                            is_recurring, recur_day, created_at, updated_at)
         VALUES ('Shop Rent', 'Rent', 'Landlord', strftime('%Y-%m', 'now', 'localtime'),
                 date('now', 'localtime', '+5 days'), 8500000, 1, 5, ?1, ?1)",
        params![now],
    )?;
    tx.execute(
        "INSERT INTO bills (title, bill_type, provider, period, due_date, amount_paisa,
                            is_recurring, recur_day, created_at, updated_at)
         VALUES ('Electricity Bill', 'Electricity', 'K-Electric', strftime('%Y-%m', 'now', 'localtime'),
                 date('now', 'localtime', '-2 days'), 2650000, 1, 20, ?1, ?1)",
        params![now],
    )?;

    // ---- Maintenance -------------------------------------------------------
    tx.execute(
        "INSERT INTO maintenance_tasks (title, description, due_date, priority, is_recurring,
                                        recur_days, created_at)
         VALUES ('AC servicing', 'Get the shop air conditioner serviced before summer.',
                 date('now', 'localtime', '+10 days'), 'normal', 1, 180, ?1)",
        params![now],
    )?;
    tx.execute(
        "INSERT INTO maintenance_tasks (title, description, due_date, priority, created_at)
         VALUES ('Fix display counter light', 'Tube light above the display counter is flickering.',
                 date('now', 'localtime', '-3 days'), 'high', ?1)",
        params![now],
    )?;

    tx.commit()?;

    Ok(format!(
        "Added {} laptops across {} purchase batches, {} sales, 18 expenses, 2 bills and 2 maintenance tasks.",
        unit_ids.len(),
        batch_ids.len(),
        sold
    ))
}

/// Delete every transaction and stock record, keeping the shop profile,
/// user accounts and reference lists intact.
pub fn wipe_all_data(conn: &mut Connection) -> AppResult<()> {
    let tx = conn.transaction()?;
    // Children before parents - foreign keys are enforced.
    for table in [
        "warranty_claims",
        "return_items",
        "sale_returns",
        "sale_items",
        "sales",
        "damages",
        "price_changes",
        "laptop_units",
        "stock_batches",
        "expenses",
        "bills",
        "maintenance_tasks",
        "cash_closings",
        "notifications",
    ] {
        tx.execute(&format!("DELETE FROM {table}"), [])?;
    }
    tx.execute(
        "UPDATE shop_settings SET invoice_next_number = 1, return_next_number = 1,
            sku_next_number = 1, batch_next_number = 1, claim_next_number = 1 WHERE id = 1",
        [],
    )?;
    tx.commit()?;
    Ok(())
}
