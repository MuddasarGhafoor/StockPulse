//! Laptops that customers bring back under warranty.

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use tauri::State;

use super::{audit, clean, paging, setup::ensure_db_open, Page};
use crate::db::{now_iso, today_iso};
use crate::error::{AppError, AppResult};
use crate::money::Paisa;
use crate::state::{perm, AppState};
use crate::with_db;

const OPEN_STATUSES: &[&str] = &["received", "repairing", "ready"];
const OUTCOMES: &[&str] = &["repaired", "rejected", "returned"];

/// A sold laptop, with everything needed to judge a claim at the counter.
#[derive(Debug, Serialize)]
pub struct SoldItem {
    pub sale_item_id: i64,
    pub sale_id: i64,
    pub description: String,
    pub sku: Option<String>,
    pub serial_no: Option<String>,
    pub invoice_no: String,
    pub sale_date: String,
    pub customer_name: Option<String>,
    pub customer_phone: Option<String>,
    pub warranty_until: Option<String>,
    pub in_warranty: bool,
    pub is_returned: bool,
    pub open_claim_no: Option<String>,
}

const SOLD_SQL: &str = "SELECT si.id, s.id, si.description, si.sku, si.serial_no, s.invoice_no,
        s.sale_date, s.customer_name, s.customer_phone, si.warranty_until,
        COALESCE(si.warranty_until >= date('now', 'localtime'), 0), si.is_returned,
        (SELECT c.claim_no FROM warranty_claims c
         WHERE c.sale_item_id = si.id AND c.status <> 'closed' LIMIT 1)
     FROM sale_items si JOIN sales s ON s.id = si.sale_id
     WHERE s.status <> 'voided'";

fn sold_row(r: &rusqlite::Row) -> rusqlite::Result<SoldItem> {
    Ok(SoldItem {
        sale_item_id: r.get(0)?,
        sale_id: r.get(1)?,
        description: r.get(2)?,
        sku: r.get(3)?,
        serial_no: r.get(4)?,
        invoice_no: r.get(5)?,
        sale_date: r.get(6)?,
        customer_name: r.get(7)?,
        customer_phone: r.get(8)?,
        warranty_until: r.get(9)?,
        in_warranty: r.get(10)?,
        is_returned: r.get(11)?,
        open_claim_no: r.get(12)?,
    })
}

/// Find sold laptops by exact serial number, SKU, invoice number or phone.
#[tauri::command]
pub fn find_sold(state: State<'_, AppState>, code: String) -> AppResult<Vec<SoldItem>> {
    find_sold_impl(&state, code)
}

pub fn find_sold_impl(state: &AppState, code: String) -> AppResult<Vec<SoldItem>> {
    ensure_db_open(state)?;
    state.current_session()?.require(perm::RETURNS_PROCESS)?;
    let Some(code) = clean(Some(code)) else {
        return Ok(Vec::new());
    };
    with_db!(state, |conn| {
        let mut stmt = conn.prepare(&format!(
            "{SOLD_SQL} AND (si.serial_no = ?1 COLLATE NOCASE OR si.sku = ?1 COLLATE NOCASE
                             OR s.invoice_no = ?1 COLLATE NOCASE OR s.customer_phone = ?1)
             ORDER BY s.id DESC, si.id LIMIT 50"
        ))?;
        let found = stmt.query_map([&code], sold_row)?.collect::<Result<_, _>>()?;
        Ok(found)
    })
}

#[derive(Debug, Serialize)]
pub struct Claim {
    pub id: i64,
    pub claim_no: String,
    pub claim_date: String,
    pub sale_id: i64,
    pub invoice_no: String,
    pub description: String,
    pub sku: Option<String>,
    pub serial_no: Option<String>,
    pub customer_name: Option<String>,
    pub customer_phone: Option<String>,
    pub problem: String,
    pub in_warranty: bool,
    pub status: String,
    pub outcome: Option<String>,
    pub cost_paisa: Paisa,
    pub notes: Option<String>,
    pub closed_date: Option<String>,
    pub created_by: Option<String>,
}

