/**
 * Typed wrappers around the Rust commands.
 *
 * Every call goes through `call()`, which normalises the structured error the
 * backend returns (`{ code, message }`) into a real Error carrying the code, so
 * callers can branch on `err.code` instead of matching message text.
 */
import { invoke } from "@tauri-apps/api/core";
import type {
  AppErrorShape,
  AppStatus,
  AuditRow,
  BatchInput,
  BatchRow,
  BillInput,
  BillRow,
  Brand,
  Dashboard,
  DamageInput,
  DamageRow,
  ExpenseCategory,
  ExpenseInput,
  ExpenseReport,
  ExpenseRow,
  FilterOptions,
  InventoryReport,
  MaintenanceInput,
  MaintenanceRow,
  Notification,
  Page,
  PriceChange,
  ProfitAndLoss,
  ProfitRow,
  ReturnInput,
  ReturnRow,
  Role,
  SaleDetail,
  SaleInput,
  SaleReceipt,
  SaleRow,
  SalesReport,
  SearchHit,
  Session,
  ShopSettings,
  UnitDetail,
  UnitFilter,
  UnitInput,
  UnitRow,
  UserInput,
  UserRow,
} from "./types";

export class ApiError extends Error {
  code: string;
  constructor(shape: AppErrorShape) {
    super(shape.message);
    this.name = "ApiError";
    this.code = shape.code;
  }
}

function isErrorShape(value: unknown): value is AppErrorShape {
  return (
    typeof value === "object" &&
    value !== null &&
    "code" in value &&
    "message" in value &&
    typeof (value as AppErrorShape).message === "string"
  );
}

async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(command, args);
  } catch (raw) {
    if (isErrorShape(raw)) throw new ApiError(raw);
    throw new ApiError({
      code: "UNKNOWN",
      message: typeof raw === "string" ? raw : "Something went wrong.",
    });
  }
}

