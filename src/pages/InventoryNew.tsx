import * as React from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Copy, Layers, Plus, Save, Settings2, Trash2, Wand2 } from "lucide-react";
import { toast } from "sonner";
import { api, ApiError } from "@/lib/api";
import type { BatchInput, Condition, UnitInput } from "@/lib/types";
import { toPaisa, toRupeeString } from "@/lib/money";
import { todayISO } from "@/lib/utils";
import { perm } from "@/lib/permissions";
import {
  Button,
  Card,
  CardHeader,
  Checkbox,
  Field,
  Input,
  MoneyInput,
  PageHeader,
  Select,
  Textarea,
} from "@/components/ui";
import { Dialog } from "@/components/overlays";
import { useCurrency, useInvalidate, useSession, useSettings } from "@/app/providers";

const CONDITIONS: { value: Condition; label: string }[] = [
  { value: "new", label: "New" },
  { value: "open_box", label: "Open box" },
  { value: "refurbished", label: "Refurbished" },
  { value: "used_a", label: "Used - A grade" },
  { value: "used_b", label: "Used - B grade" },
  { value: "used_c", label: "Used - C grade" },
];

const STORAGE_TYPES = ["NVMe SSD", "SATA SSD", "HDD", "eMMC"];
const RAM_TYPES = ["DDR3", "DDR4", "DDR5", "LPDDR4X", "LPDDR5"];

/** A row in the entry grid. Strings, because these are raw form inputs. */
interface DraftRow {
  key: string;
  serial_no: string;
  ram_gb: string;
  storage_gb: string;
  storage_type: string;
  condition: Condition;
  color: string;
  battery_health_pct: string;
  cost: string;
  price: string;
  min_price: string;
  location: string;
  notes: string;
  /** Fields that are rarely per-unit live here, seeded from the template. */
  extra: Partial<UnitInput>;
}

let rowCounter = 0;
const newKey = () => `row-${++rowCounter}`;

