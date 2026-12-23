//! Damaged laptops must be easy to find, and a write-off must cost exactly
//! what was lost, once.

mod common;

use common::*;
use stockpulse_lib::commands::{insights, inventory, sales};
use stockpulse_lib::state::AppState;

fn loss(state: &AppState) -> i64 {
    insights::profit_and_loss_impl(state, "2000-01-01".into(), "2100-01-01".into())
        .expect("report")
        .damage_losses_paisa
}

fn reports(state: &AppState, resolved: bool) -> Vec<sales::DamageRow> {
    sales::list_damages_impl(state, Some(resolved), None, None).expect("damages").items
}

fn report(state: &AppState, unit_id: i64, action: &str, repair: i64) -> stockpulse_lib::error::AppResult<i64> {
    sales::record_damage_impl(
        state,
        sales::DamageInput {
            unit_id,
            action: action.into(),
            repair_cost_paisa: repair,
            ..Default::default()
        },
    )
}

#[test]
fn a_laptop_returned_damaged_shows_up_and_can_be_written_off() {
    let (state, _dir) = test_state();
    setup_shop(&state);
    let ids = add_units(&state, &[(70_000_00, 90_000_00, "SN-1")]);
    let sale = sell(&state, vec![line(ids[0], 90_000_00)], 0);
    sales::create_return_impl(
        &state,
        sales::ReturnInput {
            sale_id: sale.sale.id,
            items: vec![sales::ReturnItemInput {
                sale_item_id: sale.items[0].id,
                restock: false,
                condition_on_return: None,
            }],
            reason: Some("Screen went black".into()),
            ..Default::default()
        },
    )
    .expect("return");

    let open = reports(&state, false);
    assert_eq!(open.len(), 1, "the damages screen lists it");
    assert_eq!(open[0].description.as_deref(), Some("Screen went black"));
    assert_eq!(loss(&state), 0, "nothing is lost until it is written off");
    assert!(report(&state, ids[0], "repair", 0).is_err(), "one open report at a time");

    sales::resolve_damage_impl(&state, open[0].id, None, false, Some(5_000_00), None).expect("write off");
    assert_eq!(loss(&state), 75_000_00, "full cost plus the repair attempt");
    assert_eq!(unit_by_serial(&state, "SN-1").status, "written_off");
    let report = insights::profit_and_loss_impl(&state, "2000-01-01".into(), "2100-01-01".into()).unwrap();
    assert_eq!(report.net_profit_paisa, -75_000_00, "the sale and refund cancel out");
}

#[test]
fn writing_off_directly_and_undoing_it() {
    let (state, _dir) = test_state();
    setup_shop(&state);
    let ids = add_units(&state, &[(60_000_00, 90_000_00, "SN-1"), (40_000_00, 60_000_00, "SN-2")]);

    let id = report(&state, ids[0], "write_off", 0).expect("write off");
    assert_eq!(loss(&state), 60_000_00);
    assert!(reports(&state, false).is_empty(), "nothing is left to decide");
    assert!(report(&state, ids[0], "write_off", 0).is_err(), "not twice");

    sales::undo_write_off_impl(&state, id).expect("undo");
    assert_eq!(loss(&state), 0);
    assert_eq!(unit_by_serial(&state, "SN-1").status, "damaged");
    assert!(sales::undo_write_off_impl(&state, id).is_err());

    // Part of the value was recovered, so a smaller loss is recorded.
    sales::resolve_damage_impl(&state, id, None, false, None, Some(25_000_00)).expect("write off");
    assert_eq!(loss(&state), 25_000_00);
}

#[test]
fn a_repair_is_added_to_the_cost_once() {
    let (state, _dir) = test_state();
    setup_shop(&state);
    let ids = add_units(&state, &[(60_000_00, 90_000_00, "SN-1")]);
    let id = report(&state, ids[0], "repair", 4_000_00).expect("report");
    // No new figure: the repair cost already on the report is used.
    sales::resolve_damage_impl(&state, id, None, true, None, None).expect("repaired");
    assert_eq!(unit_by_serial(&state, "SN-1").status, "in_stock");
    assert_eq!(loss(&state), 0);
    let sale = sell(&state, vec![line(ids[0], 90_000_00)], 0);
    assert_eq!(sale.sale.profit_paisa, Some(26_000_00));
    assert!(report(&state, ids[0], "repair", 0).is_err(), "sold laptops are refused");
    assert!(inventory::find_unit_by_code_impl(&state, "SN-1".into()).is_ok());
}
