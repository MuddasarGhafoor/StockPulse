//! Automatic backups, and moving a shop to another computer.

mod common;

use common::*;
use stockpulse_lib::commands::{auth, backup};
use stockpulse_lib::state::AppState;

const PASSWORD: &str = "usb-drive-pass";

fn turn_on(state: &AppState, folder: &std::path::Path, keep: i64) {
    backup::set_auto_backup_impl(
        state,
        backup::AutoBackupInput {
            enabled: true,
            folder: Some(folder.to_string_lossy().into()),
            password: Some(PASSWORD.into()),
            keep,
        },
    )
    .expect("automatic backup on");
}

fn files(folder: &std::path::Path) -> Vec<String> {
    let mut names: Vec<String> = std::fs::read_dir(folder)
        .unwrap()
        .map(|e| e.unwrap().file_name().into_string().unwrap())
        .collect();
    names.sort();
    names
}

#[test]
fn it_runs_when_due_and_only_removes_its_own_old_files() {
    let (state, _dir) = test_state();
    setup_shop(&state);
    let folder = tempfile::tempdir().unwrap();
    for name in [
        "StockPulse-auto-2020-01-01.spbak",
        "StockPulse-auto-2020-01-02.spbak",
        "family-photos.zip",
        "stockpulse-backup-2020-01-01.spbak",
    ] {
        std::fs::write(folder.path().join(name), "old").unwrap();
    }
    assert!(backup::run_auto_backup_impl(&state, false).unwrap().is_none(), "off by default");

    turn_on(&state, folder.path(), 2);
    let file = backup::run_auto_backup_impl(&state, false).unwrap().expect("first one is due");
    assert!(backup::run_auto_backup_impl(&state, false).unwrap().is_none(), "not twice in a row");
    assert_eq!(backup::run_auto_backup_impl(&state, true).unwrap().as_deref(), Some(file.as_str()));

    let left = files(folder.path());
    assert_eq!(left.len(), 4, "{left:?}");
    assert!(!left.contains(&"StockPulse-auto-2020-01-01.spbak".to_string()));
    assert!(left.contains(&"family-photos.zip".to_string()));
    assert!(left.contains(&"stockpulse-backup-2020-01-01.spbak".to_string()));
}

#[test]
fn a_missing_folder_is_reported_and_tried_again() {
    let (state, _dir) = test_state();
    setup_shop(&state);
    let parent = tempfile::tempdir().unwrap();
    let folder = parent.path().join("usb");
    std::fs::create_dir(&folder).unwrap();
    turn_on(&state, &folder, 5);
    std::fs::remove_dir(&folder).unwrap();

    assert!(backup::run_auto_backup_impl(&state, false).is_err());
    assert!(backup::get_auto_backup_impl(&state).unwrap().last_error.is_some());
    std::fs::create_dir(&folder).unwrap();
    assert!(backup::run_auto_backup_impl(&state, false).unwrap().is_some(), "still due");
    assert!(backup::get_auto_backup_impl(&state).unwrap().last_error.is_none());
}

#[test]
fn a_new_computer_can_take_over_the_shop_from_a_backup() {
    let (old, _dir) = test_state();
    setup_shop(&old);
    add_units(&old, &[(70_000_00, 90_000_00, "SN-1")]);
    let folder = tempfile::tempdir().unwrap();
    turn_on(&old, folder.path(), 5);
    let file = backup::run_auto_backup_impl(&old, true).unwrap().unwrap();

    let (new, _dir2) = test_state();
    assert!(backup::restore_first_run_impl(&new, file.clone(), "wrong-pass".into()).is_err());
    backup::restore_first_run_impl(&new, file.clone(), PASSWORD.into()).expect("restored");
    auth::login_impl(&new, "owner".into(), OWNER_PASSWORD.into()).expect("same account");
    assert_eq!(in_stock_count(&new), 1);

    // Once there is a shop, nobody replaces it without signing in.
    auth::login_impl(&old, "owner".into(), OWNER_PASSWORD.into()).unwrap();
    old.set_session(None).unwrap();
    assert!(backup::restore_first_run_impl(&old, file, PASSWORD.into()).is_err());
}

#[test]
fn a_database_that_no_longer_opens_can_be_replaced_from_a_backup() {
    let (state, dir) = test_state();
    setup_shop(&state);
    let folder = tempfile::tempdir().unwrap();
    turn_on(&state, folder.path(), 5);
    let file = backup::run_auto_backup_impl(&state, true).unwrap().unwrap();
    *state.conn.lock().unwrap() = None;
    state.set_session(None).unwrap();
    for side in ["-wal", "-shm"] {
        let _ = std::fs::remove_file(dir.path().join(format!("stockpulse.db{side}")));
    }
    std::fs::write(dir.path().join("stockpulse.db"), vec![7u8; 8192]).unwrap();

    backup::restore_first_run_impl(&state, file, PASSWORD.into()).expect("restored");
    auth::login_impl(&state, "owner".into(), OWNER_PASSWORD.into()).expect("sign in");
    assert!(files(dir.path()).iter().any(|n| n.starts_with("stockpulse-before-restore-")));
}
