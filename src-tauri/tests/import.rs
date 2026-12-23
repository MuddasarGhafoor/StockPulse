//! Stock lists from other programs come in complete, or not at all.

mod common;

use common::*;
use stockpulse_lib::commands::{import, inventory, setup};

fn read(text: &[u8]) -> Result<import::SheetData, String> {
    let (state, dir) = test_state();
    setup_shop(&state);
    let file = dir.path().join("list.csv");
    std::fs::write(&file, text).unwrap();
    import::read_stock_file_impl(&state, file.to_string_lossy().into()).map_err(|e| e.to_string())
}

#[test]
fn csv_files_are_read_whatever_program_made_them() {
    let sheet = read(
        "\u{feff}Al-Madina Computers;;\n\nBrand;Model;Price\nHP;\"ProBook; 450\";95000\n\nDell;Latitude\n"
            .as_bytes(),
    )
    .unwrap();
    assert_eq!(sheet.headers, ["Brand", "Model", "Price"]);
    assert_eq!(sheet.rows, [["HP", "ProBook; 450", "95000"], ["Dell", "Latitude", ""]]);
    assert_eq!(sheet.lines, [4, 6]);

    // Windows line ends, and a note that runs over two lines.
    let sheet = read(b"Brand,Notes\r\n\r\nHP,\"two\r\nlines\"\r\nDell,x\r\n").unwrap();
    assert_eq!(sheet.lines, [3, 5]);

    // Not UTF-8, as Excel's plain CSV often is.
    assert_eq!(read(b"Brand,Notes\nHP,caf\xe9\n").unwrap().rows[0][0], "HP");
    assert!(read(b"just some text\n").is_err());
    assert!(read(b"Brand,Model\n").unwrap_err().contains("no laptops"));
}

#[test]
fn new_brands_are_created_once_and_known_ones_reused() {
    let (state, _dir) = test_state();
    setup_shop(&state);
    let before = setup::list_brands_impl(&state).unwrap().len();
    let named = |brand: &str, serial: &str| {
        let mut input = unit(0, 50_000_00, 60_000_00, serial);
        input.brand_name = Some(brand.into());
        input
    };
    let add = |units| inventory::create_units_bulk_impl(&state, None, units);

    // One bad row means nothing is added, not even the brand.
    add(vec![named("Chuwi", "SN-1"), named("Chuwi", "sn-1")]).unwrap_err();
    assert_eq!(setup::list_brands_impl(&state).unwrap().len(), before);

    let added = add(vec![named("Chuwi", "SN-1"), named("CHUWI", "SN-2"), named("hp", "SN-3")]).unwrap();
    assert_eq!((added.created, added.ids.len()), (3, 3));
    assert_eq!(setup::list_brands_impl(&state).unwrap().len(), before + 1);
    assert_eq!(unit_by_serial(&state, "SN-3").brand_id, hp_brand(&state));

    let known = import::known_serials_impl(&state, vec!["sn-2".into(), "SN-9".into()]).unwrap();
    assert_eq!(known, ["sn-2"]);
    become_staff(&state, "sana", "salesman", &[]);
    assert!(import::known_serials_impl(&state, vec![]).is_err());
}

#[test]
fn two_thousand_laptops_go_in_at_once() {
    let (state, _dir) = test_state();
    setup_shop(&state);
    let brand = hp_brand(&state);
    let units = (0..2000).map(|i| unit(brand, 1_000_00, 2_000_00, &format!("SN-{i}"))).collect();
    assert_eq!(inventory::create_units_bulk_impl(&state, None, units).unwrap().created, 2000);
}
