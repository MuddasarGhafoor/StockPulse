//! Counting the cash drawer at the end of the day.

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use tauri::State;

use super::{audit, clean, paging, setup::ensure_db_open, Page};
use crate::db::{now_iso, today_iso};
use crate::error::{map_unique, AppError, AppResult};
use crate::money::Paisa;
use crate::state::{perm, AppState, Role};
use crate::with_db;

/// Cash that went in and out of the drawer according to the app.
#[derive(Debug, Default, Clone, PartialEq, Serialize)]
pub struct CashMoves {
    pub sales_paisa: Paisa,
    pub sale_count: i64,
    /// Includes exchanges: the new laptop is sold at its full price, so the
    /// value of the old one has to come off again.
    pub refunds_paisa: Paisa,
    pub refund_count: i64,
    pub exchange_paisa: Paisa,
    /// Bills and shop maintenance paid in cash are expenses too.
    pub expenses_paisa: Paisa,
    pub expense_count: i64,
}

impl CashMoves {
    fn net(&self) -> Paisa {
        self.sales_paisa - self.refunds_paisa - self.expenses_paisa
    }
}

/// Everything after `after` up to and including `upto`.
fn cash_moves(conn: &Connection, after: &str, upto: &str) -> AppResult<CashMoves> {
    let (sales_paisa, sale_count) = conn.query_row(
        "SELECT COALESCE(sum(paid_paisa - change_paisa), 0), count(*) FROM sales
         WHERE sale_date > ?1 AND sale_date <= ?2 AND payment_method = 'cash' AND status <> 'voided'",
        params![after, upto],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    let (refunds_paisa, refund_count, exchange_paisa) = conn.query_row(
        "SELECT COALESCE(sum(refund_paisa), 0), count(*),
                COALESCE(sum(CASE WHEN refund_method = 'exchange' THEN refund_paisa END), 0)
         FROM sale_returns
         WHERE return_date > ?1 AND return_date <= ?2 AND refund_method IN ('cash', 'exchange')",
        params![after, upto],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    )?;
    let (expenses_paisa, expense_count) = conn.query_row(
        "SELECT COALESCE(sum(amount_paisa), 0), count(*) FROM expenses
         WHERE expense_date > ?1 AND expense_date <= ?2 AND payment_method = 'cash'",
        params![after, upto],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    Ok(CashMoves {
        sales_paisa,
        sale_count,
        refunds_paisa,
        refund_count,
        exchange_paisa,
        expenses_paisa,
        expense_count,
    })
}

fn day_before(date: &str) -> AppResult<String> {
    let parsed = chrono::NaiveDate::parse_from_str(date, "%Y-%m-%d")
        .ok()
        .and_then(|d| d.pred_opt())
        .ok_or_else(|| AppError::validation("That date is not valid."))?;
    Ok(parsed.format("%Y-%m-%d").to_string())
}

fn moves_on(conn: &Connection, date: &str) -> AppResult<CashMoves> {
    cash_moves(conn, &day_before(date)?, date)
}

#[derive(Debug, Clone, Serialize)]
pub struct CashClosing {
    pub id: i64,
    pub closing_date: String,
    pub opening_paisa: Paisa,
    pub sales_paisa: Paisa,
    pub refunds_paisa: Paisa,
    pub expenses_paisa: Paisa,
    pub added_paisa: Paisa,
    pub taken_out_paisa: Paisa,
    pub expected_paisa: Paisa,
    pub counted_paisa: Paisa,
    /// Counted minus expected: negative means cash is missing.
    pub difference_paisa: Paisa,
    pub notes: Option<String>,
    pub closed_by: Option<String>,
    pub created_at: String,
}

const CLOSING_SQL: &str = "SELECT c.id, c.closing_date, c.opening_paisa, c.sales_paisa,
        c.refunds_paisa, c.expenses_paisa, c.added_paisa, c.taken_out_paisa, c.expected_paisa,
        c.counted_paisa, c.counted_paisa - c.expected_paisa, c.notes, u.full_name, c.created_at
     FROM cash_closings c LEFT JOIN users u ON u.id = c.closed_by";

fn closing_row(r: &rusqlite::Row) -> rusqlite::Result<CashClosing> {
    Ok(CashClosing {
        id: r.get(0)?,
        closing_date: r.get(1)?,
        opening_paisa: r.get(2)?,
        sales_paisa: r.get(3)?,
        refunds_paisa: r.get(4)?,
        expenses_paisa: r.get(5)?,
        added_paisa: r.get(6)?,
        taken_out_paisa: r.get(7)?,
        expected_paisa: r.get(8)?,
        counted_paisa: r.get(9)?,
        difference_paisa: r.get(10)?,
        notes: r.get(11)?,
        closed_by: r.get(12)?,
        created_at: r.get(13)?,
    })
}

fn closing_on(conn: &Connection, date: &str) -> AppResult<Option<CashClosing>> {
    Ok(conn
        .query_row(&format!("{CLOSING_SQL} WHERE c.closing_date = ?1"), [date], closing_row)
        .optional()?)
}

/// Whether the drawer was already counted for a day, which freezes its sales.
pub fn is_day_closed(conn: &Connection, date: &str) -> AppResult<bool> {
    Ok(closing_on(conn, date)?.is_some())
}

#[derive(Debug, Serialize)]
pub struct CashDay {
    pub date: String,
    pub moves: CashMoves,
    /// What was counted last time, plus the cash moves of any days in between
    /// that were never closed.
    pub suggested_opening_paisa: Paisa,
    pub last_closed_date: Option<String>,
    pub closing: Option<CashClosing>,
    /// Something was entered for this day after its cash was counted.
    pub changed_since_closing: bool,
}

#[tauri::command]
pub fn cash_day(state: State<'_, AppState>, date: Option<String>) -> AppResult<CashDay> {
    cash_day_impl(&state, date)
}

pub fn cash_day_impl(state: &AppState, date: Option<String>) -> AppResult<CashDay> {
    ensure_db_open(state)?;
    state.current_session()?.require(perm::CASH_CLOSE)?;
    let date = clean(date).unwrap_or_else(today_iso);

    with_db!(state, |conn| {
        let moves = moves_on(conn, &date)?;
        let last: Option<(String, Paisa)> = conn
            .query_row(
                "SELECT closing_date, counted_paisa FROM cash_closings
                 WHERE closing_date < ?1 ORDER BY closing_date DESC LIMIT 1",
                [&date],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
        let suggested_opening_paisa = match &last {
            Some((closed, counted)) => {
                (counted + cash_moves(conn, closed, &day_before(&date)?)?.net()).max(0)
            }
            None => 0,
        };
        let closing = closing_on(conn, &date)?;
        let changed_since_closing = closing.as_ref().is_some_and(|c| {
            (c.sales_paisa, c.refunds_paisa, c.expenses_paisa)
                != (moves.sales_paisa, moves.refunds_paisa, moves.expenses_paisa)
        });
        Ok(CashDay {
            date,
            moves,
            suggested_opening_paisa,
            last_closed_date: last.map(|(closed, _)| closed),
            closing,
            changed_since_closing,
        })
    })
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
pub struct CloseDayInput {
    pub date: String,
    pub opening_paisa: Paisa,
    pub added_paisa: Paisa,
    pub taken_out_paisa: Paisa,
    pub counted_paisa: Paisa,
    pub notes: Option<String>,
}

#[tauri::command]
pub fn close_cash_day(state: State<'_, AppState>, input: CloseDayInput) -> AppResult<CashClosing> {
    close_cash_day_impl(&state, input)
}

pub fn close_cash_day_impl(state: &AppState, input: CloseDayInput) -> AppResult<CashClosing> {
    let session = state.current_session()?;
    session.require(perm::CASH_CLOSE)?;
    let date = input.date.trim().to_string();
    day_before(&date)?;
    if date > today_iso() {
        return Err(AppError::validation("A day in the future cannot be closed."));
    }
    let amounts = [
        input.opening_paisa,
        input.added_paisa,
        input.taken_out_paisa,
        input.counted_paisa,
    ];
    if amounts.iter().any(|a| *a < 0) {
        return Err(AppError::validation("Amounts cannot be negative."));
    }

    with_db!(state, |conn| {
        // Worked out here again: a sale may have been made since the page opened.
        let moves = moves_on(conn, &date)?;
        let expected =
            input.opening_paisa + moves.net() + input.added_paisa - input.taken_out_paisa;
        conn.execute(
            "INSERT INTO cash_closings
                (closing_date, opening_paisa, sales_paisa, refunds_paisa, expenses_paisa,
                 added_paisa, taken_out_paisa, expected_paisa, counted_paisa, notes,
                 closed_by, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
            params![
                date,
                input.opening_paisa,
                moves.sales_paisa,
                moves.refunds_paisa,
                moves.expenses_paisa,
                input.added_paisa,
                input.taken_out_paisa,
                expected,
                input.counted_paisa,
                clean(input.notes),
                session.user_id,
                now_iso(),
            ],
        )
        .map_err(|e| map_unique(e, "This day is already closed."))?;
        let id = conn.last_insert_rowid();
        audit(conn, Some(&session), "cash.close", "cash", Some(id), Some(date.clone()));
        crate::db::require_found(closing_on(conn, &date)?, "Closing")
    })
}

/// Undo a closing so the day can be counted again. Owner only, because it
/// removes the record of what was counted.
#[tauri::command]
pub fn reopen_cash_day(state: State<'_, AppState>, date: String) -> AppResult<()> {
    reopen_cash_day_impl(&state, date)
}

pub fn reopen_cash_day_impl(state: &AppState, date: String) -> AppResult<()> {
    let session = state.current_session()?;
    if session.role != Role::Owner {
        return Err(AppError::Forbidden);
    }
    with_db!(state, |conn| {
        let closing = crate::db::require_found(closing_on(conn, &date)?, "Closing")?;
        conn.execute("DELETE FROM cash_closings WHERE id = ?1", [closing.id])?;
        audit(
            conn,
            Some(&session),
            "cash.reopen",
            "cash",
            Some(closing.id),
            Some(format!(
                "{date}, counted {}, difference {}",
                crate::money::paisa_to_string(closing.counted_paisa),
                crate::money::paisa_to_string(closing.difference_paisa)
            )),
        );
        Ok(())
    })
}

#[tauri::command]
pub fn list_cash_closings(
    state: State<'_, AppState>,
    page: Option<i64>,
    page_size: Option<i64>,
) -> AppResult<Page<CashClosing>> {
    list_cash_closings_impl(&state, page, page_size)
}

pub fn list_cash_closings_impl(
    state: &AppState,
    page: Option<i64>,
    page_size: Option<i64>,
) -> AppResult<Page<CashClosing>> {
    ensure_db_open(state)?;
    state.current_session()?.require(perm::CASH_CLOSE)?;
    let (page_no, size, offset) = paging(page, page_size);
    with_db!(state, |conn| {
        let total = conn.query_row("SELECT count(*) FROM cash_closings", [], |r| r.get(0))?;
        let mut stmt = conn.prepare(&format!(
            "{CLOSING_SQL} ORDER BY c.closing_date DESC LIMIT {size} OFFSET {offset}"
        ))?;
        let items = stmt.query_map([], closing_row)?.collect::<Result<Vec<_>, _>>()?;
        Ok(Page::new(items, total, page_no, size))
    })
}
