import * as React from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import { AlertTriangle, ArrowLeft, Barcode, Pencil, Tag, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { api, ApiError } from "@/lib/api";
import type { Condition, DamageInput, UnitInput } from "@/lib/types";
import { formatMoney, toPaisa, toRupeeString } from "@/lib/money";
import { CONDITION_LABELS, formatDate, formatDateTime } from "@/lib/utils";
import { perm } from "@/lib/permissions";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  Field,
  Input,
  LoadingBlock,
  MoneyInput,
  PageHeader,
  Select,
  StatusBadge,
  Textarea,
} from "@/components/ui";
import { ConfirmDialog, Dialog } from "@/components/overlays";
import { useCurrency, useInvalidate, useSession } from "@/app/providers";

const CONDITIONS = Object.entries(CONDITION_LABELS) as [Condition, string][];

export default function UnitDetailPage() {
  const { id } = useParams();
  const unitId = Number(id);
  const navigate = useNavigate();
  const { can } = useSession();
  const symbol = useCurrency();
  const invalidate = useInvalidate();

  const [editing, setEditing] = React.useState(false);
  const [priceOpen, setPriceOpen] = React.useState(false);
  const [damageOpen, setDamageOpen] = React.useState(false);
  const [deleteOpen, setDeleteOpen] = React.useState(false);

  const { data: unit, isLoading } = useQuery({
    queryKey: ["unit", unitId],
    queryFn: () => api.getUnit(unitId),
    enabled: Number.isFinite(unitId),
  });

  const { data: history } = useQuery({
    queryKey: ["price-changes", unitId],
    queryFn: () => api.listPriceChanges(unitId, 1, 20),
    enabled: Number.isFinite(unitId),
  });

  const remove = useMutation({
    mutationFn: () => api.deleteUnit(unitId),
    onSuccess: () => {
      toast.success("Laptop removed from stock.");
      invalidate("units", "dashboard");
      navigate("/inventory");
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Could not delete."),
  });

  if (isLoading) return <LoadingBlock />;
  if (!unit) return <div className="p-8 text-center text-sm">Laptop not found.</div>;

  const margin =
    unit.cost_paisa !== null && unit.price_paisa > 0
      ? Math.round(((unit.price_paisa - unit.cost_paisa) / unit.price_paisa) * 100)
      : null;

  return (
    <div className="p-5">
      <PageHeader
        title={unit.title}
        description={`${unit.sku}${unit.serial_no ? ` · Serial ${unit.serial_no}` : ""}`}
        actions={
          <>
            <Button variant="ghost" onClick={() => navigate("/inventory")}>
              <ArrowLeft className="h-4 w-4" /> Back
            </Button>
            {unit.status === "in_stock" && (
              <Button variant="ghost" onClick={() => navigate(`/print/labels?ids=${unit.id}`)}>
                <Barcode className="h-4 w-4" /> Label
              </Button>
            )}
            {can(perm.PRICE_CHANGE) && unit.status === "in_stock" && (
              <Button variant="secondary" onClick={() => setPriceOpen(true)}>
                <Tag className="h-4 w-4" /> Change price
              </Button>
            )}
            {can(perm.DAMAGES_MANAGE) && unit.status === "damaged" && (
              <Button variant="secondary" onClick={() => navigate("/damages")}>
                <AlertTriangle className="h-4 w-4" /> Resolve damage
              </Button>
            )}
            {can(perm.DAMAGES_MANAGE) && unit.status === "in_stock" && (
              <Button variant="secondary" onClick={() => setDamageOpen(true)}>
                <AlertTriangle className="h-4 w-4" /> Report damage
              </Button>
            )}
            {can(perm.INVENTORY_EDIT) && unit.status !== "sold" && (
              <Button variant="primary" onClick={() => setEditing(true)}>
                <Pencil className="h-4 w-4" /> Edit
              </Button>
            )}
            {can(perm.INVENTORY_DELETE) && (
              <Button variant="ghost" size="icon" onClick={() => setDeleteOpen(true)} aria-label="Delete">
                <Trash2 className="h-4 w-4 text-[var(--danger)]" />
              </Button>
            )}
          </>
        }
      />

      <div className="grid gap-3 lg:grid-cols-3">
        <div className="space-y-3 lg:col-span-2">
          <Card>
            <CardHeader title="Specification" />
            <dl className="grid grid-cols-2 gap-x-6 gap-y-3 p-4 md:grid-cols-3">
              <Spec label="Brand" value={unit.brand} />
              <Spec label="Series" value={unit.series} />
              <Spec label="Model" value={unit.model_name} />
              <Spec label="Processor" value={unit.cpu} />
              <Spec label="Generation" value={unit.cpu_gen} />
              <Spec label="RAM" value={unit.ram_gb ? `${unit.ram_gb} GB ${unit.ram_type ?? ""}` : null} />
              <Spec
                label="Storage"
                value={unit.storage_gb ? `${unit.storage_gb} GB ${unit.storage_type ?? ""}` : null}
              />
              <Spec
                label="Second storage"
                value={unit.storage2_gb ? `${unit.storage2_gb} GB ${unit.storage2_type ?? ""}` : null}
              />
              <Spec label="Graphics" value={unit.gpu} />
              <Spec
                label="Display"
                value={
                  unit.display_size
                    ? `${unit.display_size}" ${unit.display_resolution ?? ""} ${unit.display_panel ?? ""}`
                    : null
                }
              />
              <Spec label="Touchscreen" value={unit.touchscreen ? "Yes" : "No"} />
              <Spec label="Backlit keyboard" value={unit.keyboard_backlit ? "Yes" : "No"} />
              <Spec label="Fingerprint" value={unit.fingerprint ? "Yes" : "No"} />
              <Spec label="Operating system" value={unit.os} />
              <Spec label="Colour" value={unit.color} />
              <Spec label="Release year" value={unit.release_year?.toString()} />
              <Spec
                label="Battery health"
                value={unit.battery_health_pct ? `${unit.battery_health_pct}%` : null}
              />
              <Spec label="Condition" value={CONDITION_LABELS[unit.condition]} />
              <Spec label="Shelf / location" value={unit.location} />
            </dl>
            {unit.condition_notes && (
              <div className="border-t border-[var(--border)] px-4 py-3">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-subtle)]">
                  Condition notes
                </p>
                <p className="mt-1 text-[13px]">{unit.condition_notes}</p>
              </div>
            )}
            {unit.notes && (
              <div className="border-t border-[var(--border)] px-4 py-3">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-subtle)]">
                  Internal notes
                </p>
                <p className="mt-1 text-[13px]">{unit.notes}</p>
              </div>
            )}
          </Card>

          {history && history.items.length > 0 && (
            <Card>
              <CardHeader title="Price history" />
              <div className="divide-y divide-[var(--border)]">
                {history.items.map((change) => (
                  <div key={change.id} className="flex items-center gap-3 px-4 py-2.5 text-[13px]">
                    <Badge tone="neutral">{change.field.replace("_", " ")}</Badge>
                    <span className="tnum text-[var(--text-muted)] line-through">
                      {formatMoney(change.old_paisa, { symbol })}
                    </span>
                    <span className="tnum font-medium">
                      {formatMoney(change.new_paisa, { symbol })}
                    </span>
                    <span className="ml-auto text-[11px] text-[var(--text-subtle)]">
                      {change.changed_by ?? "-"} · {formatDateTime(change.changed_at)}
                    </span>
                  </div>
                ))}
              </div>
            </Card>
          )}
        </div>

        {/* Money and status */}
        <div className="space-y-3">
          <Card className="p-4">
            <div className="mb-3 flex items-center justify-between">
              <span className="text-[13px] text-[var(--text-muted)]">Status</span>
              <StatusBadge status={unit.status} />
            </div>
            <div className="space-y-2 text-[13px]">
              {unit.cost_paisa !== null && (
                <MoneyRow label="Purchase cost" value={formatMoney(unit.cost_paisa, { symbol })} />
              )}
              {unit.extra_cost_paisa ? (
                <MoneyRow
                  label="Extra costs"
                  value={formatMoney(unit.extra_cost_paisa, { symbol })}
                />
              ) : null}
              <div className="flex items-center justify-between border-t border-[var(--border)] pt-2">
                <span className="font-medium">Selling price</span>
                <span className="tnum text-lg font-bold text-[var(--accent)]">
                  {formatMoney(unit.price_paisa, { symbol })}
                </span>
              </div>
              {unit.min_price_paisa !== null && unit.min_price_paisa > 0 && (
                <MoneyRow
                  label="Minimum price"
                  value={formatMoney(unit.min_price_paisa, { symbol })}
                />
              )}
              {margin !== null && (
                <div className="flex items-center justify-between">
                  <span className="text-[var(--text-muted)]">Margin</span>
                  <Badge tone={margin >= 15 ? "success" : margin >= 5 ? "warning" : "danger"}>
                    {margin}%
                  </Badge>
                </div>
              )}
            </div>
          </Card>

          <Card>
            <CardHeader title="Purchase & warranty" />
            <dl className="space-y-3 p-4">
              <Spec label="Bought on" value={formatDate(unit.purchase_date)} />
              <Spec label="Supplier" value={unit.supplier_name} />
              <Spec label="Batch" value={unit.batch_ref} />
              <Spec label="Days in stock" value={`${unit.age_days} days`} />
              <Spec
                label="Warranty"
                value={
                  unit.warranty_days > 0
                    ? `${unit.warranty_days} days (${unit.warranty_type})`
                    : "None"
                }
              />
              {unit.sold_invoice_no && (
                <Spec
                  label="Sold on"
                  value={`${unit.sold_invoice_no} · ${formatDate(unit.sold_date)}`}
                />
              )}
            </dl>
          </Card>
        </div>
      </div>

      {editing && (
        <EditUnitDialog
          unit={unit}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            invalidate("unit", "units", "dashboard");
          }}
        />
      )}

      <PriceDialog
        open={priceOpen}
        onOpenChange={setPriceOpen}
        currentPaisa={unit.price_paisa}
        unitId={unit.id}
        onSaved={() => invalidate("unit", "units", "price-changes")}
      />

      <DamageDialog
        open={damageOpen}
        onOpenChange={setDamageOpen}
        unitId={unit.id}
        costPaisa={
          unit.cost_paisa !== null ? unit.cost_paisa + (unit.extra_cost_paisa ?? 0) : null
        }
        onSaved={() => invalidate("unit", "units", "damages", "dashboard")}
      />

      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="Delete this laptop?"
        destructive
        confirmLabel="Delete"
        loading={remove.isPending}
        message={`${unit.sku} will be removed permanently. This cannot be undone.`}
        onConfirm={() => remove.mutate()}
      />
    </div>
  );
}

