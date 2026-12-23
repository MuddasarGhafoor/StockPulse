//! Staff accounts: temporary passwords, permissions that survive an edit, and
//! no way to climb above the level the owner gave.

mod common;

use common::*;
use std::collections::HashMap;
use stockpulse_lib::commands::{admin, auth, inventory, setup};
use stockpulse_lib::error::AppError;
use stockpulse_lib::state::{perm, AppState};

const TEMP: &str = "given-pass-1";
const OWN: &str = "chosen-pass-2";

fn person(username: &str, role: &str, overrides: Option<&[(&str, bool)]>) -> admin::UserInput {
    admin::UserInput {
        username: username.into(),
        full_name: format!("Test {username}"),
        password: Some(TEMP.into()),
        role: role.into(),
        is_active: true,
        permission_overrides: overrides
            .map(|list| list.iter().map(|(k, v)| (k.to_string(), *v)).collect::<HashMap<_, _>>()),
        ..Default::default()
    }
}

/// An edit that leaves the password alone.
fn edit(username: &str, role: &str, overrides: Option<&[(&str, bool)]>) -> admin::UserInput {
    admin::UserInput {
        password: None,
        ..person(username, role, overrides)
    }
}

fn shop_with_staff() -> (AppState, tempfile::TempDir) {
    let (state, dir) = test_state();
    setup_shop(&state);
    let mut settings = setup::get_settings_impl(&state).expect("settings");
    settings.employees_enabled = true;
    setup::update_settings_impl(&state, settings).expect("staff on");
    (state, dir)
}

fn sign_in(state: &AppState, username: &str, password: &str) {
    auth::login_impl(state, username.into(), password.into()).expect("sign in");
}

fn as_owner(state: &AppState) {
    sign_in(state, "owner", OWNER_PASSWORD);
}

/// First sign-in with the given password, then a password of their own.
fn first_day(state: &AppState, username: &str) {
    sign_in(state, username, TEMP);
    auth::change_password_impl(state, TEMP.into(), OWN.into()).expect("own password");
}

fn permissions(state: &AppState, username: &str) -> Vec<String> {
    admin::list_users_impl(state)
        .expect("users")
        .into_iter()
        .find(|u| u.username == username)
        .expect("exists")
        .permissions
}

#[test]
fn a_given_password_must_be_replaced_before_anything_works() {
    let (state, _dir) = shop_with_staff();
    admin::create_user_impl(&state, person("sana", "salesman", None)).expect("created");

    let session = auth::login_impl(&state, "sana".into(), TEMP.into()).expect("sign in");
    assert!(session.must_change_password);
    let blocked = inventory::list_units_impl(&state, Default::default());
    assert!(matches!(blocked, Err(AppError::PasswordChangeRequired)));

    assert!(auth::change_password_impl(&state, TEMP.into(), TEMP.into()).is_err(), "must differ");
    assert!(auth::change_password_impl(&state, "wrong-one".into(), OWN.into()).is_err());
    let session = auth::change_password_impl(&state, TEMP.into(), OWN.into()).expect("changed");
    assert!(!session.must_change_password);
    assert!(inventory::list_units_impl(&state, Default::default()).is_ok());

    let session = auth::login_impl(&state, "sana".into(), OWN.into()).expect("sign in again");
    assert!(!session.must_change_password);
}

#[test]
fn staff_cannot_sign_in_while_the_module_is_off() {
    let (state, _dir) = shop_with_staff();
    admin::create_user_impl(&state, person("sana", "salesman", None)).expect("created");
    let mut settings = setup::get_settings_impl(&state).unwrap();
    settings.employees_enabled = false;
    setup::update_settings_impl(&state, settings).expect("staff off");
    assert!(auth::login_impl(&state, "sana".into(), TEMP.into()).is_err());
    as_owner(&state);
}

