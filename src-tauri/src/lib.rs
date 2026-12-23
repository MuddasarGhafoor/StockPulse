pub mod commands;
pub mod db;
pub mod error;
pub mod money;
pub mod security;
pub mod state;

use state::AppState;
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            // Per-user application data directory, e.g.
            // C:\Users\<name>\AppData\Roaming\com.stockpulse.pos
            let data_dir = app
                .path()
                .app_data_dir()
                .expect("could not resolve the application data directory");
            std::fs::create_dir_all(&data_dir).ok();

            app.manage(AppState::new(data_dir));

            // The window starts hidden so the user never sees an unstyled flash
            // while the frontend boots; the UI reveals it once it is ready.
            if let Some(window) = app.get_webview_window("main") {
                window.show().ok();
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            // -- lifecycle / setup -------------------------------------------
            commands::setup::app_status,
            commands::setup::complete_setup,
            commands::setup::get_settings,
            commands::setup::update_settings,
            commands::setup::list_brands,
            commands::setup::create_brand,
            commands::setup::update_brand,
            // -- auth ---------------------------------------------------------
            commands::auth::login,
            commands::auth::logout,
            commands::auth::current_user,
            commands::auth::change_password,
            commands::auth::lock_app,
            commands::auth::unlock_app,
            commands::auth::create_recovery_code,
            commands::auth::recovery_code_date,
            commands::auth::recover_owner,
            // -- inventory ----------------------------------------------------
            commands::inventory::list_units,
            commands::inventory::find_unit_by_code,
            commands::inventory::get_unit,
            commands::inventory::create_units_bulk,
            commands::import::read_stock_file,
            commands::import::known_serials,
            commands::inventory::update_unit,
            commands::inventory::delete_unit,
            commands::inventory::change_unit_price,
            commands::inventory::list_price_changes,
            commands::inventory::list_batches,
            commands::inventory::inventory_filters,
            // -- sales / returns / damages ------------------------------------
            commands::sales::create_sale,
            commands::sales::list_sales,
            commands::sales::get_sale,
            commands::sales::void_sale,
            commands::sales::create_return,
            commands::sales::list_returns,
            commands::sales::record_damage,
            commands::sales::list_damages,
            commands::sales::resolve_damage,
            commands::sales::undo_write_off,
            commands::warranty::find_sold,
            commands::warranty::list_claims,
            commands::warranty::create_claim,
            commands::warranty::update_claim,
            commands::warranty::close_claim,
            // -- money out -----------------------------------------------------
            commands::finance::list_expenses,
            commands::finance::create_expense,
            commands::finance::update_expense,
            commands::finance::delete_expense,
            commands::finance::list_expense_categories,
            commands::finance::create_expense_category,
            commands::finance::list_bills,
            commands::finance::create_bill,
            commands::finance::update_bill,
            commands::finance::pay_bill,
            commands::finance::delete_bill,
            commands::finance::list_maintenance,
            commands::finance::create_maintenance,
            commands::finance::update_maintenance,
            commands::finance::complete_maintenance,
            commands::finance::delete_maintenance,
            commands::cash::cash_day,
            commands::cash::close_cash_day,
            commands::cash::reopen_cash_day,
            commands::cash::list_cash_closings,
            // -- dashboard / reports / notifications ---------------------------
            commands::insights::dashboard,
            commands::insights::sales_report,
            commands::insights::profit_report,
            commands::insights::inventory_report,
            commands::insights::expense_report,
            commands::insights::profit_and_loss,
            commands::insights::list_notifications,
            commands::insights::refresh_notifications,
            commands::insights::mark_notification_read,
            commands::insights::mark_all_notifications_read,
            commands::insights::global_search,
            // -- admin ----------------------------------------------------------
            commands::admin::role_defaults,
            commands::admin::list_users,
            commands::admin::create_user,
            commands::admin::update_user,
            commands::admin::reset_user_password,
            commands::admin::delete_user,
            commands::admin::list_audit_log,
            commands::admin::create_backup,
            commands::admin::restore_backup,
            commands::backup::get_auto_backup,
            commands::backup::set_auto_backup,
            commands::backup::run_auto_backup,
            commands::backup::restore_first_run,
            commands::admin::seed_demo_data,
            commands::admin::wipe_demo_data,
        ])
        .run(tauri::generate_context!())
        .expect("error while running StockPulse");
}