const CLAIM_SQL: &str = "SELECT c.id, c.claim_no, c.claim_date, s.id, s.invoice_no, si.description,
        si.sku, si.serial_no, c.customer_name, c.customer_phone, c.problem, c.in_warranty,
        c.status, c.outcome, c.cost_paisa, c.notes, c.closed_date, u.full_name
     FROM warranty_claims c
     JOIN sale_items si ON si.id = c.sale_item_id
     JOIN sales s ON s.id = si.sale_id
     LEFT JOIN users u ON u.id = c.created_by";

fn claim_row(r: &rusqlite::Row) -> rusqlite::Result<Claim> {
    Ok(Claim {
        id: r.get(0)?,
        claim_no: r.get(1)?,
        claim_date: r.get(2)?,
        sale_id: r.get(3)?,
        invoice_no: r.get(4)?,
        description: r.get(5)?,
        sku: r.get(6)?,
        serial_no: r.get(7)?,
        customer_name: r.get(8)?,
        customer_phone: r.get(9)?,
        problem: r.get(10)?,
        in_warranty: r.get(11)?,
        status: r.get(12)?,
        outcome: r.get(13)?,
        cost_paisa: r.get(14)?,
        notes: r.get(15)?,
        closed_date: r.get(16)?,
        created_by: r.get(17)?,
    })
}

#[tauri::command]
pub fn list_claims(
    state: State<'_, AppState>,
    closed: bool,
    page: Option<i64>,
    page_size: Option<i64>,
) -> AppResult<Page<Claim>> {
    list_claims_impl(&state, closed, page, page_size)
}