export const api = {
  // -- lifecycle ------------------------------------------------------------
  appStatus: () => call<AppStatus>("app_status"),
  completeSetup: (input: {
    shop_name: string;
    address: string | null;
    city: string | null;
    phone: string | null;
    email: string | null;
    owner_full_name: string;
    owner_username: string;
    owner_password: string;
    employees_enabled: boolean;
  }) => call<Session>("complete_setup", { input }),

  getSettings: () => call<ShopSettings>("get_settings"),
  updateSettings: (input: ShopSettings) => call<ShopSettings>("update_settings", { input }),

  listBrands: () => call<Brand[]>("list_brands"),
  createBrand: (name: string) => call<number>("create_brand", { name }),
  updateBrand: (id: number, name: string, isActive: boolean) =>
    call<void>("update_brand", { id, name, isActive }),

  // -- auth -----------------------------------------------------------------
  login: (username: string, password: string) => call<Session>("login", { username, password }),
  logout: () => call<void>("logout"),
  currentUser: () => call<Session | null>("current_user"),
  changePassword: (currentPassword: string, newPassword: string) =>
    call<Session>("change_password", { currentPassword, newPassword }),

  // -- inventory ------------------------------------------------------------
  listUnits: (filter: UnitFilter) => call<Page<UnitRow>>("list_units", { filter }),
  /** Exact serial or SKU only; null when nothing carries that code. */
  findUnitByCode: (code: string) => call<UnitRow | null>("find_unit_by_code", { code }),
  getUnit: (id: number) => call<UnitDetail>("get_unit", { id }),
  createUnitsBulk: (batch: BatchInput | null, units: UnitInput[]) =>
    call<{ created: number; batch_id: number | null; batch_ref: string | null; skus: string[] }>(
      "create_units_bulk",
      { batch, units },
    ),
  updateUnit: (id: number, input: UnitInput) => call<void>("update_unit", { id, input }),
  deleteUnit: (id: number) => call<void>("delete_unit", { id }),
  changeUnitPrice: (id: number, newPricePaisa: number, reason: string | null) =>
    call<void>("change_unit_price", { id, newPricePaisa, reason }),
  listPriceChanges: (unitId: number | null, page = 1, pageSize = 50) =>
    call<Page<PriceChange>>("list_price_changes", { unitId, page, pageSize }),
  listBatches: () => call<BatchRow[]>("list_batches"),
  inventoryFilters: () => call<FilterOptions>("inventory_filters"),

  // -- sales ----------------------------------------------------------------
  createSale: (input: SaleInput) => call<SaleReceipt>("create_sale", { input }),
  listSales: (filter: Record<string, unknown>) => call<Page<SaleRow>>("list_sales", { filter }),
  getSale: (id: number) => call<SaleDetail>("get_sale", { id }),
  voidSale: (id: number, reason: string) => call<void>("void_sale", { id, reason }),

  createReturn: (input: ReturnInput) => call<string>("create_return", { input }),
  listReturns: (fromDate: string | null, toDate: string | null, page = 1, pageSize = 50) =>
    call<Page<ReturnRow>>("list_returns", { fromDate, toDate, page, pageSize }),

  recordDamage: (input: DamageInput) => call<number>("record_damage", { input }),
  listDamages: (includeResolved: boolean, page = 1, pageSize = 50) =>
    call<Page<DamageRow>>("list_damages", { includeResolved, page, pageSize }),
  resolveDamage: (
    id: number,
    resolutionNotes: string | null,
    returnToStock: boolean,
    repairCostPaisa: number | null,
    lossPaisa: number | null,
  ) =>
    call<void>("resolve_damage", {
      id,
      resolutionNotes,
      returnToStock,
      repairCostPaisa,
      lossPaisa,
    }),
  undoWriteOff: (id: number) => call<void>("undo_write_off", { id }),

  // -- money out ------------------------------------------------------------
  listExpenses: (
    fromDate: string | null,
    toDate: string | null,
    categoryId: number | null,
    page = 1,
    pageSize = 50,
  ) => call<Page<ExpenseRow>>("list_expenses", { fromDate, toDate, categoryId, page, pageSize }),
  createExpense: (input: ExpenseInput) => call<number>("create_expense", { input }),
  updateExpense: (id: number, input: ExpenseInput) => call<void>("update_expense", { id, input }),
  deleteExpense: (id: number) => call<void>("delete_expense", { id }),
  listExpenseCategories: () => call<ExpenseCategory[]>("list_expense_categories"),
  createExpenseCategory: (name: string) => call<number>("create_expense_category", { name }),

  listBills: (statuses: string[] | null, page = 1, pageSize = 100) =>
    call<Page<BillRow>>("list_bills", { statuses, page, pageSize }),
  createBill: (input: BillInput) => call<number>("create_bill", { input }),
  updateBill: (id: number, input: BillInput) => call<void>("update_bill", { id, input }),
  payBill: (
    id: number,
    amountPaisa: number,
    paymentMethod: string,
    reference: string | null,
    paidDate: string | null,
  ) => call<void>("pay_bill", { id, amountPaisa, paymentMethod, reference, paidDate }),
  deleteBill: (id: number) => call<void>("delete_bill", { id }),

  listMaintenance: (includeDone: boolean) =>
    call<MaintenanceRow[]>("list_maintenance", { includeDone }),
  createMaintenance: (input: MaintenanceInput) => call<number>("create_maintenance", { input }),
  updateMaintenance: (id: number, input: MaintenanceInput) =>
    call<void>("update_maintenance", { id, input }),
  completeMaintenance: (id: number, costPaisa: number | null) =>
    call<void>("complete_maintenance", { id, costPaisa }),
  deleteMaintenance: (id: number) => call<void>("delete_maintenance", { id }),

  // -- insights -------------------------------------------------------------
  dashboard: () => call<Dashboard>("dashboard"),
  salesReport: (fromDate: string, toDate: string, groupBy: string) =>
    call<SalesReport>("sales_report", { fromDate, toDate, groupBy }),
  profitReport: (fromDate: string, toDate: string, groupBy: string) =>
    call<ProfitRow[]>("profit_report", { fromDate, toDate, groupBy }),
  inventoryReport: () => call<InventoryReport>("inventory_report"),
  expenseReport: (fromDate: string, toDate: string) =>
    call<ExpenseReport>("expense_report", { fromDate, toDate }),
  profitAndLoss: (fromDate: string, toDate: string) =>
    call<ProfitAndLoss>("profit_and_loss", { fromDate, toDate }),

  listNotifications: (unreadOnly: boolean) =>
    call<Notification[]>("list_notifications", { unreadOnly }),
  refreshNotifications: () => call<number>("refresh_notifications"),
  markNotificationRead: (id: number) => call<void>("mark_notification_read", { id }),
  markAllNotificationsRead: () => call<void>("mark_all_notifications_read"),
  globalSearch: (term: string) => call<SearchHit[]>("global_search", { term }),

  // -- admin ----------------------------------------------------------------
  listUsers: () => call<UserRow[]>("list_users"),
  /** What each role may do before any per-person changes. */
  roleDefaults: () => call<Record<Role, string[]>>("role_defaults"),
  createUser: (input: UserInput) => call<number>("create_user", { input }),
  updateUser: (id: number, input: UserInput) => call<void>("update_user", { id, input }),
  resetUserPassword: (id: number, newPassword: string) =>
    call<void>("reset_user_password", { id, newPassword }),
  /** Resolves to false when the account was disabled instead of deleted. */
  deleteUser: (id: number) => call<boolean>("delete_user", { id }),
  listAuditLog: (page = 1, pageSize = 100) => call<Page<AuditRow>>("list_audit_log", { page, pageSize }),

  createBackup: (destination: string, password: string) =>
    call<string>("create_backup", { destination, password }),
  restoreBackup: (source: string, password: string) =>
    call<void>("restore_backup", { source, password }),
  seedDemoData: () => call<string>("seed_demo_data"),
  wipeDemoData: () => call<void>("wipe_demo_data"),
};
