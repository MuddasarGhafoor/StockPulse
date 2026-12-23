//! Money going out: expenses, recurring shop bills and premises maintenance.

use rusqlite::{params, params_from_iter, OptionalExtension, ToSql};
use serde::{Deserialize, Serialize};
use tauri::State;

use super::{audit, clean, paging, setup::ensure_db_open, Page};
use crate::db::{now_iso, today_iso};
use crate::error::{map_unique, AppError, AppResult};
use crate::money::Paisa;
use crate::state::{perm, AppState};
use crate::with_db;

const PAYMENT_METHODS: &[&str] = &["cash", "bank", "jazzcash", "easypaisa"];

pub(super) fn check_method(method: &str) -> AppResult<()> {
    if PAYMENT_METHODS.contains(&method) {
        Ok(())
    } else {
        Err(AppError::validation("Choose a valid payment method."))
    }
}

// ---------------------------------------------------------------------------
// Expense categories
// ---------------------------------------------------------------------------

#[derive(Debug, Serialize)]
pub struct ExpenseCategory {
    pub id: i64,
    pub name: String,
    pub is_system: bool,
    pub usage_count: i64,
}

#[tauri::command]
pub fn list_expense_categories(state: State<'_, AppState>) -> AppResult<Vec<ExpenseCategory>> {
    ensure_db_open(&state)?;
    state.current_session()?;
    with_db!(state, |conn| {
        let mut stmt = conn.prepare(
            "SELECT c.id, c.name, c.is_system,
                    (SELECT count(*) FROM expenses e WHERE e.category_id = c.id)
             FROM expense_categories c ORDER BY c.name COLLATE NOCASE",
        )?;
        let rows = stmt
            .query_map([], |r| {
                Ok(ExpenseCategory {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    is_system: r.get::<_, i64>(2)? != 0,
                    usage_count: r.get(3)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    })
}

#[tauri::command]
pub fn create_expense_category(state: State<'_, AppState>, name: String) -> AppResult<i64> {
    let session = state.current_session()?;
    session.require(perm::EXPENSES_MANAGE)?;
    let name = name.trim().to_string();
    if name.is_empty() {
        return Err(AppError::validation("Category name is required."));
    }
    with_db!(state, |conn| {
        conn.execute(
            "INSERT INTO expense_categories (name) VALUES (?1)",
            params![name],
        )
        .map_err(|e| map_unique(e, &format!("The category \"{name}\" already exists.")))?;
        Ok(conn.last_insert_rowid())
    })
}

// ---------------------------------------------------------------------------
// Expenses
// ---------------------------------------------------------------------------

#[derive(Debug, Serialize)]
pub struct ExpenseRow {
    pub id: i64,
    pub category_id: Option<i64>,
    pub category: Option<String>,
    pub expense_date: String,
    pub amount_paisa: Paisa,
    pub payee: Option<String>,
    pub description: Option<String>,
    pub payment_method: String,
    pub reference: Option<String>,
    pub bill_id: Option<i64>,
    pub created_by: Option<String>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
pub struct ExpenseInput {
    pub category_id: Option<i64>,
    pub expense_date: Option<String>,
    pub amount_paisa: Paisa,
    pub payee: Option<String>,
    pub description: Option<String>,
    pub payment_method: String,
    pub reference: Option<String>,
}

#[tauri::command]
pub fn list_expenses(
    state: State<'_, AppState>,
    from_date: Option<String>,
    to_date: Option<String>,
    category_id: Option<i64>,
    page: Option<i64>,
    page_size: Option<i64>,
) -> AppResult<Page<ExpenseRow>> {
    ensure_db_open(&state)?;
    state.current_session()?.require(perm::EXPENSES_MANAGE)?;
    let (page_no, size, offset) = paging(page, page_size);

    let mut where_parts: Vec<String> = vec!["1 = 1".into()];
    let mut args: Vec<Box<dyn ToSql>> = Vec::new();
    if let Some(from) = clean(from_date) {
        where_parts.push("e.expense_date >= ?".into());
        args.push(Box::new(from));
    }
    if let Some(to) = clean(to_date) {
        where_parts.push("e.expense_date <= ?".into());
        args.push(Box::new(to));
    }
    if let Some(cat) = category_id {
        where_parts.push("e.category_id = ?".into());
        args.push(Box::new(cat));
    }
    let where_sql = where_parts.join(" AND ");

    with_db!(state, |conn| {
        let total: i64 = conn.query_row(
            &format!("SELECT count(*) FROM expenses e WHERE {where_sql}"),
            params_from_iter(args.iter().map(|a| a.as_ref())),
            |r| r.get(0),
        )?;
        let mut stmt = conn.prepare(&format!(
            "SELECT e.id, e.category_id, c.name, e.expense_date, e.amount_paisa, e.payee,
                    e.description, e.payment_method, e.reference, e.bill_id, u.full_name
             FROM expenses e
             LEFT JOIN expense_categories c ON c.id = e.category_id
             LEFT JOIN users u ON u.id = e.created_by
             WHERE {where_sql}
             ORDER BY e.expense_date DESC, e.id DESC
             LIMIT {size} OFFSET {offset}"
        ))?;
        let items = stmt
            .query_map(params_from_iter(args.iter().map(|a| a.as_ref())), |r| {
                Ok(ExpenseRow {
                    id: r.get(0)?,
                    category_id: r.get(1)?,
                    category: r.get(2)?,
                    expense_date: r.get(3)?,
                    amount_paisa: r.get(4)?,
                    payee: r.get(5)?,
                    description: r.get(6)?,
                    payment_method: r.get(7)?,
                    reference: r.get(8)?,
                    bill_id: r.get(9)?,
                    created_by: r.get(10)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(Page::new(items, total, page_no, size))
    })
}

#[tauri::command]
pub fn create_expense(state: State<'_, AppState>, input: ExpenseInput) -> AppResult<i64> {
    let session = state.current_session()?;
    session.require(perm::EXPENSES_MANAGE)?;
    if input.amount_paisa <= 0 {
        return Err(AppError::validation("Enter an amount greater than zero."));
    }
    let method = if input.payment_method.is_empty() {
        "cash".to_string()
    } else {
        input.payment_method.clone()
    };
    check_method(&method)?;

    with_db!(state, |conn| {
        conn.execute(
            "INSERT INTO expenses
                (category_id, expense_date, amount_paisa, payee, description,
                 payment_method, reference, created_by, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            params![
                input.category_id,
                input.expense_date.clone().unwrap_or_else(today_iso),
                input.amount_paisa,
                clean(input.payee.clone()),
                clean(input.description.clone()),
                method,
                clean(input.reference.clone()),
                session.user_id,
                now_iso(),
            ],
        )?;
        let id = conn.last_insert_rowid();
        audit(conn, Some(&session), "expense.create", "expense", Some(id), None);
        Ok(id)
    })
}

#[tauri::command]
pub fn update_expense(
    state: State<'_, AppState>,
    id: i64,
    input: ExpenseInput,
) -> AppResult<()> {
    let session = state.current_session()?;
    session.require(perm::EXPENSES_MANAGE)?;
    if input.amount_paisa <= 0 {
        return Err(AppError::validation("Enter an amount greater than zero."));
    }
    let method = if input.payment_method.is_empty() {
        "cash".to_string()
    } else {
        input.payment_method.clone()
    };
    check_method(&method)?;

    with_db!(state, |conn| {
        // Expenses created by paying a bill are owned by that bill.
        let bill_id: Option<Option<i64>> = conn
            .query_row(
                "SELECT bill_id FROM expenses WHERE id = ?1",
                params![id],
                |r| r.get(0),
            )
            .optional()?;
        let bill_id = crate::db::require_found(bill_id, "Expense")?;
        if bill_id.is_some() {
            return Err(AppError::conflict(
                "This expense came from a bill payment. Edit the bill instead.",
            ));
        }

        conn.execute(
            "UPDATE expenses SET category_id = ?1, expense_date = ?2, amount_paisa = ?3,
                payee = ?4, description = ?5, payment_method = ?6, reference = ?7
             WHERE id = ?8",
            params![
                input.category_id,
                input.expense_date.clone().unwrap_or_else(today_iso),
                input.amount_paisa,
                clean(input.payee.clone()),
                clean(input.description.clone()),
                method,
                clean(input.reference.clone()),
                id,
            ],
        )?;
        audit(conn, Some(&session), "expense.update", "expense", Some(id), None);
        Ok(())
    })
}

#[tauri::command]
pub fn delete_expense(state: State<'_, AppState>, id: i64) -> AppResult<()> {
    let session = state.current_session()?;
    session.require(perm::EXPENSES_MANAGE)?;
    with_db!(state, |conn| {
        let removed = conn.execute(
            "DELETE FROM expenses WHERE id = ?1 AND bill_id IS NULL",
            params![id],
        )?;
        if removed == 0 {
            return Err(AppError::conflict(
                "This expense was not found, or it belongs to a bill payment.",
            ));
        }
        audit(conn, Some(&session), "expense.delete", "expense", Some(id), None);
        Ok(())
    })
}

// ---------------------------------------------------------------------------
// Bills
// ---------------------------------------------------------------------------

#[derive(Debug, Serialize)]
pub struct BillRow {
    pub id: i64,
    pub title: String,
    pub bill_type: String,
    pub provider: Option<String>,
    pub period: Option<String>,
    pub due_date: String,
    pub amount_paisa: Paisa,
    pub paid_paisa: Paisa,
    pub status: String,
    pub paid_date: Option<String>,
    pub is_recurring: bool,
    pub recur_day: Option<i64>,
    pub notes: Option<String>,
    /// Negative once the due date has passed.
    pub days_until_due: i64,
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
pub struct BillInput {
    pub title: String,
    pub bill_type: String,
    pub provider: Option<String>,
    pub period: Option<String>,
    pub due_date: String,
    pub amount_paisa: Paisa,
    pub is_recurring: bool,
    pub recur_day: Option<i64>,
    pub notes: Option<String>,
}

fn validate_bill(input: &BillInput) -> AppResult<()> {
    if input.title.trim().is_empty() {
        return Err(AppError::validation("Give the bill a title."));
    }
    if input.due_date.trim().is_empty() {
        return Err(AppError::validation("Choose a due date."));
    }
    if input.amount_paisa <= 0 {
        return Err(AppError::validation("Enter an amount greater than zero."));
    }
    if let Some(day) = input.recur_day {
        if !(1..=31).contains(&day) {
            return Err(AppError::validation(
                "The repeat day must be between 1 and 31.",
            ));
        }
    }
    Ok(())
}

#[tauri::command]
pub fn list_bills(
    state: State<'_, AppState>,
    statuses: Option<Vec<String>>,
    page: Option<i64>,
    page_size: Option<i64>,
) -> AppResult<Page<BillRow>> {
    list_bills_impl(&state, statuses, page, page_size)
}

pub fn list_bills_impl(
    state: &AppState,
    statuses: Option<Vec<String>>,
    page: Option<i64>,
    page_size: Option<i64>,
) -> AppResult<Page<BillRow>> {
    ensure_db_open(state)?;
    state.current_session()?.require(perm::BILLS_MANAGE)?;
    let (page_no, size, offset) = paging(page, page_size);

    let mut where_parts: Vec<String> = vec!["1 = 1".into()];
    let mut args: Vec<Box<dyn ToSql>> = Vec::new();
    if let Some(list) = statuses.filter(|s| !s.is_empty()) {
        let holes = vec!["?"; list.len()].join(",");
        where_parts.push(format!("b.status IN ({holes})"));
        for s in list {
            args.push(Box::new(s));
        }
    }
    let where_sql = where_parts.join(" AND ");

    with_db!(state, |conn| {
        let total: i64 = conn.query_row(
            &format!("SELECT count(*) FROM bills b WHERE {where_sql}"),
            params_from_iter(args.iter().map(|a| a.as_ref())),
            |r| r.get(0),
        )?;
        let mut stmt = conn.prepare(&format!(
            "SELECT b.id, b.title, b.bill_type, b.provider, b.period, b.due_date,
                    b.amount_paisa, b.paid_paisa, b.status, b.paid_date,
                    b.is_recurring, b.recur_day, b.notes,
                    CAST(julianday(b.due_date) - julianday(date('now', 'localtime')) AS INTEGER)
             FROM bills b
             WHERE {where_sql}
             ORDER BY (b.status = 'paid'), b.due_date
             LIMIT {size} OFFSET {offset}"
        ))?;
        let items = stmt
            .query_map(params_from_iter(args.iter().map(|a| a.as_ref())), |r| {
                Ok(BillRow {
                    id: r.get(0)?,
                    title: r.get(1)?,
                    bill_type: r.get(2)?,
                    provider: r.get(3)?,
                    period: r.get(4)?,
                    due_date: r.get(5)?,
                    amount_paisa: r.get(6)?,
                    paid_paisa: r.get(7)?,
                    status: r.get(8)?,
                    paid_date: r.get(9)?,
                    is_recurring: r.get::<_, i64>(10)? != 0,
                    recur_day: r.get(11)?,
                    notes: r.get(12)?,
                    days_until_due: r.get::<_, Option<i64>>(13)?.unwrap_or(0),
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(Page::new(items, total, page_no, size))
    })
}

#[tauri::command]
pub fn create_bill(state: State<'_, AppState>, input: BillInput) -> AppResult<i64> {
    create_bill_impl(&state, input)
}

pub fn create_bill_impl(state: &AppState, input: BillInput) -> AppResult<i64> {
    let session = state.current_session()?;
    session.require(perm::BILLS_MANAGE)?;
    validate_bill(&input)?;

    with_db!(state, |conn| {
        let now = now_iso();
        conn.execute(
            "INSERT INTO bills
                (title, bill_type, provider, period, due_date, amount_paisa,
                 is_recurring, recur_day, notes, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?10)",
            params![
                input.title.trim(),
                input.bill_type.trim(),
                clean(input.provider.clone()),
                clean(input.period.clone()),
                input.due_date.trim(),
                input.amount_paisa,
                input.is_recurring as i64,
                input.recur_day,
                clean(input.notes.clone()),
                now,
            ],
        )?;
        let id = conn.last_insert_rowid();
        audit(conn, Some(&session), "bill.create", "bill", Some(id), None);
        Ok(id)
    })
}

#[tauri::command]
pub fn update_bill(state: State<'_, AppState>, id: i64, input: BillInput) -> AppResult<()> {
    let session = state.current_session()?;
    session.require(perm::BILLS_MANAGE)?;
    validate_bill(&input)?;

    with_db!(state, |conn| {
        let paid: Option<Paisa> = conn
            .query_row(
                "SELECT paid_paisa FROM bills WHERE id = ?1",
                params![id],
                |r| r.get(0),
            )
            .optional()?;
        let paid = crate::db::require_found(paid, "Bill")?;
        if input.amount_paisa < paid {
            return Err(AppError::validation(
                "The bill amount cannot be less than what has already been paid against it.",
            ));
        }

        conn.execute(
            "UPDATE bills SET title = ?1, bill_type = ?2, provider = ?3, period = ?4,
                due_date = ?5, amount_paisa = ?6, is_recurring = ?7, recur_day = ?8,
                notes = ?9, updated_at = ?10,
                status = CASE WHEN ?6 <= paid_paisa THEN 'paid'
                              WHEN paid_paisa > 0 THEN 'partial' ELSE 'unpaid' END
             WHERE id = ?11",
            params![
                input.title.trim(),
                input.bill_type.trim(),
                clean(input.provider.clone()),
                clean(input.period.clone()),
                input.due_date.trim(),
                input.amount_paisa,
                input.is_recurring as i64,
                input.recur_day,
                clean(input.notes.clone()),
                now_iso(),
                id,
            ],
        )?;
        audit(conn, Some(&session), "bill.update", "bill", Some(id), None);
        Ok(())
    })
}

/// Pay a bill. The payment is mirrored into expenses so reports and the
/// profit & loss statement count it exactly once.
/// The same day next month, and the day of the month the bill really belongs
/// to. A bill due on the 31st falls on the last day of shorter months, and goes
/// back to the 31st afterwards instead of sticking to the 28th.
fn next_month(due: &str, recur_day: Option<i64>) -> Option<(String, i64)> {
    use chrono::{Datelike, NaiveDate};
    let days_in = |year: i32, month: u32| {
        let (y, m) = if month == 12 { (year + 1, 1) } else { (year, month + 1) };
        Some(NaiveDate::from_ymd_opt(y, m, 1)?.pred_opt()?.day())
    };
    let date = NaiveDate::parse_from_str(due.get(..10)?, "%Y-%m-%d").ok()?;
    let shortened = date.day() == days_in(date.year(), date.month())?;
    let day = match recur_day {
        Some(day) if shortened && (1..=31).contains(&day) => date.day().max(day as u32),
        _ => date.day(),
    };
    let (year, month) = if date.month() == 12 {
        (date.year() + 1, 1)
    } else {
        (date.year(), date.month() + 1)
    };
    let next = NaiveDate::from_ymd_opt(year, month, day.min(days_in(year, month)?))?;
    Some((next.format("%Y-%m-%d").to_string(), day as i64))
}

#[tauri::command]
pub fn pay_bill(
    state: State<'_, AppState>,
    id: i64,
    amount_paisa: Paisa,
    payment_method: String,
    reference: Option<String>,
    paid_date: Option<String>,
) -> AppResult<()> {
    pay_bill_impl(&state, id, amount_paisa, payment_method, reference, paid_date)
}

pub fn pay_bill_impl(
    state: &AppState,
    id: i64,
    amount_paisa: Paisa,
    payment_method: String,
    reference: Option<String>,
    paid_date: Option<String>,
) -> AppResult<()> {
    let session = state.current_session()?;
    session.require(perm::BILLS_MANAGE)?;
    if amount_paisa <= 0 {
        return Err(AppError::validation("Enter an amount greater than zero."));
    }
    check_method(&payment_method)?;

    let when = paid_date.unwrap_or_else(today_iso);

    with_db!(state, |conn| {
        let row: Option<(String, String, Paisa, Paisa)> = conn
            .query_row(
                "SELECT title, bill_type, amount_paisa, paid_paisa FROM bills WHERE id = ?1",
                params![id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .optional()?;
        let (title, bill_type, amount, already_paid) = crate::db::require_found(row, "Bill")?;

        let outstanding = amount - already_paid;
        if outstanding <= 0 {
            return Err(AppError::conflict("This bill is already fully paid."));
        }
        if amount_paisa > outstanding {
            return Err(AppError::validation(format!(
                "That is more than the {} still outstanding on this bill.",
                crate::money::paisa_to_string(outstanding)
            )));
        }

        let new_paid = already_paid + amount_paisa;
        let status = if new_paid >= amount { "paid" } else { "partial" };

        let tx = conn.transaction()?;
        tx.execute(
            "UPDATE bills SET paid_paisa = ?1, status = ?2, paid_date = ?3,
                payment_method = ?4, reference = ?5, updated_at = ?6
             WHERE id = ?7",
            params![
                new_paid,
                status,
                when,
                payment_method,
                clean(reference.clone()),
                now_iso(),
                id
            ],
        )?;

        // Match the bill type to an expense category where one exists.
        let category_id: Option<i64> = tx
            .query_row(
                "SELECT id FROM expense_categories WHERE name = ?1 COLLATE NOCASE",
                params![bill_type],
                |r| r.get(0),
            )
            .optional()?;

        tx.execute(
            "INSERT INTO expenses
                (category_id, expense_date, amount_paisa, payee, description,
                 payment_method, reference, bill_id, created_by, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
            params![
                category_id,
                when,
                amount_paisa,
                title,
                format!("Bill payment: {title}"),
                payment_method,
                clean(reference.clone()),
                id,
                session.user_id,
                now_iso(),
            ],
        )?;

        // Roll a recurring bill forward to next month so it is never forgotten.
        if status == "paid" {
            let (is_recurring, recur_day, due): (i64, Option<i64>, String) = tx.query_row(
                "SELECT is_recurring, recur_day, due_date FROM bills WHERE id = ?1",
                params![id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )?;
            if is_recurring != 0 {
                // Counted from the due date, not from the day it was paid, so
                // paying early or late never moves the bill.
                let (next_due, recur_day) = next_month(&due, recur_day).ok_or_else(|| {
                    AppError::validation("This bill has an invalid due date. Edit it first.")
                })?;
                tx.execute(
                    "INSERT INTO bills
                        (title, bill_type, provider, period, due_date, amount_paisa,
                         is_recurring, recur_day, notes, created_at, updated_at)
                     SELECT title, bill_type, provider,
                            strftime('%Y-%m', ?1), ?1, amount_paisa,
                            1, ?4, notes, ?2, ?2
                     FROM bills WHERE id = ?3",
                    params![next_due, now_iso(), id, recur_day],
                )?;
            }
        }

        tx.commit()?;
        audit(
            conn,
            Some(&session),
            "bill.pay",
            "bill",
            Some(id),
            Some(crate::money::paisa_to_string(amount_paisa)),
        );
        Ok(())
    })
}

#[tauri::command]
pub fn delete_bill(state: State<'_, AppState>, id: i64) -> AppResult<()> {
    let session = state.current_session()?;
    session.require(perm::BILLS_MANAGE)?;
    with_db!(state, |conn| {
        let paid: Option<Paisa> = conn
            .query_row(
                "SELECT paid_paisa FROM bills WHERE id = ?1",
                params![id],
                |r| r.get(0),
            )
            .optional()?;
        let paid = crate::db::require_found(paid, "Bill")?;
        if paid > 0 {
            return Err(AppError::conflict(
                "This bill has payments recorded against it and cannot be deleted.",
            ));
        }
        conn.execute("DELETE FROM bills WHERE id = ?1", params![id])?;
        audit(conn, Some(&session), "bill.delete", "bill", Some(id), None);
        Ok(())
    })
}

// ---------------------------------------------------------------------------
// Shop maintenance
// ---------------------------------------------------------------------------

#[derive(Debug, Serialize)]
pub struct MaintenanceRow {
    pub id: i64,
    pub title: String,
    pub description: Option<String>,
    pub due_date: Option<String>,
    pub priority: String,
    pub status: String,
    pub cost_paisa: Paisa,
    pub completed_at: Option<String>,
    pub assigned_to: Option<String>,
    pub is_recurring: bool,
    pub recur_days: Option<i64>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
pub struct MaintenanceInput {
    pub title: String,
    pub description: Option<String>,
    pub due_date: Option<String>,
    pub priority: String,
    pub cost_paisa: Paisa,
    pub assigned_to: Option<i64>,
    pub is_recurring: bool,
    pub recur_days: Option<i64>,
}

#[tauri::command]
pub fn list_maintenance(
    state: State<'_, AppState>,
    include_done: Option<bool>,
) -> AppResult<Vec<MaintenanceRow>> {
    ensure_db_open(&state)?;
    state.current_session()?;
    let where_sql = if include_done.unwrap_or(false) {
        "1 = 1"
    } else {
        "m.status = 'pending'"
    };

    with_db!(state, |conn| {
        let mut stmt = conn.prepare(&format!(
            "SELECT m.id, m.title, m.description, m.due_date, m.priority, m.status,
                    m.cost_paisa, m.completed_at, u.full_name, m.is_recurring, m.recur_days
             FROM maintenance_tasks m
             LEFT JOIN users u ON u.id = m.assigned_to
             WHERE {where_sql}
             ORDER BY m.status, m.due_date IS NULL, m.due_date,
                      CASE m.priority WHEN 'high' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END"
        ))?;
        let rows = stmt
            .query_map([], |r| {
                Ok(MaintenanceRow {
                    id: r.get(0)?,
                    title: r.get(1)?,
                    description: r.get(2)?,
                    due_date: r.get(3)?,
                    priority: r.get(4)?,
                    status: r.get(5)?,
                    cost_paisa: r.get(6)?,
                    completed_at: r.get(7)?,
                    assigned_to: r.get(8)?,
                    is_recurring: r.get::<_, i64>(9)? != 0,
                    recur_days: r.get(10)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    })
}

fn validate_maintenance(input: &MaintenanceInput) -> AppResult<()> {
    if input.title.trim().is_empty() {
        return Err(AppError::validation("Give the task a title."));
    }
    if !["low", "normal", "high"].contains(&input.priority.as_str()) && !input.priority.is_empty() {
        return Err(AppError::validation("Choose a valid priority."));
    }
    Ok(())
}

#[tauri::command]
pub fn create_maintenance(
    state: State<'_, AppState>,
    input: MaintenanceInput,
) -> AppResult<i64> {
    let session = state.current_session()?;
    session.require(perm::MAINTENANCE_MANAGE)?;
    validate_maintenance(&input)?;
    let priority = if input.priority.is_empty() {
        "normal".to_string()
    } else {
        input.priority.clone()
    };

    with_db!(state, |conn| {
        conn.execute(
            "INSERT INTO maintenance_tasks
                (title, description, due_date, priority, cost_paisa, assigned_to,
                 is_recurring, recur_days, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            params![
                input.title.trim(),
                clean(input.description.clone()),
                clean(input.due_date.clone()),
                priority,
                input.cost_paisa.max(0),
                input.assigned_to,
                input.is_recurring as i64,
                input.recur_days,
                now_iso(),
            ],
        )?;
        Ok(conn.last_insert_rowid())
    })
}

#[tauri::command]
pub fn update_maintenance(
    state: State<'_, AppState>,
    id: i64,
    input: MaintenanceInput,
) -> AppResult<()> {
    let session = state.current_session()?;
    session.require(perm::MAINTENANCE_MANAGE)?;
    validate_maintenance(&input)?;
    let priority = if input.priority.is_empty() {
        "normal".to_string()
    } else {
        input.priority.clone()
    };

    with_db!(state, |conn| {
        let changed = conn.execute(
            "UPDATE maintenance_tasks SET title = ?1, description = ?2, due_date = ?3,
                priority = ?4, cost_paisa = ?5, assigned_to = ?6, is_recurring = ?7, recur_days = ?8
             WHERE id = ?9",
            params![
                input.title.trim(),
                clean(input.description.clone()),
                clean(input.due_date.clone()),
                priority,
                input.cost_paisa.max(0),
                input.assigned_to,
                input.is_recurring as i64,
                input.recur_days,
                id,
            ],
        )?;
        if changed == 0 {
            return Err(AppError::not_found("Task was not found."));
        }
        Ok(())
    })
}

/// Mark a task done. A recurring task immediately schedules its next occurrence,
/// and any cost is posted to expenses so it shows up in the P&L.
#[tauri::command]
pub fn complete_maintenance(
    state: State<'_, AppState>,
    id: i64,
    cost_paisa: Option<Paisa>,
) -> AppResult<()> {
    let session = state.current_session()?;
    session.require(perm::MAINTENANCE_MANAGE)?;

    with_db!(state, |conn| {
        let row: Option<(String, i64, Option<i64>, Paisa, String)> = conn
            .query_row(
                "SELECT title, is_recurring, recur_days, cost_paisa, status
                 FROM maintenance_tasks WHERE id = ?1",
                params![id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
            )
            .optional()?;
        let (title, is_recurring, recur_days, existing_cost, status) =
            crate::db::require_found(row, "Task")?;
        if status == "done" {
            return Err(AppError::conflict("This task is already marked done."));
        }

        let final_cost = cost_paisa.unwrap_or(existing_cost).max(0);
        let now = now_iso();
        let tx = conn.transaction()?;

        tx.execute(
            "UPDATE maintenance_tasks SET status = 'done', completed_at = ?1, cost_paisa = ?2
             WHERE id = ?3",
            params![now, final_cost, id],
        )?;

        if final_cost > 0 {
            let category_id: Option<i64> = tx
                .query_row(
                    "SELECT id FROM expense_categories WHERE name = 'Repairs & Parts'",
                    [],
                    |r| r.get(0),
                )
                .optional()?;
            tx.execute(
                "INSERT INTO expenses
                    (category_id, expense_date, amount_paisa, payee, description,
                     payment_method, created_by, created_at)
                 VALUES (?1, ?2, ?3, NULL, ?4, 'cash', ?5, ?6)",
                params![
                    category_id,
                    today_iso(),
                    final_cost,
                    format!("Shop maintenance: {title}"),
                    session.user_id,
                    now,
                ],
            )?;
        }

        if is_recurring != 0 {
            let days = recur_days.unwrap_or(30).max(1);
            let next_due: String = tx.query_row(
                "SELECT date('now', 'localtime', '+' || ?1 || ' days')",
                params![days],
                |r| r.get(0),
            )?;
            tx.execute(
                "INSERT INTO maintenance_tasks
                    (title, description, due_date, priority, cost_paisa, assigned_to,
                     is_recurring, recur_days, created_at)
                 SELECT title, description, ?1, priority, 0, assigned_to, 1, recur_days, ?2
                 FROM maintenance_tasks WHERE id = ?3",
                params![next_due, now, id],
            )?;
        }

        tx.commit()?;
        Ok(())
    })
}

#[tauri::command]
pub fn delete_maintenance(state: State<'_, AppState>, id: i64) -> AppResult<()> {
    let session = state.current_session()?;
    session.require(perm::MAINTENANCE_MANAGE)?;
    with_db!(state, |conn| {
        conn.execute("DELETE FROM maintenance_tasks WHERE id = ?1", params![id])?;
        Ok(())
    })
}

#[cfg(test)]
mod tests {
    use super::next_month;

    #[test]
    fn a_monthly_bill_keeps_its_day() {
        let next = |due: &str, day| next_month(due, day).unwrap();
        assert_eq!(next("2026-01-05", None), ("2026-02-05".into(), 5));
        assert_eq!(next("2026-12-31", None), ("2027-01-31".into(), 31));
        assert_eq!(next("2026-01-31", None), ("2026-02-28".into(), 31));
        assert_eq!(next("2026-02-28", Some(31)), ("2026-03-31".into(), 31));
        assert_eq!(next("2028-01-30", None), ("2028-02-29".into(), 30));
        // The due date was moved by hand, so the old day no longer counts.
        assert_eq!(next("2026-03-10", Some(31)), ("2026-04-10".into(), 10));
        assert!(next_month("soon", None).is_none());
    }
}
