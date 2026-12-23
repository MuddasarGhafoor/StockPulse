//! End-to-end exercise of the money-critical command paths against a real
//! encrypted database.
//!
//! These call the same functions the Tauri commands delegate to, so the SQL is
//! actually executed rather than merely compiled. Each test gets its own
//! temporary data directory, so a real shop's database is never touched.

use stockpulse_lib::commands::{inventory, sales, setup};
use stockpulse_lib::money::Paisa;
use stockpulse_lib::state::AppState;

fn test_state() -> (AppState, tempfile::TempDir) {
    let dir = tempfile::tempdir().expect("temp dir");
    (AppState::new(dir.path().to_path_buf()), dir)
}

fn setup_shop(state: &AppState) {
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
            owner_password: "shop-secret-1".into(),
            employees_enabled: false,
        },
    )
    .expect("setup should succeed");
}

fn hp_brand(state: &AppState) -> i64 {
    setup::list_brands_impl(state)
        .expect("brands")
        .iter()
        .find(|b| b.name == "HP")
        .expect("HP is seeded")
        .id
}

fn unit(brand_id: i64, cost: Paisa, price: Paisa, serial: &str) -> inventory::UnitInput {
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
        min_price_paisa: cost + 2_000_00,
        warranty_days: 90,
        warranty_type: Some("shop".into()),
        ..Default::default()
    }
}

