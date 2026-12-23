//! The cash drawer adds up at the end of the day.

mod common;

use common::*;
use stockpulse_lib::commands::{cash, finance, sales};
use stockpulse_lib::db::today_iso;
use stockpulse_lib::state::{perm, AppState};

fn sell_for(state: &AppState, unit_id: i64, price: i64, method: &str, date: &str) -> i64 {
    let id = sales::create_sale_impl(
        state,
        sales::SaleInput {
            items: vec![line(unit_id, price)],
            payment_method: method.into(),
            // Paid with bigger notes: only the price stays in the drawer.
            paid_paisa: if method == "cash" { price + 500_00 } else { price },
            ..Default::default()
        },
    )
    .expect("sale")
    .sale_id;
    let guard = state.conn.lock().unwrap();
    let conn = guard.as_ref().unwrap();
    conn.execute("UPDATE sales SET sale_date = ?1 WHERE id = ?2", (date, id)).unwrap();
    id
}

fn give_back(state: &AppState, sale_id: i64, method: &str) {
    let sale = sales::get_sale_impl(state, sale_id).unwrap();
    sales::create_return_impl(
        state,
        sales::ReturnInput {
            sale_id,
            items: vec![sales::ReturnItemInput {
                sale_item_id: sale.items[0].id,
                restock: true,
                condition_on_return: None,
            }],
            refund_method: method.into(),
            ..Default::default()
        },
    )
    .expect("return");
}

fn days_ago(days: i64) -> String {
    (chrono::Local::now() - chrono::Duration::days(days)).format("%Y-%m-%d").to_string()
}

fn count(date: &str, opening: i64, counted: i64) -> cash::CloseDayInput {
    cash::CloseDayInput {
        date: date.into(),
        opening_paisa: opening,
        counted_paisa: counted,
        ..Default::default()
    }
}

#[test]
fn the_expected_cash_covers_sales_refunds_exchanges_and_bills() {
    let (state, _dir) = test_state();
    setup_shop(&state);
    let today = today_iso();
    let ids = add_units(
        &state,
        &[
            (40_000_00, 60_000_00, "SN-1"),
            (40_000_00, 50_000_00, "SN-2"),
            (40_000_00, 70_000_00, "SN-3"),
            (40_000_00, 80_000_00, "SN-4"),
        ],
    );
    sell_for(&state, ids[0], 60_000_00, "cash", &today);
    let refunded = sell_for(&state, ids[1], 50_000_00, "bank", &today);
    let exchanged = sell_for(&state, ids[2], 70_000_00, "bank", &today);
    let cancelled = sell_for(&state, ids[3], 80_000_00, "cash", &today);
    give_back(&state, refunded, "cash");
    give_back(&state, exchanged, "exchange");
    sales::void_sale_impl(&state, cancelled, "mistake".into()).unwrap();

    let bill = finance::create_bill_impl(
        &state,
        finance::BillInput {
            title: "Internet".into(),
            bill_type: "Internet".into(),
            due_date: today.clone(),
            amount_paisa: 4_000_00,
            ..Default::default()
        },
    )
    .unwrap();
    finance::pay_bill_impl(&state, bill, 4_000_00, "cash".into(), None, None).unwrap();

    let day = cash::cash_day_impl(&state, None).unwrap();
    assert_eq!(day.moves.sales_paisa, 60_000_00, "bank and voided sales stay out");
    assert_eq!((day.moves.refunds_paisa, day.moves.exchange_paisa), (120_000_00, 70_000_00));
    assert_eq!(day.moves.expenses_paisa, 4_000_00);

    let closed = cash::close_cash_day_impl(
        &state,
        cash::CloseDayInput {
            added_paisa: 5_000_00,
            taken_out_paisa: 1_000_00,
            ..count(&today, 100_000_00, 39_500_00)
        },
    )
    .unwrap();
    assert_eq!((closed.expected_paisa, closed.difference_paisa), (40_000_00, -500_00));
    assert!(cash::close_cash_day_impl(&state, count(&today, 0, 0)).is_err(), "once per day");
}

#[test]
fn the_next_day_starts_with_what_was_counted_even_after_a_skipped_day() {
    let (state, _dir) = test_state();
    setup_shop(&state);
    let ids = add_units(&state, &[(1_000_00, 10_000_00, "SN-1"), (1_000_00, 20_000_00, "SN-2")]);
    sell_for(&state, ids[0], 10_000_00, "cash", &days_ago(3));
    cash::close_cash_day_impl(&state, count(&days_ago(3), 2_000_00, 11_900_00)).unwrap();
    sell_for(&state, ids[1], 20_000_00, "cash", &days_ago(2));

    let next = cash::cash_day_impl(&state, Some(days_ago(2))).unwrap();
    assert_eq!(next.suggested_opening_paisa, 11_900_00);
    let today = cash::cash_day_impl(&state, None).unwrap();
    assert_eq!(today.suggested_opening_paisa, 31_900_00, "the open day counts too");
}

#[test]
fn a_closed_day_keeps_its_cash_sales_until_the_owner_reopens_it() {
    let (state, _dir) = test_state();
    setup_shop(&state);
    let today = today_iso();
    let ids = add_units(&state, &[(1_000_00, 10_000_00, "SN-1"), (1_000_00, 20_000_00, "SN-2")]);
    let sale = sell_for(&state, ids[0], 10_000_00, "cash", &today);
    cash::close_cash_day_impl(&state, count(&today, 0, 10_000_00)).unwrap();
    assert!(!cash::cash_day_impl(&state, None).unwrap().changed_since_closing);
    assert!(sales::void_sale_impl(&state, sale, "too late".into()).is_err());

    sell_for(&state, ids[1], 20_000_00, "cash", &today);
    assert!(cash::cash_day_impl(&state, None).unwrap().changed_since_closing);

    become_staff(&state, "bilal", "manager", &[]);
    assert!(cash::cash_day_impl(&state, None).is_ok(), "managers count the cash");
    assert!(cash::reopen_cash_day_impl(&state, today.clone()).is_err(), "but only owners reopen");
    become_owner(&state);
    cash::reopen_cash_day_impl(&state, today).unwrap();
    sales::void_sale_impl(&state, sale, "now it works".into()).unwrap();
    assert!(cash::close_cash_day_impl(&state, count("2999-01-01", 0, 0)).is_err());

    become_staff(&state, "sana", "salesman", &[(perm::REPORTS_VIEW, true)]);
    assert!(cash::cash_day_impl(&state, None).is_err());
}
