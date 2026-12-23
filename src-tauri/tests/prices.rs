//! Discounts, minimum prices and costs stay in the hands of the people the
//! owner trusted with them.

mod common;

use common::*;
use stockpulse_lib::commands::{insights, inventory, sales};
use stockpulse_lib::state::{perm, AppState};

fn try_sell(state: &AppState, items: Vec<sales::SaleItemInput>, bill_discount: i64) -> Result<(), String> {
    sales::create_sale_impl(
        state,
        sales::SaleInput {
            items,
            order_discount_paisa: bill_discount,
            paid_paisa: 100_000_000_00,
            ..Default::default()
        },
    )
    .map(|_| ())
    .map_err(|e| e.to_string())
}

fn set_minimum(state: &AppState, id: i64, serial: &str, minimum: i64) {
    let u = unit_by_serial(state, serial);
    let mut input = unit(u.brand_id, u.cost_paisa.unwrap(), u.price_paisa, serial);
    input.min_price_paisa = minimum;
    inventory::update_unit_impl(state, id, input).expect("minimum set");
}

#[test]
fn a_salesman_sells_at_the_listed_price_only() {
    let (state, _dir) = test_state();
    setup_shop(&state);
    let ids = add_units(&state, &[(70_000_00, 90_000_00, "SN-1")]);
    become_staff(&state, "sana", "salesman", &[]);

    assert!(try_sell(&state, vec![line(ids[0], 89_999_00)], 0).is_err(), "a lower price is a discount");
    assert!(try_sell(&state, vec![line(ids[0], 90_000_00)], 1_000_00).is_err());
    try_sell(&state, vec![line(ids[0], 90_000_00)], 0).expect("listed price");
}

#[test]
fn a_bill_discount_cannot_go_around_the_minimum_price() {
    let (state, _dir) = test_state();
    setup_shop(&state);
    let ids = add_units(&state, &[(70_000_00, 100_000_00, "SN-1"), (30_000_00, 50_000_00, "SN-2")]);
    set_minimum(&state, ids[0], "SN-1", 92_000_00);
    become_staff(&state, "sana", "salesman", &[(perm::POS_DISCOUNT, true)]);
    let both = || vec![line(ids[0], 100_000_00), line(ids[1], 50_000_00)];

    // 15,000 off the bill takes 10,000 off the first laptop: 90,000 is too low.
    let refused = try_sell(&state, both(), 15_000_00).unwrap_err();
    assert!(refused.contains("minimum price") && !refused.contains("92"), "{refused}");
    try_sell(&state, both(), 12_000_00).expect("exactly the minimum is fine");
}

#[test]
fn the_owner_may_go_below_the_minimum() {
    let (state, _dir) = test_state();
    setup_shop(&state);
    let ids = add_units(&state, &[(70_000_00, 100_000_00, "SN-1")]);
    set_minimum(&state, ids[0], "SN-1", 92_000_00);
    try_sell(&state, vec![line(ids[0], 80_000_00)], 0).expect("owner decides");
}

#[test]
fn costs_stay_hidden_and_survive_an_edit_by_someone_who_cannot_see_them() {
    let (state, _dir) = test_state();
    setup_shop(&state);
    let ids = add_units(&state, &[(70_000_00, 100_000_00, "SN-1")]);
    set_minimum(&state, ids[0], "SN-1", 92_000_00);
    become_staff(
        &state,
        "sana",
        "salesman",
        &[(perm::INVENTORY_EDIT, true), (perm::REPORTS_VIEW, true)],
    );

    let seen = unit_by_serial(&state, "SN-1");
    assert_eq!((seen.cost_paisa, seen.min_price_paisa), (None, None));
    let history = inventory::list_price_changes_impl(&state, None, None, None).unwrap();
    assert_eq!(history.total, 0, "the minimum price change is not shown");
    let report = insights::inventory_report_impl(&state).unwrap();
    assert_eq!((report.total_cost_paisa, report.by_brand[0].2), (None, None));

    // The screen sends zeros for what it cannot show.
    let mut input = unit(seen.brand_id, 0, 100_000_00, "SN-1");
    input.color = Some("Black".into());
    inventory::update_unit_impl(&state, ids[0], input).expect("edit the colour");
    let mut cheaper = unit(seen.brand_id, 0, 50_000_00, "SN-1");
    cheaper.color = Some("Black".into());
    assert!(inventory::update_unit_impl(&state, ids[0], cheaper).is_err());

    become_owner(&state);
    let kept = unit_by_serial(&state, "SN-1");
    assert_eq!((kept.cost_paisa, kept.min_price_paisa), (Some(70_000_00), Some(92_000_00)));
}

#[test]
fn a_price_change_respects_the_minimum_and_the_status() {
    let (state, _dir) = test_state();
    setup_shop(&state);
    let ids = add_units(&state, &[(70_000_00, 100_000_00, "SN-1")]);
    set_minimum(&state, ids[0], "SN-1", 92_000_00);
    let change = |price: i64| inventory::change_unit_price_impl(&state, ids[0], price, None);
    assert!(change(91_000_00).is_err());
    change(95_000_00).expect("above the minimum");
    sell(&state, vec![line(ids[0], 95_000_00)], 0);
    assert!(change(99_000_00).is_err(), "sold laptops keep their price");
}
