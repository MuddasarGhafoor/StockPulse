//! Refunds and profit must follow the money the customer really paid.

mod common;

use common::*;
use stockpulse_lib::commands::{insights, sales};
use stockpulse_lib::with_db;

const FROM: &str = "2000-01-01";
const TO: &str = "2100-01-01";

fn pl(state: &stockpulse_lib::state::AppState) -> insights::ProfitAndLoss {
    insights::profit_and_loss_impl(state, FROM.into(), TO.into()).expect("profit and loss")
}

fn set_tax(state: &stockpulse_lib::state::AppState, bp: i64) {
    let run = || -> stockpulse_lib::error::AppResult<()> {
        with_db!(state, |conn| {
            conn.execute("UPDATE shop_settings SET tax_enabled = 1, default_tax_bp = ?1", [bp])?;
            Ok(())
        })
    };
    run().expect("tax on");
}

fn give_back(
    state: &stockpulse_lib::state::AppState,
    sale_id: i64,
    item: i64,
    refund: Option<i64>,
) -> stockpulse_lib::error::AppResult<String> {
    sales::create_return_impl(
        state,
        sales::ReturnInput {
            sale_id,
            items: vec![sales::ReturnItemInput {
                sale_item_id: item,
                restock: true,
                condition_on_return: None,
            }],
            refund_paisa: refund,
            ..Default::default()
        },
    )
}

#[test]
fn a_refund_is_what_was_paid_after_discount_and_with_tax() {
    let (state, _dir) = test_state();
    setup_shop(&state);
    set_tax(&state, 1_000);
    let ids = add_units(&state, &[(70_000_00, 100_000_00, "SN-1"), (30_000_00, 50_000_00, "SN-2")]);

    // 1,50,000 less 15,000 off the bill is 1,35,000, plus 10% tax.
    let sale = sell(&state, vec![line(ids[0], 100_000_00), line(ids[1], 50_000_00)], 15_000_00);
    assert_eq!(sale.sale.total_paisa, 148_500_00);
    assert_eq!(sale.items[0].refund_value_paisa, 99_000_00);
    assert_eq!(sale.items[1].refund_value_paisa, 49_500_00);
    assert_eq!(sale.sale.profit_paisa, Some(35_000_00));

    // More than was paid is refused, even though the listed line is higher.
    assert!(give_back(&state, sale.sale.id, sale.items[0].id, Some(100_000_00)).is_err());
    give_back(&state, sale.sale.id, sale.items[0].id, None).expect("return");
    assert!(give_back(&state, sale.sale.id, sale.items[0].id, None).is_err(), "only once");

    let after = sales::get_sale_impl(&state, sale.sale.id).unwrap();
    assert_eq!(after.refunded_paisa, 99_000_00);
    // Only the second laptop is left: 45,000 without tax, less 30,000 cost.
    assert_eq!(after.sale.profit_paisa, Some(15_000_00));

    let report = pl(&state);
    assert_eq!(report.revenue_paisa, 135_000_00);
    assert_eq!(report.refunds_paisa, 90_000_00);
    assert_eq!(report.cogs_paisa, 30_000_00);
    assert_eq!(report.gross_profit_paisa, 15_000_00);
    assert_eq!(report.net_profit_paisa, 15_000_00);
    assert_eq!(report.tax_collected_paisa, 4_500_00);

    assert_eq!(insights::dashboard_impl(&state).unwrap().month_profit_paisa, Some(15_000_00));
}

#[test]
fn returning_everything_leaves_no_profit_and_no_loss() {
    let (state, _dir) = test_state();
    setup_shop(&state);
    set_tax(&state, 1_700);
    let ids = add_units(
        &state,
        &[(70_000_01, 99_999_99, "SN-1"), (30_000_00, 33_333_33, "SN-2"), (1_000_00, 1_777_77, "SN-3")],
    );
    let items = ids.iter().zip([99_999_99, 33_333_33, 1_777_77]).map(|(id, p)| line(*id, p)).collect();
    let sale = sell(&state, items, 7_001_01);
    let paid: i64 = sale.items.iter().map(|i| i.refund_value_paisa).sum();
    assert_eq!(paid, sale.sale.total_paisa, "the shares add up to the bill");

    for item in &sale.items {
        give_back(&state, sale.sale.id, item.id, None).expect("return");
    }
    let after = sales::get_sale_impl(&state, sale.sale.id).unwrap();
    assert_eq!(after.sale.profit_paisa, Some(0));
    assert_eq!(after.sale.status, "returned");
    let report = pl(&state);
    assert_eq!((report.gross_profit_paisa, report.cogs_paisa, report.tax_collected_paisa), (0, 0, 0));
}

#[test]
fn a_smaller_refund_keeps_the_difference_as_income() {
    let (state, _dir) = test_state();
    setup_shop(&state);
    let ids = add_units(&state, &[(70_000_00, 100_000_00, "SN-1")]);
    let sale = sell(&state, vec![line(ids[0], 100_000_00)], 0);
    give_back(&state, sale.sale.id, sale.items[0].id, Some(95_000_00)).expect("restocking fee");
    assert_eq!(pl(&state).net_profit_paisa, 5_000_00);
}

#[test]
fn reports_agree_with_each_other() {
    let (state, _dir) = test_state();
    setup_shop(&state);
    let ids = add_units(&state, &[(70_000_00, 100_000_00, "SN-1"), (30_000_00, 50_000_00, "SN-2")]);
    let sale = sell(&state, vec![line(ids[0], 100_000_00), line(ids[1], 50_000_00)], 15_000_00);

    let profit = || insights::profit_report_impl(&state, FROM.into(), TO.into(), Some("brand".into())).unwrap();
    let period = || insights::sales_report_impl(&state, FROM.into(), TO.into(), Some("month".into())).unwrap();
    assert_eq!(profit()[0].revenue_paisa, 135_000_00, "the bill discount is counted");
    assert_eq!(profit()[0].profit_paisa, pl(&state).gross_profit_paisa);
    assert_eq!(period().rows[0].profit_paisa, Some(35_000_00));

    give_back(&state, sale.sale.id, sale.items[1].id, None).expect("return");
    assert_eq!(profit()[0].profit_paisa, pl(&state).gross_profit_paisa);
    let report = period();
    assert_eq!(report.refunds_paisa, 45_000_00);
    assert_eq!(report.rows[0].profit_paisa, Some(20_000_00));

    // A refund in a month without any sales still shows up.
    let run = || -> stockpulse_lib::error::AppResult<()> {
        with_db!(state, |conn| {
            conn.execute("UPDATE sale_returns SET return_date = '2099-06-15'", [])?;
            Ok(())
        })
    };
    run().unwrap();
    let last = period().rows.pop().unwrap();
    assert_eq!((last.period.as_str(), last.count, last.profit_paisa), ("2099-06", 0, Some(-15_000_00)));
}
