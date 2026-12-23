//! A customer brings a laptop back.

mod common;

use common::*;
use stockpulse_lib::commands::{admin, cash, sales, warranty};
use stockpulse_lib::state::AppState;

fn claim_for(state: &AppState, sale_item_id: i64) -> Result<String, String> {
    warranty::create_claim_impl(
        state,
        warranty::ClaimInput {
            sale_item_id,
            problem: "Screen flickers".into(),
            customer_phone: Some("03001112222".into()),
            ..Default::default()
        },
    )
    .map_err(|e| e.to_string())
}

fn close(outcome: &str, cost: i64) -> warranty::CloseClaimInput {
    warranty::CloseClaimInput {
        outcome: outcome.into(),
        cost_paisa: cost,
        payment_method: "cash".into(),
        notes: None,
    }
}

#[test]
fn a_claim_goes_from_the_counter_to_the_books() {
    let (state, _dir) = test_state();
    setup_shop(&state);
    let ids = add_units(&state, &[(70_000_00, 90_000_00, "SN-1"), (70_000_00, 90_000_00, "SN-10")]);
    sell(&state, vec![line(ids[0], 90_000_00)], 0);

    assert!(warranty::find_sold_impl(&state, "SN-10".into()).unwrap().is_empty(), "never sold");
    assert!(warranty::find_sold_impl(&state, "  ".into()).unwrap().is_empty());
    let found = warranty::find_sold_impl(&state, " sn-1 ".into()).unwrap();
    assert_eq!(found.len(), 1);
    assert!(found[0].in_warranty && found[0].open_claim_no.is_none());
    let item = found[0].sale_item_id;

    assert_eq!(claim_for(&state, item).unwrap(), "CLM-00001");
    assert!(claim_for(&state, item).unwrap_err().contains("CLM-00001"), "one open claim at a time");

    let open = warranty::list_claims_impl(&state, false, None, None).unwrap().items;
    assert_eq!((open.len(), open[0].status.as_str()), (1, "received"));
    let id = open[0].id;
    warranty::update_claim_impl(&state, id, "repairing".into(), Some("at the workshop".into())).unwrap();
    assert!(warranty::update_claim_impl(&state, id, "closed".into(), None).is_err(), "needs a result");
    assert!(warranty::close_claim_impl(&state, id, close("lost", 0)).is_err());
    warranty::close_claim_impl(&state, id, close("repaired", 4_500_00)).unwrap();
    assert!(warranty::close_claim_impl(&state, id, close("repaired", 4_500_00)).is_err(), "once only");

    let drawer = cash::cash_day_impl(&state, None).unwrap();
    assert_eq!(drawer.moves.expenses_paisa, 4_500_00, "the repair is an expense");
    assert!(warranty::list_claims_impl(&state, false, None, None).unwrap().items.is_empty());
    assert_eq!(claim_for(&state, item).unwrap(), "CLM-00002", "it can break again");
}

#[test]
fn expired_returned_and_voided_sales_are_told_apart() {
    let (state, _dir) = test_state();
    setup_shop(&state);
    let ids = add_units(&state, &[(70_000_00, 90_000_00, "SN-1"), (70_000_00, 90_000_00, "SN-2"), (70_000_00, 90_000_00, "SN-3")]);
    for id in &ids {
        sell(&state, vec![line(*id, 90_000_00)], 0);
    }
    let find = |serial: &str| warranty::find_sold_impl(&state, serial.into()).unwrap();
    let (first, second, third) = (&find("SN-1")[0], &find("SN-2")[0], &find("SN-3")[0]);

    {
        let guard = state.conn.lock().unwrap();
        let conn = guard.as_ref().unwrap();
        conn.execute("UPDATE sale_items SET warranty_until = '2020-01-01' WHERE id = ?1", [first.sale_item_id])
            .unwrap();
    }
    assert!(!find("SN-1")[0].in_warranty);
    claim_for(&state, first.sale_item_id).expect("still possible to take it in");
    assert!(!warranty::list_claims_impl(&state, false, None, None).unwrap().items[0].in_warranty);

    sales::create_return_impl(
        &state,
        sales::ReturnInput {
            sale_id: second.sale_id,
            items: vec![sales::ReturnItemInput {
                sale_item_id: second.sale_item_id,
                restock: true,
                condition_on_return: None,
            }],
            refund_method: "cash".into(),
            ..Default::default()
        },
    )
    .unwrap();
    assert!(find("SN-2")[0].is_returned);
    assert!(claim_for(&state, second.sale_item_id).is_err());

    sales::void_sale_impl(&state, third.sale_id, "mistake".into()).unwrap();
    assert!(find("SN-3").is_empty());
    assert!(claim_for(&state, third.sale_item_id).is_err());

    admin::wipe_demo_data_impl(&state).expect("claims do not block clearing the shop");
}
