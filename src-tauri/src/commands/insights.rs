//! Dashboard, reports, notifications and global search.

use rusqlite::params;
use serde::Serialize;
use std::collections::{BTreeMap, HashMap};
use tauri::State;

use super::{like_pattern, push_notification, setup::ensure_db_open};
use crate::db::today_iso;
use crate::error::{AppError, AppResult};
use crate::money::{allocate, Paisa};
use crate::state::{perm, AppState};
use crate::with_db;

// ---------------------------------------------------------------------------
// Dashboard
// ---------------------------------------------------------------------------

#[derive(Debug, Serialize)]
pub struct TrendPoint {
    pub date: String,
    pub total_paisa: Paisa,
    pub count: i64,
}

#[derive(Debug, Serialize)]
pub struct BrandSlice {
    pub brand: String,
    pub count: i64,
    pub total_paisa: Paisa,
}

#[derive(Debug, Serialize)]
pub struct RecentSale {
    pub id: i64,
    pub invoice_no: String,
    pub sale_date: String,
    pub customer_name: Option<String>,
    pub total_paisa: Paisa,
    pub item_count: i64,
}

#[derive(Debug, Serialize)]
pub struct Dashboard {
    pub today_sales_paisa: Paisa,
    pub today_sale_count: i64,
    pub month_sales_paisa: Paisa,
    pub month_profit_paisa: Option<Paisa>,
    pub month_expenses_paisa: Option<Paisa>,
    pub stock_count: i64,
    pub stock_cost_value_paisa: Option<Paisa>,
    pub stock_retail_value_paisa: Paisa,
    pub sold_this_month: i64,
    pub dead_stock_count: i64,
    pub damaged_count: i64,
    pub unpaid_bills_count: i64,
    pub unpaid_bills_paisa: Paisa,
    pub pending_maintenance: i64,
    pub unread_notifications: i64,
    pub sales_trend: Vec<TrendPoint>,
    pub top_brands: Vec<BrandSlice>,
    pub recent_sales: Vec<RecentSale>,
}

#[tauri::command]
pub fn dashboard(state: State<'_, AppState>) -> AppResult<Dashboard> {
    dashboard_impl(&state)
}

