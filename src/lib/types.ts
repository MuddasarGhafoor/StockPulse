/** Mirrors the Rust command layer. Field names are snake_case to match serde. */

export type Role = "owner" | "manager" | "salesman";

export type UnitStatus =
  | "in_stock"
  | "reserved"
  | "sold"
  | "damaged"
  | "written_off"
  | "returned_to_supplier";

export type Condition =
  | "new"
  | "open_box"
  | "refurbished"
  | "used_a"
  | "used_b"
  | "used_c";

export type PaymentMethod = "cash" | "bank" | "jazzcash" | "easypaisa";
export type RefundMethod = PaymentMethod | "exchange";
export type SaleStatus = "completed" | "partially_returned" | "returned" | "voided";

export interface AppErrorShape {
  code: string;
  message: string;
}

export interface Session {
  user_id: number;
  username: string;
  full_name: string;
  role: Role;
  permissions: string[];
  must_change_password: boolean;
  /** The screen is locked until the password is entered again. */
  locked: boolean;
}

export interface AppStatus {
  initialised: boolean;
  shop_name: string | null;
  employees_enabled: boolean;
  theme: string;
  accent: string;
  session: Session | null;
  schema_version: number;
}

export interface ShopSettings {
  shop_name: string;
  tagline: string | null;
  address: string | null;
  city: string | null;
  phone: string | null;
  phone_alt: string | null;
  email: string | null;
  ntn: string | null;
  logo_base64: string | null;
  currency_symbol: string;
  invoice_prefix: string;
  invoice_next_number: number;
  sku_prefix: string;
  invoice_footer: string | null;
  warranty_terms: string | null;
  default_warranty_days: number;
  tax_enabled: boolean;
  default_tax_bp: number;
  print_a4_enabled: boolean;
  print_thermal_enabled: boolean;
  default_print_format: "a4" | "thermal";
  employees_enabled: boolean;
  low_stock_threshold: number;
  aging_days: number;
  /** 0 means the screen never locks by itself. */
  auto_lock_minutes: number;
  theme: string;
  accent: string;
}

export interface Brand {
  id: number;
  name: string;
  is_active: boolean;
  unit_count: number;
}

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  page_size: number;
}

export interface UnitRow {
  id: number;
  sku: string;
  serial_no: string | null;
  brand_id: number;
  brand: string;
  series: string;
  model_name: string | null;
  cpu: string | null;
  cpu_gen: string | null;
  ram_gb: number | null;
  storage_gb: number | null;
  storage_type: string | null;
  display_size: number | null;
  condition: Condition;
  status: UnitStatus;
  location: string | null;
  cost_paisa: number | null;
  price_paisa: number;
  min_price_paisa: number | null;
  purchase_date: string | null;
  created_at: string;
  age_days: number;
  title: string;
}

export interface UnitDetail extends UnitRow {
  ram_type: string | null;
  storage2_gb: number | null;
  storage2_type: string | null;
  gpu: string | null;
  gpu_vram_gb: number | null;
  display_resolution: string | null;
  display_panel: string | null;
  touchscreen: boolean;
  os: string | null;
  keyboard_backlit: boolean;
  fingerprint: boolean;
  battery_health_pct: number | null;
  color: string | null;
  condition_notes: string | null;
  release_year: number | null;
  extra_cost_paisa: number | null;
  warranty_type: "none" | "shop" | "brand";
  warranty_days: number;
  supplier_name: string | null;
  batch_id: number | null;
  batch_ref: string | null;
  notes: string | null;
  sold_invoice_no: string | null;
  sold_date: string | null;
}

