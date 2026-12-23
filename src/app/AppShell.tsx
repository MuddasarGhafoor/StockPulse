import * as React from "react";
import { NavLink, Outlet, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  BadgeIndianRupee,
  Bell,
  ChevronDown,
  ClipboardList,
  FileText,
  LayoutDashboard,
  LockKeyhole,
  LogOut,
  Moon,
  Package,
  Receipt,
  RotateCcw,
  Search,
  Settings as SettingsIcon,
  ShieldCheck,
  ShoppingCart,
  Sun,
  Users,
  Wallet,
  Wrench,
} from "lucide-react";
import { api } from "@/lib/api";
import { cn, initials } from "@/lib/utils";
import { perm } from "@/lib/permissions";
import { Button, Tooltip } from "@/components/ui";
import { useInvalidate, useSession, useSettings, useTheme } from "./providers";
import { CommandPalette } from "./CommandPalette";
import { useLock } from "./LockScreen";

interface NavItem {
  to: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  permission?: string;
  /** Hidden unless the employees module is switched on. */
  requiresEmployees?: boolean;
}

const NAV_MAIN: NavItem[] = [
  { to: "/", label: "Dashboard", icon: LayoutDashboard },
  { to: "/pos", label: "Point of Sale", icon: ShoppingCart, permission: perm.POS_SELL },
  { to: "/inventory", label: "Inventory", icon: Package, permission: perm.INVENTORY_VIEW },
  { to: "/sales", label: "Sales", icon: Receipt },
  { to: "/returns", label: "Returns", icon: RotateCcw, permission: perm.RETURNS_PROCESS },
  { to: "/warranty", label: "Warranty", icon: ShieldCheck, permission: perm.RETURNS_PROCESS },
  { to: "/damages", label: "Damages", icon: AlertTriangle, permission: perm.DAMAGES_MANAGE },
];

const NAV_MONEY: NavItem[] = [
  { to: "/expenses", label: "Expenses", icon: BadgeIndianRupee, permission: perm.EXPENSES_MANAGE },
  { to: "/bills", label: "Bills", icon: FileText, permission: perm.BILLS_MANAGE },
  { to: "/cash", label: "Cash closing", icon: Wallet, permission: perm.CASH_CLOSE },
  { to: "/reports", label: "Reports", icon: ClipboardList, permission: perm.REPORTS_VIEW },
];

const NAV_SHOP: NavItem[] = [
  { to: "/maintenance", label: "Maintenance", icon: Wrench, permission: perm.MAINTENANCE_MANAGE },
  {
    to: "/employees",
    label: "Employees",
    icon: Users,
    permission: perm.EMPLOYEES_MANAGE,
    requiresEmployees: true,
  },
  { to: "/settings", label: "Settings", icon: SettingsIcon, permission: perm.SETTINGS_MANAGE },
];

