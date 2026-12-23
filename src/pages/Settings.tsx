import * as React from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import * as Tabs from "@radix-ui/react-tabs";
import { save as saveDialog, open as openDialog } from "@tauri-apps/plugin-dialog";
import {
  Database,
  Download,
  Image as ImageIcon,
  Palette,
  Printer,
  Save,
  ScrollText,
  Store,
  Tag,
  Trash2,
  Upload,
  Users,
} from "lucide-react";
import { toast } from "sonner";
import { api, ApiError } from "@/lib/api";
import type { ShopSettings } from "@/lib/types";
import { formatBp, percentToBp } from "@/lib/money";
import { cn, formatDateTime, todayISO } from "@/lib/utils";
import { perm } from "@/lib/permissions";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  Field,
  Input,
  LoadingBlock,
  PageHeader,
  Select,
  Switch,
  Textarea,
} from "@/components/ui";
import { ConfirmDialog, PromptDialog } from "@/components/overlays";
import { RestoreDialog } from "@/components/RestoreDialog";
import { Column, DataTable, Pagination } from "@/components/table";
import { ACCENTS, useInvalidate, useSession, useTheme, type Accent } from "@/app/providers";

type TabKey = "shop" | "printing" | "brands" | "appearance" | "data" | "activity";

export default function SettingsPage() {
  const { can, refresh } = useSession();
  const invalidate = useInvalidate();
  const [tab, setTab] = React.useState<TabKey>("shop");

  const { data, isLoading } = useQuery({ queryKey: ["settings"], queryFn: api.getSettings });
  const [form, setForm] = React.useState<ShopSettings | null>(null);

  React.useEffect(() => {
    if (data) setForm(data);
  }, [data]);

  const save = useMutation({
    mutationFn: (next: ShopSettings) => api.updateSettings(next),
    onSuccess: async () => {
      toast.success("Settings saved.");
      invalidate("settings");
      await refresh();
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Could not save settings."),
  });

  if (isLoading || !form) return <LoadingBlock />;

  const set = <K extends keyof ShopSettings>(key: K, value: ShopSettings[K]) =>
    setForm((prev) => (prev ? { ...prev, [key]: value } : prev));

  const dirty = JSON.stringify(form) !== JSON.stringify(data);

  const tabs: { value: TabKey; label: string; icon: React.ComponentType<{ className?: string }> }[] =
    [
      { value: "shop", label: "Shop", icon: Store },
      { value: "printing", label: "Invoices & printing", icon: Printer },
      { value: "brands", label: "Brands", icon: Tag },
      { value: "appearance", label: "Appearance", icon: Palette },
      { value: "data", label: "Data & backup", icon: Database },
      { value: "activity", label: "Activity log", icon: ScrollText },
    ];

  return (
    <div className="p-5">
      <PageHeader
        title="Settings"
        description="Shop details, invoices, staff options and your data."
        actions={
          dirty ? (
            <Button variant="primary" loading={save.isPending} onClick={() => save.mutate(form)}>
              <Save className="h-4 w-4" /> Save changes
            </Button>
          ) : undefined
        }
      />

      <Tabs.Root value={tab} onValueChange={(v) => setTab(v as TabKey)}>
        <Tabs.List className="mb-3 flex flex-wrap gap-1 border-b border-[var(--border)]">
          {tabs
            .filter((t) => t.value !== "activity" || can(perm.AUDIT_VIEW))
            .map((t) => (
              <Tabs.Trigger
                key={t.value}
                value={t.value}
                className={cn(
                  "-mb-px flex items-center gap-1.5 border-b-2 px-3 py-2 text-[13px] font-medium transition-colors",
                  tab === t.value
                    ? "border-[var(--accent)] text-[var(--accent)]"
                    : "border-transparent text-[var(--text-muted)] hover:text-[var(--text)]",
                )}
              >
                <t.icon className="h-3.5 w-3.5" />
                {t.label}
              </Tabs.Trigger>
            ))}
        </Tabs.List>

        <Tabs.Content value="shop">
          <ShopTab form={form} set={set} />
        </Tabs.Content>
        <Tabs.Content value="printing">
          <PrintingTab form={form} set={set} />
        </Tabs.Content>
        <Tabs.Content value="brands">
          <BrandsTab />
        </Tabs.Content>
        <Tabs.Content value="appearance">
          <AppearanceTab />
        </Tabs.Content>
        <Tabs.Content value="data">
          <DataTab />
        </Tabs.Content>
        {can(perm.AUDIT_VIEW) && (
          <Tabs.Content value="activity">
            <ActivityTab />
          </Tabs.Content>
        )}
      </Tabs.Root>
    </div>
  );
}

type Setter = <K extends keyof ShopSettings>(key: K, value: ShopSettings[K]) => void;

function ShopTab({ form, set }: { form: ShopSettings; set: Setter }) {
  const onLogo = async (file: File) => {
    if (file.size > 512 * 1024) {
      toast.error("Please use a logo under 500 KB.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => set("logo_base64", String(reader.result));
    reader.readAsDataURL(file);
  };

  return (
    <div className="space-y-3">
      <Card>
        <CardHeader title="Shop details" subtitle="These appear on every printed invoice." />
        <div className="grid grid-cols-2 gap-3 p-4">
          <Field label="Shop name" required className="col-span-2">
            <Input value={form.shop_name} onChange={(e) => set("shop_name", e.target.value)} />
          </Field>
          <Field label="Tagline" className="col-span-2">
            <Input
              value={form.tagline ?? ""}
              onChange={(e) => set("tagline", e.target.value)}
              placeholder="e.g. New & used laptops, sales and service"
            />
          </Field>
          <Field label="Address" className="col-span-2">
            <Input value={form.address ?? ""} onChange={(e) => set("address", e.target.value)} />
          </Field>
          <Field label="City">
            <Input value={form.city ?? ""} onChange={(e) => set("city", e.target.value)} />
          </Field>
          <Field label="Phone">
            <Input value={form.phone ?? ""} onChange={(e) => set("phone", e.target.value)} />
          </Field>
          <Field label="Second phone">
            <Input value={form.phone_alt ?? ""} onChange={(e) => set("phone_alt", e.target.value)} />
          </Field>
          <Field label="Email">
            <Input value={form.email ?? ""} onChange={(e) => set("email", e.target.value)} />
          </Field>
          <Field label="NTN / tax number">
            <Input value={form.ntn ?? ""} onChange={(e) => set("ntn", e.target.value)} />
          </Field>
          <Field label="Currency symbol">
            <Input
              value={form.currency_symbol}
              onChange={(e) => set("currency_symbol", e.target.value)}
            />
          </Field>
        </div>
      </Card>

      <Card>
        <CardHeader title="Logo" subtitle="Shown at the top of invoices." />
        <div className="flex items-center gap-4 p-4">
          <div className="flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--surface-2)]">
            {form.logo_base64 ? (
              <img src={form.logo_base64} alt="Shop logo" className="max-h-full max-w-full" />
            ) : (
              <ImageIcon className="h-6 w-6 text-[var(--text-subtle)]" />
            )}
          </div>
          <div>
            <input
              id="logo-input"
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={(e) => e.target.files?.[0] && onLogo(e.target.files[0])}
            />
            <Button
              variant="secondary"
              onClick={() => document.getElementById("logo-input")?.click()}
            >
              <Upload className="h-4 w-4" /> Choose image
            </Button>
            {form.logo_base64 && (
              <Button variant="ghost" className="ml-2" onClick={() => set("logo_base64", null)}>
                Remove
              </Button>
            )}
            <p className="mt-1.5 text-[12px] text-[var(--text-subtle)]">PNG or JPG, under 500 KB.</p>
          </div>
        </div>
      </Card>

      <Card>
        <CardHeader title="How you run the shop" />
        <div className="divide-y divide-[var(--border)]">
          <ToggleRow
            icon={Users}
            title="Employees"
            description="Give staff their own logins with roles and permissions, and record who made each sale. Leave off if you run the shop alone."
            checked={form.employees_enabled}
            onChange={(v) => set("employees_enabled", v)}
          />
          <ToggleRow
            title="Charge sales tax"
            description="Adds a tax line to every invoice."
            checked={form.tax_enabled}
            onChange={(v) => set("tax_enabled", v)}
          />
          {form.tax_enabled && (
            <div className="px-4 py-3">
              <Field label="Tax rate (%)" className="w-40" hint={`Currently ${formatBp(form.default_tax_bp)}`}>
                <Input
                  value={(form.default_tax_bp / 100).toString()}
                  onChange={(e) => set("default_tax_bp", percentToBp(e.target.value))}
                  inputMode="decimal"
                />
              </Field>
            </div>
          )}
        </div>
      </Card>

      <Card>
        <CardHeader
          title="Screen lock"
          subtitle="Hides the app when nobody uses it. The open sale stays as it is."
        />
        <div className="p-4">
          <Field label="Lock after" className="w-56">
            <Select
              value={form.auto_lock_minutes}
              onChange={(e) => set("auto_lock_minutes", Number(e.target.value))}
            >
              <option value={0}>Never</option>
              {[1, 2, 5, 10, 15, 30, 60].map((minutes) => (
                <option key={minutes} value={minutes}>
                  {minutes} minute{minutes === 1 ? "" : "s"}
                </option>
              ))}
            </Select>
          </Field>
        </div>
      </Card>

      <Card>
        <CardHeader title="Alerts" subtitle="When StockPulse should warn you." />
        <div className="grid grid-cols-2 gap-3 p-4">
          <Field
            label="Warn when stock falls to"
            hint="Number of laptops left in stock."
          >
            <Input
              value={form.low_stock_threshold}
              onChange={(e) => set("low_stock_threshold", Number(e.target.value) || 0)}
              inputMode="numeric"
            />
          </Field>
          <Field
            label="Flag stock older than (days)"
            hint="Laptops sitting this long are marked slow-moving."
          >
            <Input
              value={form.aging_days}
              onChange={(e) => set("aging_days", Number(e.target.value) || 90)}
              inputMode="numeric"
            />
          </Field>
        </div>
      </Card>
    </div>
  );
}

function PrintingTab({ form, set }: { form: ShopSettings; set: Setter }) {
  return (
    <div className="space-y-3">
      <Card>
        <CardHeader
          title="Print formats"
          subtitle="Turn on whichever your shop uses. At least one must stay enabled."
        />
        <div className="divide-y divide-[var(--border)]">
          <ToggleRow
            icon={Printer}
            title="A4 / Letter invoice"
            description="A full-page invoice for a normal printer, with warranty terms. Best for laptop sales."
            checked={form.print_a4_enabled}
            onChange={(v) => set("print_a4_enabled", v)}
          />
          <ToggleRow
            icon={Printer}
            title="80mm thermal receipt"
            description="A short receipt for a counter-top thermal printer."
            checked={form.print_thermal_enabled}
            onChange={(v) => set("print_thermal_enabled", v)}
          />
          <div className="px-4 py-3">
            <Field label="Default format" className="w-56">
              <Select
                value={form.default_print_format}
                onChange={(e) => set("default_print_format", e.target.value as "a4" | "thermal")}
              >
                {form.print_a4_enabled && <option value="a4">A4 invoice</option>}
                {form.print_thermal_enabled && <option value="thermal">Thermal receipt</option>}
              </Select>
            </Field>
          </div>
        </div>
      </Card>

      <Card>
        <CardHeader title="Invoice numbering" />
        <div className="grid grid-cols-2 gap-3 p-4">
          <Field label="Invoice prefix" hint={`Next invoice: ${form.invoice_prefix}-${String(form.invoice_next_number).padStart(5, "0")}`}>
            <Input
              value={form.invoice_prefix}
              onChange={(e) => set("invoice_prefix", e.target.value)}
            />
          </Field>
          <Field label="Stock code prefix" hint="Used for the SKU on each laptop.">
            <Input value={form.sku_prefix} onChange={(e) => set("sku_prefix", e.target.value)} />
          </Field>
        </div>
      </Card>

      <Card>
        <CardHeader title="Invoice text" />
        <div className="space-y-3 p-4">
          <Field label="Default warranty (days)" className="w-48">
            <Input
              value={form.default_warranty_days}
              onChange={(e) => set("default_warranty_days", Number(e.target.value) || 0)}
              inputMode="numeric"
            />
          </Field>
          <Field label="Warranty terms" hint="Printed on the A4 invoice.">
            <Textarea
              value={form.warranty_terms ?? ""}
              onChange={(e) => set("warranty_terms", e.target.value)}
              className="min-h-24"
            />
          </Field>
          <Field label="Invoice footer" hint="A short thank-you or return policy line.">
            <Input
              value={form.invoice_footer ?? ""}
              onChange={(e) => set("invoice_footer", e.target.value)}
            />
          </Field>
        </div>
      </Card>
    </div>
  );
}

function BrandsTab() {
  const invalidate = useInvalidate();
  const { data: brands, isLoading } = useQuery({ queryKey: ["brands"], queryFn: api.listBrands });
  const [adding, setAdding] = React.useState(false);
  const [renaming, setRenaming] = React.useState<{ id: number; name: string } | null>(null);

  const create = useMutation({
    mutationFn: (name: string) => api.createBrand(name),
    onSuccess: () => {
      toast.success("Brand added.");
      invalidate("brands");
      setAdding(false);
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Could not add brand."),
  });

  const update = useMutation({
    mutationFn: ({ id, name, active }: { id: number; name: string; active: boolean }) =>
      api.updateBrand(id, name, active),
    onSuccess: () => {
      invalidate("brands");
      setRenaming(null);
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Could not update brand."),
  });

  if (isLoading) return <LoadingBlock />;

  return (
    <Card>
      <CardHeader
        title="Laptop brands"
        subtitle="The list shops choose from when adding stock."
        action={
          <Button size="sm" variant="primary" onClick={() => setAdding(true)}>
            Add brand
          </Button>
        }
      />
      <div className="divide-y divide-[var(--border)]">
        {(brands ?? []).map((brand) => (
          <div key={brand.id} className="flex items-center gap-3 px-4 py-2.5">
            <span className="flex-1 text-[13px] font-medium">{brand.name}</span>
            <span className="text-[12px] text-[var(--text-subtle)]">
              {brand.unit_count} laptop{brand.unit_count === 1 ? "" : "s"}
            </span>
            {!brand.is_active && <Badge tone="neutral">Hidden</Badge>}
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setRenaming({ id: brand.id, name: brand.name })}
            >
              Rename
            </Button>
            <Switch
              checked={brand.is_active}
              onCheckedChange={(v) =>
                update.mutate({ id: brand.id, name: brand.name, active: v })
              }
            />
          </div>
        ))}
      </div>

      <PromptDialog
        open={adding}
        onOpenChange={setAdding}
        title="Add brand"
        label="Brand name"
        confirmLabel="Add"
        loading={create.isPending}
        onSubmit={(name) => create.mutate(name)}
      />
      <PromptDialog
        open={!!renaming}
        onOpenChange={(open) => !open && setRenaming(null)}
        title="Rename brand"
        label="New name"
        confirmLabel="Rename"
        loading={update.isPending}
        onSubmit={(name) => renaming && update.mutate({ id: renaming.id, name, active: true })}
      />
    </Card>
  );
}

function AppearanceTab() {
  const { mode, setMode, accent, setAccent } = useTheme();
  const swatches: Record<string, string> = {
    blue: "oklch(54% 0.19 258)",
    emerald: "oklch(56% 0.14 162)",
    violet: "oklch(55% 0.2 295)",
    amber: "oklch(64% 0.16 65)",
    rose: "oklch(58% 0.19 15)",
    teal: "oklch(56% 0.12 195)",
  };

  return (
    <Card>
      <CardHeader
        title="Appearance"
        subtitle="Applies to this computer. Each machine can look different."
      />
      <div className="space-y-5 p-4">
        <div>
          <p className="mb-2 text-[13px] font-medium">Theme</p>
          <div className="flex gap-2">
            {(["light", "dark", "system"] as const).map((m) => (
              <button
                key={m}
                onClick={() => setMode(m)}
                className={cn(
                  "rounded-lg border px-4 py-2 text-[13px] font-medium capitalize transition-colors",
                  mode === m
                    ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                    : "border-[var(--border-strong)] text-[var(--text-muted)] hover:bg-[var(--surface-2)]",
                )}
              >
                {m}
              </button>
            ))}
          </div>
        </div>

        <div>
          <p className="mb-2 text-[13px] font-medium">Accent colour</p>
          <div className="flex gap-2">
            {ACCENTS.map((a) => (
              <button
                key={a}
                onClick={() => setAccent(a as Accent)}
                aria-label={a}
                title={a}
                className={cn(
                  "h-9 w-9 rounded-full border-2 transition-transform",
                  accent === a ? "scale-110 border-[var(--text)]" : "border-transparent hover:scale-105",
                )}
                style={{ background: swatches[a] }}
              />
            ))}
          </div>
        </div>
      </div>
    </Card>
  );
}

function DataTab() {
  const { can } = useSession();
  const invalidate = useInvalidate();
  const [backupPassword, setBackupPassword] = React.useState(false);
  const [restoreOpen, setRestoreOpen] = React.useState(false);
  const [wipeOpen, setWipeOpen] = React.useState(false);

  const backup = useMutation({
    mutationFn: async (password: string) => {
      const path = await saveDialog({
        title: "Save StockPulse backup",
        defaultPath: `stockpulse-backup-${todayISO()}.spbak`,
        filters: [{ name: "StockPulse backup", extensions: ["spbak", "db"] }],
      });
      if (!path) throw new ApiError({ code: "CANCELLED", message: "Backup cancelled." });
      return api.createBackup(path, password);
    },
    onSuccess: (path) => {
      toast.success("Backup saved.", { description: path });
      setBackupPassword(false);
    },
    onError: (e) => {
      if (e instanceof ApiError && e.code === "CANCELLED") return;
      toast.error(e instanceof ApiError ? e.message : "Backup failed.");
    },
  });

  const seed = useMutation({
    mutationFn: api.seedDemoData,
    onSuccess: (summary) => {
      toast.success("Demo data loaded.", { description: summary });
      invalidate("units", "dashboard", "sales", "expenses", "bills", "maintenance", "brands");
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Could not load demo data."),
  });

  const wipe = useMutation({
    mutationFn: api.wipeDemoData,
    onSuccess: () => {
      toast.success("All stock and transactions cleared.");
      invalidate("units", "dashboard", "sales", "expenses", "bills", "maintenance");
      setWipeOpen(false);
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Could not clear data."),
  });

  return (
    <div className="space-y-3">
      <Card>
        <CardHeader
          title="Backup"
          subtitle="Your database is encrypted and tied to this computer, so keep backups off-site."
        />
        <div className="space-y-3 p-4">
          <p className="rounded-lg bg-[var(--info-soft)] px-3 py-2 text-[12px] text-[var(--info)]">
            A backup is protected by its own password, which lets you restore it onto a different
            computer. Store that password safely - without it the backup cannot be opened.
          </p>
          <div className="flex gap-2">
            <Button
              variant="primary"
              disabled={!can(perm.BACKUP_MANAGE)}
              onClick={() => setBackupPassword(true)}
            >
              <Download className="h-4 w-4" /> Create backup
            </Button>
            <Button
              variant="secondary"
              disabled={!can(perm.BACKUP_MANAGE)}
              onClick={() => setRestoreOpen(true)}
            >
              <Upload className="h-4 w-4" /> Restore from backup
            </Button>
          </div>
        </div>
      </Card>

      {can(perm.BACKUP_MANAGE) && <AutoBackupCard />}

      <Card>
        <CardHeader
          title="Demo data"
          subtitle="Fill the shop with realistic sample data to try things out or show a customer."
        />
        <div className="flex flex-wrap gap-2 p-4">
          <Button variant="secondary" loading={seed.isPending} onClick={() => seed.mutate()}>
            Load sample data
          </Button>
          <Button variant="ghost" onClick={() => setWipeOpen(true)}>
            <Trash2 className="h-4 w-4 text-[var(--danger)]" /> Clear all stock & transactions
          </Button>
        </div>
      </Card>

      <PromptDialog
        open={backupPassword}
        onOpenChange={setBackupPassword}
        title="Protect this backup"
        label="Backup password (at least 6 characters)"
        type="password"
        confirmLabel="Choose location & save"
        loading={backup.isPending}
        onSubmit={(password) => backup.mutate(password)}
      />

      {restoreOpen && <RestoreDialog onClose={() => setRestoreOpen(false)} />}

      <ConfirmDialog
        open={wipeOpen}
        onOpenChange={setWipeOpen}
        title="Clear all stock and transactions?"
        destructive
        confirmLabel="Yes, clear everything"
        loading={wipe.isPending}
        message="Every laptop, sale, return, expense and bill will be deleted. Your shop profile and user accounts stay. This cannot be undone - take a backup first."
        onConfirm={() => wipe.mutate()}
      />
    </div>
  );
}

function AutoBackupCard() {
  const invalidate = useInvalidate();
  const { data } = useQuery({ queryKey: ["auto-backup"], queryFn: api.getAutoBackup });
  const [draft, setDraft] = React.useState<{
    enabled: boolean;
    folder: string;
    password: string;
    keep: string;
  } | null>(null);

  React.useEffect(() => {
    if (data) {
      setDraft((prev) =>
        prev ?? {
          enabled: data.enabled,
          folder: data.folder ?? "",
          password: "",
          keep: String(data.keep),
        },
      );
    }
  }, [data]);

  const save = useMutation({
    mutationFn: async () => {
      if (!draft) return null;
      await api.setAutoBackup({
        enabled: draft.enabled,
        folder: draft.folder || null,
        password: draft.password || null,
        keep: Number(draft.keep) || 0,
      });
      // The first backup shows at once whether the folder really works.
      return draft.enabled ? api.runAutoBackup(true) : null;
    },
    onSuccess: (file) => {
      setDraft((prev) => prev && { ...prev, password: "" });
      if (file) toast.success("Backup saved.", { description: file });
      else toast.success("Automatic backup is off.");
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Backup failed."),
    onSettled: () => invalidate("auto-backup", "notifications"),
  });

  if (!data || !draft) return null;

  const pick = async () => {
    const chosen = await openDialog({ title: "Folder for automatic backups", directory: true });
    if (typeof chosen === "string") setDraft({ ...draft, folder: chosen });
  };

  return (
    <Card>
      <CardHeader
        title="Automatic backup"
        subtitle="One file per day, refreshed every few hours while the app is open."
        action={
          <Switch
            checked={draft.enabled}
            onCheckedChange={(enabled) => setDraft({ ...draft, enabled })}
          />
        }
      />
      <div className="space-y-4 p-4">
        {draft.enabled && (
          <>
            <Field label="Folder" hint="A USB drive or a synced cloud folder is safest.">
              <div className="flex gap-2">
                <Input value={draft.folder} readOnly placeholder="No folder chosen" />
                <Button variant="secondary" onClick={pick}>
                  Browse
                </Button>
              </div>
            </Field>
            <div className="grid grid-cols-2 gap-4">
              <Field
                label="Backup password"
                hint={
                  data.has_password
                    ? "Leave empty to keep the current one."
                    : "At least 6 characters. You need it to restore."
                }
              >
                <Input
                  type="password"
                  value={draft.password}
                  placeholder={data.has_password ? "Saved" : ""}
                  autoComplete="new-password"
                  onChange={(e) => setDraft({ ...draft, password: e.target.value })}
                />
              </Field>
              <Field label="Backups to keep" hint="Older automatic backups are removed.">
                <Input
                  type="number"
                  min={1}
                  max={365}
                  value={draft.keep}
                  onChange={(e) => setDraft({ ...draft, keep: e.target.value })}
                />
              </Field>
            </div>
          </>
        )}
        {data.last_error && (
          <p className="rounded-lg bg-[var(--danger-soft)] px-3 py-2 text-[12px] text-[var(--danger)]">
            The last automatic backup failed: {data.last_error}
          </p>
        )}
        <div className="flex items-center justify-between gap-4">
          <p className="text-[12px] text-[var(--text-subtle)]">
            {data.last_run ? `Last backup: ${formatDateTime(data.last_run)}` : "No automatic backup yet."}
          </p>
          <Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>
            {draft.enabled ? "Save and back up now" : "Save"}
          </Button>
        </div>
      </div>
    </Card>
  );
}

function ActivityTab() {
  const [page, setPage] = React.useState(1);
  const { data, isLoading } = useQuery({
    queryKey: ["audit", page],
    queryFn: () => api.listAuditLog(page, 100),
  });

  const columns: Column<import("@/lib/types").AuditRow>[] = [
    {
      key: "time",
      header: "When",
      width: "170px",
      cell: (r) => formatDateTime(r.created_at),
    },
    { key: "user", header: "Who", width: "140px", cell: (r) => r.username ?? "-" },
    {
      key: "action",
      header: "Action",
      width: "180px",
      cell: (r) => <span className="font-mono text-[12px]">{r.action}</span>,
    },
    { key: "entity", header: "On", width: "120px", cell: (r) => r.entity_type ?? "-" },
    { key: "details", header: "Details", cell: (r) => r.details ?? "-" },
  ];

  return (
    <Card>
      <CardHeader title="Activity log" subtitle="A record of every important action." />
      <DataTable
        columns={columns}
        rows={data?.items ?? []}
        loading={isLoading}
        rowKey={(r) => r.id}
        dense
      />
      {data && (
        <Pagination
          page={data.page}
          pageSize={data.page_size}
          total={data.total}
          onPageChange={setPage}
        />
      )}
    </Card>
  );
}

function ToggleRow({
  icon: Icon,
  title,
  description,
  checked,
  onChange,
}: {
  icon?: React.ComponentType<{ className?: string }>;
  title: string;
  description: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <div className="flex items-start justify-between gap-4 px-4 py-3">
      <div className="flex gap-3">
        {Icon && <Icon className="mt-0.5 h-4 w-4 shrink-0 text-[var(--text-subtle)]" />}
        <div>
          <p className="text-[13px] font-medium">{title}</p>
          <p className="mt-0.5 text-[12px] text-[var(--text-muted)]">{description}</p>
        </div>
      </div>
      <Switch checked={checked} onCheckedChange={onChange} />
    </div>
  );
}