function Spec({ label, value }: { label: string; value?: string | null }) {
  return (
    <div>
      <dt className="text-[11px] uppercase tracking-wide text-[var(--text-subtle)]">{label}</dt>
      <dd className="mt-0.5 text-[13px] text-[var(--text)]">{value?.trim() || "-"}</dd>
    </div>
  );
}

function MoneyRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between">
      <span className="text-[var(--text-muted)]">{label}</span>
      <span className="tnum">{value}</span>
    </div>
  );
}

function PriceDialog({
  open,
  onOpenChange,
  currentPaisa,
  unitId,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  currentPaisa: number;
  unitId: number;
  onSaved: () => void;
}) {
  const symbol = useCurrency();
  const [price, setPrice] = React.useState(toRupeeString(currentPaisa));
  const [reason, setReason] = React.useState("");

  React.useEffect(() => {
    if (open) {
      setPrice(toRupeeString(currentPaisa));
      setReason("");
    }
  }, [open, currentPaisa]);

  const save = useMutation({
    mutationFn: () => api.changeUnitPrice(unitId, toPaisa(price), reason.trim() || null),
    onSuccess: () => {
      toast.success("Price updated.");
      onSaved();
      onOpenChange(false);
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Could not change the price."),
  });

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Change selling price"
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>
            Save price
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="New price" required>
          <MoneyInput symbol={symbol} value={price} onChange={(e) => setPrice(e.target.value)} autoFocus />
        </Field>
        <Field label="Reason" hint="Recorded in the price history.">
          <Input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. Slow moving, market rate dropped"
          />
        </Field>
      </div>
    </Dialog>
  );
}