export function AppShell() {
  const { session, can, status, setSession } = useSession();
  const { data: settings } = useSettings();
  const { mode, setMode, resolved } = useTheme();
  const navigate = useNavigate();
  const invalidate = useInvalidate();
  const lock = useLock();
  const [paletteOpen, setPaletteOpen] = React.useState(false);
  const [menuOpen, setMenuOpen] = React.useState(false);

  const employeesOn = settings?.employees_enabled ?? status?.employees_enabled ?? false;

  // Unread alert count, refreshed on a slow poll so the badge stays live
  // without hammering the database.
  const { data: notifications } = useQuery({
    queryKey: ["notifications", "unread"],
    queryFn: () => api.listNotifications(true),
    enabled: !!session,
    refetchInterval: 120_000,
  });
  const unread = notifications?.length ?? 0;

  // The app checks its own alerts and backup while it is open, so nobody has
  // to remember to.
  const userId = session?.user_id;
  React.useEffect(() => {
    if (!userId) return;
    const check = () => {
      Promise.allSettled([api.runAutoBackup(false), api.refreshNotifications()]).then(() =>
        invalidate("notifications", "auto-backup"),
      );
    };
    check();
    const timer = window.setInterval(check, 60 * 60_000);
    return () => window.clearInterval(timer);
  }, [userId, invalidate]);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen(true);
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "l") {
        e.preventDefault();
        void lock();
      }
      // F1..F3 jump straight to the screens used all day at a counter.
      if (e.key === "F1") {
        e.preventDefault();
        navigate("/pos");
      }
      if (e.key === "F2") {
        e.preventDefault();
        navigate("/inventory");
      }
      if (e.key === "F3") {
        e.preventDefault();
        setPaletteOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [navigate, lock]);

  const logout = async () => {
    await api.logout();
    setSession(null);
    navigate("/login", { replace: true });
  };

  const visible = (items: NavItem[]) =>
    items.filter(
      (item) =>
        (!item.permission || can(item.permission)) &&
        (!item.requiresEmployees || employeesOn),
    );

  const renderGroup = (label: string, items: NavItem[]) => {
    const shown = visible(items);
    if (shown.length === 0) return null;
    return (
      <div className="mb-4">
        <p className="mb-1 px-3 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-subtle)]">
          {label}
        </p>
        <nav className="space-y-0.5">
          {shown.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === "/"}
              className={({ isActive }) =>
                cn(
                  "flex items-center gap-2.5 rounded-lg px-3 py-2 text-[13px] font-medium transition-colors",
                  isActive
                    ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                    : "text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]",
                )
              }
            >
              <item.icon className="h-4 w-4 shrink-0" />
              {item.label}
            </NavLink>
          ))}
        </nav>
      </div>
    );
  };

  return (
    <div className="flex h-full overflow-hidden bg-[var(--bg)]">
      {/* Sidebar */}
      <aside className="flex w-60 shrink-0 flex-col border-r border-[var(--border)] bg-[var(--surface)]">
        <div className="flex items-center gap-2.5 px-4 py-3.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--accent)] text-[var(--accent-text)]">
            <svg viewBox="0 0 24 24" className="h-4.5 w-4.5" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M3 14h4l2-6 3 10 2.5-6H21" />
            </svg>
          </div>
          <div className="min-w-0">
            <p className="truncate text-[13px] font-semibold leading-tight text-[var(--text)]">
              {settings?.shop_name ?? status?.shop_name ?? "StockPulse"}
            </p>
            <p className="text-[11px] leading-tight text-[var(--text-subtle)]">StockPulse</p>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
          {renderGroup("Shop floor", NAV_MAIN)}
          {renderGroup("Money", NAV_MONEY)}
          {renderGroup("Manage", NAV_SHOP)}
        </div>

        <div className="border-t border-[var(--border)] p-2">
          <div className="relative">
            <button
              onClick={() => setMenuOpen((v) => !v)}
              className="flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left transition-colors hover:bg-[var(--surface-2)]"
            >
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--surface-3)] text-[11px] font-semibold text-[var(--text-muted)]">
                {initials(session?.full_name ?? "?")}
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13px] font-medium leading-tight text-[var(--text)]">
                  {session?.full_name}
                </p>
                <p className="text-[11px] capitalize leading-tight text-[var(--text-subtle)]">
                  {session?.role}
                </p>
              </div>
              <ChevronDown className="h-3.5 w-3.5 text-[var(--text-subtle)]" />
            </button>

            {menuOpen && (
              <>
                <div className="fixed inset-0 z-10" onClick={() => setMenuOpen(false)} />
                <div className="absolute bottom-full left-0 z-20 mb-1 w-full overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--surface)] py-1 shadow-[var(--shadow-pop)]">
                  <button
                    onClick={() => {
                      setMenuOpen(false);
                      navigate("/account");
                    }}
                    className="flex w-full items-center gap-2 px-3 py-2 text-[13px] text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
                  >
                    <SettingsIcon className="h-3.5 w-3.5" /> My account
                  </button>
                  <button
                    onClick={() => {
                      setMenuOpen(false);
                      void lock();
                    }}
                    className="flex w-full items-center gap-2 px-3 py-2 text-[13px] text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
                  >
                    <LockKeyhole className="h-3.5 w-3.5" /> Lock
                    <kbd className="ml-auto font-mono text-[10px]">Ctrl L</kbd>
                  </button>
                  <button
                    onClick={logout}
                    className="flex w-full items-center gap-2 px-3 py-2 text-[13px] text-[var(--danger)] hover:bg-[var(--danger-soft)]"
                  >
                    <LogOut className="h-3.5 w-3.5" /> Sign out
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </aside>

      {/* Main column */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-13 shrink-0 items-center gap-2 border-b border-[var(--border)] bg-[var(--surface)] px-4 py-2.5">
          <button
            onClick={() => setPaletteOpen(true)}
            className="flex h-8.5 flex-1 max-w-md items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-3 text-[13px] text-[var(--text-subtle)] transition-colors hover:border-[var(--border-strong)]"
          >
            <Search className="h-3.5 w-3.5" />
            <span>Search laptops, invoices…</span>
            <kbd className="ml-auto rounded border border-[var(--border)] bg-[var(--surface)] px-1.5 py-0.5 font-mono text-[10px]">
              Ctrl K
            </kbd>
          </button>

          <div className="ml-auto flex items-center gap-1">
            <Tooltip content={resolved === "dark" ? "Switch to light" : "Switch to dark"}>
              <Button
                variant="ghost"
                size="icon"
                onClick={() => setMode(resolved === "dark" ? "light" : "dark")}
                aria-label="Toggle theme"
              >
                {resolved === "dark" ? (
                  <Sun className="h-4 w-4" />
                ) : (
                  <Moon className="h-4 w-4" />
                )}
              </Button>
            </Tooltip>

            <Tooltip content="Notifications">
              <Button
                variant="ghost"
                size="icon"
                onClick={() => navigate("/notifications")}
                aria-label="Notifications"
                className="relative"
              >
                <Bell className="h-4 w-4" />
                {unread > 0 && (
                  <span className="absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--danger)] px-1 text-[9px] font-bold text-white">
                    {unread > 9 ? "9+" : unread}
                  </span>
                )}
              </Button>
            </Tooltip>

            {can(perm.POS_SELL) && (
              <Button variant="primary" size="sm" onClick={() => navigate("/pos")}>
                <ShoppingCart className="h-3.5 w-3.5" />
                New sale
                <kbd className="ml-1 rounded bg-black/15 px-1 font-mono text-[10px]">F1</kbd>
              </Button>
            )}
          </div>
        </header>

        <main className="min-h-0 flex-1 overflow-y-auto">
          <Outlet />
        </main>
      </div>

      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} />
    </div>
  );
}