export default function InventoryNewPage() {
  const navigate = useNavigate();
  const { can } = useSession();
  const { data: settings } = useSettings();
  const symbol = useCurrency();
  const invalidate = useInvalidate();

  const { data: brands } = useQuery({ queryKey: ["brands"], queryFn: api.listBrands });

  const [batch, setBatch] = React.useState<BatchInput>({
    purchase_date: todayISO(),
    supplier_name: "",
    supplier_phone: "",
    bill_no: "",
    notes: "",
  });
  const [trackBatch, setTrackBatch] = React.useState(true);

  // The template every generated row starts from.
  const [tpl, setTpl] = React.useState({
    brand_id: 0,
    series: "",
    model_name: "",
    cpu: "",
    cpu_gen: "",
    ram_gb: "8",
    ram_type: "DDR4",
    storage_gb: "512",
    storage_type: "NVMe SSD",
    gpu: "",
    display_size: "15.6",
    display_resolution: "1920x1080",
    os: "Windows 11",
    touchscreen: false,
    keyboard_backlit: false,
    fingerprint: false,
    color: "Black",
    condition: "new" as Condition,
    release_year: "",
    cost: "",
    price: "",
    min_price: "",
    location: "",
    warranty_type: "shop" as "none" | "shop" | "brand",
    warranty_days: String(settings?.default_warranty_days ?? 0),
  });

  const [quantity, setQuantity] = React.useState("5");
  const [rows, setRows] = React.useState<DraftRow[]>([]);
  const [editingRow, setEditingRow] = React.useState<DraftRow | null>(null);

  React.useEffect(() => {
    if (brands && brands.length > 0 && tpl.brand_id === 0) {
      setTpl((prev) => ({ ...prev, brand_id: brands[0].id }));
    }
  }, [brands, tpl.brand_id]);

  const rowFromTemplate = (): DraftRow => ({
    key: newKey(),
    serial_no: "",
    ram_gb: tpl.ram_gb,
    storage_gb: tpl.storage_gb,
    storage_type: tpl.storage_type,
    condition: tpl.condition,
    color: tpl.color,
    battery_health_pct: tpl.condition === "new" ? "100" : "",
    cost: tpl.cost,
    price: tpl.price,
    min_price: tpl.min_price,
    location: tpl.location,
    notes: "",
    extra: {},
  });

  const generate = () => {
    if (!tpl.series.trim()) {
      toast.error("Enter the series or model name first.");
      return;
    }
    const count = Math.max(1, Math.min(200, Number(quantity) || 1));
    setRows((prev) => [...prev, ...Array.from({ length: count }, rowFromTemplate)]);
  };

  const addOne = () => setRows((prev) => [...prev, rowFromTemplate()]);

  const duplicate = (key: string) =>
    setRows((prev) => {
      const index = prev.findIndex((r) => r.key === key);
      if (index < 0) return prev;
      const copy = { ...prev[index], key: newKey(), serial_no: "" };
      return [...prev.slice(0, index + 1), copy, ...prev.slice(index + 1)];
    });

  const removeRow = (key: string) => setRows((prev) => prev.filter((r) => r.key !== key));

  const patch = (key: string, changes: Partial<DraftRow>) =>
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...changes } : r)));

  /** Fill a column down from the first row - the usual spreadsheet shortcut. */
  const fillDown = (field: keyof DraftRow) => {
    setRows((prev) => {
      if (prev.length < 2) return prev;
      const value = prev[0][field];
      return prev.map((r, i) => (i === 0 ? r : { ...r, [field]: value }));
    });
    toast.success("Filled down from the first row.");
  };

  const totalCost = rows.reduce((sum, r) => sum + toPaisa(r.cost), 0);
  const totalRetail = rows.reduce((sum, r) => sum + toPaisa(r.price), 0);

  const save = useMutation({
    mutationFn: () => {
      const units: UnitInput[] = rows.map((r) => ({
        serial_no: r.serial_no.trim() || null,
        brand_id: tpl.brand_id,
        series: tpl.series.trim(),
        model_name: tpl.model_name.trim() || null,
        cpu: tpl.cpu.trim() || null,
        cpu_gen: tpl.cpu_gen.trim() || null,
        ram_gb: r.ram_gb ? Number(r.ram_gb) : null,
        ram_type: tpl.ram_type || null,
        storage_gb: r.storage_gb ? Number(r.storage_gb) : null,
        storage_type: r.storage_type || null,
        storage2_gb: null,
        storage2_type: null,
        gpu: tpl.gpu.trim() || null,
        gpu_vram_gb: null,
        display_size: tpl.display_size ? Number(tpl.display_size) : null,
        display_resolution: tpl.display_resolution || null,
        display_panel: null,
        touchscreen: tpl.touchscreen,
        os: tpl.os || null,
        keyboard_backlit: tpl.keyboard_backlit,
        fingerprint: tpl.fingerprint,
        battery_health_pct: r.battery_health_pct ? Number(r.battery_health_pct) : null,
        color: r.color || null,
        condition: r.condition,
        condition_notes: null,
        release_year: tpl.release_year ? Number(tpl.release_year) : null,
        cost_paisa: toPaisa(r.cost),
        extra_cost_paisa: 0,
        price_paisa: toPaisa(r.price),
        min_price_paisa: toPaisa(r.min_price),
        location: r.location || null,
        warranty_type: tpl.warranty_type,
        warranty_days: Number(tpl.warranty_days) || 0,
        notes: r.notes.trim() || null,
        // Per-row overrides win over the template.
        ...r.extra,
      }));

      return api.createUnitsBulk(
        trackBatch
          ? {
              purchase_date: batch.purchase_date || todayISO(),
              supplier_name: batch.supplier_name?.trim() || null,
              supplier_phone: batch.supplier_phone?.trim() || null,
              bill_no: batch.bill_no?.trim() || null,
              notes: batch.notes?.trim() || null,
            }
          : null,
        units,
      );
    },
    onSuccess: (result) => {
      toast.success(`${result.created} laptop${result.created === 1 ? "" : "s"} added to stock.`, {
        duration: 12_000,
        action: {
          label: "Print labels",
          onClick: () => navigate(`/print/labels?ids=${result.ids.join(",")}`),
        },
      });
      invalidate("units", "dashboard", "brands", "batches");
      navigate("/inventory");
    },
    onError: (err) =>
      toast.error(err instanceof ApiError ? err.message : "Could not save the laptops."),
  });

  if (!can(perm.INVENTORY_EDIT)) {
    return (
      <div className="p-8 text-center text-sm text-[var(--text-muted)]">
        You do not have permission to add stock.
      </div>
    );
  }

  return (
    <div className="p-5">
      <PageHeader
        title="Add laptops to stock"
        description="Set the details they share, generate the rows, then change anything that differs per unit."
        actions={
          <>
            <Button variant="ghost" onClick={() => navigate("/inventory")}>
              Cancel
            </Button>
            <Button
              variant="primary"
              disabled={rows.length === 0}
              loading={save.isPending}
              onClick={() => save.mutate()}
            >
              <Save className="h-4 w-4" /> Save {rows.length > 0 ? `${rows.length} laptop${rows.length === 1 ? "" : "s"}` : ""}
            </Button>
          </>
        }
      />

      {/* Purchase batch */}
      <Card className="mb-3">
        <CardHeader
          title="Purchase details"
          subtitle="Optional - groups these laptops under one supplier bill."
          action={
            <label className="flex cursor-pointer items-center gap-2 text-[13px] text-[var(--text-muted)]">
              <Checkbox
                checked={trackBatch}
                onChange={(e) => setTrackBatch(e.target.checked)}
              />
              Track as a batch
            </label>
          }
        />
        {trackBatch && (
          <div className="grid grid-cols-2 gap-3 p-4 lg:grid-cols-4">
            <Field label="Purchase date">
              <Input
                type="date"
                value={batch.purchase_date ?? ""}
                onChange={(e) => setBatch({ ...batch, purchase_date: e.target.value })}
              />
            </Field>
            <Field label="Supplier / market">
              <Input
                value={batch.supplier_name ?? ""}
                onChange={(e) => setBatch({ ...batch, supplier_name: e.target.value })}
                placeholder="e.g. Hafeez Centre"
              />
            </Field>
            <Field label="Supplier phone">
              <Input
                value={batch.supplier_phone ?? ""}
                onChange={(e) => setBatch({ ...batch, supplier_phone: e.target.value })}
              />
            </Field>
            <Field label="Bill number">
              <Input
                value={batch.bill_no ?? ""}
                onChange={(e) => setBatch({ ...batch, bill_no: e.target.value })}
              />
            </Field>
          </div>
        )}
      </Card>

      {/* Template */}
      <Card className="mb-3">
        <CardHeader
          title="Shared details"
          subtitle="Everything these laptops have in common."
        />
        <div className="grid grid-cols-2 gap-3 p-4 lg:grid-cols-4">
          <Field label="Brand" required>
            <Select
              value={tpl.brand_id}
              onChange={(e) => setTpl({ ...tpl, brand_id: Number(e.target.value) })}
            >
              {(brands ?? []).map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Series / model" required>
            <Input
              value={tpl.series}
              onChange={(e) => setTpl({ ...tpl, series: e.target.value })}
              placeholder="e.g. ProBook 450 G8"
            />
          </Field>
          <Field label="Processor">
            <Input
              value={tpl.cpu}
              onChange={(e) => setTpl({ ...tpl, cpu: e.target.value })}
              placeholder="Intel Core i5"
            />
          </Field>
          <Field label="Generation">
            <Input
              value={tpl.cpu_gen}
              onChange={(e) => setTpl({ ...tpl, cpu_gen: e.target.value })}
              placeholder="11th"
            />
          </Field>

          <Field label="RAM type">
            <Select value={tpl.ram_type} onChange={(e) => setTpl({ ...tpl, ram_type: e.target.value })}>
              {RAM_TYPES.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </Select>
          </Field>
          <Field label="Graphics">
            <Input
              value={tpl.gpu}
              onChange={(e) => setTpl({ ...tpl, gpu: e.target.value })}
              placeholder="Intel Iris Xe"
            />
          </Field>
          <Field label="Screen size (inches)">
            <Input
              value={tpl.display_size}
              onChange={(e) => setTpl({ ...tpl, display_size: e.target.value })}
              inputMode="decimal"
            />
          </Field>
          <Field label="Resolution">
            <Input
              value={tpl.display_resolution}
              onChange={(e) => setTpl({ ...tpl, display_resolution: e.target.value })}
            />
          </Field>

          <Field label="Operating system">
            <Input value={tpl.os} onChange={(e) => setTpl({ ...tpl, os: e.target.value })} />
          </Field>
          <Field label="Release year">
            <Input
              value={tpl.release_year}
              onChange={(e) => setTpl({ ...tpl, release_year: e.target.value })}
              inputMode="numeric"
              placeholder="2023"
            />
          </Field>
          <Field label="Warranty">
            <Select
              value={tpl.warranty_type}
              onChange={(e) =>
                setTpl({ ...tpl, warranty_type: e.target.value as "none" | "shop" | "brand" })
              }
            >
              <option value="none">No warranty</option>
              <option value="shop">Shop warranty</option>
              <option value="brand">Brand warranty</option>
            </Select>
          </Field>
          <Field label="Warranty days">
            <Input
              value={tpl.warranty_days}
              onChange={(e) => setTpl({ ...tpl, warranty_days: e.target.value })}
              inputMode="numeric"
            />
          </Field>

          <div className="col-span-2 flex items-end gap-4 lg:col-span-4">
            <label className="flex cursor-pointer items-center gap-2 text-[13px]">
              <Checkbox
                checked={tpl.touchscreen}
                onChange={(e) => setTpl({ ...tpl, touchscreen: e.target.checked })}
              />
              Touchscreen
            </label>
            <label className="flex cursor-pointer items-center gap-2 text-[13px]">
              <Checkbox
                checked={tpl.keyboard_backlit}
                onChange={(e) => setTpl({ ...tpl, keyboard_backlit: e.target.checked })}
              />
              Backlit keyboard
            </label>
            <label className="flex cursor-pointer items-center gap-2 text-[13px]">
              <Checkbox
                checked={tpl.fingerprint}
                onChange={(e) => setTpl({ ...tpl, fingerprint: e.target.checked })}
              />
              Fingerprint reader
            </label>
          </div>
        </div>

        {/* Starting values + generate */}
        <div className="flex flex-wrap items-end gap-3 border-t border-[var(--border)] bg-[var(--surface-2)] p-4">
          <Field label="RAM (GB)" className="w-24">
            <Input
              value={tpl.ram_gb}
              onChange={(e) => setTpl({ ...tpl, ram_gb: e.target.value })}
              inputMode="numeric"
            />
          </Field>
          <Field label="Storage (GB)" className="w-28">
            <Input
              value={tpl.storage_gb}
              onChange={(e) => setTpl({ ...tpl, storage_gb: e.target.value })}
              inputMode="numeric"
            />
          </Field>
          <Field label="Storage type" className="w-36">
            <Select
              value={tpl.storage_type}
              onChange={(e) => setTpl({ ...tpl, storage_type: e.target.value })}
            >
              {STORAGE_TYPES.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </Select>
          </Field>
          <Field label="Condition" className="w-40">
            <Select
              value={tpl.condition}
              onChange={(e) => setTpl({ ...tpl, condition: e.target.value as Condition })}
            >
              {CONDITIONS.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Cost each" className="w-36">
            <MoneyInput
              symbol={symbol}
              value={tpl.cost}
              onChange={(e) => setTpl({ ...tpl, cost: e.target.value })}
            />
          </Field>
          <Field label="Sell price" className="w-36">
            <MoneyInput
              symbol={symbol}
              value={tpl.price}
              onChange={(e) => setTpl({ ...tpl, price: e.target.value })}
            />
          </Field>
          <Field label="Min price" className="w-36" hint="Floor for discounts">
            <MoneyInput
              symbol={symbol}
              value={tpl.min_price}
              onChange={(e) => setTpl({ ...tpl, min_price: e.target.value })}
            />
          </Field>

          <div className="ml-auto flex items-end gap-2">
            <Field label="How many?" className="w-24">
              <Input
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                inputMode="numeric"
              />
            </Field>
            <Button variant="primary" onClick={generate}>
              <Wand2 className="h-4 w-4" /> Generate rows
            </Button>
          </div>
        </div>
      </Card>

      {/* The grid */}
      <Card>
        <CardHeader
          title={`Laptops to add (${rows.length})`}
          subtitle="Each row is one physical laptop. Change anything that differs."
          action={
            rows.length > 0 ? (
              <div className="flex items-center gap-2">
                <Button variant="ghost" size="sm" onClick={addOne}>
                  <Plus className="h-3.5 w-3.5" /> Add row
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setRows([])}>
                  Clear all
                </Button>
              </div>
            ) : undefined
          }
        />

        {rows.length === 0 ? (
          <div className="px-6 py-14 text-center">
            <Layers className="mx-auto mb-2 h-8 w-8 text-[var(--text-subtle)]" />
            <p className="text-sm font-medium">No rows yet</p>
            <p className="mt-1 text-[13px] text-[var(--text-subtle)]">
              Fill in the shared details above, then choose how many and press Generate rows.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-[13px]">
              <thead className="bg-[var(--surface-2)] text-[var(--text-muted)]">
                <tr>
                  <th className="w-9 border-b border-[var(--border)] px-2 py-2 text-left text-[11px] font-semibold">
                    #
                  </th>
                  <GridHead label="Serial number" onFill={() => fillDown("serial_no")} width="170px" />
                  <GridHead label="RAM" onFill={() => fillDown("ram_gb")} width="70px" />
                  <GridHead label="Storage" onFill={() => fillDown("storage_gb")} width="80px" />
                  <GridHead label="Type" onFill={() => fillDown("storage_type")} width="112px" />
                  <GridHead label="Condition" onFill={() => fillDown("condition")} width="130px" />
                  <GridHead label="Colour" onFill={() => fillDown("color")} width="92px" />
                  <GridHead label="Batt %" onFill={() => fillDown("battery_health_pct")} width="72px" />
                  <GridHead label="Cost" onFill={() => fillDown("cost")} width="120px" />
                  <GridHead label="Price" onFill={() => fillDown("price")} width="120px" />
                  <GridHead label="Shelf" onFill={() => fillDown("location")} width="100px" />
                  <th className="w-20 border-b border-[var(--border)] px-2 py-2" />
                </tr>
              </thead>
              <tbody>
                {rows.map((row, index) => (
                  <tr key={row.key} className="border-b border-[var(--border)] last:border-0">
                    <td className="px-2 py-1 text-[11px] text-[var(--text-subtle)]">{index + 1}</td>
                    <GridCell>
                      <input
                        value={row.serial_no}
                        onChange={(e) => patch(row.key, { serial_no: e.target.value })}
                        placeholder="Optional"
                        className="w-full bg-transparent px-1.5 py-1 font-mono text-[12px] outline-none focus:bg-[var(--surface-2)]"
                      />
                    </GridCell>
                    <GridCell>
                      <input
                        value={row.ram_gb}
                        onChange={(e) => patch(row.key, { ram_gb: e.target.value })}
                        inputMode="numeric"
                        className="w-full bg-transparent px-1.5 py-1 text-right tnum outline-none focus:bg-[var(--surface-2)]"
                      />
                    </GridCell>
                    <GridCell>
                      <input
                        value={row.storage_gb}
                        onChange={(e) => patch(row.key, { storage_gb: e.target.value })}
                        inputMode="numeric"
                        className="w-full bg-transparent px-1.5 py-1 text-right tnum outline-none focus:bg-[var(--surface-2)]"
                      />
                    </GridCell>
                    <GridCell>
                      <select
                        value={row.storage_type}
                        onChange={(e) => patch(row.key, { storage_type: e.target.value })}
                        className="w-full cursor-pointer bg-transparent px-1 py-1 text-[12px] outline-none"
                      >
                        {STORAGE_TYPES.map((t) => (
                          <option key={t}>{t}</option>
                        ))}
                      </select>
                    </GridCell>
                    <GridCell>
                      <select
                        value={row.condition}
                        onChange={(e) =>
                          patch(row.key, { condition: e.target.value as Condition })
                        }
                        className="w-full cursor-pointer bg-transparent px-1 py-1 text-[12px] outline-none"
                      >
                        {CONDITIONS.map((c) => (
                          <option key={c.value} value={c.value}>
                            {c.label}
                          </option>
                        ))}
                      </select>
                    </GridCell>
                    <GridCell>
                      <input
                        value={row.color}
                        onChange={(e) => patch(row.key, { color: e.target.value })}
                        className="w-full bg-transparent px-1.5 py-1 outline-none focus:bg-[var(--surface-2)]"
                      />
                    </GridCell>
                    <GridCell>
                      <input
                        value={row.battery_health_pct}
                        onChange={(e) => patch(row.key, { battery_health_pct: e.target.value })}
                        inputMode="numeric"
                        className="w-full bg-transparent px-1.5 py-1 text-right tnum outline-none focus:bg-[var(--surface-2)]"
                      />
                    </GridCell>
                    <GridCell>
                      <input
                        value={row.cost}
                        onChange={(e) => patch(row.key, { cost: e.target.value })}
                        inputMode="decimal"
                        className="w-full bg-transparent px-1.5 py-1 text-right tnum outline-none focus:bg-[var(--surface-2)]"
                      />
                    </GridCell>
                    <GridCell>
                      <input
                        value={row.price}
                        onChange={(e) => patch(row.key, { price: e.target.value })}
                        inputMode="decimal"
                        className="w-full bg-transparent px-1.5 py-1 text-right tnum font-medium outline-none focus:bg-[var(--surface-2)]"
                      />
                    </GridCell>
                    <GridCell>
                      <input
                        value={row.location}
                        onChange={(e) => patch(row.key, { location: e.target.value })}
                        className="w-full bg-transparent px-1.5 py-1 outline-none focus:bg-[var(--surface-2)]"
                      />
                    </GridCell>
                    <td className="px-1 py-1">
                      <div className="flex items-center gap-0.5">
                        <button
                          onClick={() => setEditingRow(row)}
                          title="All fields for this laptop"
                          className="rounded p-1 text-[var(--text-subtle)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
                        >
                          <Settings2 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          onClick={() => duplicate(row.key)}
                          title="Duplicate"
                          className="rounded p-1 text-[var(--text-subtle)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </button>
                        <button
                          onClick={() => removeRow(row.key)}
                          title="Remove"
                          className="rounded p-1 text-[var(--text-subtle)] hover:bg-[var(--danger-soft)] hover:text-[var(--danger)]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {rows.length > 0 && (
          <div className="flex flex-wrap items-center justify-end gap-6 border-t border-[var(--border)] bg-[var(--surface-2)] px-4 py-3 text-[13px]">
            <span className="text-[var(--text-muted)]">
              Total cost:{" "}
              <span className="tnum font-semibold text-[var(--text)]">
                {symbol} {(totalCost / 100).toLocaleString("en-PK")}
              </span>
            </span>
            <span className="text-[var(--text-muted)]">
              Retail value:{" "}
              <span className="tnum font-semibold text-[var(--text)]">
                {symbol} {(totalRetail / 100).toLocaleString("en-PK")}
              </span>
            </span>
            <span className="text-[var(--text-muted)]">
              Expected margin:{" "}
              <span className="tnum font-semibold text-[var(--success)]">
                {symbol} {((totalRetail - totalCost) / 100).toLocaleString("en-PK")}
              </span>
            </span>
          </div>
        )}
      </Card>

      <RowDetailDialog
        row={editingRow}
        onClose={() => setEditingRow(null)}
        onSave={(updated) => {
          patch(updated.key, updated);
          setEditingRow(null);
        }}
      />
    </div>
  );
}

function GridHead({
  label,
  onFill,
  width,
}: {
  label: string;
  onFill: () => void;
  width: string;
}) {
  return (
    <th
      style={{ width }}
      className="group border-b border-[var(--border)] px-2 py-2 text-left text-[11px] font-semibold uppercase tracking-wide"
    >
      <span className="flex items-center gap-1">
        {label}
        <button
          onClick={onFill}
          title="Copy the first row's value to every row"
          className="opacity-0 transition-opacity group-hover:opacity-100"
        >
          <svg viewBox="0 0 24 24" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
            <path d="M12 5v14M19 12l-7 7-7-7" />
          </svg>
        </button>
      </span>
    </th>
  );
}

function GridCell({ children }: { children: React.ReactNode }) {
  return <td className="border-l border-[var(--border)] p-0">{children}</td>;
}

/** Full editor for a single row - covers the fields the grid does not show. */
function RowDetailDialog({
  row,
  onClose,
  onSave,
}: {
  row: DraftRow | null;
  onClose: () => void;
  onSave: (row: DraftRow) => void;
}) {
  const [draft, setDraft] = React.useState<DraftRow | null>(row);
  React.useEffect(() => setDraft(row), [row]);
  if (!draft) return null;

  const extra = draft.extra;
  const setExtra = (changes: Partial<UnitInput>) =>
    setDraft({ ...draft, extra: { ...extra, ...changes } });

  return (
    <Dialog
      open={!!row}
      onOpenChange={(open) => !open && onClose()}
      title="All details for this laptop"
      description="Anything set here applies only to this unit."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => onSave(draft)}>
            Apply
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-3">
        <Field label="Serial number" className="col-span-2">
          <Input
            value={draft.serial_no}
            onChange={(e) => setDraft({ ...draft, serial_no: e.target.value })}
          />
        </Field>
        <Field label="Second storage (GB)">
          <Input
            value={extra.storage2_gb?.toString() ?? ""}
            onChange={(e) =>
              setExtra({ storage2_gb: e.target.value ? Number(e.target.value) : null })
            }
            inputMode="numeric"
          />
        </Field>
        <Field label="Second storage type">
          <Select
            value={extra.storage2_type ?? ""}
            onChange={(e) => setExtra({ storage2_type: e.target.value || null })}
          >
            <option value="">None</option>
            {STORAGE_TYPES.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </Select>
        </Field>
        <Field label="Graphics memory (GB)">
          <Input
            value={extra.gpu_vram_gb?.toString() ?? ""}
            onChange={(e) =>
              setExtra({ gpu_vram_gb: e.target.value ? Number(e.target.value) : null })
            }
            inputMode="numeric"
          />
        </Field>
        <Field label="Display panel">
          <Input
            value={extra.display_panel ?? ""}
            onChange={(e) => setExtra({ display_panel: e.target.value || null })}
            placeholder="IPS, OLED…"
          />
        </Field>
        <Field label="Condition notes" className="col-span-2">
          <Textarea
            value={extra.condition_notes ?? ""}
            onChange={(e) => setExtra({ condition_notes: e.target.value || null })}
            placeholder="Small dent on the lid, keyboard slightly worn…"
            className="min-h-16"
          />
        </Field>
        <Field label="Internal notes" className="col-span-2">
          <Textarea
            value={draft.notes}
            onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
            className="min-h-16"
          />
        </Field>
        <Field label="Minimum price" className="col-span-2" hint="Lowest price this may be sold at.">
          <MoneyInput
            value={draft.min_price}
            onChange={(e) => setDraft({ ...draft, min_price: e.target.value })}
          />
        </Field>
      </div>
    </Dialog>
  );
}