fn in_stock_count(state: &AppState) -> i64 {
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

#[test]
fn bulk_entry_creates_individually_editable_units() {
    let (state, _dir) = test_state();
    setup_shop(&state);
    let brand = hp_brand(&state);

    // Three units sharing a template but differing in cost, price and serial -
    // the flow the bulk-entry grid produces.
    let result = inventory::create_units_bulk_impl(
        &state,
        Some(inventory::BatchInput {
            supplier_name: Some("Hall Road".into()),
            bill_no: Some("BILL-1".into()),
            ..Default::default()
        }),
        vec![
            unit(brand, 78_000_00, 95_000_00, "SN-AAA-1"),
            unit(brand, 80_000_00, 98_000_00, "SN-AAA-2"),
            unit(brand, 76_000_00, 92_000_00, "SN-AAA-3"),
        ],
    )
    .expect("bulk create should succeed");

    assert_eq!(result.created, 3);
    assert_eq!(result.skus.len(), 3, "each unit gets its own stock code");
    assert!(result.batch_ref.is_some(), "purchase batch is recorded");

    let listing =
        inventory::list_units_impl(&state, inventory::UnitFilter::default()).expect("listing");
    assert_eq!(listing.total, 3);
    assert!(
        listing.items[0].cost_paisa.is_some(),
        "the owner may see purchase costs"
    );
    assert!(
        listing.items.iter().any(|u| u.price_paisa == 92_000_00),
        "per-unit price overrides are kept"
    );
}

#[test]
fn duplicate_serials_are_rejected() {
    let (state, _dir) = test_state();
    setup_shop(&state);
    let brand = hp_brand(&state);

    // Repeated within one submission.
    let repeated = inventory::create_units_bulk_impl(
        &state,
        None,
        vec![
            unit(brand, 70_000_00, 90_000_00, "SN-DUP"),
            unit(brand, 70_000_00, 90_000_00, "SN-DUP"),
        ],
    );
    assert!(repeated.is_err(), "a serial repeated in one batch is refused");
    assert_eq!(in_stock_count(&state), 0, "nothing is written on failure");

    // Already in stock.
    inventory::create_units_bulk_impl(&state, None, vec![unit(brand, 70_000_00, 90_000_00, "SN-DUP")])
        .expect("first insert");
    let again =
        inventory::create_units_bulk_impl(&state, None, vec![unit(brand, 70_000_00, 90_000_00, "SN-DUP")]);
    assert!(again.is_err(), "a serial already in stock is refused");
    assert_eq!(in_stock_count(&state), 1);
}

#[test]
fn sale_computes_money_correctly_and_removes_stock() {
    let (state, _dir) = test_state();
    setup_shop(&state);
    let brand = hp_brand(&state);

    inventory::create_units_bulk_impl(
        &state,
        None,
        vec![
            unit(brand, 78_000_00, 95_000_00, "SN-S-1"),
            unit(brand, 80_000_00, 98_000_00, "SN-S-2"),
        ],
    )
    .expect("stock added");

    let listing =
        inventory::list_units_impl(&state, inventory::UnitFilter::default()).expect("listing");
    let first = listing.items[0].id;
    let sold_serial = listing.items[0].serial_no.clone();
    let sold_cost = listing.items[0].cost_paisa.expect("owner sees cost");

    let receipt = sales::create_sale_impl(
        &state,
        sales::SaleInput {
            items: vec![sales::SaleItemInput {
                unit_id: first,
                unit_price_paisa: 95_000_00,
                discount_paisa: 3_000_00,
            }],
            customer_name: Some("Ahmed".into()),
            customer_phone: Some("03007654321".into()),
            payment_method: "cash".into(),
            paid_paisa: 100_000_00,
            ..Default::default()
        },
    )
    .expect("sale should succeed");

    assert_eq!(receipt.total_paisa, 92_000_00, "price less the line discount");
    assert_eq!(receipt.change_paisa, 8_000_00, "change from 1,00,000");
    assert!(receipt.invoice_no.starts_with("INV-"));
    assert_eq!(in_stock_count(&state), 1, "the sold laptop leaves stock");

    let sale = sales::get_sale_impl(&state, receipt.sale_id).expect("invoice");
    assert_eq!(sale.items.len(), 1);
    assert_eq!(
        sale.items[0].description,
        "HP ProBook 450 G8 / Intel Core i5 / 8GB RAM / 512GB NVMe SSD",
        "the invoice names the exact laptop, not just the series"
    );
    assert_eq!(sale.sale.status, "completed");
    assert_eq!(
        sale.items[0].serial_no, sold_serial,
        "the invoice records the serial of the laptop that was actually sold"
    );
    assert!(
        sale.items[0].warranty_until.is_some(),
        "warranty expiry is derived from the sale date"
    );
    // Profit is what was charged less what the laptop cost the shop.
    assert_eq!(sale.sale.profit_paisa, Some(92_000_00 - sold_cost));
}

#[test]
fn a_laptop_cannot_be_sold_twice() {
    let (state, _dir) = test_state();
    setup_shop(&state);
    let brand = hp_brand(&state);

    inventory::create_units_bulk_impl(&state, None, vec![unit(brand, 70_000_00, 90_000_00, "SN-ONE")])
        .expect("stock added");
    let id = inventory::list_units_impl(&state, inventory::UnitFilter::default())
        .expect("listing")
        .items[0]
        .id;

    let sell = |state: &AppState| {
        sales::create_sale_impl(
            state,
            sales::SaleInput {
                items: vec![sales::SaleItemInput {
                    unit_id: id,
                    unit_price_paisa: 90_000_00,
                    discount_paisa: 0,
                }],
                payment_method: "cash".into(),
                paid_paisa: 90_000_00,
                ..Default::default()
            },
        )
    };

    sell(&state).expect("first sale succeeds");
    assert!(sell(&state).is_err(), "the same laptop cannot be sold again");
}

#[test]
fn underpayment_is_refused() {
    let (state, _dir) = test_state();
    setup_shop(&state);
    let brand = hp_brand(&state);

    inventory::create_units_bulk_impl(&state, None, vec![unit(brand, 70_000_00, 90_000_00, "SN-PAY")])
        .expect("stock added");
    let id = inventory::list_units_impl(&state, inventory::UnitFilter::default())
        .expect("listing")
        .items[0]
        .id;

    // There are no credit sales, so a short payment must fail outright.
    let short = sales::create_sale_impl(
        &state,
        sales::SaleInput {
            items: vec![sales::SaleItemInput {
                unit_id: id,
                unit_price_paisa: 90_000_00,
                discount_paisa: 0,
            }],
            payment_method: "cash".into(),
            paid_paisa: 50_000_00,
            ..Default::default()
        },
    );
    assert!(short.is_err(), "a partly paid bill is refused");
    assert_eq!(in_stock_count(&state), 1, "stock is untouched after the failure");
}

#[test]
fn return_restocks_or_holds_back_as_chosen() {
    let (state, _dir) = test_state();
    setup_shop(&state);
    let brand = hp_brand(&state);

    inventory::create_units_bulk_impl(
        &state,
        None,
        vec![
            unit(brand, 78_000_00, 95_000_00, "SN-R-1"),
            unit(brand, 78_000_00, 95_000_00, "SN-R-2"),
        ],
    )
    .expect("stock added");
    let items = inventory::list_units_impl(&state, inventory::UnitFilter::default())
        .expect("listing")
        .items;

    // Sell both, on separate invoices.
    let mut receipts = Vec::new();
    for u in items.iter().take(2) {
        receipts.push(
            sales::create_sale_impl(
                &state,
                sales::SaleInput {
                    items: vec![sales::SaleItemInput {
                        unit_id: u.id,
                        unit_price_paisa: 95_000_00,
                        discount_paisa: 0,
                    }],
                    payment_method: "cash".into(),
                    paid_paisa: 95_000_00,
                    ..Default::default()
                },
            )
            .expect("sale"),
        );
    }
    assert_eq!(in_stock_count(&state), 0);

    // First comes back in good condition and goes straight back on sale.
    let good = sales::get_sale_impl(&state, receipts[0].sale_id).expect("sale");
    let return_no = sales::create_return_impl(
        &state,
        sales::ReturnInput {
            sale_id: receipts[0].sale_id,
            items: vec![sales::ReturnItemInput {
                sale_item_id: good.items[0].id,
                restock: true,
                condition_on_return: Some("As sold".into()),
            }],
            reason: Some("Customer changed mind".into()),
            refund_method: "cash".into(),
            ..Default::default()
        },
    )
    .expect("return should succeed");
    assert!(return_no.starts_with("RTN-"));
    assert_eq!(in_stock_count(&state), 1, "a good return is sellable again");
    assert_eq!(
        sales::get_sale_impl(&state, receipts[0].sale_id).unwrap().sale.status,
        "returned"
    );

    // Second comes back broken and must NOT go back on sale.
    let broken = sales::get_sale_impl(&state, receipts[1].sale_id).expect("sale");
    sales::create_return_impl(
        &state,
        sales::ReturnInput {
            sale_id: receipts[1].sale_id,
            items: vec![sales::ReturnItemInput {
                sale_item_id: broken.items[0].id,
                restock: false,
                condition_on_return: Some("Screen cracked".into()),
            }],
            reason: Some("Faulty".into()),
            refund_method: "cash".into(),
            ..Default::default()
        },
    )
    .expect("return should succeed");
    assert_eq!(
        in_stock_count(&state),
        1,
        "a damaged return is held out of sellable stock"
    );

    // Returning the same line twice must fail.
    let twice = sales::create_return_impl(
        &state,
        sales::ReturnInput {
            sale_id: receipts[0].sale_id,
            items: vec![sales::ReturnItemInput {
                sale_item_id: good.items[0].id,
                restock: true,
                condition_on_return: None,
            }],
            refund_method: "cash".into(),
            ..Default::default()
        },
    );
    assert!(twice.is_err(), "an item cannot be returned twice");
}

#[test]
fn damaged_stock_is_withheld_from_sale() {
    let (state, _dir) = test_state();
    setup_shop(&state);
    let brand = hp_brand(&state);

    inventory::create_units_bulk_impl(&state, None, vec![unit(brand, 78_000_00, 95_000_00, "SN-D-1")])
        .expect("stock added");
    let id = inventory::list_units_impl(&state, inventory::UnitFilter::default())
        .expect("listing")
        .items[0]
        .id;

    sales::record_damage_impl(
        &state,
        sales::DamageInput {
            unit_id: id,
            damage_type: "Screen".into(),
            severity: "major".into(),
            action: "repair".into(),
            estimated_loss_paisa: 15_000_00,
            ..Default::default()
        },
    )
    .expect("damage recorded");

    assert_eq!(in_stock_count(&state), 0, "damaged stock is not sellable");

    // And it cannot be sold while damaged.
    let sell = sales::create_sale_impl(
        &state,
        sales::SaleInput {
            items: vec![sales::SaleItemInput {
                unit_id: id,
                unit_price_paisa: 95_000_00,
                discount_paisa: 0,
            }],
            payment_method: "cash".into(),
            paid_paisa: 95_000_00,
            ..Default::default()
        },
    );
    assert!(sell.is_err(), "a damaged laptop cannot be sold");
}

#[test]
fn setup_runs_only_once() {
    let (state, _dir) = test_state();
    setup_shop(&state);

    let again = setup::complete_setup_impl(
        &state,
        setup::SetupInput {
            shop_name: "Another Shop".into(),
            address: None,
            city: None,
            phone: None,
            email: None,
            owner_full_name: "Someone Else".into(),
            owner_username: "other".into(),
            owner_password: "another-1".into(),
            employees_enabled: false,
        },
    );
    assert!(again.is_err(), "a shop cannot be set up twice");
}
