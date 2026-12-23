//! Reading a stock list out of an Excel or CSV file.

use calamine::{Data, Reader};
use rusqlite::OptionalExtension;
use serde::Serialize;
use std::path::Path;
use tauri::State;

use crate::error::{AppError, AppResult};
use crate::state::{perm, AppState};
use crate::with_db;

const MAX_FILE_BYTES: u64 = 20 * 1024 * 1024;
const MAX_ROWS: usize = 5000;
const MAX_COLUMNS: usize = 100;

/// A sheet as plain text: the first filled row is the header.
#[derive(Debug, Serialize)]
pub struct SheetData {
    pub headers: Vec<String>,
    pub rows: Vec<Vec<String>>,
    /// Where each row is in the file, so a mistake can be found again.
    pub lines: Vec<u64>,
}

type Row = (u64, Vec<String>);

#[tauri::command(async)]
pub fn read_stock_file(state: State<'_, AppState>, path: String) -> AppResult<SheetData> {
    read_stock_file_impl(&state, path)
}

pub fn read_stock_file_impl(state: &AppState, path: String) -> AppResult<SheetData> {
    state.current_session()?.require(perm::INVENTORY_EDIT)?;
    let path = Path::new(&path);
    let size = std::fs::metadata(path)
        .map_err(|_| AppError::validation("That file could not be opened."))?
        .len();
    if size > MAX_FILE_BYTES {
        return Err(AppError::validation("That file is too big. The limit is 20 MB."));
    }

    let extension = path
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    let rows = match extension.as_str() {
        "csv" | "txt" | "tsv" => read_csv(path)?,
        "xlsx" | "xlsm" | "xlsb" | "xls" | "ods" => read_workbook(path)?,
        _ => return Err(AppError::validation("Choose an Excel or CSV file.")),
    };
    tidy(rows)
}

fn read_csv(path: &Path) -> AppResult<Vec<Row>> {
    let bytes = std::fs::read(path)?;
    // Excel's plain CSV is not UTF-8; what does not fit becomes a placeholder.
    let text = String::from_utf8_lossy(&bytes);
    let text = text.trim_start_matches('\u{feff}');
    let first_line = text.lines().find(|l| !l.trim().is_empty()).unwrap_or("");
    let delimiter = [b',', b';', b'\t']
        .into_iter()
        .max_by_key(|d| first_line.bytes().filter(|b| b == d).count())
        .unwrap_or(b',');

    let mut reader = csv::ReaderBuilder::new()
        .has_headers(false)
        .flexible(true)
        .delimiter(delimiter)
        .from_reader(text.as_bytes());

    // The reader skips blank lines without counting them, so lines are counted
    // here, up to the first character of each record.
    let bytes = text.as_bytes();
    let (mut at, mut line) = (0, 1);
    let mut rows = Vec::new();
    for record in reader.records() {
        let record =
            record.map_err(|e| AppError::validation(format!("The file could not be read: {e}")))?;
        let start = record.position().map_or(at, |p| p.byte() as usize);
        while at < bytes.len() && (at < start || matches!(bytes[at], b'\r' | b'\n')) {
            line += u64::from(bytes[at] == b'\n');
            at += 1;
        }
        rows.push((line, record.iter().map(str::to_string).collect()));
    }
    Ok(rows)
}

fn read_workbook(path: &Path) -> AppResult<Vec<Row>> {
    let unreadable =
        |_| AppError::validation("That Excel file could not be read. It may be damaged or locked with a password.");
    let mut book = calamine::open_workbook_auto(path).map_err(unreadable)?;
    // The first sheet with anything on it.
    for name in book.sheet_names() {
        let range = book.worksheet_range(&name).map_err(unreadable)?;
        if !range.is_empty() {
            let first = range.start().map_or(0, |(row, _)| u64::from(row)) + 1;
            return Ok(range
                .rows()
                .zip(first..)
                .map(|(row, line)| (line, row.iter().map(cell_text).collect()))
                .collect());
        }
    }
    Ok(Vec::new())
}

fn cell_text(cell: &Data) -> String {
    match cell {
        Data::Empty | Data::Error(_) => String::new(),
        other => other.to_string(),
    }
}

fn tidy(rows: Vec<Row>) -> AppResult<SheetData> {
    let filled = |(_, row): &Row| row.iter().filter(|c| !c.trim().is_empty()).count();
    // A shop name or a date above the table fills one cell; a header has more.
    let Some(start) = rows.iter().position(|row| filled(row) >= 2) else {
        return Err(AppError::validation(
            "No table was found in that file. The first row should hold the column names.",
        ));
    };
    let (mut lines, mut rows): (Vec<u64>, Vec<Vec<String>>) = rows
        .into_iter()
        .skip(start)
        .filter(|row| filled(row) > 0)
        .map(|(line, row)| {
            (line, row.iter().take(MAX_COLUMNS).map(|c| c.trim().to_string()).collect::<Vec<_>>())
        })
        .unzip();
    lines.remove(0);
    let mut headers = rows.remove(0);
    if rows.is_empty() {
        return Err(AppError::validation("That file has column names but no laptops under them."));
    }
    if rows.len() > MAX_ROWS {
        return Err(AppError::validation(format!(
            "That file has {} rows. Split it into files of at most {MAX_ROWS}.",
            rows.len()
        )));
    }
    let width = rows.iter().map(Vec::len).max().unwrap_or(0).max(headers.len());
    headers.resize(width, String::new());
    for row in &mut rows {
        row.resize(width, String::new());
    }
    Ok(SheetData { headers, rows, lines })
}

/// Which of these serial numbers are already in stock records.
#[tauri::command]
pub fn known_serials(state: State<'_, AppState>, serials: Vec<String>) -> AppResult<Vec<String>> {
    known_serials_impl(&state, serials)
}

pub fn known_serials_impl(state: &AppState, serials: Vec<String>) -> AppResult<Vec<String>> {
    state.current_session()?.require(perm::INVENTORY_EDIT)?;
    with_db!(state, |conn| {
        let mut stmt =
            conn.prepare("SELECT 1 FROM laptop_units WHERE serial_no = ?1 COLLATE NOCASE LIMIT 1")?;
        let mut known = Vec::new();
        for serial in serials {
            if stmt.query_row([&serial], |_| Ok(())).optional()?.is_some() {
                known.push(serial);
            }
        }
        Ok(known)
    })
}
