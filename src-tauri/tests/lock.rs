//! The screen lock and the owner's recovery code.

mod common;

use common::*;
use stockpulse_lib::commands::{auth, backup, inventory};

#[test]
fn a_locked_shop_does_nothing_until_the_password_is_entered() {
    let (state, _dir) = test_state();
    setup_shop(&state);
    auth::lock_app_impl(&state).unwrap();

    let refused = inventory::list_price_changes_impl(&state, None, None, None).unwrap_err();
    assert_eq!(refused.code(), "LOCKED");
    let refused = auth::change_password_impl(&state, OWNER_PASSWORD.into(), "another-pass-9".into());
    assert_eq!(refused.unwrap_err().code(), "LOCKED");
    assert!(backup::run_auto_backup_impl(&state, true).is_err());
    assert!(backup::run_auto_backup_impl(&state, false).is_ok(), "the app's own backup still runs");

    assert!(auth::unlock_app_impl(&state, "wrong-pass".into()).is_err());
    assert_eq!(state.current_session().unwrap_err().code(), "LOCKED");
    assert!(!auth::unlock_app_impl(&state, OWNER_PASSWORD.into()).unwrap().locked);
    state.current_session().expect("working again");

    state.set_session(None).unwrap();
    assert!(auth::lock_app_impl(&state).is_err(), "nobody to lock");
}

#[test]
fn the_recovery_code_works_once_and_only_for_the_owner() {
    let (state, _dir) = test_state();
    setup_shop(&state);
    assert!(auth::recover_owner_impl(&state, "ANY".into(), "brand-new-1".into()).is_err());
    assert!(auth::create_recovery_code_impl(&state, "wrong-pass".into()).is_err());
    let code = auth::create_recovery_code_impl(&state, OWNER_PASSWORD.into()).unwrap();
    assert_eq!(code.len(), 24);

    become_staff(&state, "bilal", "manager", &[]);
    assert!(auth::create_recovery_code_impl(&state, "chosen-pass-2".into()).is_err());
    state.set_session(None).unwrap();

    assert!(auth::recover_owner_impl(&state, "2222-2222-2222-2222-2222".into(), "brand-new-1".into()).is_err());
    assert!(auth::recover_owner_impl(&state, code.clone(), "123".into()).is_err(), "weak password");
    // Typed from paper: small letters, no dashes.
    let typed = code.to_lowercase().replace('-', " ");
    let back = auth::recover_owner_impl(&state, typed, "brand-new-1".into()).expect("back in");
    assert_eq!(back.session.username, "owner");
    assert_ne!(back.new_code, code);

    assert!(auth::login_impl(&state, "owner".into(), OWNER_PASSWORD.into()).is_err());
    auth::login_impl(&state, "owner".into(), "brand-new-1".into()).expect("the new password");
    assert!(auth::recover_owner_impl(&state, code, "brand-new-2".into()).is_err(), "used up");
    auth::recover_owner_impl(&state, back.new_code, "brand-new-3".into()).expect("the new code");
}
