//! A scan must find the exact laptop or nothing at all.

mod common;

use common::*;
use stockpulse_lib::commands::inventory::find_unit_by_code_impl;

#[test]
fn a_scan_only_matches_the_exact_code() {
    let (state, _dir) = test_state();
    setup_shop(&state);
    let ids = add_units(
        &state,
        &[(70_000_00, 90_000_00, "ABC-100"), (70_000_00, 90_000_00, "ABC-1000")],
    );
    let find = |code: &str| find_unit_by_code_impl(&state, code.into()).expect("lookup");

    assert_eq!(find("ABC-100").expect("found").id, ids[0]);
    assert_eq!(find(" abc-1000 ").expect("case and spaces do not matter").id, ids[1]);
    let sku = find("ABC-100").unwrap().sku;
    assert_eq!(find(&sku).expect("the SKU works too").id, ids[0]);
    for code in ["ABC", "ABC-10", "ABC-10%", "ProBook", "", "  "] {
        assert!(find(code).is_none(), "{code:?} must not match");
    }

    sell(&state, vec![line(ids[0], 90_000_00)], 0);
    assert_eq!(find("ABC-100").expect("still known").status, "sold");
}
