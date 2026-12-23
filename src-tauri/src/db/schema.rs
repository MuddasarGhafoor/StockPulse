//! Schema migrations.
//!
//! Each entry is applied in order and recorded via SQLite's `user_version`, so
//! an existing shop database upgrades cleanly when you ship a new build.
//! Never edit a migration that has shipped - append a new one instead.

pub struct Migration {
    pub version: i32,
    pub sql: &'static str,
}

pub const MIGRATIONS: &[Migration] = &[
    Migration {
        version: 1,
        sql: V1_INITIAL,
    },
    Migration {
        version: 2,
        sql: V2_RETURN_COSTS,
    },
    Migration {
        version: 3,
        sql: V3_WRITE_OFFS,
    },
    Migration {
        version: 4,
        sql: V4_CASH_CLOSINGS,
    },
    Migration {
        version: 5,
        sql: V5_WARRANTY_CLAIMS,
    },
    Migration {
        version: 6,
        sql: V6_AUTO_LOCK,
    },
];

pub const LATEST_VERSION: i32 = 6;

const V6_AUTO_LOCK: &str = r#"
ALTER TABLE shop_settings ADD COLUMN auto_lock_minutes INTEGER NOT NULL DEFAULT 0;
"#;

/// Sold laptops that came back for repair. `in_warranty` is how it was on the
/// day of the claim.
const V5_WARRANTY_CLAIMS: &str = r#"
ALTER TABLE shop_settings ADD COLUMN claim_next_number INTEGER NOT NULL DEFAULT 1;
CREATE TABLE warranty_claims (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    claim_no       TEXT    NOT NULL UNIQUE,
    sale_item_id   INTEGER NOT NULL REFERENCES sale_items(id),
    claim_date     TEXT    NOT NULL,
    customer_name  TEXT,
    customer_phone TEXT,
    problem        TEXT    NOT NULL,
    in_warranty    INTEGER NOT NULL,
    status         TEXT    NOT NULL DEFAULT 'received'
                   CHECK (status IN ('received','repairing','ready','closed')),
    outcome        TEXT    CHECK (outcome IN ('repaired','rejected','returned')),
    cost_paisa     INTEGER NOT NULL DEFAULT 0,
    notes          TEXT,
    closed_date    TEXT,
    created_by     INTEGER REFERENCES users(id),
    created_at     TEXT    NOT NULL,
    updated_at     TEXT    NOT NULL
);
CREATE INDEX idx_claims_item ON warranty_claims(sale_item_id);
CREATE INDEX idx_sale_items_serial ON sale_items(serial_no COLLATE NOCASE);
"#;

/// One count of the cash drawer per day, with the totals as they were then.
const V4_CASH_CLOSINGS: &str = r#"
CREATE TABLE cash_closings (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    closing_date    TEXT    NOT NULL UNIQUE,
    opening_paisa   INTEGER NOT NULL,
    sales_paisa     INTEGER NOT NULL,
    refunds_paisa   INTEGER NOT NULL,
    expenses_paisa  INTEGER NOT NULL,
    added_paisa     INTEGER NOT NULL DEFAULT 0,
    taken_out_paisa INTEGER NOT NULL DEFAULT 0,
    expected_paisa  INTEGER NOT NULL,
    counted_paisa   INTEGER NOT NULL,
    notes           TEXT,
    closed_by       INTEGER REFERENCES users(id),
    created_at      TEXT    NOT NULL
);
"#;

/// The day a laptop was written off, which is the day its cost becomes a loss.
/// Also opens a report for laptops that came back damaged, because without one
/// they never appeared on the damages screen.
const V3_WRITE_OFFS: &str = r#"
ALTER TABLE damages ADD COLUMN written_off_date TEXT;
UPDATE damages SET
    written_off_date = reported_date,
    action = 'write_off',
    resolved = 1,
    estimated_loss_paisa = CASE WHEN estimated_loss_paisa > 0 THEN estimated_loss_paisa
        ELSE repair_cost_paisa + COALESCE((SELECT u.cost_paisa + u.extra_cost_paisa
                                           FROM laptop_units u WHERE u.id = damages.unit_id), 0)
        END
