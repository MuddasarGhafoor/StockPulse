/** Mirrors `state::perm` in the Rust backend. Keep the two lists in step. */
export const perm = {
  POS_SELL: "pos.sell",
  POS_DISCOUNT: "pos.discount",
  POS_BELOW_MIN: "pos.below_min_price",
  INVENTORY_VIEW: "inventory.view",
  INVENTORY_EDIT: "inventory.edit",
  INVENTORY_DELETE: "inventory.delete",
  PRICE_CHANGE: "price.change",
  COST_VIEW: "cost.view",
  RETURNS_PROCESS: "returns.process",
  DAMAGES_MANAGE: "damages.manage",
  EXPENSES_MANAGE: "expenses.manage",
  BILLS_MANAGE: "bills.manage",
  MAINTENANCE_MANAGE: "maintenance.manage",
  REPORTS_VIEW: "reports.view",
  REPORTS_PROFIT: "reports.profit",
  EMPLOYEES_MANAGE: "employees.manage",
  SETTINGS_MANAGE: "settings.manage",
  BACKUP_MANAGE: "backup.manage",
  AUDIT_VIEW: "audit.view",
  SALES_VOID: "sales.void",
  CASH_CLOSE: "cash.close",
} as const;

/** Grouped for the per-employee permission editor. */
export const PERMISSION_GROUPS: {
  group: string;
  items: { key: string; label: string; description: string }[];
}[] = [
  {
    group: "Selling",
    items: [
      { key: perm.POS_SELL, label: "Make sales", description: "Use the point of sale screen." },
      {
        key: perm.POS_DISCOUNT,
        label: "Give discounts",
        description: "Reduce the price on a sale.",
      },
      {
        key: perm.POS_BELOW_MIN,
        label: "Sell below minimum price",
        description: "Override the floor price set on a laptop.",
      },
      {
        key: perm.SALES_VOID,
        label: "Void sales",
        description: "Cancel a completed sale and restock it.",
      },
      {
        key: perm.RETURNS_PROCESS,
        label: "Process returns and warranty",
        description: "Take items back, issue refunds and handle warranty claims.",
      },
    ],
  },
  {
    group: "Inventory",
    items: [
      { key: perm.INVENTORY_VIEW, label: "View stock", description: "See the laptop list." },
      {
        key: perm.INVENTORY_EDIT,
        label: "Add and edit stock",
        description: "Enter new laptops and change their details.",
      },
      {
        key: perm.INVENTORY_DELETE,
        label: "Delete stock",
        description: "Remove laptops that were never sold.",
      },
      {
        key: perm.PRICE_CHANGE,
        label: "Change prices",
        description: "Edit selling price, cost and minimum price.",
      },
      {
        key: perm.COST_VIEW,
        label: "See purchase costs",
        description: "View what each laptop cost the shop.",
      },
      {
        key: perm.DAMAGES_MANAGE,
        label: "Manage damages",
        description: "Report and resolve damaged stock.",
      },
    ],
  },
  {
    group: "Money and reports",
    items: [
      {
        key: perm.CASH_CLOSE,
        label: "Close the cash drawer",
        description: "Count the cash at the end of the day.",
      },
      { key: perm.EXPENSES_MANAGE, label: "Manage expenses", description: "Record shop spending." },
      { key: perm.BILLS_MANAGE, label: "Manage bills", description: "Track and pay shop bills." },
      {
        key: perm.MAINTENANCE_MANAGE,
        label: "Shop maintenance",
        description: "Manage the maintenance checklist.",
      },
      { key: perm.REPORTS_VIEW, label: "View reports", description: "Open the reports section." },
      {
        key: perm.REPORTS_PROFIT,
        label: "See profit figures",
        description: "View margins and profit & loss.",
      },
    ],
  },
  {
    group: "Administration",
    items: [
      {
        key: perm.EMPLOYEES_MANAGE,
        label: "Manage employees",
        description: "Add staff and set their permissions.",
      },
      {
        key: perm.SETTINGS_MANAGE,
        label: "Change settings",
        description: "Edit shop details, printing and themes.",
      },
      {
        key: perm.BACKUP_MANAGE,
        label: "Backup and restore",
        description: "Create and restore database backups.",
      },
      { key: perm.AUDIT_VIEW, label: "View activity log", description: "See who did what." },
    ],
  },
];

export const ROLE_LABELS: Record<string, string> = {
  owner: "Owner",
  manager: "Manager",
  salesman: "Salesman",
};

export const ROLE_DESCRIPTIONS: Record<string, string> = {
  owner: "Full access to everything, including settings and backups.",
  manager: "Runs the shop day to day: stock, sales, expenses and reports. No account or app settings.",
  salesman: "Sells and looks up stock. Cannot see costs, profit or change prices.",
};
