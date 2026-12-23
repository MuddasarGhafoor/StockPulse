//! Point of sale, returns and damaged stock.

use rusqlite::{params, params_from_iter, OptionalExtension, ToSql};
use serde::{Deserialize, Serialize};
use tauri::State;

use super::inventory::{build_title, TitleParts};
use super::{audit, clean, like_pattern, paging, push_notification, setup::ensure_db_open, Page};
use crate::db::{now_iso, today_iso};
use crate::error::{AppError, AppResult};
use crate::money::{allocate, apply_bp, Paisa, BP_FULL};
use crate::state::{perm, AppState};
use crate::with_db;

const PAYMENT_METHODS: &[&str] = &["cash", "bank", "jazzcash", "easypaisa"];

// ---------------------------------------------------------------------------
// Selling
// ---------------------------------------------------------------------------

#[derive(Debug, Deserialize)]
pub struct SaleItemInput {
    pub unit_id: i64,
    /// Price actually charged, which may differ from the listed price.
    pub unit_price_paisa: Paisa,
    #[serde(default)]
    pub discount_paisa: Paisa,
}

#[derive(Debug, Deserialize)]
#[serde(default)]
pub struct SaleInput {
    pub items: Vec<SaleItemInput>,
    pub customer_name: Option<String>,
    pub customer_phone: Option<String>,
    /// Discount applied to the whole bill, on top of any per-line discounts.
    pub order_discount_paisa: Paisa,
    /// Overrides the shop default when present.
    pub tax_bp: Option<i64>,
    pub payment_method: String,
    pub payment_reference: Option<String>,
    pub paid_paisa: Paisa,
    pub notes: Option<String>,
}

impl Default for SaleInput {
    fn default() -> Self {
        Self {
            items: Vec::new(),
            customer_name: None,
            customer_phone: None,
            order_discount_paisa: 0,
            tax_bp: None,
            payment_method: "cash".into(),
            payment_reference: None,
            paid_paisa: 0,
            notes: None,
        }
    }
}

#[derive(Debug, Serialize)]
pub struct SaleReceipt {
    pub sale_id: i64,
    pub invoice_no: String,
    pub total_paisa: Paisa,
    pub change_paisa: Paisa,
}

/// Record a sale. Everything happens in one transaction: if any unit turns out
/// to be unavailable, nothing is written and no invoice number is consumed.
#[tauri::command]
pub fn create_sale(state: State<'_, AppState>, input: SaleInput) -> AppResult<SaleReceipt> {
    create_sale_impl(&state, input)
}