WHERE id IN (SELECT max(d.id) FROM damages d JOIN laptop_units u ON u.id = d.unit_id
             WHERE u.status = 'written_off' GROUP BY d.unit_id);
INSERT INTO damages (unit_id, reported_date, damage_type, severity, description, action, created_at)
SELECT u.id, substr(u.updated_at, 1, 10), 'Returned', 'minor',
       'Came back damaged from a customer.', 'repair', u.updated_at
FROM laptop_units u
WHERE u.status = 'damaged'
  AND NOT EXISTS (SELECT 1 FROM damages d WHERE d.unit_id = u.id AND d.resolved = 0);
"#;

/// What a return gives back besides the money: the sales tax inside the refund
/// and the cost of the laptops, so profit can be worked out exactly.
const V2_RETURN_COSTS: &str = r#"
ALTER TABLE sale_returns ADD COLUMN tax_paisa  INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sale_returns ADD COLUMN cost_paisa INTEGER NOT NULL DEFAULT 0;
UPDATE sale_returns SET
    tax_paisa = COALESCE((SELECT sale_returns.refund_paisa * s.tax_paisa / s.total_paisa
                          FROM sales s
                          WHERE s.id = sale_returns.sale_id AND s.total_paisa > 0), 0),
    cost_paisa = COALESCE((SELECT sum(si.cost_paisa)
                           FROM return_items ri JOIN sale_items si ON si.id = ri.sale_item_id
                           WHERE ri.return_id = sale_returns.id), 0);
"#;