function DamageDialog({
  open,
  onOpenChange,
  unitId,
  costPaisa,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  unitId: number;
  costPaisa: number | null;
  onSaved: () => void;
}) {
  const symbol = useCurrency();
  const [form, setForm] = React.useState<DamageInput>({
    unit_id: unitId,
    damage_type: "Physical",
    severity: "minor",
    description: "",
    estimated_loss_paisa: 0,
    repair_cost_paisa: 0,
    action: "repair",
  });
  const [loss, setLoss] = React.useState("");
  const [repair, setRepair] = React.useState("");

  const save = useMutation({
    mutationFn: () =>
      api.recordDamage({
        ...form,
        unit_id: unitId,
        estimated_loss_paisa: toPaisa(loss),
        repair_cost_paisa: toPaisa(repair),
        description: form.description?.trim() || null,
      }),
    onSuccess: () => {
      toast.success(
        form.action === "write_off"
          ? "Laptop written off and removed from stock."
          : "Damage recorded. The laptop is held back from sale.",
      );
      onSaved();
      onOpenChange(false);
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Could not save."),
  });

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Report damage"
      description="The laptop will be taken out of sale until this is resolved."
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>
            Record damage
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-3">
        <Field label="Type">
          <Select
            value={form.damage_type}
            onChange={(e) => setForm({ ...form, damage_type: e.target.value })}
          >
            {["Physical", "Screen", "Liquid", "Electrical", "Battery", "Theft / lost", "Dead on arrival"].map(
              (t) => (
                <option key={t}>{t}</option>
              ),
            )}
          </Select>
        </Field>
        <Field label="Severity">
          <Select
            value={form.severity}
            onChange={(e) =>
              setForm({ ...form, severity: e.target.value as DamageInput["severity"] })
            }
          >
            <option value="minor">Minor</option>
            <option value="major">Major</option>
            <option value="total">Total loss</option>
          </Select>
        </Field>
        <Field label="What happened?" className="col-span-2">
          <Textarea
            value={form.description ?? ""}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
            placeholder="Describe the damage…"
          />
        </Field>
        <Field
          label={form.action === "write_off" ? "Loss to record" : "Estimated loss"}
          hint={
            form.action === "write_off"
              ? "Leave empty to count the full cost."
              : costPaisa !== null
                ? `Cost was ${formatMoney(costPaisa, { symbol })}`
                : undefined
          }
        >
          <MoneyInput
            symbol={symbol}
            value={loss}
            placeholder={form.action === "write_off" ? "Full cost" : undefined}
            onChange={(e) => setLoss(e.target.value)}
          />
        </Field>
        <Field label="Repair cost">
          <MoneyInput symbol={symbol} value={repair} onChange={(e) => setRepair(e.target.value)} />
        </Field>
        <Field label="What next?" className="col-span-2">
          <Select
            value={form.action}
            onChange={(e) => setForm({ ...form, action: e.target.value as DamageInput["action"] })}
          >
            <option value="repair">Repair it</option>
            <option value="sell_as_is">Sell as is</option>
            <option value="claim_supplier">Claim from supplier</option>
            <option value="write_off">Write it off</option>
          </Select>
        </Field>
      </div>
    </Dialog>
  );
}