pub fn create_sale_impl(state: &AppState, input: SaleInput) -> AppResult<SaleReceipt> {
    let session = state.current_session()?;
    session.require(perm::POS_SELL)?;

    if input.items.is_empty() {
        return Err(AppError::validation("Add at least one laptop to the sale."));
    }
    if !PAYMENT_METHODS.contains(&input.payment_method.as_str()) {
        return Err(AppError::validation("Choose a valid payment method."));
    }
    if input.order_discount_paisa < 0 {
        return Err(AppError::validation("Discount cannot be negative."));
    }

    // The same laptop cannot be sold twice on one invoice.
    let mut seen = std::collections::HashSet::new();
    for item in &input.items {
        if !seen.insert(item.unit_id) {
            return Err(AppError::validation(
                "The same laptop appears twice on this sale.",
            ));
        }
        if item.unit_price_paisa < 0 || item.discount_paisa < 0 {
            return Err(AppError::validation("Amounts cannot be negative."));
        }
        if item.discount_paisa > item.unit_price_paisa {
            return Err(AppError::validation(
                "A line discount cannot exceed the item price.",
            ));
        }
    }

    let may_discount = session.can(perm::POS_DISCOUNT);
    let no_discount = || AppError::validation("Your account is not allowed to give discounts.");
    if !may_discount
        && (input.order_discount_paisa > 0 || input.items.iter().any(|i| i.discount_paisa > 0))
    {
        return Err(no_discount());
    }

    let sale_date = today_iso();
    let now = now_iso();

    with_db!(state, |conn| {
        let (tax_enabled, default_tax_bp): (i64, i64) = conn.query_row(
            "SELECT tax_enabled, default_tax_bp FROM shop_settings WHERE id = 1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        let tax_bp = if tax_enabled != 0 {
            input.tax_bp.unwrap_or(default_tax_bp)
        } else {
            0
        };
        if !(0..=BP_FULL).contains(&tax_bp) {
            return Err(AppError::validation("Tax rate must be between 0 and 100%."));
        }

        let tx = conn.transaction()?;

        struct Resolved {
            unit_id: i64,
            description: String,
            sku: String,
            serial: Option<String>,
            price: Paisa,
            discount: Paisa,
            line_total: Paisa,
            cost: Paisa,
            min_price: Paisa,
            warranty_days: i64,
        }

        let mut resolved = Vec::with_capacity(input.items.len());
        let mut subtotal: Paisa = 0;
        let mut cost_total: Paisa = 0;

        for item in &input.items {
            struct Stock {
                sku: String,
                serial: Option<String>,
                name: String,
                title: String,
                cost: Paisa,
                min_price: Paisa,
                listed: Paisa,
                warranty_days: i64,
                status: String,
            }
            let row = tx
                .query_row(
                    "SELECT u.sku, u.serial_no, b.name, u.series, u.cost_paisa, u.extra_cost_paisa,
                            u.min_price_paisa, u.warranty_days, u.status, u.price_paisa,
                            u.cpu, u.cpu_gen, u.ram_gb, u.storage_gb, u.storage_type
                     FROM laptop_units u JOIN brands b ON b.id = u.brand_id
                     WHERE u.id = ?1",
                    params![item.unit_id],
                    |r| {
                        let (brand, series): (String, String) = (r.get(2)?, r.get(3)?);
                        let cpu: Option<String> = r.get(10)?;
                        let cpu_gen: Option<String> = r.get(11)?;
                        let storage_type: Option<String> = r.get(14)?;
                        Ok(Stock {
                            sku: r.get(0)?,
                            serial: r.get(1)?,
                            name: format!("{brand} {series}"),
                            title: build_title(&TitleParts {
                                brand: &brand,
                                series: &series,
                                cpu: cpu.as_deref(),
                                cpu_gen: cpu_gen.as_deref(),
                                ram_gb: r.get(12)?,
                                storage_gb: r.get(13)?,
                                storage_type: storage_type.as_deref(),
                            }),
                            cost: r.get::<_, Paisa>(4)? + r.get::<_, Paisa>(5)?,
                            min_price: r.get(6)?,
                            warranty_days: r.get(7)?,
                            status: r.get(8)?,
                            listed: r.get(9)?,
                        })
                    },
                )
                .optional()?;

            let unit = crate::db::require_found(row, "Laptop")?;

            if unit.status != "in_stock" {
                return Err(AppError::conflict(format!(
                    "{} ({}) is not available for sale - its status is \"{}\".",
                    unit.sku, unit.name, unit.status
                )));
            }

            // Typing a lower price is a discount too, whatever box it is in.
            let charged = item.unit_price_paisa - item.discount_paisa;
            if charged < unit.listed && !may_discount {
                return Err(no_discount());
            }

            subtotal += charged;
            cost_total += unit.cost;
            resolved.push(Resolved {
                unit_id: item.unit_id,
                description: unit.title,
                sku: unit.sku,
                serial: unit.serial,
                price: item.unit_price_paisa,
                discount: item.discount_paisa,
                line_total: charged,
                cost: unit.cost,
                min_price: unit.min_price,
                warranty_days: unit.warranty_days,
            });
        }

        if input.order_discount_paisa > subtotal {
            return Err(AppError::validation(
                "The bill discount is larger than the bill itself.",
            ));
        }

        // Selling below the floor price is a separate permission so a salesman
        // cannot quietly give the shop's margin away. A discount on the whole
        // bill lowers every laptop on it, so each one carries its share.
        if !session.can(perm::POS_BELOW_MIN) {
            let shares = allocate(
                input.order_discount_paisa,
                &resolved.iter().map(|r| r.line_total).collect::<Vec<_>>(),
            );
            for (item, share) in resolved.iter().zip(shares) {
                if item.min_price > 0 && item.line_total - share < item.min_price {
                    return Err(AppError::validation(format!(
                        "{} would sell below its minimum price, and your account is not allowed to do that.",
                        item.sku
                    )));
                }
            }
        }

        let taxable = subtotal - input.order_discount_paisa;
        let tax_paisa = apply_bp(taxable, tax_bp);
        let total = taxable + tax_paisa;

        // No credit sales: the bill must be settled in full.
        if input.paid_paisa < total {
            return Err(AppError::validation(format!(
                "Amount received is less than the bill total ({}).",
                crate::money::paisa_to_string(total)
            )));
        }
        let change = input.paid_paisa - total;

        let invoice_no = super::next_document_number(&tx, "invoice_prefix", "invoice_next_number")?;

        tx.execute(
            "INSERT INTO sales (
                invoice_no, sale_date, customer_name, customer_phone,
                subtotal_paisa, discount_paisa, tax_paisa, total_paisa, cost_total_paisa,
                paid_paisa, change_paisa, payment_method, payment_reference,
                status, notes, sold_by, created_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, 'completed', ?14, ?15, ?16)",
            params![
                invoice_no,
                sale_date,
                clean(input.customer_name.clone()),
                clean(input.customer_phone.clone()),
                subtotal,
                input.order_discount_paisa,
                tax_paisa,
                total,
                cost_total,
                input.paid_paisa,
                change,
                input.payment_method,
                clean(input.payment_reference.clone()),
                clean(input.notes.clone()),
                session.user_id,
                now,
            ],
        )?;
        let sale_id = tx.last_insert_rowid();

        for item in &resolved {
            let warranty_until = if item.warranty_days > 0 {
                tx.query_row(
                    "SELECT date(?1, '+' || ?2 || ' days')",
                    params![sale_date, item.warranty_days],
                    |r| r.get::<_, String>(0),
                )
                .ok()
            } else {
                None
            };

            tx.execute(
                "INSERT INTO sale_items (
                    sale_id, unit_id, description, sku, serial_no,
                    unit_price_paisa, discount_paisa, tax_paisa, line_total_paisa, cost_paisa,
                    warranty_days, warranty_until
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 0, ?8, ?9, ?10, ?11)",
                params![
                    sale_id,
                    item.unit_id,
                    item.description,
                    item.sku,
                    item.serial,
                    item.price,
                    item.discount,
                    item.line_total,
                    item.cost,
                    item.warranty_days,
                    warranty_until,
                ],
            )?;

            // Guarded by `status = 'in_stock'` so two tills cannot both sell it.
            let updated = tx.execute(
                "UPDATE laptop_units SET status = 'sold', updated_at = ?1
                 WHERE id = ?2 AND status = 'in_stock'",
                params![now, item.unit_id],
            )?;
            if updated != 1 {
                return Err(AppError::conflict(format!(
                    "{} was sold by someone else a moment ago.",
                    item.sku
                )));
            }
        }

        tx.commit()?;

        audit(
            conn,
            Some(&session),
            "sale.create",
            "sale",
            Some(sale_id),
            Some(format!("{invoice_no}: {} item(s)", resolved.len())),
        );

        // Warn when stock is running low after this sale.
        let remaining: i64 = conn.query_row(
            "SELECT count(*) FROM laptop_units WHERE status = 'in_stock'",
            [],
            |r| r.get(0),
        )?;
        let threshold: i64 = conn.query_row(
            "SELECT low_stock_threshold FROM shop_settings WHERE id = 1",
            [],
            |r| r.get(0),
        )?;
        if threshold > 0 && remaining <= threshold {
            push_notification(
                conn,
                "low_stock",
                "warning",
                "Stock is running low",
                Some(&format!("Only {remaining} laptop(s) left in stock.")),
                None,
                None,
                &format!("low_stock:{}", today_iso()),
            );
        }

        Ok(SaleReceipt {
            sale_id,
            invoice_no,
            total_paisa: total,
            change_paisa: change,
        })
    })
}

