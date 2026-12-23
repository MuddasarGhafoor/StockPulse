//! Small everyday things that used to go wrong.

mod common;

use common::*;
use stockpulse_lib::commands::{finance, inventory};
use stockpulse_lib::error::AppResult;
use stockpulse_lib::state::AppState;
use stockpulse_lib::{db, with_db};

fn seed_demo(state: &AppState) {
    let run = || -> AppResult<()> {
        with_db!(state, |conn| {
            db::seed::seed_demo(conn, 1)?;
            Ok(())
        })
    };
    run().expect("demo data");
}

#[test]
fn stock_can_be_added_after_the_demo_data() {
    let (state, _dir) = test_state();
    setup_shop(&state);
    seed_demo(&state);
    let result = inventory::create_units_bulk_impl(
        &state,
        Some(Default::default()),
        vec![unit(hp_brand(&state), 70_000_00, 90_000_00, "SN-NEW")],
    )
    .expect("a new purchase batch");
    assert_eq!(result.batch_ref.as_deref(), Some("BATCH-00005"));

    let rent = finance::list_bills_impl(&state, None, None, None)
        .unwrap()
        .items
        .into_iter()
        .find(|b| b.title == "Shop Rent")
        .unwrap();
    assert_eq!((rent.amount_paisa, rent.days_until_due), (85_000_00, 5));
}

#[test]
fn a_monthly_bill_comes_back_on_its_own_day() {
    let (state, _dir) = test_state();
    setup_shop(&state);
    let id = finance::create_bill_impl(
        &state,
        finance::BillInput {
            title: "Rent".into(),
            bill_type: "Rent".into(),
            due_date: "2026-01-31".into(),
            amount_paisa: 50_000_00,
            is_recurring: true,
            ..Default::default()
        },
    )
    .expect("bill");
    let pay = |id: i64, on: &str| {
        finance::pay_bill_impl(&state, id, 50_000_00, "cash".into(), None, Some(on.into())).expect("paid");
        let open = finance::list_bills_impl(&state, Some(vec!["unpaid".into()]), None, None).unwrap().items;
        assert_eq!(open.len(), 1);
        (open[0].id, open[0].due_date.clone(), open[0].period.clone())
    };
    // Paid early, then late: the due date does not follow the payment.
    let (id, due, period) = pay(id, "2026-01-20");
    assert_eq!((due.as_str(), period.as_deref()), ("2026-02-28", Some("2026-02")));
    let (_, due, _) = pay(id, "2026-03-09");
    assert_eq!(due, "2026-03-31");
}

#[test]
fn an_edit_cannot_copy_another_laptops_serial() {
    let (state, _dir) = test_state();
    setup_shop(&state);
    let ids = add_units(&state, &[(70_000_00, 90_000_00, "SN-1"), (70_000_00, 90_000_00, "SN-2")]);
    let brand = hp_brand(&state);
    let edit = |serial: &str| {
        inventory::update_unit_impl(&state, ids[1], unit(brand, 70_000_00, 90_000_00, serial))
    };
    assert!(edit("sn-1").is_err());
    edit("SN-2").expect("keeping its own serial is fine");
    edit("SN-3").expect("a new serial is fine");
}