/** What the bulk-entry grid and the edit form both submit. */
export interface UnitInput {
  serial_no: string | null;
  brand_id: number;
  /** Used instead of `brand_id` when adding from a file. */
  brand_name?: string;
  series: string;
  model_name: string | null;
  cpu: string | null;
  cpu_gen: string | null;
  ram_gb: number | null;
  ram_type: string | null;
  storage_gb: number | null;
  storage_type: string | null;
  storage2_gb: number | null;
  storage2_type: string | null;
  gpu: string | null;
  gpu_vram_gb: number | null;
  display_size: number | null;
  display_resolution: string | null;
  display_panel: string | null;
  touchscreen: boolean;
  os: string | null;
  keyboard_backlit: boolean;
  fingerprint: boolean;
  battery_health_pct: number | null;
  color: string | null;
  condition: Condition;
  condition_notes: string | null;
  release_year: number | null;
  cost_paisa: number;
  extra_cost_paisa: number;
  price_paisa: number;
  min_price_paisa: number;
  location: string | null;
  warranty_type: "none" | "shop" | "brand";
  warranty_days: number;
  notes: string | null;
}

export interface BatchInput {
  purchase_date: string | null;
  supplier_name: string | null;
  supplier_phone: string | null;
  bill_no: string | null;
  notes: string | null;
}

export interface BatchRow {
  id: number;
  batch_ref: string;
  purchase_date: string;
  supplier_name: string | null;
  bill_no: string | null;
  unit_count: number;
  total_cost_paisa: number | null;
  notes: string | null;
}

export interface UnitFilter {
  ids?: number[];
  search?: string | null;
  statuses?: UnitStatus[];
  brand_ids?: number[];
  conditions?: Condition[];
  batch_id?: number | null;
  min_price?: number | null;
  max_price?: number | null;
  sort?: string | null;
  page?: number;
  page_size?: number;
}

export interface FilterOptions {
  cpus: string[];
  locations: string[];
  storage_types: string[];
  ram_sizes: number[];
  price_min: number;
  price_max: number;
}

export interface PriceChange {
  id: number;
  unit_id: number;
  sku: string;
  title: string;
  field: "price" | "cost" | "min_price";
  old_paisa: number;
  new_paisa: number;
  reason: string | null;
  changed_by: string | null;
  changed_at: string;
}

export interface SaleItemInput {
  unit_id: number;
  unit_price_paisa: number;
  discount_paisa: number;
}

export interface SaleInput {
  items: SaleItemInput[];
  customer_name: string | null;
  customer_phone: string | null;
  order_discount_paisa: number;
  tax_bp: number | null;
  payment_method: PaymentMethod;
  payment_reference: string | null;
  paid_paisa: number;
  notes: string | null;
}

export interface SaleReceipt {
  sale_id: number;
  invoice_no: string;
  total_paisa: number;
  change_paisa: number;
}

export interface SaleRow {
  id: number;
  invoice_no: string;
  sale_date: string;
  customer_name: string | null;
  customer_phone: string | null;
  item_count: number;
  subtotal_paisa: number;
  discount_paisa: number;
  tax_paisa: number;
  total_paisa: number;
  profit_paisa: number | null;
  payment_method: PaymentMethod;
  status: SaleStatus;
  sold_by: string | null;
  created_at: string;
}

export interface SaleItemDetail {
  id: number;
  unit_id: number;
  description: string;
  sku: string | null;
  serial_no: string | null;
  unit_price_paisa: number;
  discount_paisa: number;
  line_total_paisa: number;
  warranty_days: number;
  warranty_until: string | null;
  is_returned: boolean;
  /** What was paid for this item after the bill discount and tax. */
  refund_value_paisa: number;
}

export interface SaleDetail extends SaleRow {
  paid_paisa: number;
  change_paisa: number;
  payment_reference: string | null;
  notes: string | null;
  refunded_paisa: number;
  items: SaleItemDetail[];
}

export interface ReturnInput {
  sale_id: number;
  items: { sale_item_id: number; restock: boolean; condition_on_return: string | null }[];
  reason: string | null;
  refund_method: RefundMethod;
  refund_paisa: number | null;
  notes: string | null;
}

export interface ReturnRow {
  id: number;
  return_no: string;
  sale_id: number;
  invoice_no: string;
  return_date: string;
  reason: string | null;
  refund_paisa: number;
  refund_method: RefundMethod;
  item_count: number;
  processed_by: string | null;
  customer_name: string | null;
}

export interface DamageInput {
  unit_id: number;
  damage_type: string;
  severity: "minor" | "major" | "total";
  description: string | null;
  estimated_loss_paisa: number;
  repair_cost_paisa: number;
  action: "repair" | "write_off" | "sell_as_is" | "claim_supplier";
}

