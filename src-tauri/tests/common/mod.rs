//! Helpers shared by the end-to-end tests. Every test gets its own temporary
//! data folder, so a real shop's database is never touched.
#![allow(dead_code)]

use stockpulse_lib::commands::{admin, auth, inventory, sales, setup};
use stockpulse_lib::money::Paisa;
use stockpulse_lib::state::AppState;

pub const OWNER_PASSWORD: &str = "shop-secret-1";

pub fn test_state() -> (AppState, tempfile::TempDir) {
    let dir = tempfile::tempdir().expect("temp dir");
    (AppState::new(dir.path().to_path_buf()), dir)
}

pub fn setup_shop(state: &AppState) {
    setup::complete_setup_impl(
        state,
        setup::SetupInput {
            shop_name: "Test Laptop Centre".into(),
            address: Some("Hafeez Centre".into()),
            city: Some("Lahore".into()),
            phone: Some("03001234567".into()),
            email: None,
            owner_full_name: "Test Owner".into(),
            owner_username: "owner".into(),
            owner_password: OWNER_PASSWORD.into(),
            employees_enabled: false,
        },
    )
    .expect("setup should succeed");
}

pub fn hp_brand(state: &AppState) -> i64 {
    setup::list_brands_impl(state)
        .expect("brands")
        .iter()
        .find(|b| b.name == "HP")
        .expect("HP is seeded")
        .id
}

pub fn unit(brand_id: i64, cost: Paisa, price: Paisa, serial: &str) -> inventory::UnitInput {
    inventory::UnitInput {
        serial_no: Some(serial.into()),
        brand_id,
        series: "ProBook 450 G8".into(),
        cpu: Some("Intel Core i5".into()),
        ram_gb: Some(8),
        storage_gb: Some(512),
        storage_type: Some("NVMe SSD".into()),
        condition: "used_a".into(),
        cost_paisa: cost,
        price_paisa: price,
        warranty_days: 90,
        warranty_type: Some("shop".into()),
        ..Default::default()
    }
}

/// Add laptops as (cost, price, serial) and return their ids in the same order.
pub fn add_units(state: &AppState, rows: &[(Paisa, Paisa, &str)]) -> Vec<i64> {
    let brand = hp_brand(state);
    let units = rows.iter().map(|(c, p, s)| unit(brand, *c, *p, s)).collect();
    inventory::create_units_bulk_impl(state, None, units).expect("stock added");
    rows.iter().map(|(_, _, serial)| unit_by_serial(state, serial).id).collect()
}

pub fn unit_by_serial(state: &AppState, serial: &str) -> inventory::UnitRow {
    inventory::list_units_impl(
        state,
        inventory::UnitFilter {
            search: Some(serial.into()),
            ..Default::default()
        },
    )
    .expect("listing")
    .items
    .into_iter()
    .find(|u| u.serial_no.as_deref() == Some(serial))
    .expect("unit exists")
}

pub fn in_stock_count(state: &AppState) -> i64 {
    inventory::list_units_impl(
        state,
        inventory::UnitFilter {
            statuses: vec!["in_stock".into()],
            ..Default::default()
        },
    )
    .expect("listing")
    .total
}

/// Turn staff accounts on, add one person and sign in as them.
pub fn become_staff(state: &AppState, username: &str, role: &str, overrides: &[(&str, bool)]) {
    let mut settings = setup::get_settings_impl(state).expect("settings");
    settings.employees_enabled = true;
    setup::update_settings_impl(state, settings).expect("staff on");
    admin::create_user_impl(
        state,
        admin::UserInput {
            username: username.into(),
            full_name: format!("Test {username}"),
            password: Some("given-pass-1".into()),
            role: role.into(),
            is_active: true,
            permission_overrides: Some(
                overrides.iter().map(|(key, on)| (key.to_string(), *on)).collect(),
            ),
            ..Default::default()
        },
    )
    .expect("account");
    auth::login_impl(state, username.into(), "given-pass-1".into()).expect("sign in");
    auth::change_password_impl(state, "given-pass-1".into(), "chosen-pass-2".into()).expect("password");
}

pub fn become_owner(state: &AppState) {
    auth::login_impl(state, "owner".into(), OWNER_PASSWORD.into()).expect("owner signs in");
}

pub fn line(unit_id: i64, price: Paisa) -> sales::SaleItemInput {
    sales::SaleItemInput {
        unit_id,
        unit_price_paisa: price,
        discount_paisa: 0,
    }
}

/// Sell for cash, handing over plenty and getting change back.
pub fn sell(state: &AppState, items: Vec<sales::SaleItemInput>, bill_discount: Paisa) -> sales::SaleDetail {
    let receipt = sales::create_sale_impl(
        state,
        sales::SaleInput {
            items,
            order_discount_paisa: bill_discount,
            paid_paisa: 100_000_000_00,
            ..Default::default()
        },
    )
    .expect("sale");
    sales::get_sale_impl(state, receipt.sale_id).expect("invoice")
}