const V1_INITIAL: &str = r#"
-- ---------------------------------------------------------------------------
-- Key/value metadata (install id, seeded-demo flag, etc.)
-- ---------------------------------------------------------------------------
CREATE TABLE app_meta (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

-- ---------------------------------------------------------------------------
-- Shop profile and preferences. Exactly one row, id = 1.
-- Everything a buying shop needs to brand the app as their own lives here.
-- ---------------------------------------------------------------------------
CREATE TABLE shop_settings (
    id                    INTEGER PRIMARY KEY CHECK (id = 1),
    shop_name             TEXT    NOT NULL,
    tagline               TEXT,
    address               TEXT,
    city                  TEXT,
    phone                 TEXT,
    phone_alt             TEXT,
    email                 TEXT,
    ntn                   TEXT,
    logo_base64           TEXT,

    currency_symbol       TEXT    NOT NULL DEFAULT 'Rs',

    invoice_prefix        TEXT    NOT NULL DEFAULT 'INV',
    invoice_next_number   INTEGER NOT NULL DEFAULT 1,
    return_prefix         TEXT    NOT NULL DEFAULT 'RTN',
    return_next_number    INTEGER NOT NULL DEFAULT 1,
    sku_prefix            TEXT    NOT NULL DEFAULT 'SP',
    sku_next_number       INTEGER NOT NULL DEFAULT 1,
    batch_next_number     INTEGER NOT NULL DEFAULT 1,

    invoice_footer        TEXT,
    warranty_terms        TEXT,
    default_warranty_days INTEGER NOT NULL DEFAULT 0,

    tax_enabled           INTEGER NOT NULL DEFAULT 0,
    default_tax_bp        INTEGER NOT NULL DEFAULT 0,

    print_a4_enabled      INTEGER NOT NULL DEFAULT 1,
    print_thermal_enabled INTEGER NOT NULL DEFAULT 1,
    default_print_format  TEXT    NOT NULL DEFAULT 'a4'
                          CHECK (default_print_format IN ('a4','thermal')),

    employees_enabled     INTEGER NOT NULL DEFAULT 0,

    low_stock_threshold   INTEGER NOT NULL DEFAULT 3,
    aging_days            INTEGER NOT NULL DEFAULT 90,

    theme                 TEXT    NOT NULL DEFAULT 'system',
    accent                TEXT    NOT NULL DEFAULT 'blue',

    created_at            TEXT    NOT NULL,
    updated_at            TEXT    NOT NULL
);

-- ---------------------------------------------------------------------------
-- Users. Doubles as the employee record when the employees module is on.
-- ---------------------------------------------------------------------------
CREATE TABLE users (
    id                   INTEGER PRIMARY KEY AUTOINCREMENT,
    username             TEXT    NOT NULL UNIQUE COLLATE NOCASE,
    full_name            TEXT    NOT NULL,
    password_hash        TEXT    NOT NULL,
    role                 TEXT    NOT NULL CHECK (role IN ('owner','manager','salesman')),

    phone                TEXT,
    cnic                 TEXT,
    address              TEXT,
    city                 TEXT,
    position             TEXT,
    salary_paisa         INTEGER NOT NULL DEFAULT 0,
    hire_date            TEXT,

    is_active            INTEGER NOT NULL DEFAULT 1,
    must_change_password INTEGER NOT NULL DEFAULT 0,
    permissions_json     TEXT,

    created_at           TEXT    NOT NULL,
    updated_at           TEXT    NOT NULL,
    last_login_at        TEXT
);
CREATE INDEX idx_users_active ON users(is_active);

-- ---------------------------------------------------------------------------
-- Catalog reference data. Brands are editable, not a fixed CHECK list, so a
-- shop can stock whatever arrives.
-- ---------------------------------------------------------------------------
CREATE TABLE brands (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    name      TEXT    NOT NULL UNIQUE COLLATE NOCASE,
    is_active INTEGER NOT NULL DEFAULT 1
);

-- ---------------------------------------------------------------------------
-- A purchase batch groups units bought together (one supplier bill).
-- Supplier is free text: the shop keeps no vendor records.
-- ---------------------------------------------------------------------------
CREATE TABLE stock_batches (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    batch_ref      TEXT    NOT NULL UNIQUE,
    purchase_date  TEXT    NOT NULL,
    supplier_name  TEXT,
    supplier_phone TEXT,
    bill_no        TEXT,
    notes          TEXT,
    created_by     INTEGER REFERENCES users(id),
    created_at     TEXT    NOT NULL
);

-- ---------------------------------------------------------------------------
-- The core table: one row per physical laptop.
-- Bulk entry writes many rows sharing a template; every column stays
-- individually editable afterwards.
-- ---------------------------------------------------------------------------
CREATE TABLE laptop_units (
    id                 INTEGER PRIMARY KEY AUTOINCREMENT,
    sku                TEXT    NOT NULL UNIQUE,
    serial_no          TEXT    COLLATE NOCASE,

    brand_id           INTEGER NOT NULL REFERENCES brands(id),
    series             TEXT    NOT NULL,
    model_name         TEXT,

    cpu                TEXT,
    cpu_gen            TEXT,
    ram_gb             INTEGER,
    ram_type           TEXT,
    storage_gb         INTEGER,
    storage_type       TEXT,
    storage2_gb        INTEGER,
    storage2_type      TEXT,
    gpu                TEXT,
    gpu_vram_gb        INTEGER,

    display_size       REAL,
    display_resolution TEXT,
    display_panel      TEXT,
    touchscreen        INTEGER NOT NULL DEFAULT 0,

    os                 TEXT,
    keyboard_backlit   INTEGER NOT NULL DEFAULT 0,
    fingerprint        INTEGER NOT NULL DEFAULT 0,
    battery_health_pct INTEGER,

    color              TEXT,
    condition          TEXT    NOT NULL DEFAULT 'new'
                       CHECK (condition IN ('new','open_box','refurbished','used_a','used_b','used_c')),
    condition_notes    TEXT,
    release_year       INTEGER,

    cost_paisa         INTEGER NOT NULL DEFAULT 0,
    extra_cost_paisa   INTEGER NOT NULL DEFAULT 0,
    price_paisa        INTEGER NOT NULL DEFAULT 0,
    min_price_paisa    INTEGER NOT NULL DEFAULT 0,

    status             TEXT    NOT NULL DEFAULT 'in_stock'
                       CHECK (status IN ('in_stock','reserved','sold','damaged','written_off','returned_to_supplier')),
    location           TEXT,

    batch_id           INTEGER REFERENCES stock_batches(id),
    purchase_date      TEXT,
    supplier_name      TEXT,

    warranty_type      TEXT    NOT NULL DEFAULT 'none'
                       CHECK (warranty_type IN ('none','shop','brand')),
    warranty_days      INTEGER NOT NULL DEFAULT 0,

    notes              TEXT,
    created_at         TEXT    NOT NULL,
    updated_at         TEXT    NOT NULL,
    created_by         INTEGER REFERENCES users(id)
);
CREATE INDEX idx_units_status     ON laptop_units(status);
CREATE INDEX idx_units_brand      ON laptop_units(brand_id);
CREATE INDEX idx_units_serial     ON laptop_units(serial_no);
CREATE INDEX idx_units_batch      ON laptop_units(batch_id);
CREATE INDEX idx_units_created    ON laptop_units(created_at);
CREATE INDEX idx_units_condition  ON laptop_units(condition);

-- Every cost/price edit is recorded, so "who dropped the price?" is answerable.
CREATE TABLE price_changes (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    unit_id    INTEGER NOT NULL REFERENCES laptop_units(id) ON DELETE CASCADE,
    field      TEXT    NOT NULL CHECK (field IN ('price','cost','min_price')),
    old_paisa  INTEGER NOT NULL,
    new_paisa  INTEGER NOT NULL,
    reason     TEXT,
    changed_by INTEGER REFERENCES users(id),
    changed_at TEXT    NOT NULL
);
CREATE INDEX idx_price_changes_unit ON price_changes(unit_id);
CREATE INDEX idx_price_changes_date ON price_changes(changed_at);

-- ---------------------------------------------------------------------------
-- Sales. Customer name/phone are optional snapshots on the invoice only -
-- there is deliberately no customer table.
-- ---------------------------------------------------------------------------
CREATE TABLE sales (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    invoice_no        TEXT    NOT NULL UNIQUE,
    sale_date         TEXT    NOT NULL,

    customer_name     TEXT,
    customer_phone    TEXT,

    subtotal_paisa    INTEGER NOT NULL,
    discount_paisa    INTEGER NOT NULL DEFAULT 0,
    tax_paisa         INTEGER NOT NULL DEFAULT 0,
    total_paisa       INTEGER NOT NULL,
    -- Cost of goods snapshotted at sale time so profit reports stay correct
    -- even if a unit's cost is edited later.
    cost_total_paisa  INTEGER NOT NULL DEFAULT 0,

    paid_paisa        INTEGER NOT NULL DEFAULT 0,
    change_paisa      INTEGER NOT NULL DEFAULT 0,
    payment_method    TEXT    NOT NULL
                      CHECK (payment_method IN ('cash','bank','jazzcash','easypaisa')),
    payment_reference TEXT,

    status            TEXT    NOT NULL DEFAULT 'completed'
                      CHECK (status IN ('completed','partially_returned','returned','voided')),
    notes             TEXT,
    sold_by           INTEGER REFERENCES users(id),
    created_at        TEXT    NOT NULL
);
CREATE INDEX idx_sales_date   ON sales(sale_date);
CREATE INDEX idx_sales_phone  ON sales(customer_phone);
CREATE INDEX idx_sales_status ON sales(status);
CREATE INDEX idx_sales_soldby ON sales(sold_by);

CREATE TABLE sale_items (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    sale_id          INTEGER NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
    unit_id          INTEGER NOT NULL REFERENCES laptop_units(id),
    -- Text snapshot so a reprinted invoice always matches what was sold.
    description      TEXT    NOT NULL,
    sku              TEXT,
    serial_no        TEXT,

    unit_price_paisa INTEGER NOT NULL,
    discount_paisa   INTEGER NOT NULL DEFAULT 0,
    tax_paisa        INTEGER NOT NULL DEFAULT 0,
    line_total_paisa INTEGER NOT NULL,
    cost_paisa       INTEGER NOT NULL DEFAULT 0,

    warranty_days    INTEGER NOT NULL DEFAULT 0,
    warranty_until   TEXT,
    is_returned      INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_sale_items_sale ON sale_items(sale_id);
CREATE INDEX idx_sale_items_unit ON sale_items(unit_id);

-- ---------------------------------------------------------------------------
-- Returns
-- ---------------------------------------------------------------------------
CREATE TABLE sale_returns (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    return_no     TEXT    NOT NULL UNIQUE,
    sale_id       INTEGER NOT NULL REFERENCES sales(id),
    return_date   TEXT    NOT NULL,
    reason        TEXT,
    refund_paisa  INTEGER NOT NULL DEFAULT 0,
    refund_method TEXT    NOT NULL DEFAULT 'cash'
                  CHECK (refund_method IN ('cash','bank','jazzcash','easypaisa','exchange')),
    notes         TEXT,
    processed_by  INTEGER REFERENCES users(id),
    created_at    TEXT    NOT NULL
);
CREATE INDEX idx_returns_date ON sale_returns(return_date);
CREATE INDEX idx_returns_sale ON sale_returns(sale_id);

CREATE TABLE return_items (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    return_id           INTEGER NOT NULL REFERENCES sale_returns(id) ON DELETE CASCADE,
    sale_item_id        INTEGER NOT NULL REFERENCES sale_items(id),
    unit_id             INTEGER NOT NULL REFERENCES laptop_units(id),
    refund_paisa        INTEGER NOT NULL DEFAULT 0,
    restocked           INTEGER NOT NULL DEFAULT 1,
    condition_on_return TEXT
);
CREATE INDEX idx_return_items_return ON return_items(return_id);

-- ---------------------------------------------------------------------------
-- Damaged / lost stock
-- ---------------------------------------------------------------------------
CREATE TABLE damages (
    id                   INTEGER PRIMARY KEY AUTOINCREMENT,
    unit_id              INTEGER NOT NULL REFERENCES laptop_units(id),
    reported_date        TEXT    NOT NULL,
    damage_type          TEXT    NOT NULL,
    severity             TEXT    NOT NULL CHECK (severity IN ('minor','major','total')),
    description          TEXT,
    estimated_loss_paisa INTEGER NOT NULL DEFAULT 0,
    repair_cost_paisa    INTEGER NOT NULL DEFAULT 0,
    action               TEXT    NOT NULL DEFAULT 'repair'
                         CHECK (action IN ('repair','write_off','sell_as_is','claim_supplier')),
    resolved             INTEGER NOT NULL DEFAULT 0,
    resolution_notes     TEXT,
    reported_by          INTEGER REFERENCES users(id),
    created_at           TEXT    NOT NULL
);
CREATE INDEX idx_damages_unit ON damages(unit_id);
CREATE INDEX idx_damages_date ON damages(reported_date);

-- ---------------------------------------------------------------------------
-- Expenses and shop bills
-- ---------------------------------------------------------------------------
CREATE TABLE expense_categories (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    name      TEXT    NOT NULL UNIQUE COLLATE NOCASE,
    is_system INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE expenses (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    category_id    INTEGER REFERENCES expense_categories(id),
    expense_date   TEXT    NOT NULL,
    amount_paisa   INTEGER NOT NULL,
    payee          TEXT,
    description    TEXT,
    payment_method TEXT    NOT NULL DEFAULT 'cash'
                   CHECK (payment_method IN ('cash','bank','jazzcash','easypaisa')),
    reference      TEXT,
    -- Set when the expense was generated by paying a bill, so it is not double counted.
    bill_id        INTEGER REFERENCES bills(id) ON DELETE SET NULL,
    created_by     INTEGER REFERENCES users(id),
    created_at     TEXT    NOT NULL
);
CREATE INDEX idx_expenses_date     ON expenses(expense_date);
CREATE INDEX idx_expenses_category ON expenses(category_id);

CREATE TABLE bills (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    title          TEXT    NOT NULL,
    bill_type      TEXT    NOT NULL,
    provider       TEXT,
    period         TEXT,
    due_date       TEXT    NOT NULL,
    amount_paisa   INTEGER NOT NULL,
    paid_paisa     INTEGER NOT NULL DEFAULT 0,
    status         TEXT    NOT NULL DEFAULT 'unpaid'
                   CHECK (status IN ('unpaid','partial','paid')),
    paid_date      TEXT,
    payment_method TEXT,
    reference      TEXT,
    is_recurring   INTEGER NOT NULL DEFAULT 0,
    recur_day      INTEGER,
    notes          TEXT,
    created_at     TEXT    NOT NULL,
    updated_at     TEXT    NOT NULL
);
CREATE INDEX idx_bills_due    ON bills(due_date);
CREATE INDEX idx_bills_status ON bills(status);

-- ---------------------------------------------------------------------------
-- Shop maintenance checklist (AC service, generator, pest control, ...)
-- ---------------------------------------------------------------------------
CREATE TABLE maintenance_tasks (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    title        TEXT    NOT NULL,
    description  TEXT,
    due_date     TEXT,
    priority     TEXT    NOT NULL DEFAULT 'normal' CHECK (priority IN ('low','normal','high')),
    status       TEXT    NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','done')),
    cost_paisa   INTEGER NOT NULL DEFAULT 0,
    completed_at TEXT,
    assigned_to  INTEGER REFERENCES users(id),
    is_recurring INTEGER NOT NULL DEFAULT 0,
    recur_days   INTEGER,
    created_at   TEXT    NOT NULL
);
CREATE INDEX idx_maint_status ON maintenance_tasks(status);
CREATE INDEX idx_maint_due    ON maintenance_tasks(due_date);

-- ---------------------------------------------------------------------------
-- Notifications produced by the rules engine. `dedupe_key` stops the same
-- alert being raised twice.
-- ---------------------------------------------------------------------------
CREATE TABLE notifications (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    kind        TEXT    NOT NULL,
    severity    TEXT    NOT NULL CHECK (severity IN ('info','warning','critical')),
    title       TEXT    NOT NULL,
    body        TEXT,
    entity_type TEXT,
    entity_id   INTEGER,
    dedupe_key  TEXT    UNIQUE,
    is_read     INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT    NOT NULL
);
CREATE INDEX idx_notif_read ON notifications(is_read);

-- ---------------------------------------------------------------------------
-- Audit trail
-- ---------------------------------------------------------------------------
CREATE TABLE audit_log (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id     INTEGER REFERENCES users(id),
    username    TEXT,
    action      TEXT    NOT NULL,
    entity_type TEXT,
    entity_id   INTEGER,
    details     TEXT,
    created_at  TEXT    NOT NULL
);
CREATE INDEX idx_audit_created ON audit_log(created_at);
CREATE INDEX idx_audit_user    ON audit_log(user_id);

-- ---------------------------------------------------------------------------
-- Reference data every shop starts with.
-- ---------------------------------------------------------------------------
INSERT INTO brands (name) VALUES
    ('HP'), ('Dell'), ('Lenovo'), ('Apple'), ('ASUS'), ('Acer'),
    ('MSI'), ('Microsoft'), ('Samsung'), ('Toshiba'), ('Sony'),
    ('Fujitsu'), ('Razer'), ('Huawei'), ('Infinix'), ('Other');

INSERT INTO expense_categories (name, is_system) VALUES
    ('Rent', 1), ('Electricity', 1), ('Internet', 1), ('Salaries', 1),
    ('Purchases', 1), ('Repairs & Parts', 1), ('Transport', 1),
    ('Marketing', 0), ('Tea & Refreshment', 0), ('Miscellaneous', 1);
"#;