#[test]
fn an_edit_keeps_permissions_and_can_set_a_password() {
    let (state, _dir) = shop_with_staff();
    let id = admin::create_user_impl(
        &state,
        person("sana", "salesman", Some(&[(perm::POS_DISCOUNT, true)])),
    )
    .expect("created");
    first_day(&state, "sana");
    as_owner(&state);

    let mut change = edit("sana", "salesman", None);
    change.phone = Some("0300".into());
    admin::update_user_impl(&state, id, change).expect("edit");
    assert!(permissions(&state, "sana").contains(&perm::POS_DISCOUNT.to_string()));

    admin::update_user_impl(&state, id, edit("sana", "salesman", Some(&[]))).expect("back to the role");
    assert!(!permissions(&state, "sana").contains(&perm::POS_DISCOUNT.to_string()));

    // A new password typed on the edit screen is really used, once.
    admin::update_user_impl(&state, id, person("sana", "salesman", None)).expect("new password");
    assert!(auth::login_impl(&state, "sana".into(), OWN.into()).is_err());
    assert!(auth::login_impl(&state, "sana".into(), TEMP.into()).unwrap().must_change_password);
}

#[test]
fn a_manager_of_staff_cannot_climb() {
    let (state, _dir) = shop_with_staff();
    let boss = admin::create_user_impl(
        &state,
        person("bilal", "manager", Some(&[(perm::EMPLOYEES_MANAGE, true)])),
    )
    .expect("created");
    let strong = admin::create_user_impl(
        &state,
        person("hina", "manager", Some(&[(perm::BACKUP_MANAGE, true)])),
    )
    .expect("created");
    let sales = admin::create_user_impl(&state, person("sana", "salesman", None)).expect("created");
    let owner = admin::list_users_impl(&state).unwrap()[0].id;
    first_day(&state, "bilal");

    // Not the owner, not someone with more access, not himself.
    assert!(admin::reset_user_password_impl(&state, owner, "taken-over-1".into()).is_err());
    assert!(admin::reset_user_password_impl(&state, strong, "taken-over-1".into()).is_err());
    assert!(admin::update_user_impl(&state, owner, edit("owner", "manager", None)).is_err());
    assert!(admin::delete_user_impl(&state, strong).is_err());
    let climb: &[(&str, bool)] = &[(perm::EMPLOYEES_MANAGE, true), (perm::SETTINGS_MANAGE, true)];
    assert!(admin::update_user_impl(&state, boss, edit("bilal", "manager", Some(climb))).is_err());
    assert!(admin::update_user_impl(&state, sales, edit("sana", "salesman", Some(climb))).is_err());
    assert!(admin::create_user_impl(&state, person("puppet", "manager", Some(climb))).is_err());

    // Ordinary work with staff still goes through.
    admin::update_user_impl(&state, boss, edit("bilal", "manager", None)).expect("own phone number");
    admin::update_user_impl(&state, sales, edit("sana", "salesman", Some(&[(perm::POS_DISCOUNT, true)])))
        .expect("may give what he has");
    admin::reset_user_password_impl(&state, sales, "another-one-1".into()).expect("reset");
}

#[test]
fn removing_someone_with_history_disables_the_account() {
    let (state, _dir) = shop_with_staff();
    let new = admin::create_user_impl(&state, person("typo", "salesman", None)).expect("created");
    let used = admin::create_user_impl(&state, person("sana", "salesman", None)).expect("created");
    first_day(&state, "sana");
    as_owner(&state);

    assert!(admin::delete_user_impl(&state, new).expect("never signed in, so really deleted"));
    assert!(!admin::delete_user_impl(&state, used).expect("disabled instead"));
    let left = admin::list_users_impl(&state).unwrap();
    assert_eq!(left.len(), 2);
    assert!(!left.iter().find(|u| u.id == used).unwrap().is_active);
    assert!(auth::login_impl(&state, "sana".into(), OWN.into()).is_err());
}