export interface DamageRow {
  id: number;
  unit_id: number;
  sku: string;
  title: string;
  serial_no: string | null;
  reported_date: string;
  damage_type: string;
  severity: "minor" | "major" | "total";
  description: string | null;
  estimated_loss_paisa: number;
  repair_cost_paisa: number;
  action: string;
  resolved: boolean;
  resolution_notes: string | null;
  unit_status: UnitStatus;
  reported_by: string | null;
}

export interface ExpenseCategory {
  id: number;
  name: string;
  is_system: boolean;
  usage_count: number;
}

export interface ExpenseRow {
  id: number;
  category_id: number | null;
  category: string | null;
  expense_date: string;
  amount_paisa: number;
  payee: string | null;
  description: string | null;
  payment_method: PaymentMethod;
  reference: string | null;
  bill_id: number | null;
  created_by: string | null;
}

export interface ExpenseInput {
  category_id: number | null;
  expense_date: string | null;
  amount_paisa: number;
  payee: string | null;
  description: string | null;
  payment_method: PaymentMethod;
  reference: string | null;
}

export interface BillRow {
  id: number;
  title: string;
  bill_type: string;
  provider: string | null;
  period: string | null;
  due_date: string;
  amount_paisa: number;
  paid_paisa: number;
  status: "unpaid" | "partial" | "paid";
  paid_date: string | null;
  is_recurring: boolean;
  recur_day: number | null;
  notes: string | null;
  days_until_due: number;
}

export interface BillInput {
  title: string;
  bill_type: string;
  provider: string | null;
  period: string | null;
  due_date: string;
  amount_paisa: number;
  is_recurring: boolean;
  recur_day: number | null;
  notes: string | null;
}

export interface MaintenanceRow {
  id: number;
  title: string;
  description: string | null;
  due_date: string | null;
  priority: "low" | "normal" | "high";
  status: "pending" | "done";
  cost_paisa: number;
  completed_at: string | null;
  assigned_to: string | null;
  is_recurring: boolean;
  recur_days: number | null;
}

export interface MaintenanceInput {
  title: string;
  description: string | null;
  due_date: string | null;
  priority: "low" | "normal" | "high";
  cost_paisa: number;
  assigned_to: number | null;
  is_recurring: boolean;
  recur_days: number | null;
}

export interface Dashboard {
  today_sales_paisa: number;
  today_sale_count: number;
  month_sales_paisa: number;
  month_profit_paisa: number | null;
  month_expenses_paisa: number | null;
  stock_count: number;
  stock_cost_value_paisa: number | null;
  stock_retail_value_paisa: number;
  sold_this_month: number;
  dead_stock_count: number;
  damaged_count: number;
  unpaid_bills_count: number;
  unpaid_bills_paisa: number;
  pending_maintenance: number;
  unread_notifications: number;
  sales_trend: { date: string; total_paisa: number; count: number }[];
  top_brands: { brand: string; count: number; total_paisa: number }[];
  recent_sales: {
    id: number;
    invoice_no: string;
    sale_date: string;
    customer_name: string | null;
    total_paisa: number;
    item_count: number;
  }[];
}

export interface PeriodRow {
  period: string;
  count: number;
  subtotal_paisa: number;
  discount_paisa: number;
  tax_paisa: number;
  total_paisa: number;
  refunds_paisa: number;
  profit_paisa: number | null;
}

export interface SalesReport {
  rows: PeriodRow[];
  total_paisa: number;
  refunds_paisa: number;
  count: number;
  by_payment_method: [string, number, number][];
}

export interface ProfitRow {
  label: string;
  units_sold: number;
  revenue_paisa: number;
  cost_paisa: number;
  profit_paisa: number;
  margin_bp: number;
}

export type ClaimStatus = "received" | "repairing" | "ready" | "closed";
export type ClaimOutcome = "repaired" | "rejected" | "returned";

