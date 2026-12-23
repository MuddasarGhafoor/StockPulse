import * as React from "react";
import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { AppShell } from "./app/AppShell";
import { LockScreen, useAutoLock } from "./app/LockScreen";
import { useSession } from "./app/providers";
import { Button, Spinner } from "./components/ui";
import { RestoreDialog } from "./components/RestoreDialog";
import { ApiError } from "./lib/api";

import SetupPage from "./pages/Setup";
import LoginPage from "./pages/Login";
import NewPasswordPage from "./pages/NewPassword";
import DashboardPage from "./pages/Dashboard";
import PosPage from "./pages/Pos";
import InventoryPage from "./pages/Inventory";
import InventoryNewPage from "./pages/InventoryNew";
import InventoryImportPage from "./pages/InventoryImport";
import UnitDetailPage from "./pages/UnitDetail";
import SalesPage from "./pages/Sales";
import SaleDetailPage from "./pages/SaleDetail";
import ReturnsPage from "./pages/Returns";
import DamagesPage from "./pages/Damages";
import WarrantyPage from "./pages/Warranty";
import ExpensesPage from "./pages/Expenses";
import BillsPage from "./pages/Bills";
import MaintenancePage from "./pages/Maintenance";
import CashPage from "./pages/Cash";
import ReportsPage from "./pages/Reports";
import EmployeesPage from "./pages/Employees";
import SettingsPage from "./pages/Settings";
import NotificationsPage from "./pages/Notifications";
import AccountPage from "./pages/Account";
import PrintInvoicePage from "./pages/PrintInvoice";
import PrintLabelsPage from "./pages/PrintLabels";

function FullScreenLoader() {
  return (
    <div className="flex h-full items-center justify-center bg-[var(--bg)]">
      <div className="flex flex-col items-center gap-3">
        <Spinner className="h-6 w-6" />
        <p className="text-sm text-[var(--text-subtle)]">Opening your shop…</p>
      </div>
    </div>
  );
}

function StartupError({ error }: { error: unknown }) {
  const [restoring, setRestoring] = React.useState(false);
  const message = error instanceof Error ? error.message : "The database could not be opened.";
  // Only a database that cannot be opened at all is helped by a backup.
  const canRestore =
    error instanceof ApiError && (error.code === "DB_LOCKED" || error.code === "DB_KEY_MISSING");
  return (
    <div className="flex h-full items-center justify-center bg-[var(--bg)] p-8">
      <div className="max-w-lg rounded-xl border border-[var(--danger)]/30 bg-[var(--surface)] p-6 text-center shadow-[var(--shadow-card)]">
        <h1 className="text-base font-semibold text-[var(--danger)]">
          StockPulse could not start
        </h1>
        <p className="mt-2 text-sm text-[var(--text-muted)]">{message}</p>
        {canRestore && (
          <Button variant="primary" className="mt-4" onClick={() => setRestoring(true)}>
            Restore from a backup
          </Button>
        )}
      </div>
      {restoring && <RestoreDialog firstRun onClose={() => setRestoring(false)} />}
    </div>
  );
}

export default function App() {
  const { session } = useSession();
  useAutoLock();
  return (
    <>
      <Screens />
      {session?.locked && <LockScreen />}
    </>
  );
}

function Screens() {
  const { status, session, loading, error } = useSession();
  const location = useLocation();

  if (loading) return <FullScreenLoader />;

  if (error) {
    return <StartupError error={error} />;
  }

  // First run: no shop profile yet.
  if (status && !status.initialised) {
    return (
      <Routes>
        <Route path="/setup" element={<SetupPage />} />
        <Route path="*" element={<Navigate to="/setup" replace />} />
      </Routes>
    );
  }

  // Printing opens in its own route with no shell so only the document prints.
  const isPrintRoute = location.pathname.startsWith("/print/");

  if (!session) {
    return (
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
    );
  }

  if (session.must_change_password) return <NewPasswordPage />;

  if (isPrintRoute) {
    return (
      <Routes>
        <Route path="/print/invoice/:id" element={<PrintInvoicePage />} />
        <Route path="/print/labels" element={<PrintLabelsPage />} />
      </Routes>
    );
  }

  return (
    <Routes>
      <Route element={<AppShell />}>
        <Route path="/" element={<DashboardPage />} />
        <Route path="/pos" element={<PosPage />} />
        <Route path="/inventory" element={<InventoryPage />} />
        <Route path="/inventory/new" element={<InventoryNewPage />} />
        <Route path="/inventory/import" element={<InventoryImportPage />} />
        <Route path="/inventory/:id" element={<UnitDetailPage />} />
        <Route path="/sales" element={<SalesPage />} />
        <Route path="/sales/:id" element={<SaleDetailPage />} />
        <Route path="/returns" element={<ReturnsPage />} />
        <Route path="/damages" element={<DamagesPage />} />
        <Route path="/warranty" element={<WarrantyPage />} />
        <Route path="/expenses" element={<ExpensesPage />} />
        <Route path="/bills" element={<BillsPage />} />
        <Route path="/maintenance" element={<MaintenancePage />} />
        <Route path="/cash" element={<CashPage />} />
        <Route path="/reports" element={<ReportsPage />} />
        <Route path="/employees" element={<EmployeesPage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="/notifications" element={<NotificationsPage />} />
        <Route path="/account" element={<AccountPage />} />
      </Route>
      <Route path="/login" element={<Navigate to="/" replace />} />
      <Route path="/setup" element={<Navigate to="/" replace />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
