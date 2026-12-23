//! Backups must come back exactly as they went out, and a bad one must never
//! cost the shop the data it already has.

mod common;

use common::*;
use stockpulse_lib::commands::{admin, auth, inventory};
use stockpulse_lib::with_db;

const PASSWORD: &str = "backup-pass-1";

fn user_version(state: &stockpulse_lib::state::AppState) -> i32 {
    let run = || -> stockpulse_lib::error::AppResult<i32> {
        with_db!(state, |conn| {
            Ok(conn.query_row("PRAGMA user_version", [], |r| r.get(0))?)
        })
    };
    run().expect("version")
}

/// Open a backup directly, the way another program would.
fn open_raw(path: &std::path::Path, password: &str) -> rusqlite::Connection {
    let conn = rusqlite::Connection::open(path).expect("open backup");
    conn.pragma_update(None, "key", password).expect("key");
    conn
}

#[test]
fn a_backup_restores_with_its_data_and_the_app_keeps_working() {
    let (state, _dir) = test_state();
    setup_shop(&state);
    add_units(&state, &[(78_000_00, 95_000_00, "SN-B-1"), (80_000_00, 98_000_00, "SN-B-2")]);

    let out = tempfile::tempdir().unwrap();
    let file = out.path().join("shop's backup.spbak");
    admin::create_backup_impl(&state, file.display().to_string(), PASSWORD.into()).expect("backup");
    let version = user_version(&state);
    assert!(version > 0);

    // More stock arrives after the backup, then the shop goes back to it.
    add_units(&state, &[(70_000_00, 90_000_00, "SN-B-3")]);
    assert_eq!(in_stock_count(&state), 3);
    admin::restore_backup_impl(&state, file.display().to_string(), PASSWORD.into()).expect("restore");

    assert!(state.current_session().is_err(), "everyone is signed out");
    auth::login_impl(&state, "owner".into(), OWNER_PASSWORD.into()).expect("the same login works");
    assert_eq!(in_stock_count(&state), 2, "stock is as it was at the backup");
    assert_eq!(user_version(&state), version, "the schema version survives");
    add_units(&state, &[(70_000_00, 90_000_00, "SN-B-4")]);
    assert_eq!(in_stock_count(&state), 3, "the restored shop can be used");

    // The replaced data is still on disk.
    let kept = std::fs::read_dir(&state.data_dir)
        .unwrap()
        .filter_map(|e| e.ok())
        .filter(|e| e.file_name().to_string_lossy().starts_with("stockpulse-before-restore-"))
        .count();
    assert_eq!(kept, 1);
}

#[test]
fn backups_from_the_first_version_still_restore() {
    let (state, _dir) = test_state();
    setup_shop(&state);
    add_units(&state, &[(78_000_00, 95_000_00, "SN-OLD-1")]);

    // Build a schema 1 backup that carries version 0, as the old app wrote them.
    let out = tempfile::tempdir().unwrap();
    let file = out.path().join("old.spbak");
    let old = open_raw(&file, PASSWORD);
    old.execute_batch(stockpulse_lib::db::schema::MIGRATIONS[0].sql).unwrap();
    old.execute_batch(
        "INSERT INTO shop_settings (id, shop_name, created_at, updated_at)
         VALUES (1, 'Old Shop', '2026-01-01', '2026-01-01');
         INSERT INTO users (username, full_name, password_hash, role, created_at, updated_at)
         VALUES ('owner', 'Old Owner', 'x', 'owner', '2026-01-01', '2026-01-01');",
    )
    .unwrap();
    drop(old);

    admin::restore_backup_impl(&state, file.display().to_string(), PASSWORD.into()).expect("restore");
    assert_eq!(user_version(&state), stockpulse_lib::db::schema::LATEST_VERSION);
}

#[test]
fn a_bad_backup_leaves_the_shop_untouched() {
    let (state, _dir) = test_state();
    setup_shop(&state);
    add_units(&state, &[(78_000_00, 95_000_00, "SN-SAFE")]);
    let out = tempfile::tempdir().unwrap();

    let good = out.path().join("good.spbak");
    admin::create_backup_impl(&state, good.display().to_string(), PASSWORD.into()).expect("backup");

    // Not a database, a database that is not a shop, and a newer version.
    let text = out.path().join("notes.spbak");
    std::fs::write(&text, "hello").unwrap();
    let other = out.path().join("other.spbak");
    open_raw(&other, PASSWORD).execute_batch("CREATE TABLE t (x)").unwrap();
    let newer = out.path().join("newer.spbak");
    std::fs::copy(&good, &newer).unwrap();
    open_raw(&newer, PASSWORD).execute_batch("PRAGMA user_version = 999").unwrap();

    let restore = |path: &std::path::Path, password: &str| {
        admin::restore_backup_impl(&state, path.display().to_string(), password.into())
    };
    assert!(restore(&good, "wrong-password").is_err());
    assert!(restore(&text, PASSWORD).is_err());
    assert!(restore(&other, PASSWORD).is_err());
    assert!(restore(&newer, PASSWORD).is_err());
    assert!(restore(&out.path().join("missing.spbak"), PASSWORD).is_err());

    assert!(state.current_session().is_ok(), "still signed in");
    assert_eq!(in_stock_count(&state), 1, "stock is untouched");
}

#[test]
fn a_failed_backup_keeps_the_previous_file() {
    let (state, _dir) = test_state();
    setup_shop(&state);
    let out = tempfile::tempdir().unwrap();
    let file = out.path().join("daily.spbak");
    admin::create_backup_impl(&state, file.display().to_string(), PASSWORD.into()).expect("first");
    let before = std::fs::read(&file).unwrap();

    // A folder sitting where the working file goes makes the next one fail.
    std::fs::create_dir(out.path().join("daily.spbak.partial")).unwrap();
    assert!(admin::create_backup_impl(&state, file.display().to_string(), PASSWORD.into()).is_err());
    assert_eq!(std::fs::read(&file).unwrap(), before, "the old backup is intact");

    // And the live database can never be the destination.
    let live = stockpulse_lib::db::db_path(&state.data_dir);
    assert!(admin::create_backup_impl(&state, live.display().to_string(), PASSWORD.into()).is_err());
    assert!(inventory::list_units_impl(&state, Default::default()).is_ok());
}