/** A sold laptop, found for a warranty claim. */
export interface SoldItem {
  sale_item_id: number;
  sale_id: number;
  description: string;
  sku: string | null;
  serial_no: string | null;
  invoice_no: string;
  sale_date: string;
  customer_name: string | null;
  customer_phone: string | null;
  warranty_until: string | null;
  in_warranty: boolean;
  is_returned: boolean;
  open_claim_no: string | null;
}

export interface WarrantyClaim {
  id: number;
  claim_no: string;
  claim_date: string;
  sale_id: number;
  invoice_no: string;
  description: string;
  sku: string | null;
  serial_no: string | null;
  customer_name: string | null;
  customer_phone: string | null;
  problem: string;
  /** On the day of the claim. */
  in_warranty: boolean;
  status: ClaimStatus;
  outcome: ClaimOutcome | null;
  cost_paisa: number;
  notes: string | null;
  closed_date: string | null;
  created_by: string | null;
}

export interface CashClosing {
  id: number;
  closing_date: string;
  opening_paisa: number;
  sales_paisa: number;
  refunds_paisa: number;
  expenses_paisa: number;
  added_paisa: number;
  taken_out_paisa: number;
  expected_paisa: number;
  counted_paisa: number;
  /** Counted minus expected: negative means cash is missing. */
  difference_paisa: number;
  notes: string | null;
  closed_by: string | null;
  created_at: string;
}

export interface CashDay {
  date: string;
  moves: {
    sales_paisa: number;
    sale_count: number;
    refunds_paisa: number;
    refund_count: number;
    exchange_paisa: number;
    expenses_paisa: number;
    expense_count: number;
  };
  suggested_opening_paisa: number;
  last_closed_date: string | null;
  closing: CashClosing | null;
  changed_since_closing: boolean;
}

export interface CloseDayInput {
  date: string;
  opening_paisa: number;
  added_paisa: number;
  taken_out_paisa: number;
  counted_paisa: number;
  notes: string | null;
}

export interface AutoBackup {
  enabled: boolean;
  folder: string | null;
  keep: number;
  has_password: boolean;
  last_run: string | null;
  last_error: string | null;
}

export interface AutoBackupInput {
  enabled: boolean;
  folder: string | null;
  /** Null keeps the saved password. */
  password: string | null;
  keep: number;
}

export interface InventoryReport {
  by_brand: [string, number, number | null, number][];
  by_condition: [string, number, number][];
  by_status: [string, number][];
  aging: [string, number, number][];
  total_units: number;
  total_cost_paisa: number | null;
  total_retail_paisa: number;
}

export interface ExpenseReport {
  by_category: [string, number, number][];
  by_month: [string, number][];
  total_paisa: number;
}

export interface ProfitAndLoss {
  revenue_paisa: number;
  tax_collected_paisa: number;
  cogs_paisa: number;
  gross_profit_paisa: number;
  refunds_paisa: number;
  expenses_paisa: number;
  expenses_by_category: [string, number][];
  damage_losses_paisa: number;
  net_profit_paisa: number;
}

export interface Notification {
  id: number;
  kind: string;
  severity: "info" | "warning" | "critical";
  title: string;
  body: string | null;
  entity_type: string | null;
  entity_id: number | null;
  is_read: boolean;
  created_at: string;
}

export interface SearchHit {
  kind: string;
  id: number;
  title: string;
  subtitle: string | null;
  badge: string | null;
}

export interface UserRow {
  id: number;
  username: string;
  full_name: string;
  role: Role;
  phone: string | null;
  cnic: string | null;
  address: string | null;
  city: string | null;
  position: string | null;
  salary_paisa: number;
  hire_date: string | null;
  is_active: boolean;
  last_login_at: string | null;
  permissions: string[];
  sales_count: number;
}

export interface UserInput {
  username: string;
  full_name: string;
  password: string | null;
  role: Role;
  phone: string | null;
  cnic: string | null;
  address: string | null;
  city: string | null;
  position: string | null;
  salary_paisa: number;
  hire_date: string | null;
  is_active: boolean;
  permission_overrides: Record<string, boolean> | null;
}

export interface AuditRow {
  id: number;
  username: string | null;
  action: string;
  entity_type: string | null;
  entity_id: number | null;
  details: string | null;
  created_at: string;
}