// ---------------------------------------------------------------------------
// Reading sales
// ---------------------------------------------------------------------------

/// Profit on a sale once any returns are counted: the refund is lost, but the
/// tax inside it and the cost of the laptops come back.
const SALE_PROFIT_SQL: &str = "s.total_paisa - s.tax_paisa - s.cost_total_paisa
    + COALESCE((SELECT sum(r.tax_paisa + r.cost_paisa - r.refund_paisa)
                FROM sale_returns r WHERE r.sale_id = s.id), 0)";

/// One line of an invoice with its fair share of the bill discount and tax.
struct LineValue {
    item_id: i64,
    /// What the customer actually paid for this line.
    paid: Paisa,
    /// The sales tax inside `paid`.
    tax: Paisa,
}

fn line_values(conn: &rusqlite::Connection, sale_id: i64) -> AppResult<Vec<LineValue>> {
    let (total, tax): (Paisa, Paisa) = conn.query_row(
        "SELECT total_paisa, tax_paisa FROM sales WHERE id = ?1",
        params![sale_id],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    let mut stmt = conn
        .prepare("SELECT id, line_total_paisa FROM sale_items WHERE sale_id = ?1 ORDER BY id")?;
    let lines: Vec<(i64, Paisa)> = stmt
        .query_map(params![sale_id], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<_, _>>()?;
    let weights: Vec<Paisa> = lines.iter().map(|(_, amount)| *amount).collect();
    let paid = allocate(total, &weights);
    let taxes = allocate(tax, &weights);
    Ok(lines
        .iter()
        .zip(paid.into_iter().zip(taxes))
        .map(|((item_id, _), (paid, tax))| LineValue {
            item_id: *item_id,
            paid,
            tax,
        })
        .collect())
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
pub struct SaleFilter {
    pub search: Option<String>,
    pub from_date: Option<String>,
    pub to_date: Option<String>,
    pub payment_methods: Vec<String>,
    pub statuses: Vec<String>,
    pub sold_by: Option<i64>,
    pub page: Option<i64>,
    pub page_size: Option<i64>,
}

#[derive(Debug, Serialize)]
pub struct SaleRow {
    pub id: i64,
    pub invoice_no: String,
    pub sale_date: String,
    pub customer_name: Option<String>,
    pub customer_phone: Option<String>,
    pub item_count: i64,
    pub subtotal_paisa: Paisa,
    pub discount_paisa: Paisa,
    pub tax_paisa: Paisa,
    pub total_paisa: Paisa,
    pub profit_paisa: Option<Paisa>,
    pub payment_method: String,
    pub status: String,
    pub sold_by: Option<String>,
    pub created_at: String,
}

#[tauri::command]
pub fn list_sales(state: State<'_, AppState>, filter: SaleFilter) -> AppResult<Page<SaleRow>> {
    ensure_db_open(&state)?;
    let session = state.current_session()?;
    let show_profit = session.can(perm::REPORTS_PROFIT);
    let (page, size, offset) = paging(filter.page, filter.page_size);

    let mut where_parts: Vec<String> = vec!["1 = 1".into()];
    let mut args: Vec<Box<dyn ToSql>> = Vec::new();

    if let Some(term) = clean(filter.search.clone()) {
        where_parts.push(
            "(s.invoice_no LIKE ? ESCAPE '\\' OR s.customer_name LIKE ? ESCAPE '\\' \
              OR s.customer_phone LIKE ? ESCAPE '\\' \
              OR EXISTS (SELECT 1 FROM sale_items si WHERE si.sale_id = s.id \
                         AND (si.serial_no LIKE ? ESCAPE '\\' OR si.sku LIKE ? ESCAPE '\\')))"
                .into(),
        );
        let pattern = like_pattern(&term);
        for _ in 0..5 {
            args.push(Box::new(pattern.clone()));
        }
    }
    if let Some(from) = clean(filter.from_date.clone()) {
        where_parts.push("s.sale_date >= ?".into());
        args.push(Box::new(from));
    }
    if let Some(to) = clean(filter.to_date.clone()) {
        where_parts.push("s.sale_date <= ?".into());
        args.push(Box::new(to));
    }
    if !filter.payment_methods.is_empty() {
        let holes = vec!["?"; filter.payment_methods.len()].join(",");
        where_parts.push(format!("s.payment_method IN ({holes})"));
        for m in &filter.payment_methods {
            args.push(Box::new(m.clone()));
        }
    }
    if !filter.statuses.is_empty() {
        let holes = vec!["?"; filter.statuses.len()].join(",");
        where_parts.push(format!("s.status IN ({holes})"));
        for s in &filter.statuses {
            args.push(Box::new(s.clone()));
        }
    }
    if let Some(uid) = filter.sold_by {
        where_parts.push("s.sold_by = ?".into());
        args.push(Box::new(uid));
    }
    let where_sql = where_parts.join(" AND ");

    with_db!(state, |conn| {
        let total: i64 = conn.query_row(
            &format!("SELECT count(*) FROM sales s WHERE {where_sql}"),
            params_from_iter(args.iter().map(|a| a.as_ref())),
            |r| r.get(0),
        )?;

        let mut stmt = conn.prepare(&format!(
            "SELECT s.id, s.invoice_no, s.sale_date, s.customer_name, s.customer_phone,
                    (SELECT count(*) FROM sale_items si WHERE si.sale_id = s.id),
                    s.subtotal_paisa, s.discount_paisa, s.tax_paisa, s.total_paisa,
                    {SALE_PROFIT_SQL},
                    s.payment_method, s.status, u.full_name, s.created_at
             FROM sales s
             LEFT JOIN users u ON u.id = s.sold_by
             WHERE {where_sql}
             ORDER BY s.sale_date DESC, s.id DESC
             LIMIT {size} OFFSET {offset}"
        ))?;

        let items = stmt
            .query_map(params_from_iter(args.iter().map(|a| a.as_ref())), |r| {
                Ok(SaleRow {
                    id: r.get(0)?,
                    invoice_no: r.get(1)?,
                    sale_date: r.get(2)?,
                    customer_name: r.get(3)?,
                    customer_phone: r.get(4)?,
                    item_count: r.get(5)?,
                    subtotal_paisa: r.get(6)?,
                    discount_paisa: r.get(7)?,
                    tax_paisa: r.get(8)?,
                    total_paisa: r.get(9)?,
                    profit_paisa: if show_profit { Some(r.get(10)?) } else { None },
                    payment_method: r.get(11)?,
                    status: r.get(12)?,
                    sold_by: r.get(13)?,
                    created_at: r.get(14)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;

        Ok(Page::new(items, total, page, size))
    })
}

#[derive(Debug, Serialize)]
pub struct SaleItemDetail {
    pub id: i64,
    pub unit_id: i64,
    pub description: String,
    pub sku: Option<String>,
    pub serial_no: Option<String>,
    pub unit_price_paisa: Paisa,
    pub discount_paisa: Paisa,
    pub line_total_paisa: Paisa,
    pub warranty_days: i64,
    pub warranty_until: Option<String>,
    pub is_returned: bool,
    /// What the customer paid for this line after the bill discount and tax,
    /// which is the most that can be refunded for it.
    pub refund_value_paisa: Paisa,
}

/// Everything an invoice needs, including the shop header, in one call.
#[derive(Debug, Serialize)]
pub struct SaleDetail {
    #[serde(flatten)]
    pub sale: SaleRow,
    pub paid_paisa: Paisa,
    pub change_paisa: Paisa,
    pub payment_reference: Option<String>,
    pub notes: Option<String>,
    pub refunded_paisa: Paisa,
    pub items: Vec<SaleItemDetail>,
}

#[tauri::command]
pub fn get_sale(state: State<'_, AppState>, id: i64) -> AppResult<SaleDetail> {
    get_sale_impl(&state, id)
}

pub fn get_sale_impl(state: &AppState, id: i64) -> AppResult<SaleDetail> {
    ensure_db_open(state)?;
    let session = state.current_session()?;
    let show_profit = session.can(perm::REPORTS_PROFIT);

    with_db!(state, |conn| {
        let sale = conn
            .query_row(
                &format!("SELECT s.id, s.invoice_no, s.sale_date, s.customer_name, s.customer_phone,
                        (SELECT count(*) FROM sale_items si WHERE si.sale_id = s.id),
                        s.subtotal_paisa, s.discount_paisa, s.tax_paisa, s.total_paisa,
                        {SALE_PROFIT_SQL},
                        s.payment_method, s.status, u.full_name, s.created_at,
                        s.paid_paisa, s.change_paisa, s.payment_reference, s.notes,
                        COALESCE((SELECT sum(r.refund_paisa) FROM sale_returns r
                                  WHERE r.sale_id = s.id), 0)
                 FROM sales s
                 LEFT JOIN users u ON u.id = s.sold_by
                 WHERE s.id = ?1"),
                params![id],
                |r| {
                    Ok(SaleDetail {
                        sale: SaleRow {
                            id: r.get(0)?,
                            invoice_no: r.get(1)?,
                            sale_date: r.get(2)?,
                            customer_name: r.get(3)?,
                            customer_phone: r.get(4)?,
                            item_count: r.get(5)?,
                            subtotal_paisa: r.get(6)?,
                            discount_paisa: r.get(7)?,
                            tax_paisa: r.get(8)?,
                            total_paisa: r.get(9)?,
                            profit_paisa: if show_profit { Some(r.get(10)?) } else { None },
                            payment_method: r.get(11)?,
                            status: r.get(12)?,
                            sold_by: r.get(13)?,
                            created_at: r.get(14)?,
                        },
                        paid_paisa: r.get(15)?,
                        change_paisa: r.get(16)?,
                        payment_reference: r.get(17)?,
                        notes: r.get(18)?,
                        refunded_paisa: r.get(19)?,
                        items: Vec::new(),
                    })
                },
            )
            .optional()?;
        let mut sale = crate::db::require_found(sale, "Sale")?;
        let values: std::collections::HashMap<i64, Paisa> = line_values(conn, id)?
            .into_iter()
            .map(|v| (v.item_id, v.paid))
            .collect();

        let mut stmt = conn.prepare(
            "SELECT id, unit_id, description, sku, serial_no, unit_price_paisa,
                    discount_paisa, line_total_paisa, warranty_days, warranty_until, is_returned
             FROM sale_items WHERE sale_id = ?1 ORDER BY id",
        )?;
        sale.items = stmt
            .query_map(params![id], |r| {
                let item_id: i64 = r.get(0)?;
                Ok(SaleItemDetail {
                    id: item_id,
                    refund_value_paisa: values.get(&item_id).copied().unwrap_or(0),
                    unit_id: r.get(1)?,
                    description: r.get(2)?,
                    sku: r.get(3)?,
                    serial_no: r.get(4)?,
                    unit_price_paisa: r.get(5)?,
                    discount_paisa: r.get(6)?,
                    line_total_paisa: r.get(7)?,
                    warranty_days: r.get(8)?,
                    warranty_until: r.get(9)?,
                    is_returned: r.get::<_, i64>(10)? != 0,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;

        Ok(sale)
    })
}

/// Cancel a sale outright and put every laptop back in stock.
#[tauri::command]
pub fn void_sale(state: State<'_, AppState>, id: i64, reason: String) -> AppResult<()> {
    void_sale_impl(&state, id, reason)
}

pub fn void_sale_impl(state: &AppState, id: i64, reason: String) -> AppResult<()> {
    let session = state.current_session()?;
    session.require(perm::SALES_VOID)?;
    let reason = reason.trim().to_string();
    if reason.is_empty() {
        return Err(AppError::validation("Give a reason for voiding this sale."));
    }

    with_db!(state, |conn| {
        let row: Option<(String, String, String)> = conn
            .query_row(
                "SELECT status, sale_date, payment_method FROM sales WHERE id = ?1",
                params![id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()?;
        let (status, sale_date, method) = crate::db::require_found(row, "Sale")?;
        if status == "voided" {
            return Err(AppError::conflict("This sale is already voided."));
        }
        if status != "completed" {
            return Err(AppError::conflict(
                "This sale has returns against it. Void is only possible before any return.",
            ));
        }
        if method == "cash" && super::cash::is_day_closed(conn, &sale_date)? {
            return Err(AppError::conflict(
                "The cash of that day is already counted and closed. Record a return instead.",
            ));
        }

        let now = now_iso();
        let tx = conn.transaction()?;
        tx.execute(
            "UPDATE laptop_units SET status = 'in_stock', updated_at = ?1
             WHERE id IN (SELECT unit_id FROM sale_items WHERE sale_id = ?2)",
            params![now, id],
        )?;
        tx.execute(
            "UPDATE sales SET status = 'voided',
                notes = COALESCE(notes || ' | ', '') || 'VOIDED: ' || ?1
             WHERE id = ?2",
            params![reason, id],
        )?;
        tx.commit()?;

        audit(conn, Some(&session), "sale.void", "sale", Some(id), Some(reason));
        Ok(())
    })
}

// ---------------------------------------------------------------------------
// Returns
// ---------------------------------------------------------------------------

#[derive(Debug, Deserialize)]
pub struct ReturnItemInput {
    pub sale_item_id: i64,
    /// False when the laptop comes back broken and should not go back on sale.
    #[serde(default = "default_true")]
    pub restock: bool,
    pub condition_on_return: Option<String>,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Deserialize)]
#[serde(default)]
pub struct ReturnInput {
    pub sale_id: i64,
    pub items: Vec<ReturnItemInput>,
    pub reason: Option<String>,
    pub refund_method: String,
    /// Optional override; defaults to what was paid for the returned lines.
    pub refund_paisa: Option<Paisa>,
    pub notes: Option<String>,
}

impl Default for ReturnInput {
    fn default() -> Self {
        Self {
            sale_id: 0,
            items: Vec::new(),
            reason: None,
            refund_method: "cash".into(),
            refund_paisa: None,
            notes: None,
        }
    }
}

#[tauri::command]
pub fn create_return(state: State<'_, AppState>, input: ReturnInput) -> AppResult<String> {
    create_return_impl(&state, input)
}

pub fn create_return_impl(state: &AppState, input: ReturnInput) -> AppResult<String> {
    let session = state.current_session()?;
    session.require(perm::RETURNS_PROCESS)?;

    if input.items.is_empty() {
        return Err(AppError::validation("Choose at least one item to return."));
    }
    let valid_refunds = ["cash", "bank", "jazzcash", "easypaisa", "exchange"];
    if !valid_refunds.contains(&input.refund_method.as_str()) {
        return Err(AppError::validation("Choose a valid refund method."));
    }

    let now = now_iso();
    let return_date = today_iso();

    with_db!(state, |conn| {
        let sale_status: Option<String> = conn
            .query_row(
                "SELECT status FROM sales WHERE id = ?1",
                params![input.sale_id],
                |r| r.get(0),
            )
            .optional()?;
        let sale_status = crate::db::require_found(sale_status, "Sale")?;
        if sale_status == "voided" {
            return Err(AppError::conflict(
                "This sale was voided, so there is nothing to return.",
            ));
        }

        let tx = conn.transaction()?;
        let return_no = super::next_document_number(&tx, "return_prefix", "return_next_number")?;

        let values = line_values(&tx, input.sale_id)?;
        let mut computed_refund: Paisa = 0;
        let mut computed_tax: Paisa = 0;
        let mut returned_cost: Paisa = 0;
        let mut rows = Vec::new();
        let mut seen = std::collections::HashSet::new();

        for item in &input.items {
            let found: Option<(i64, Paisa, i64, i64)> = tx
                .query_row(
                    "SELECT unit_id, cost_paisa, is_returned, sale_id
                     FROM sale_items WHERE id = ?1",
                    params![item.sale_item_id],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
                )
                .optional()?;
            let (unit_id, cost, is_returned, sale_id) =
                crate::db::require_found(found, "Sale item")?;

            if sale_id != input.sale_id {
                return Err(AppError::validation(
                    "One of the items does not belong to this invoice.",
                ));
            }
            if is_returned != 0 || !seen.insert(item.sale_item_id) {
                return Err(AppError::conflict(
                    "One of these items has already been returned.",
                ));
            }
            let value = values
                .iter()
                .find(|v| v.item_id == item.sale_item_id)
                .ok_or_else(|| AppError::not_found("Sale item was not found."))?;
            computed_refund += value.paid;
            computed_tax += value.tax;
            returned_cost += cost;
            rows.push((item, unit_id, value.paid));
        }

        let refund_total = input.refund_paisa.unwrap_or(computed_refund);
        if refund_total < 0 || refund_total > computed_refund {
            return Err(AppError::validation(format!(
                "The refund cannot be more than what was paid for these items ({}).",
                crate::money::paisa_to_string(computed_refund)
            )));
        }
        // A reduced refund gives back a matching part of the tax.
        let refund_tax = if computed_refund > 0 {
            (computed_tax as i128 * refund_total as i128 / computed_refund as i128) as Paisa
        } else {
            0
        };
        let shares = allocate(
            refund_total,
            &rows.iter().map(|(_, _, paid)| *paid).collect::<Vec<_>>(),
        );

        tx.execute(
            "INSERT INTO sale_returns
                (return_no, sale_id, return_date, reason, refund_paisa, refund_method, notes,
                 processed_by, created_at, tax_paisa, cost_paisa)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
            params![
                return_no,
                input.sale_id,
                return_date,
                clean(input.reason.clone()),
                refund_total,
                input.refund_method,
                clean(input.notes.clone()),
                session.user_id,
                now,
                refund_tax,
                returned_cost,
            ],
        )?;
        let return_id = tx.last_insert_rowid();

        for ((item, unit_id, _), share) in rows.iter().zip(shares) {
            tx.execute(
                "INSERT INTO return_items
                    (return_id, sale_item_id, unit_id, refund_paisa, restocked, condition_on_return)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                params![
                    return_id,
                    item.sale_item_id,
                    unit_id,
                    share,
                    item.restock as i64,
                    clean(item.condition_on_return.clone()),
                ],
            )?;
            tx.execute(
                "UPDATE sale_items SET is_returned = 1 WHERE id = ?1",
                params![item.sale_item_id],
            )?;

            // A restocked laptop becomes sellable again; otherwise it is parked
            // as damaged for the damages screen to deal with.
            let new_status = if item.restock { "in_stock" } else { "damaged" };
            tx.execute(
                "UPDATE laptop_units SET status = ?1, updated_at = ?2 WHERE id = ?3",
                params![new_status, now, unit_id],
            )?;
            if !item.restock {
                tx.execute(
                    "INSERT INTO damages
                        (unit_id, reported_date, damage_type, severity, description, action,
                         reported_by, created_at)
                     VALUES (?1, ?2, 'Returned', 'minor', ?3, 'repair', ?4, ?5)",
                    params![
                        unit_id,
                        return_date,
                        clean(item.condition_on_return.clone())
                            .or_else(|| clean(input.reason.clone()))
                            .unwrap_or_else(|| "Came back damaged from a customer.".into()),
                        session.user_id,
                        now,
                    ],
                )?;
            }
        }

        // Fully returned or only partly?
        let (total_items, returned_items): (i64, i64) = tx.query_row(
            "SELECT count(*), COALESCE(sum(is_returned), 0) FROM sale_items WHERE sale_id = ?1",
            params![input.sale_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        let new_sale_status = if returned_items >= total_items {
            "returned"
        } else {
            "partially_returned"
        };
        tx.execute(
            "UPDATE sales SET status = ?1 WHERE id = ?2",
            params![new_sale_status, input.sale_id],
        )?;

        tx.commit()?;

        audit(
            conn,
            Some(&session),
            "return.create",
            "sale_return",
            Some(return_id),
            Some(format!("{return_no}: {} item(s)", rows.len())),
        );

        Ok(return_no)
    })
}

#[derive(Debug, Serialize)]
pub struct ReturnRow {
    pub id: i64,
    pub return_no: String,
    pub sale_id: i64,
    pub invoice_no: String,
    pub return_date: String,
    pub reason: Option<String>,
    pub refund_paisa: Paisa,
    pub refund_method: String,
    pub item_count: i64,
    pub processed_by: Option<String>,
    pub customer_name: Option<String>,
}

#[tauri::command]
pub fn list_returns(
    state: State<'_, AppState>,
    from_date: Option<String>,
    to_date: Option<String>,
    page: Option<i64>,
    page_size: Option<i64>,
) -> AppResult<Page<ReturnRow>> {
    ensure_db_open(&state)?;
    state.current_session()?;
    let (page_no, size, offset) = paging(page, page_size);

    let mut where_parts: Vec<String> = vec!["1 = 1".into()];
    let mut args: Vec<Box<dyn ToSql>> = Vec::new();
    if let Some(from) = clean(from_date) {
        where_parts.push("r.return_date >= ?".into());
        args.push(Box::new(from));
    }
    if let Some(to) = clean(to_date) {
        where_parts.push("r.return_date <= ?".into());
        args.push(Box::new(to));
    }
    let where_sql = where_parts.join(" AND ");

    with_db!(state, |conn| {
        let total: i64 = conn.query_row(
            &format!("SELECT count(*) FROM sale_returns r WHERE {where_sql}"),
            params_from_iter(args.iter().map(|a| a.as_ref())),
            |r| r.get(0),
        )?;

        let mut stmt = conn.prepare(&format!(
            "SELECT r.id, r.return_no, r.sale_id, s.invoice_no, r.return_date, r.reason,
                    r.refund_paisa, r.refund_method,
                    (SELECT count(*) FROM return_items ri WHERE ri.return_id = r.id),
                    u.full_name, s.customer_name
             FROM sale_returns r
             JOIN sales s ON s.id = r.sale_id
             LEFT JOIN users u ON u.id = r.processed_by
             WHERE {where_sql}
             ORDER BY r.return_date DESC, r.id DESC
             LIMIT {size} OFFSET {offset}"
        ))?;
        let items = stmt
            .query_map(params_from_iter(args.iter().map(|a| a.as_ref())), |r| {
                Ok(ReturnRow {
                    id: r.get(0)?,
                    return_no: r.get(1)?,
                    sale_id: r.get(2)?,
                    invoice_no: r.get(3)?,
                    return_date: r.get(4)?,
                    reason: r.get(5)?,
                    refund_paisa: r.get(6)?,
                    refund_method: r.get(7)?,
                    item_count: r.get(8)?,
                    processed_by: r.get(9)?,
                    customer_name: r.get(10)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;

        Ok(Page::new(items, total, page_no, size))
    })
}

// ---------------------------------------------------------------------------
// Damages
// ---------------------------------------------------------------------------

#[derive(Debug, Deserialize)]
#[serde(default)]
pub struct DamageInput {
    pub unit_id: i64,
    pub damage_type: String,
    pub severity: String,
    pub description: Option<String>,
    pub estimated_loss_paisa: Paisa,
    pub repair_cost_paisa: Paisa,
    pub action: String,
}

impl Default for DamageInput {
    fn default() -> Self {
        Self {
            unit_id: 0,
            damage_type: "physical".into(),
            severity: "minor".into(),
            description: None,
            estimated_loss_paisa: 0,
            repair_cost_paisa: 0,
            action: "repair".into(),
        }
    }
}

#[tauri::command]
pub fn record_damage(state: State<'_, AppState>, input: DamageInput) -> AppResult<i64> {
    record_damage_impl(&state, input)
}

pub fn record_damage_impl(state: &AppState, input: DamageInput) -> AppResult<i64> {
    let session = state.current_session()?;
    session.require(perm::DAMAGES_MANAGE)?;

    if !["minor", "major", "total"].contains(&input.severity.as_str()) {
        return Err(AppError::validation("Choose a valid severity."));
    }
    if !["repair", "write_off", "sell_as_is", "claim_supplier"].contains(&input.action.as_str()) {
        return Err(AppError::validation("Choose a valid action."));
    }

    if input.estimated_loss_paisa < 0 || input.repair_cost_paisa < 0 {
        return Err(AppError::validation("Amounts cannot be negative."));
    }

    let now = now_iso();
    let today = today_iso();
    let write_off = input.action == "write_off";

    with_db!(state, |conn| {
        let unit: Option<(String, String, Paisa)> = conn
            .query_row(
                "SELECT sku, status, cost_paisa + extra_cost_paisa FROM laptop_units WHERE id = ?1",
                params![input.unit_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()?;
        let (sku, status, cost) = crate::db::require_found(unit, "Laptop")?;
        match status.as_str() {
            "sold" => {
                return Err(AppError::conflict(
                    "This laptop is sold. Process a return first if it came back damaged.",
                ))
            }
            "written_off" => {
                return Err(AppError::conflict("This laptop is already written off."))
            }
            _ => {}
        }
        let open: i64 = conn.query_row(
            "SELECT count(*) FROM damages WHERE unit_id = ?1 AND resolved = 0",
            params![input.unit_id],
            |r| r.get(0),
        )?;
        if open > 0 {
            return Err(AppError::conflict(
                "This laptop already has an open damage report. Resolve that one first.",
            ));
        }

        // Writing a laptop off loses everything spent on it, unless part of
        // that was recovered and a smaller loss was entered.
        let loss = if write_off && input.estimated_loss_paisa == 0 {
            cost + input.repair_cost_paisa
        } else {
            input.estimated_loss_paisa
        };

        let tx = conn.transaction()?;
        tx.execute(
            "INSERT INTO damages
                (unit_id, reported_date, damage_type, severity, description,
                 estimated_loss_paisa, repair_cost_paisa, action, reported_by, created_at,
                 resolved, written_off_date)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
            params![
                input.unit_id,
                today,
                input.damage_type.trim(),
                input.severity,
                clean(input.description.clone()),
                loss,
                input.repair_cost_paisa,
                input.action,
                session.user_id,
                now,
                write_off as i64,
                write_off.then_some(&today),
            ],
        )?;
        let damage_id = tx.last_insert_rowid();

        // A written-off laptop leaves stock entirely; anything else is simply
        // held back from sale until it is resolved.
        let unit_status = if write_off {
            "written_off"
        } else {
            "damaged"
        };
        tx.execute(
            "UPDATE laptop_units SET status = ?1, updated_at = ?2 WHERE id = ?3",
            params![unit_status, now, input.unit_id],
        )?;
        tx.commit()?;

        audit(
            conn,
            Some(&session),
            "damage.record",
            "damage",
            Some(damage_id),
            Some(format!("{sku}: {}", input.damage_type)),
        );
        Ok(damage_id)
    })
}

#[derive(Debug, Serialize)]
pub struct DamageRow {
    pub id: i64,
    pub unit_id: i64,
    pub sku: String,
    pub title: String,
    pub serial_no: Option<String>,
    pub reported_date: String,
    pub damage_type: String,
    pub severity: String,
    pub description: Option<String>,
    pub estimated_loss_paisa: Paisa,
    pub repair_cost_paisa: Paisa,
    pub action: String,
    pub resolved: bool,
    pub resolution_notes: Option<String>,
    pub unit_status: String,
    pub reported_by: Option<String>,
}

#[tauri::command]
pub fn list_damages(
    state: State<'_, AppState>,
    include_resolved: Option<bool>,
    page: Option<i64>,
    page_size: Option<i64>,
) -> AppResult<Page<DamageRow>> {
    list_damages_impl(&state, include_resolved, page, page_size)
}

pub fn list_damages_impl(
    state: &AppState,
    include_resolved: Option<bool>,
    page: Option<i64>,
    page_size: Option<i64>,
) -> AppResult<Page<DamageRow>> {
    ensure_db_open(state)?;
    state.current_session()?.require(perm::DAMAGES_MANAGE)?;
    let (page_no, size, offset) = paging(page, page_size);
    let where_sql = if include_resolved.unwrap_or(false) {
        "1 = 1"
    } else {
        "d.resolved = 0"
    };

    with_db!(state, |conn| {
        let total: i64 = conn.query_row(
            &format!("SELECT count(*) FROM damages d WHERE {where_sql}"),
            [],
            |r| r.get(0),
        )?;

        let mut stmt = conn.prepare(&format!(
            "SELECT d.id, d.unit_id, u.sku, b.name || ' ' || u.series, u.serial_no,
                    d.reported_date, d.damage_type, d.severity, d.description,
                    d.estimated_loss_paisa, d.repair_cost_paisa, d.action, d.resolved,
                    d.resolution_notes, u.status, us.full_name
             FROM damages d
             JOIN laptop_units u ON u.id = d.unit_id
             JOIN brands b ON b.id = u.brand_id
             LEFT JOIN users us ON us.id = d.reported_by
             WHERE {where_sql}
             ORDER BY d.reported_date DESC, d.id DESC
             LIMIT {size} OFFSET {offset}"
        ))?;
        let items = stmt
            .query_map([], |r| {
                Ok(DamageRow {
                    id: r.get(0)?,
                    unit_id: r.get(1)?,
                    sku: r.get(2)?,
                    title: r.get(3)?,
                    serial_no: r.get(4)?,
                    reported_date: r.get(5)?,
                    damage_type: r.get(6)?,
                    severity: r.get(7)?,
                    description: r.get(8)?,
                    estimated_loss_paisa: r.get(9)?,
                    repair_cost_paisa: r.get(10)?,
                    action: r.get(11)?,
                    resolved: r.get::<_, i64>(12)? != 0,
                    resolution_notes: r.get(13)?,
                    unit_status: r.get(14)?,
                    reported_by: r.get(15)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;

        Ok(Page::new(items, total, page_no, size))
    })
}

#[tauri::command]
pub fn resolve_damage(
    state: State<'_, AppState>,
    id: i64,
    resolution_notes: Option<String>,
    return_to_stock: bool,
    repair_cost_paisa: Option<Paisa>,
    loss_paisa: Option<Paisa>,
) -> AppResult<()> {
    resolve_damage_impl(
        &state,
        id,
        resolution_notes,
        return_to_stock,
        repair_cost_paisa,
        loss_paisa,
    )
}

pub fn resolve_damage_impl(
    state: &AppState,
    id: i64,
    resolution_notes: Option<String>,
    return_to_stock: bool,
    repair_cost_paisa: Option<Paisa>,
    loss_paisa: Option<Paisa>,
) -> AppResult<()> {
    let session = state.current_session()?;
    session.require(perm::DAMAGES_MANAGE)?;
    if repair_cost_paisa.unwrap_or(0) < 0 || loss_paisa.unwrap_or(0) < 0 {
        return Err(AppError::validation("Amounts cannot be negative."));
    }

    let now = now_iso();

    with_db!(state, |conn| {
        let row: Option<(i64, i64, Paisa, Paisa)> = conn
            .query_row(
                "SELECT d.unit_id, d.resolved, d.repair_cost_paisa,
                        u.cost_paisa + u.extra_cost_paisa
                 FROM damages d JOIN laptop_units u ON u.id = d.unit_id WHERE d.id = ?1",
                params![id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .optional()?;
        let (unit_id, resolved, recorded_repair, cost) =
            crate::db::require_found(row, "Damage record")?;
        if resolved != 0 {
            return Err(AppError::conflict("This damage report is already resolved."));
        }
        let repair = repair_cost_paisa.unwrap_or(recorded_repair);

        let tx = conn.transaction()?;
        tx.execute(
            "UPDATE damages SET resolved = 1, resolution_notes = ?1, repair_cost_paisa = ?2
             WHERE id = ?3",
            params![clean(resolution_notes.clone()), repair, id],
        )?;

        if return_to_stock {
            // Repair costs raise the unit's cost basis so profit stays honest.
            tx.execute(
                "UPDATE laptop_units
                 SET status = 'in_stock', extra_cost_paisa = extra_cost_paisa + ?1,
                     updated_at = ?2
                 WHERE id = ?3",
                params![repair, now, unit_id],
            )?;
        } else {
            tx.execute(
                "UPDATE damages SET action = 'write_off', written_off_date = ?1,
                    estimated_loss_paisa = ?2
                 WHERE id = ?3",
                params![today_iso(), loss_paisa.unwrap_or(cost + repair), id],
            )?;
            tx.execute(
                "UPDATE laptop_units SET status = 'written_off', updated_at = ?1 WHERE id = ?2",
                params![now, unit_id],
            )?;
        }
        tx.commit()?;

        audit(conn, Some(&session), "damage.resolve", "damage", Some(id), None);
        Ok(())
    })
}

/// Take back a write-off made by mistake: the laptop returns to the damaged
/// list with its report open again, and the loss is no longer counted.
#[tauri::command]
pub fn undo_write_off(state: State<'_, AppState>, id: i64) -> AppResult<()> {
    undo_write_off_impl(&state, id)
}

pub fn undo_write_off_impl(state: &AppState, id: i64) -> AppResult<()> {
    let session = state.current_session()?;
    session.require(perm::DAMAGES_MANAGE)?;

    with_db!(state, |conn| {
        let tx = conn.transaction()?;
        let changed = tx.execute(
            "UPDATE laptop_units SET status = 'damaged', updated_at = ?1
             WHERE status = 'written_off'
               AND id = (SELECT unit_id FROM damages
                         WHERE id = ?2 AND written_off_date IS NOT NULL)",
            params![now_iso(), id],
        )?;
        if changed != 1 {
            return Err(AppError::conflict("This laptop is not written off."));
        }
        tx.execute(
            "UPDATE damages SET resolved = 0, action = 'repair', written_off_date = NULL,
                estimated_loss_paisa = 0
             WHERE id = ?1",
            params![id],
        )?;
        tx.commit()?;
        audit(conn, Some(&session), "damage.undo_write_off", "damage", Some(id), None);
        Ok(())
    })
}