pub fn list_claims_impl(
    state: &AppState,
    closed: bool,
    page: Option<i64>,
    page_size: Option<i64>,
) -> AppResult<Page<Claim>> {
    ensure_db_open(state)?;
    state.current_session()?.require(perm::RETURNS_PROCESS)?;
    let (page_no, size, offset) = paging(page, page_size);
    with_db!(state, |conn| {
        let total = conn.query_row(
            "SELECT count(*) FROM warranty_claims WHERE (status = 'closed') = ?1",
            [closed],
            |r| r.get(0),
        )?;
        let mut stmt = conn.prepare(&format!(
            "{CLAIM_SQL} WHERE (c.status = 'closed') = ?1
             ORDER BY COALESCE(c.closed_date, c.claim_date) DESC, c.id DESC
             LIMIT {size} OFFSET {offset}"
        ))?;
        let items = stmt.query_map([closed], claim_row)?.collect::<Result<Vec<_>, _>>()?;
        Ok(Page::new(items, total, page_no, size))
    })
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
pub struct ClaimInput {
    pub sale_item_id: i64,
    pub problem: String,
    pub customer_name: Option<String>,
    pub customer_phone: Option<String>,
    pub notes: Option<String>,
}

#[tauri::command]
pub fn create_claim(state: State<'_, AppState>, input: ClaimInput) -> AppResult<String> {
    create_claim_impl(&state, input)
}

/// Returns the claim number. A laptop out of warranty may still be taken in,
/// but the claim remembers that it was.
pub fn create_claim_impl(state: &AppState, input: ClaimInput) -> AppResult<String> {
    let session = state.current_session()?;
    session.require(perm::RETURNS_PROCESS)?;
    let problem = input.problem.trim();
    if problem.is_empty() {
        return Err(AppError::validation("Describe the problem."));
    }

    with_db!(state, |conn| {
        let tx = conn.transaction()?;
        let item = tx
            .query_row(&format!("{SOLD_SQL} AND si.id = ?1"), [input.sale_item_id], sold_row)
            .optional()?;
        let item = crate::db::require_found(item, "Sold laptop")?;
        if item.is_returned {
            return Err(AppError::conflict("This laptop was already returned to the shop."));
        }
        if let Some(open) = item.open_claim_no {
            return Err(AppError::conflict(format!("This laptop already has the open claim {open}.")));
        }
        let claim_no = super::next_document_number(&tx, "'CLM'", "claim_next_number")?;
        tx.execute(
            "INSERT INTO warranty_claims
                (claim_no, sale_item_id, claim_date, customer_name, customer_phone, problem,
                 in_warranty, notes, created_by, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?10)",
            params![
                claim_no,
                item.sale_item_id,
                today_iso(),
                clean(input.customer_name).or(item.customer_name),
                clean(input.customer_phone).or(item.customer_phone),
                problem,
                item.in_warranty,
                clean(input.notes),
                session.user_id,
                now_iso(),
            ],
        )?;
        let id = tx.last_insert_rowid();
        tx.commit()?;
        audit(conn, Some(&session), "claim.create", "claim", Some(id), Some(claim_no.clone()));
        Ok(claim_no)
    })
}

fn open_claim(conn: &Connection, id: i64) -> AppResult<Claim> {
    let claim = conn
        .query_row(&format!("{CLAIM_SQL} WHERE c.id = ?1"), [id], claim_row)
        .optional()?;
    let claim = crate::db::require_found(claim, "Claim")?;
    if claim.status == "closed" {
        return Err(AppError::conflict("This claim is already closed."));
    }
    Ok(claim)
}

/// Move an open claim along, or change its notes.
#[tauri::command]
pub fn update_claim(
    state: State<'_, AppState>,
    id: i64,
    status: String,
    notes: Option<String>,
) -> AppResult<()> {
    update_claim_impl(&state, id, status, notes)
}

pub fn update_claim_impl(
    state: &AppState,
    id: i64,
    status: String,
    notes: Option<String>,
) -> AppResult<()> {
    let session = state.current_session()?;
    session.require(perm::RETURNS_PROCESS)?;
    if !OPEN_STATUSES.contains(&status.as_str()) {
        return Err(AppError::validation("That is not a valid claim status."));
    }
    with_db!(state, |conn| {
        open_claim(conn, id)?;
        conn.execute(
            "UPDATE warranty_claims SET status = ?1, notes = ?2, updated_at = ?3 WHERE id = ?4",
            params![status, clean(notes), now_iso(), id],
        )?;
        audit(conn, Some(&session), "claim.update", "claim", Some(id), Some(status));
        Ok(())
    })
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
pub struct CloseClaimInput {
    pub outcome: String,
    /// What the repair cost the shop. Recorded as an expense.
    pub cost_paisa: Paisa,
    pub payment_method: String,
    pub notes: Option<String>,
}

#[tauri::command]
pub fn close_claim(state: State<'_, AppState>, id: i64, input: CloseClaimInput) -> AppResult<()> {
    close_claim_impl(&state, id, input)
}

pub fn close_claim_impl(state: &AppState, id: i64, input: CloseClaimInput) -> AppResult<()> {
    let session = state.current_session()?;
    session.require(perm::RETURNS_PROCESS)?;
    if !OUTCOMES.contains(&input.outcome.as_str()) {
        return Err(AppError::validation("Choose how the claim ended."));
    }
    if input.cost_paisa < 0 {
        return Err(AppError::validation("The cost cannot be negative."));
    }
    super::finance::check_method(&input.payment_method)?;

    with_db!(state, |conn| {
        let tx = conn.transaction()?;
        let claim = open_claim(&tx, id)?;
        let now = now_iso();
        tx.execute(
            "UPDATE warranty_claims SET status = 'closed', outcome = ?1, cost_paisa = ?2,
                notes = ?3, closed_date = ?4, updated_at = ?5 WHERE id = ?6",
            params![input.outcome, input.cost_paisa, clean(input.notes), today_iso(), now, id],
        )?;
        if input.cost_paisa > 0 {
            tx.execute(
                "INSERT INTO expenses
                    (category_id, expense_date, amount_paisa, description, payment_method,
                     created_by, created_at)
                 VALUES ((SELECT id FROM expense_categories WHERE name = 'Repairs & Parts'),
                         ?1, ?2, ?3, ?4, ?5, ?6)",
                params![
                    today_iso(),
                    input.cost_paisa,
                    format!("Warranty claim {}: {}", claim.claim_no, claim.description),
                    input.payment_method,
                    session.user_id,
                    now,
                ],
            )?;
        }
        tx.commit()?;
        audit(
            conn,
            Some(&session),
            "claim.close",
            "claim",
            Some(id),
            Some(format!("{}: {}", claim.claim_no, input.outcome)),
        );
        Ok(())
    })
}