pub fn dashboard_impl(state: &AppState) -> AppResult<Dashboard> {
    ensure_db_open(state)?;
    let session = state.current_session()?;
    let show_money = session.can(perm::REPORTS_PROFIT);
    let show_cost = session.can(perm::COST_VIEW);

    with_db!(state, |conn| {
        let today = today_iso();
        let month_start = format!("{}-01", &today[..7]);

        let (today_sales_paisa, today_sale_count): (Paisa, i64) = conn.query_row(
            "SELECT COALESCE(sum(total_paisa), 0), count(*)
             FROM sales WHERE sale_date = ?1 AND status <> 'voided'",
            params![today],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;

        let (month_sales_paisa, month_profit): (Paisa, Paisa) = conn.query_row(
            "SELECT COALESCE(sum(total_paisa), 0),
                    COALESCE(sum(total_paisa - tax_paisa - cost_total_paisa), 0)
             FROM sales WHERE sale_date >= ?1 AND status <> 'voided'",
            params![month_start],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;

        // Returned laptops undo the profit made on them, in the month they
        // come back.
        let month_profit = month_profit + returns_effect(conn, &month_start, "9999-12-31")?;

        let month_expenses: Paisa = conn.query_row(
            "SELECT COALESCE(sum(amount_paisa), 0) FROM expenses WHERE expense_date >= ?1",
            params![month_start],
            |r| r.get(0),
        )?;

        let (stock_count, stock_cost, stock_retail): (i64, Paisa, Paisa) = conn.query_row(
            "SELECT count(*), COALESCE(sum(cost_paisa + extra_cost_paisa), 0),
                    COALESCE(sum(price_paisa), 0)
             FROM laptop_units WHERE status = 'in_stock'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )?;

        let sold_this_month: i64 = conn.query_row(
            "SELECT count(*) FROM sale_items si JOIN sales s ON s.id = si.sale_id
             WHERE s.sale_date >= ?1 AND s.status <> 'voided' AND si.is_returned = 0",
            params![month_start],
            |r| r.get(0),
        )?;

        let aging_days: i64 = conn.query_row(
            "SELECT aging_days FROM shop_settings WHERE id = 1",
            [],
            |r| r.get(0),
        )?;
        let dead_stock_count: i64 = conn.query_row(
            "SELECT count(*) FROM laptop_units
             WHERE status = 'in_stock'
               AND julianday(date('now', 'localtime')) - julianday(date(created_at)) >= ?1",
            params![aging_days],
            |r| r.get(0),
        )?;

        let damaged_count: i64 = conn.query_row(
            "SELECT count(*) FROM laptop_units WHERE status = 'damaged'",
            [],
            |r| r.get(0),
        )?;

        let (unpaid_bills_count, unpaid_bills_paisa): (i64, Paisa) = conn.query_row(
            "SELECT count(*), COALESCE(sum(amount_paisa - paid_paisa), 0)
             FROM bills WHERE status <> 'paid'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;

        let pending_maintenance: i64 = conn.query_row(
            "SELECT count(*) FROM maintenance_tasks WHERE status = 'pending'",
            [],
            |r| r.get(0),
        )?;

        let unread_notifications: i64 = conn.query_row(
            "SELECT count(*) FROM notifications WHERE is_read = 0",
            [],
            |r| r.get(0),
        )?;

        // Last 14 days, including days with no sales so the chart has no gaps.
        let mut trend_stmt = conn.prepare(
            "SELECT sale_date, COALESCE(sum(total_paisa), 0), count(*)
             FROM sales
             WHERE sale_date >= date('now', 'localtime', '-13 days') AND status <> 'voided'
             GROUP BY sale_date",
        )?;
        let found: std::collections::HashMap<String, (Paisa, i64)> = trend_stmt
            .query_map([], |r| {
                Ok((r.get::<_, String>(0)?, (r.get(1)?, r.get(2)?)))
            })?
            .collect::<Result<_, _>>()?;

        let mut sales_trend = Vec::with_capacity(14);
        for offset in (0..14).rev() {
            let date: String = conn.query_row(
                "SELECT date('now', 'localtime', '-' || ?1 || ' days')",
                params![offset],
                |r| r.get(0),
            )?;
            let (total_paisa, count) = found.get(&date).copied().unwrap_or((0, 0));
            sales_trend.push(TrendPoint {
                date,
                total_paisa,
                count,
            });
        }

        let mut brand_stmt = conn.prepare(
            "SELECT b.name, count(*), COALESCE(sum(si.line_total_paisa), 0)
             FROM sale_items si
             JOIN sales s ON s.id = si.sale_id
             JOIN laptop_units u ON u.id = si.unit_id
             JOIN brands b ON b.id = u.brand_id
             WHERE s.sale_date >= ?1 AND s.status <> 'voided' AND si.is_returned = 0
             GROUP BY b.name
             ORDER BY 3 DESC
             LIMIT 6",
        )?;
        let top_brands = brand_stmt
            .query_map(params![month_start], |r| {
                Ok(BrandSlice {
                    brand: r.get(0)?,
                    count: r.get(1)?,
                    total_paisa: r.get(2)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;

        let mut recent_stmt = conn.prepare(
            "SELECT s.id, s.invoice_no, s.sale_date, s.customer_name, s.total_paisa,
                    (SELECT count(*) FROM sale_items si WHERE si.sale_id = s.id)
             FROM sales s
             WHERE s.status <> 'voided'
             ORDER BY s.id DESC LIMIT 6",
        )?;
        let recent_sales = recent_stmt
            .query_map([], |r| {
                Ok(RecentSale {
                    id: r.get(0)?,
                    invoice_no: r.get(1)?,
                    sale_date: r.get(2)?,
                    customer_name: r.get(3)?,
                    total_paisa: r.get(4)?,
                    item_count: r.get(5)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;

        Ok(Dashboard {
            today_sales_paisa,
            today_sale_count,
            month_sales_paisa,
            month_profit_paisa: show_money.then_some(month_profit),
            month_expenses_paisa: show_money.then_some(month_expenses),
            stock_count,
            stock_cost_value_paisa: show_cost.then_some(stock_cost),
            stock_retail_value_paisa: stock_retail,
            sold_this_month,
            dead_stock_count,
            damaged_count,
            unpaid_bills_count,
            unpaid_bills_paisa,
            pending_maintenance,
            unread_notifications,
            sales_trend,
            top_brands,
            recent_sales,
        })
    })
}

// ---------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------

/// How returns in a period change profit: the refund goes out, while the tax
/// inside it and the cost of the laptops come back. Usually negative.
fn returns_effect(conn: &rusqlite::Connection, from: &str, to: &str) -> AppResult<Paisa> {
    Ok(conn.query_row(
        "SELECT COALESCE(sum(tax_paisa + cost_paisa - refund_paisa), 0)
         FROM sale_returns WHERE return_date BETWEEN ?1 AND ?2",
        params![from, to],
        |r| r.get(0),
    )?)
}

#[derive(Debug, Default, Serialize)]
pub struct PeriodRow {
    pub period: String,
    pub count: i64,
    pub subtotal_paisa: Paisa,
    pub discount_paisa: Paisa,
    pub tax_paisa: Paisa,
    pub total_paisa: Paisa,
    /// Money given back in this period, whenever the sale was made.
    pub refunds_paisa: Paisa,
    pub profit_paisa: Option<Paisa>,
}

#[derive(Debug, Serialize)]
pub struct SalesReport {
    pub rows: Vec<PeriodRow>,
    pub total_paisa: Paisa,
    pub refunds_paisa: Paisa,
    pub count: i64,
    pub by_payment_method: Vec<(String, i64, Paisa)>,
}

/// How many characters of an ISO date name the period.
fn period_length(group_by: &str) -> usize {
    match group_by {
        "month" => 7,
        "year" => 4,
        _ => 10,
    }
}

#[tauri::command]
pub fn sales_report(
    state: State<'_, AppState>,
    from_date: String,
    to_date: String,
    group_by: Option<String>,
) -> AppResult<SalesReport> {
    sales_report_impl(&state, from_date, to_date, group_by)
}

pub fn sales_report_impl(
    state: &AppState,
    from_date: String,
    to_date: String,
    group_by: Option<String>,
) -> AppResult<SalesReport> {
    ensure_db_open(state)?;
    let session = state.current_session()?;
    session.require(perm::REPORTS_VIEW)?;
    let show_profit = session.can(perm::REPORTS_PROFIT);
    let length = period_length(group_by.as_deref().unwrap_or("day"));

    with_db!(state, |conn| {
        let mut stmt = conn.prepare(&format!(
            "SELECT substr(s.sale_date, 1, {length}) AS period, count(*),
                    COALESCE(sum(s.subtotal_paisa), 0), COALESCE(sum(s.discount_paisa), 0),
                    COALESCE(sum(s.tax_paisa), 0), COALESCE(sum(s.total_paisa), 0),
                    COALESCE(sum(s.total_paisa - s.tax_paisa - s.cost_total_paisa), 0)
             FROM sales s
             WHERE s.sale_date BETWEEN ?1 AND ?2 AND s.status <> 'voided'
             GROUP BY period ORDER BY period"
        ))?;
        let mut periods: BTreeMap<String, PeriodRow> = stmt
            .query_map(params![from_date, to_date], |r| {
                let period: String = r.get(0)?;
                Ok((
                    period.clone(),
                    PeriodRow {
                        period,
                        count: r.get(1)?,
                        subtotal_paisa: r.get(2)?,
                        discount_paisa: r.get(3)?,
                        tax_paisa: r.get(4)?,
                        total_paisa: r.get(5)?,
                        refunds_paisa: 0,
                        profit_paisa: if show_profit { Some(r.get(6)?) } else { None },
                    },
                ))
            })?
            .collect::<Result<_, _>>()?;

        let mut return_stmt = conn.prepare(&format!(
            "SELECT substr(return_date, 1, {length}) AS period, sum(refund_paisa),
                    sum(tax_paisa + cost_paisa - refund_paisa)
             FROM sale_returns WHERE return_date BETWEEN ?1 AND ?2 GROUP BY period"
        ))?;
        let returns: Vec<(String, Paisa, Paisa)> = return_stmt
            .query_map(params![from_date, to_date], |r| {
                Ok((r.get(0)?, r.get(1)?, r.get(2)?))
            })?
            .collect::<Result<_, _>>()?;
        let mut refunds_paisa = 0;
        for (period, refunded, effect) in returns {
            let row = periods.entry(period.clone()).or_insert_with(|| PeriodRow {
                period,
                profit_paisa: show_profit.then_some(0),
                ..Default::default()
            });
            row.refunds_paisa += refunded;
            row.profit_paisa = row.profit_paisa.map(|p| p + effect);
            refunds_paisa += refunded;
        }
        let rows: Vec<PeriodRow> = periods.into_values().collect();

        let (count, total_paisa): (i64, Paisa) = conn.query_row(
            "SELECT count(*), COALESCE(sum(total_paisa), 0) FROM sales
             WHERE sale_date BETWEEN ?1 AND ?2 AND status <> 'voided'",
            params![from_date, to_date],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;

        let mut pay_stmt = conn.prepare(
            "SELECT payment_method, count(*), COALESCE(sum(total_paisa), 0)
             FROM sales WHERE sale_date BETWEEN ?1 AND ?2 AND status <> 'voided'
             GROUP BY payment_method ORDER BY 3 DESC",
        )?;
        let by_payment_method = pay_stmt
            .query_map(params![from_date, to_date], |r| {
                Ok((r.get(0)?, r.get(1)?, r.get(2)?))
            })?
            .collect::<Result<Vec<_>, _>>()?;

        Ok(SalesReport {
            rows,
            total_paisa,
            refunds_paisa,
            count,
            by_payment_method,
        })
    })
}

#[derive(Debug, Serialize)]
pub struct ProfitRow {
    pub label: String,
    pub units_sold: i64,
    pub revenue_paisa: Paisa,
    pub cost_paisa: Paisa,
    pub profit_paisa: Paisa,
    /// Margin in basis points, so the UI can render 17.50% exactly.
    pub margin_bp: i64,
}

#[tauri::command]
pub fn profit_report(
    state: State<'_, AppState>,
    from_date: String,
    to_date: String,
    group_by: Option<String>,
) -> AppResult<Vec<ProfitRow>> {
    profit_report_impl(&state, from_date, to_date, group_by)
}

/// Profit on the laptops sold in a period that the customers kept.
pub fn profit_report_impl(
    state: &AppState,
    from_date: String,
    to_date: String,
    group_by: Option<String>,
) -> AppResult<Vec<ProfitRow>> {
    ensure_db_open(state)?;
    state.current_session()?.require(perm::REPORTS_PROFIT)?;

    // Only whitelisted groupings reach SQL.
    let label = match group_by.as_deref().unwrap_or("brand") {
        "condition" => "u.condition",
        "month" => "substr(s.sale_date, 1, 7)",
        "seller" => "COALESCE(us.full_name, 'Unknown')",
        _ => "b.name",
    };

    with_db!(state, |conn| {
        let mut stmt = conn.prepare(&format!(
            "SELECT s.id, s.discount_paisa, {label}, si.line_total_paisa, si.cost_paisa,
                    si.is_returned
             FROM sale_items si
             JOIN sales s ON s.id = si.sale_id
             JOIN laptop_units u ON u.id = si.unit_id
             JOIN brands b ON b.id = u.brand_id
             LEFT JOIN users us ON us.id = s.sold_by
             WHERE s.sale_date BETWEEN ?1 AND ?2 AND s.status <> 'voided'
             ORDER BY s.id, si.id"
        ))?;
        struct Line {
            sale_id: i64,
            bill_discount: Paisa,
            label: String,
            amount: Paisa,
            cost: Paisa,
            returned: bool,
        }
        let lines: Vec<Line> = stmt
            .query_map(params![from_date, to_date], |r| {
                Ok(Line {
                    sale_id: r.get(0)?,
                    bill_discount: r.get(1)?,
                    label: r.get(2)?,
                    amount: r.get(3)?,
                    cost: r.get(4)?,
                    returned: r.get::<_, i64>(5)? != 0,
                })
            })?
            .collect::<Result<_, _>>()?;

        // (units, revenue, cost) per label. The bill discount belongs to every
        // laptop on the invoice, so each line carries its share of it.
        let mut totals: HashMap<String, (i64, Paisa, Paisa)> = HashMap::new();
        for sale in lines.chunk_by(|a, b| a.sale_id == b.sale_id) {
            let weights: Vec<Paisa> = sale.iter().map(|l| l.amount).collect();
            let discounts = allocate(sale[0].bill_discount, &weights);
            for (line, discount) in sale.iter().zip(discounts) {
                if line.returned {
                    continue;
                }
                let entry = totals.entry(line.label.clone()).or_default();
                entry.0 += 1;
                entry.1 += line.amount - discount;
                entry.2 += line.cost;
            }
        }

        let mut rows: Vec<ProfitRow> = totals
            .into_iter()
            .map(|(label, (units_sold, revenue, cost))| {
                let profit = revenue - cost;
                ProfitRow {
                    label,
                    units_sold,
                    revenue_paisa: revenue,
                    cost_paisa: cost,
                    profit_paisa: profit,
                    margin_bp: if revenue > 0 {
                        (profit as i128 * 10_000 / revenue as i128) as i64
                    } else {
                        0
                    },
                }
            })
            .collect();
        rows.sort_by(|a, b| {
            b.revenue_paisa
                .cmp(&a.revenue_paisa)
                .then_with(|| a.label.cmp(&b.label))
        });
        Ok(rows)
    })
}

#[derive(Debug, Serialize)]
pub struct InventoryReport {
    /// Brand, laptops, cost, retail value. Costs need `cost.view`.
    pub by_brand: Vec<(String, i64, Option<Paisa>, Paisa)>,
    pub by_condition: Vec<(String, i64, Paisa)>,
    pub by_status: Vec<(String, i64)>,
    /// Stock split into age buckets, to expose money sitting on the shelf.
    pub aging: Vec<(String, i64, Paisa)>,
    pub total_units: i64,
    pub total_cost_paisa: Option<Paisa>,
    pub total_retail_paisa: Paisa,
}

#[tauri::command]
pub fn inventory_report(state: State<'_, AppState>) -> AppResult<InventoryReport> {
    inventory_report_impl(&state)
}

pub fn inventory_report_impl(state: &AppState) -> AppResult<InventoryReport> {
    ensure_db_open(state)?;
    let session = state.current_session()?;
    session.require(perm::REPORTS_VIEW)?;
    let show_cost = session.can(perm::COST_VIEW);

    with_db!(state, |conn| {
        let mut brand_stmt = conn.prepare(
            "SELECT b.name, count(*), COALESCE(sum(u.cost_paisa + u.extra_cost_paisa), 0),
                    COALESCE(sum(u.price_paisa), 0)
             FROM laptop_units u JOIN brands b ON b.id = u.brand_id
             WHERE u.status = 'in_stock'
             GROUP BY b.name ORDER BY 2 DESC",
        )?;
        let by_brand = brand_stmt
            .query_map([], |r| {
                let cost = if show_cost { Some(r.get(2)?) } else { None };
                Ok((r.get(0)?, r.get(1)?, cost, r.get(3)?))
            })?
            .collect::<Result<Vec<_>, _>>()?;

        let mut cond_stmt = conn.prepare(
            "SELECT condition, count(*), COALESCE(sum(price_paisa), 0)
             FROM laptop_units WHERE status = 'in_stock'
             GROUP BY condition ORDER BY 2 DESC",
        )?;
        let by_condition = cond_stmt
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
            .collect::<Result<Vec<_>, _>>()?;

        let mut status_stmt = conn.prepare(
            "SELECT status, count(*) FROM laptop_units GROUP BY status ORDER BY 2 DESC",
        )?;
        let by_status = status_stmt
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect::<Result<Vec<_>, _>>()?;

        let mut aging_stmt = conn.prepare(
            "SELECT CASE
                        WHEN age <= 30  THEN '0-30 days'
                        WHEN age <= 60  THEN '31-60 days'
                        WHEN age <= 90  THEN '61-90 days'
                        WHEN age <= 180 THEN '91-180 days'
                        ELSE 'Over 180 days'
                    END AS bucket,
                    count(*), COALESCE(sum(price_paisa), 0)
             FROM (SELECT julianday(date('now', 'localtime')) - julianday(date(created_at)) AS age, price_paisa
                   FROM laptop_units WHERE status = 'in_stock')
             GROUP BY bucket
             ORDER BY min(age)",
        )?;
        let aging = aging_stmt
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
            .collect::<Result<Vec<_>, _>>()?;

        let (total_units, total_cost_paisa, total_retail_paisa): (i64, Paisa, Paisa) = conn
            .query_row(
                "SELECT count(*), COALESCE(sum(cost_paisa + extra_cost_paisa), 0),
                        COALESCE(sum(price_paisa), 0)
                 FROM laptop_units WHERE status = 'in_stock'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )?;

        Ok(InventoryReport {
            by_brand,
            by_condition,
            by_status,
            aging,
            total_units,
            total_cost_paisa: show_cost.then_some(total_cost_paisa),
            total_retail_paisa,
        })
    })
}

#[derive(Debug, Serialize)]
pub struct ExpenseReport {
    pub by_category: Vec<(String, i64, Paisa)>,
    pub by_month: Vec<(String, Paisa)>,
    pub total_paisa: Paisa,
}

#[tauri::command]
pub fn expense_report(
    state: State<'_, AppState>,
    from_date: String,
    to_date: String,
) -> AppResult<ExpenseReport> {
    ensure_db_open(&state)?;
    state.current_session()?.require(perm::REPORTS_VIEW)?;

    with_db!(state, |conn| {
        let mut cat_stmt = conn.prepare(
            "SELECT COALESCE(c.name, 'Uncategorised'), count(*), COALESCE(sum(e.amount_paisa), 0)
             FROM expenses e LEFT JOIN expense_categories c ON c.id = e.category_id
             WHERE e.expense_date BETWEEN ?1 AND ?2
             GROUP BY c.name ORDER BY 3 DESC",
        )?;
        let by_category = cat_stmt
            .query_map(params![from_date, to_date], |r| {
                Ok((r.get(0)?, r.get(1)?, r.get(2)?))
            })?
            .collect::<Result<Vec<_>, _>>()?;

        let mut month_stmt = conn.prepare(
            "SELECT substr(expense_date, 1, 7), COALESCE(sum(amount_paisa), 0)
             FROM expenses WHERE expense_date BETWEEN ?1 AND ?2
             GROUP BY 1 ORDER BY 1",
        )?;
        let by_month = month_stmt
            .query_map(params![from_date, to_date], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect::<Result<Vec<_>, _>>()?;

        let total_paisa: Paisa = conn.query_row(
            "SELECT COALESCE(sum(amount_paisa), 0) FROM expenses
             WHERE expense_date BETWEEN ?1 AND ?2",
            params![from_date, to_date],
            |r| r.get(0),
        )?;

        Ok(ExpenseReport {
            by_category,
            by_month,
            total_paisa,
        })
    })
}

/// Gross profit = revenue - refunds - cost of goods.
/// Net profit = gross profit - expenses - written-off stock.
#[derive(Debug, Serialize)]
pub struct ProfitAndLoss {
    /// Sales before returns, without tax.
    pub revenue_paisa: Paisa,
    /// Tax still owed after refunds.
    pub tax_collected_paisa: Paisa,
    /// Money given back, without the tax inside it.
    pub refunds_paisa: Paisa,
    /// Cost of what was sold, less the cost of what came back.
    pub cogs_paisa: Paisa,
    pub gross_profit_paisa: Paisa,
    pub expenses_paisa: Paisa,
    pub expenses_by_category: Vec<(String, Paisa)>,
    pub damage_losses_paisa: Paisa,
    pub net_profit_paisa: Paisa,
}

/// A plain-language profit & loss for a period. Sales tax is excluded from
/// revenue because it is collected on the government's behalf, not earned.
#[tauri::command]
pub fn profit_and_loss(
    state: State<'_, AppState>,
    from_date: String,
    to_date: String,
) -> AppResult<ProfitAndLoss> {
    profit_and_loss_impl(&state, from_date, to_date)
}

pub fn profit_and_loss_impl(
    state: &AppState,
    from_date: String,
    to_date: String,
) -> AppResult<ProfitAndLoss> {
    ensure_db_open(state)?;
    state.current_session()?.require(perm::REPORTS_PROFIT)?;

    with_db!(state, |conn| {
        let (gross_revenue, tax_collected, cogs): (Paisa, Paisa, Paisa) = conn.query_row(
            "SELECT COALESCE(sum(total_paisa), 0), COALESCE(sum(tax_paisa), 0),
                    COALESCE(sum(cost_total_paisa), 0)
             FROM sales WHERE sale_date BETWEEN ?1 AND ?2 AND status <> 'voided'",
            params![from_date, to_date],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )?;

        let (refunded, refunded_tax, returned_cost): (Paisa, Paisa, Paisa) = conn.query_row(
            "SELECT COALESCE(sum(refund_paisa), 0), COALESCE(sum(tax_paisa), 0),
                    COALESCE(sum(cost_paisa), 0)
             FROM sale_returns WHERE return_date BETWEEN ?1 AND ?2",
            params![from_date, to_date],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )?;

        let expenses: Paisa = conn.query_row(
            "SELECT COALESCE(sum(amount_paisa), 0) FROM expenses
             WHERE expense_date BETWEEN ?1 AND ?2",
            params![from_date, to_date],
            |r| r.get(0),
        )?;

        let mut cat_stmt = conn.prepare(
            "SELECT COALESCE(c.name, 'Uncategorised'), COALESCE(sum(e.amount_paisa), 0)
             FROM expenses e LEFT JOIN expense_categories c ON c.id = e.category_id
             WHERE e.expense_date BETWEEN ?1 AND ?2
             GROUP BY c.name ORDER BY 2 DESC",
        )?;
        let expenses_by_category = cat_stmt
            .query_map(params![from_date, to_date], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect::<Result<Vec<_>, _>>()?;

        // Only written-off stock is a realised loss; repairable damage is not.
        let damage_losses: Paisa = conn.query_row(
            "SELECT COALESCE(sum(d.estimated_loss_paisa), 0)
             FROM damages d
             WHERE d.written_off_date BETWEEN ?1 AND ?2",
            params![from_date, to_date],
            |r| r.get(0),
        )?;

        let revenue = gross_revenue - tax_collected;
        let refunds = refunded - refunded_tax;
        let cogs = cogs - returned_cost;
        let gross_profit = revenue - refunds - cogs;
        let net_profit = gross_profit - expenses - damage_losses;

        Ok(ProfitAndLoss {
            revenue_paisa: revenue,
            tax_collected_paisa: tax_collected - refunded_tax,
            cogs_paisa: cogs,
            gross_profit_paisa: gross_profit,
            refunds_paisa: refunds,
            expenses_paisa: expenses,
            expenses_by_category,
            damage_losses_paisa: damage_losses,
            net_profit_paisa: net_profit,
        })
    })
}

// ---------------------------------------------------------------------------
// Notifications
// ---------------------------------------------------------------------------

#[derive(Debug, Serialize)]
pub struct Notification {
    pub id: i64,
    pub kind: String,
    pub severity: String,
    pub title: String,
    pub body: Option<String>,
    pub entity_type: Option<String>,
    pub entity_id: Option<i64>,
    pub is_read: bool,
    pub created_at: String,
}

#[tauri::command]
pub fn list_notifications(
    state: State<'_, AppState>,
    unread_only: Option<bool>,
) -> AppResult<Vec<Notification>> {
    ensure_db_open(&state)?;
    state.current_session()?;
    let where_sql = if unread_only.unwrap_or(false) {
        "WHERE is_read = 0"
    } else {
        ""
    };

    with_db!(state, |conn| {
        let mut stmt = conn.prepare(&format!(
            "SELECT id, kind, severity, title, body, entity_type, entity_id, is_read, created_at
             FROM notifications {where_sql}
             ORDER BY is_read, created_at DESC LIMIT 100"
        ))?;
        let rows = stmt
            .query_map([], |r| {
                Ok(Notification {
                    id: r.get(0)?,
                    kind: r.get(1)?,
                    severity: r.get(2)?,
                    title: r.get(3)?,
                    body: r.get(4)?,
                    entity_type: r.get(5)?,
                    entity_id: r.get(6)?,
                    is_read: r.get::<_, i64>(7)? != 0,
                    created_at: r.get(8)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    })
}

/// Re-evaluate the alert rules. Safe to call often - `dedupe_key` keeps each
/// distinct alert to one row per day.
#[tauri::command]
pub fn refresh_notifications(state: State<'_, AppState>) -> AppResult<i64> {
    ensure_db_open(&state)?;
    state.current_session()?;
    let today = today_iso();

    with_db!(state, |conn| {
        let before: i64 = conn.query_row("SELECT count(*) FROM notifications", [], |r| r.get(0))?;

        let (low_threshold, aging_days): (i64, i64) = conn.query_row(
            "SELECT low_stock_threshold, aging_days FROM shop_settings WHERE id = 1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;

        // 1. Low stock
        let in_stock: i64 = conn.query_row(
            "SELECT count(*) FROM laptop_units WHERE status = 'in_stock'",
            [],
            |r| r.get(0),
        )?;
        if low_threshold > 0 && in_stock <= low_threshold {
            push_notification(
                conn,
                "low_stock",
                "warning",
                "Stock is running low",
                Some(&format!("Only {in_stock} laptop(s) left in stock.")),
                None,
                None,
                &format!("low_stock:{today}"),
            );
        }

        // 2. Overdue bills
        let mut bill_stmt = conn.prepare(
            "SELECT id, title, due_date, amount_paisa - paid_paisa
             FROM bills WHERE status <> 'paid' AND due_date <= date('now', 'localtime', '+3 days')",
        )?;
        let due_bills: Vec<(i64, String, String, Paisa)> = bill_stmt
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))?
            .collect::<Result<Vec<_>, _>>()?;
        for (id, title, due, outstanding) in due_bills {
            let overdue = due < today;
            push_notification(
                conn,
                "bill_due",
                if overdue { "critical" } else { "warning" },
                &if overdue {
                    format!("Overdue bill: {title}")
                } else {
                    format!("Bill due soon: {title}")
                },
                Some(&format!(
                    "{} outstanding, due {due}.",
                    crate::money::paisa_to_string(outstanding)
                )),
                Some("bill"),
                Some(id),
                &format!("bill_due:{id}:{today}"),
            );
        }

        // 3. Stock sitting too long
        let dead: i64 = conn.query_row(
            "SELECT count(*) FROM laptop_units
             WHERE status = 'in_stock' AND julianday(date('now', 'localtime')) - julianday(date(created_at)) >= ?1",
            params![aging_days],
            |r| r.get(0),
        )?;
        if dead > 0 {
            push_notification(
                conn,
                "dead_stock",
                "info",
                "Slow-moving stock",
                Some(&format!(
                    "{dead} laptop(s) have been in stock for {aging_days} days or more. Consider a price change."
                )),
                None,
                None,
                &format!("dead_stock:{today}"),
            );
        }

        // 4. Maintenance overdue
        let overdue_tasks: i64 = conn.query_row(
            "SELECT count(*) FROM maintenance_tasks
             WHERE status = 'pending' AND due_date IS NOT NULL AND due_date < date('now', 'localtime')",
            [],
            |r| r.get(0),
        )?;
        if overdue_tasks > 0 {
            push_notification(
                conn,
                "maintenance",
                "warning",
                "Shop maintenance overdue",
                Some(&format!("{overdue_tasks} task(s) are past their due date.")),
                None,
                None,
                &format!("maintenance:{today}"),
            );
        }

        // 5. Unresolved damage
        let damaged: i64 = conn.query_row(
            "SELECT count(*) FROM damages WHERE resolved = 0",
            [],
            |r| r.get(0),
        )?;
        if damaged > 0 {
            push_notification(
                conn,
                "damages",
                "info",
                "Damaged stock needs attention",
                Some(&format!("{damaged} damage report(s) are still open.")),
                None,
                None,
                &format!("damages:{today}"),
            );
        }

        let after: i64 = conn.query_row("SELECT count(*) FROM notifications", [], |r| r.get(0))?;
        Ok(after - before)
    })
}

#[tauri::command]
pub fn mark_notification_read(state: State<'_, AppState>, id: i64) -> AppResult<()> {
    state.current_session()?;
    with_db!(state, |conn| {
        conn.execute(
            "UPDATE notifications SET is_read = 1 WHERE id = ?1",
            params![id],
        )?;
        Ok(())
    })
}

#[tauri::command]
pub fn mark_all_notifications_read(state: State<'_, AppState>) -> AppResult<()> {
    state.current_session()?;
    with_db!(state, |conn| {
        conn.execute("UPDATE notifications SET is_read = 1 WHERE is_read = 0", [])?;
        Ok(())
    })
}

// ---------------------------------------------------------------------------
// Global search (the command palette)
// ---------------------------------------------------------------------------

#[derive(Debug, Serialize)]
pub struct SearchHit {
    pub kind: String,
    pub id: i64,
    pub title: String,
    pub subtitle: Option<String>,
    pub badge: Option<String>,
}

#[tauri::command]
pub fn global_search(state: State<'_, AppState>, term: String) -> AppResult<Vec<SearchHit>> {
    ensure_db_open(&state)?;
    let session = state.current_session()?;
    let term = term.trim();
    if term.len() < 2 {
        return Ok(Vec::new());
    }
    let pattern = like_pattern(term);
    let mut hits = Vec::new();

    with_db!(state, |conn| {
        if session.can(perm::INVENTORY_VIEW) {
            let mut stmt = conn.prepare(
                "SELECT u.id, u.sku, b.name || ' ' || u.series, u.serial_no, u.status, u.price_paisa
                 FROM laptop_units u JOIN brands b ON b.id = u.brand_id
                 WHERE u.sku LIKE ?1 ESCAPE '\\' OR u.serial_no LIKE ?1 ESCAPE '\\'
                    OR u.series LIKE ?1 ESCAPE '\\' OR b.name LIKE ?1 ESCAPE '\\'
                    OR u.model_name LIKE ?1 ESCAPE '\\'
                 ORDER BY (u.status = 'in_stock') DESC, u.id DESC LIMIT 15",
            )?;
            let rows = stmt.query_map(params![pattern], |r| {
                let sku: String = r.get(1)?;
                let title: String = r.get(2)?;
                let serial: Option<String> = r.get(3)?;
                Ok(SearchHit {
                    kind: "laptop".into(),
                    id: r.get(0)?,
                    title: format!("{sku} - {title}"),
                    subtitle: serial.map(|s| format!("Serial {s}")),
                    badge: Some(r.get::<_, String>(4)?),
                })
            })?;
            for row in rows {
                hits.push(row?);
            }
        }

        let mut sale_stmt = conn.prepare(
            "SELECT id, invoice_no, sale_date, customer_name, total_paisa
             FROM sales
             WHERE invoice_no LIKE ?1 ESCAPE '\\' OR customer_name LIKE ?1 ESCAPE '\\'
                OR customer_phone LIKE ?1 ESCAPE '\\'
             ORDER BY id DESC LIMIT 10",
        )?;
        let rows = sale_stmt.query_map(params![pattern], |r| {
            let invoice: String = r.get(1)?;
            let date: String = r.get(2)?;
            let customer: Option<String> = r.get(3)?;
            Ok(SearchHit {
                kind: "sale".into(),
                id: r.get(0)?,
                title: format!("Invoice {invoice}"),
                subtitle: Some(match customer {
                    Some(name) => format!("{date} - {name}"),
                    None => date,
                }),
                badge: None,
            })
        })?;
        for row in rows {
            hits.push(row?);
        }

        Ok::<(), AppError>(())
    })?;

    Ok(hits)
}
