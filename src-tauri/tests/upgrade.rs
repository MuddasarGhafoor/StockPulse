//! A shop that has used the first version keeps its data and its numbers.

use rusqlite::Connection;
use stockpulse_lib::db::{migrate, schema};

#[test]
fn a_first_version_database_upgrades_with_its_old_returns_and_damages() {
    let mut conn = Connection::open_in_memory().unwrap();
    conn.execute_batch(schema::MIGRATIONS[0].sql).unwrap();
    conn.execute_batch(
        "PRAGMA user_version = 1;
         INSERT INTO shop_settings (id, shop_name, created_at, updated_at)
             VALUES (1, 'Old Shop', '2026-01-01', '2026-01-01');
         INSERT INTO laptop_units
             (id, sku, brand_id, series, condition, cost_paisa, extra_cost_paisa, price_paisa, status,
              created_at, updated_at) VALUES
             (1, 'SP-1', 1, 'A', 'used_a', 5000000, 0, 6600000, 'in_stock', '2026-01-01', '2026-02-01T10:00:00'),
             (2, 'SP-2', 1, 'B', 'used_a', 4000000, 100000, 6600000, 'written_off', '2026-01-01', '2026-02-02T10:00:00'),
             (3, 'SP-3', 1, 'C', 'used_a', 3000000, 0, 6600000, 'damaged', '2026-01-01', '2026-02-03T10:00:00');
         INSERT INTO sales
             (id, invoice_no, sale_date, subtotal_paisa, tax_paisa, total_paisa, cost_total_paisa,
              payment_method, status, created_at)
             VALUES (1, 'INV-1', '2026-01-10', 6000000, 600000, 6600000, 5000000, 'cash', 'returned', '2026-01-10');
         INSERT INTO sale_items
             (id, sale_id, unit_id, description, unit_price_paisa, line_total_paisa, cost_paisa)
             VALUES (1, 1, 1, 'HP A', 6000000, 6000000, 5000000);
         INSERT INTO sale_returns (id, return_no, sale_id, return_date, refund_paisa, created_at)
             VALUES (1, 'RET-1', 1, '2026-02-01', 6600000, '2026-02-01');
         INSERT INTO return_items (return_id, sale_item_id, unit_id, refund_paisa)
             VALUES (1, 1, 1, 6600000);
         INSERT INTO damages
             (id, unit_id, reported_date, damage_type, severity, description, repair_cost_paisa, action, created_at)
             VALUES (1, 2, '2026-02-02', 'Physical', 'major', 'Dropped', 200000, 'write_off', '2026-02-02');",
    )
    .unwrap();

    migrate(&mut conn).expect("upgrade");
    migrate(&mut conn).expect("and nothing to do the second time");

    let numbers = |sql: &str| -> (i64, i64) {
        conn.query_row(sql, [], |r| Ok((r.get(0)?, r.get(1)?))).unwrap()
    };
    assert_eq!(numbers("SELECT tax_paisa, cost_paisa FROM sale_returns"), (600_000, 5_000_000));
    assert_eq!(
        numbers("SELECT estimated_loss_paisa, resolved FROM damages WHERE id = 1"),
        (4_300_000, 1),
        "cost, extra cost and the repair that did not help"
    );
    assert_eq!(
        numbers("SELECT count(*), min(resolved) FROM damages WHERE unit_id = 3"),
        (1, 0),
        "the damaged laptop now has a report to work on"
    );
    assert_eq!(
        numbers("SELECT claim_next_number, auto_lock_minutes FROM shop_settings"),
        (1, 0)
    );
    let version: i32 = conn.query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap();
    assert_eq!(version, schema::LATEST_VERSION);
}