/** Edit every field of an existing unit. */
function EditUnitDialog({
  unit,
  onClose,
  onSaved,
}: {
  unit: import("@/lib/types").UnitDetail;
  onClose: () => void;
  onSaved: () => void;
}) {
  const symbol = useCurrency();
  const { can } = useSession();
  const mayPrice = can(perm.PRICE_CHANGE);
  const { data: brands } = useQuery({ queryKey: ["brands"], queryFn: api.listBrands });

  const [form, setForm] = React.useState<UnitInput>({
    serial_no: unit.serial_no,
    brand_id: unit.brand_id,
    series: unit.series,
    model_name: unit.model_name,
    cpu: unit.cpu,
    cpu_gen: unit.cpu_gen,
    ram_gb: unit.ram_gb,
    ram_type: unit.ram_type,
    storage_gb: unit.storage_gb,
    storage_type: unit.storage_type,
    storage2_gb: unit.storage2_gb,
    storage2_type: unit.storage2_type,
    gpu: unit.gpu,
    gpu_vram_gb: unit.gpu_vram_gb,
    display_size: unit.display_size,
    display_resolution: unit.display_resolution,
    display_panel: unit.display_panel,
    touchscreen: unit.touchscreen,
    os: unit.os,
    keyboard_backlit: unit.keyboard_backlit,
    fingerprint: unit.fingerprint,
    battery_health_pct: unit.battery_health_pct,
    color: unit.color,
    condition: unit.condition,
    condition_notes: unit.condition_notes,
    release_year: unit.release_year,
    cost_paisa: unit.cost_paisa ?? 0,
    extra_cost_paisa: unit.extra_cost_paisa ?? 0,
    price_paisa: unit.price_paisa,
    min_price_paisa: unit.min_price_paisa ?? 0,
    location: unit.location,
    warranty_type: unit.warranty_type,
    warranty_days: unit.warranty_days,
    notes: unit.notes,
  });

  const [cost, setCost] = React.useState(toRupeeString(unit.cost_paisa ?? 0));
  const [price, setPrice] = React.useState(toRupeeString(unit.price_paisa));
  const [minPrice, setMinPrice] = React.useState(toRupeeString(unit.min_price_paisa ?? 0));

  const set = <K extends keyof UnitInput>(key: K, value: UnitInput[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  const save = useMutation({
    mutationFn: () =>
      api.updateUnit(unit.id, {
        ...form,
        cost_paisa: toPaisa(cost),
        price_paisa: toPaisa(price),
        min_price_paisa: toPaisa(minPrice),
      }),
    onSuccess: () => {
      toast.success("Laptop updated.");
      onSaved();
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Could not save."),
  });

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title="Edit laptop"
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>
            Save changes
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
        <Field label="Serial number" className="col-span-2 md:col-span-3">
          <Input value={form.serial_no ?? ""} onChange={(e) => set("serial_no", e.target.value || null)} />
        </Field>
        <Field label="Brand">
          <Select value={form.brand_id} onChange={(e) => set("brand_id", Number(e.target.value))}>
            {(brands ?? []).map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Series" required>
          <Input value={form.series} onChange={(e) => set("series", e.target.value)} />
        </Field>
        <Field label="Model name">
          <Input value={form.model_name ?? ""} onChange={(e) => set("model_name", e.target.value || null)} />
        </Field>
        <Field label="Processor">
          <Input value={form.cpu ?? ""} onChange={(e) => set("cpu", e.target.value || null)} />
        </Field>
        <Field label="Generation">
          <Input value={form.cpu_gen ?? ""} onChange={(e) => set("cpu_gen", e.target.value || null)} />
        </Field>
        <Field label="Condition">
          <Select
            value={form.condition}
            onChange={(e) => set("condition", e.target.value as Condition)}
          >
            {CONDITIONS.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="RAM (GB)">
          <Input
            value={form.ram_gb ?? ""}
            inputMode="numeric"
            onChange={(e) => set("ram_gb", e.target.value ? Number(e.target.value) : null)}
          />
        </Field>
        <Field label="Storage (GB)">
          <Input
            value={form.storage_gb ?? ""}
            inputMode="numeric"
            onChange={(e) => set("storage_gb", e.target.value ? Number(e.target.value) : null)}
          />
        </Field>
        <Field label="Storage type">
          <Input
            value={form.storage_type ?? ""}
            onChange={(e) => set("storage_type", e.target.value || null)}
          />
        </Field>
        <Field label="Graphics">
          <Input value={form.gpu ?? ""} onChange={(e) => set("gpu", e.target.value || null)} />
        </Field>
        <Field label="Screen size">
          <Input
            value={form.display_size ?? ""}
            inputMode="decimal"
            onChange={(e) => set("display_size", e.target.value ? Number(e.target.value) : null)}
          />
        </Field>
        <Field label="Battery health %">
          <Input
            value={form.battery_health_pct ?? ""}
            inputMode="numeric"
            onChange={(e) =>
              set("battery_health_pct", e.target.value ? Number(e.target.value) : null)
            }
          />
        </Field>
        <Field label="Colour">
          <Input value={form.color ?? ""} onChange={(e) => set("color", e.target.value || null)} />
        </Field>
        <Field label="Shelf / location">
          <Input value={form.location ?? ""} onChange={(e) => set("location", e.target.value || null)} />
        </Field>
        <Field label="Warranty days">
          <Input
            value={form.warranty_days}
            inputMode="numeric"
            onChange={(e) => set("warranty_days", Number(e.target.value) || 0)}
          />
        </Field>

        {unit.cost_paisa !== null && (
          <Field label="Purchase cost">
            <MoneyInput
              symbol={symbol}
              value={cost}
              disabled={!mayPrice}
              onChange={(e) => setCost(e.target.value)}
            />
          </Field>
        )}
        <Field label="Selling price">
          <MoneyInput
            symbol={symbol}
            value={price}
            disabled={!mayPrice}
            onChange={(e) => setPrice(e.target.value)}
          />
        </Field>
        {unit.min_price_paisa !== null && (
          <Field label="Minimum price">
            <MoneyInput
              symbol={symbol}
              value={minPrice}
              disabled={!mayPrice}
              onChange={(e) => setMinPrice(e.target.value)}
            />
          </Field>
        )}

        <Field label="Condition notes" className="col-span-2 md:col-span-3">
          <Textarea
            value={form.condition_notes ?? ""}
            onChange={(e) => set("condition_notes", e.target.value || null)}
          />
        </Field>
        <Field label="Internal notes" className="col-span-2 md:col-span-3">
          <Textarea value={form.notes ?? ""} onChange={(e) => set("notes", e.target.value || null)} />
        </Field>
      </div>
    </Dialog>
  );
}
