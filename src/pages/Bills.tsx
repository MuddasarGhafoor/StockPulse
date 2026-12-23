import * as React from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CalendarClock, FileText, Pencil, Plus, Trash2, Wallet } from "lucide-react";
import { toast } from "sonner";
import { api, ApiError } from "@/lib/api";
import type { BillInput, BillRow, PaymentMethod } from "@/lib/types";
import { formatMoney, toPaisa, toRupeeString } from "@/lib/money";
import { PAYMENT_LABELS, formatDate, relativeDays, todayISO } from "@/lib/utils";
import {
  Badge,
  Button,
  Card,
  Checkbox,
  EmptyState,
  ErrorBlock,
  Field,
  Input,
  MoneyInput,
  PageHeader,
  Select,
  Stat,
  StatusBadge,
  Textarea,
} from "@/components/ui";
import { ChipFilter, Column, DataTable } from "@/components/table";
import { ConfirmDialog, Dialog } from "@/components/overlays";
import { useCurrency, useInvalidate } from "@/app/providers";

const BILL_TYPES = [
  "Rent",
  "Electricity",
  "Internet",
  "Gas",
  "Water",
  "Salaries",
  "Security",
  "Maintenance",
  "Other",
];

export default function BillsPage() {
  const symbol = useCurrency();
  const invalidate = useInvalidate();

  const [statuses, setStatuses] = React.useState<string[]>(["unpaid", "partial"]);
  const [editing, setEditing] = React.useState<BillRow | null>(null);
  const [creating, setCreating] = React.useState(false);
  const [paying, setPaying] = React.useState<BillRow | null>(null);
  const [deleting, setDeleting] = React.useState<BillRow | null>(null);

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["bills", statuses],
    queryFn: () => api.listBills(statuses.length ? statuses : null, 1, 200),
  });

  const outstanding = (data?.items ?? [])
    .filter((b) => b.status !== "paid")
    .reduce((sum, b) => sum + (b.amount_paisa - b.paid_paisa), 0);
  const overdue = (data?.items ?? []).filter(
    (b) => b.status !== "paid" && b.days_until_due < 0,
  ).length;

  const remove = useMutation({
    mutationFn: (id: number) => api.deleteBill(id),
    onSuccess: () => {
      toast.success("Bill deleted.");
      invalidate("bills", "dashboard");
      setDeleting(null);
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Could not delete."),
  });

  const columns: Column<BillRow>[] = [
    {
      key: "title",
      header: "Bill",
      cell: (b) => (
        <div className="min-w-0">
          <p className="truncate font-medium">
            {b.title}
            {b.is_recurring && (
              <Badge tone="info" className="ml-2">
                Repeats
              </Badge>
            )}
          </p>
          <p className="truncate text-[11px] text-[var(--text-subtle)]">
            {b.bill_type}
            {b.provider ? ` · ${b.provider}` : ""}
            {b.period ? ` · ${b.period}` : ""}
          </p>
        </div>
      ),
    },
    {
      key: "due",
      header: "Due",
      width: "150px",
      cell: (b) => (
        <div>
          <p>{formatDate(b.due_date)}</p>
          {b.status !== "paid" && (
            <p
              className={`text-[11px] ${
                b.days_until_due < 0
                  ? "font-medium text-[var(--danger)]"
                  : b.days_until_due <= 3
                    ? "text-[var(--warning)]"
                    : "text-[var(--text-subtle)]"
              }`}
            >
              {relativeDays(b.days_until_due)}
            </p>
          )}
        </div>
      ),
    },
    {
      key: "amount",
      header: "Amount",
      width: "124px",
      align: "right",
      cell: (b) => formatMoney(b.amount_paisa, { symbol }),
    },
    {
      key: "outstanding",
      header: "Outstanding",
      width: "124px",
      align: "right",
      cell: (b) => (
        <span className={b.amount_paisa - b.paid_paisa > 0 ? "font-semibold text-[var(--danger)]" : ""}>
          {formatMoney(b.amount_paisa - b.paid_paisa, { symbol })}
        </span>
      ),
    },
    { key: "status", header: "Status", width: "100px", cell: (b) => <StatusBadge status={b.status} /> },
    {
      key: "actions",
      header: "",
      width: "150px",
      cell: (b) => (
        <div className="flex items-center gap-1">
          {b.status !== "paid" && (
            <Button
              size="sm"
              variant="secondary"
              onClick={(e) => {
                e.stopPropagation();
                setPaying(b);
              }}
            >
              <Wallet className="h-3.5 w-3.5" /> Pay
            </Button>
          )}
          <button
            onClick={(e) => {
              e.stopPropagation();
              setEditing(b);
            }}
            className="rounded p-1 text-[var(--text-subtle)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
            aria-label="Edit"
          >
            <Pencil className="h-3.5 w-3.5" />
          </button>
          {b.paid_paisa === 0 && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                setDeleting(b);
              }}
              className="rounded p-1 text-[var(--text-subtle)] hover:bg-[var(--danger-soft)] hover:text-[var(--danger)]"
              aria-label="Delete"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      ),
    },
  ];

  if (error) return <ErrorBlock error={error} onRetry={() => void refetch()} />;

  return (
    <div className="p-5">
      <PageHeader
        title="Bills"
        description="Rent, utilities and anything else the shop pays on a schedule."
        actions={
          <Button variant="primary" onClick={() => setCreating(true)}>
            <Plus className="h-4 w-4" /> Add bill
          </Button>
        }
      />

      <div className="mb-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          label="Outstanding"
          value={formatMoney(outstanding, { symbol })}
          tone={outstanding > 0 ? "danger" : "success"}
          icon={FileText}
        />
        <Stat
          label="Overdue"
          value={overdue}
          hint={overdue > 0 ? "Past the due date" : "Nothing overdue"}
          tone={overdue > 0 ? "danger" : "success"}
          icon={CalendarClock}
        />
      </div>

      <Card>
        <div className="border-b border-[var(--border)] p-3">
          <ChipFilter
            options={[
              { value: "unpaid", label: "Unpaid" },
              { value: "partial", label: "Partly paid" },
              { value: "paid", label: "Paid" },
            ]}
            selected={statuses}
            onChange={setStatuses}
          />
        </div>

        <DataTable
          columns={columns}
          rows={data?.items ?? []}
          loading={isLoading}
          rowKey={(b) => b.id}
          empty={
            <EmptyState
              icon={FileText}
              title="No bills to show"
              description="Add your rent and utility bills to get reminders before they are due."
              action={
                <Button variant="primary" onClick={() => setCreating(true)}>
                  <Plus className="h-4 w-4" /> Add bill
                </Button>
              }
            />
          }
        />
      </Card>

      {(creating || editing) && (
        <BillDialog
          bill={editing}
          onClose={() => {
            setCreating(false);
            setEditing(null);
          }}
        />
      )}

      {paying && <PayDialog bill={paying} onClose={() => setPaying(null)} />}

      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(open) => !open && setDeleting(null)}
        title="Delete this bill?"
        destructive
        confirmLabel="Delete"
        loading={remove.isPending}
        message={deleting ? `"${deleting.title}" will be removed.` : ""}
        onConfirm={() => deleting && remove.mutate(deleting.id)}
      />
    </div>
  );
}

function BillDialog({ bill, onClose }: { bill: BillRow | null; onClose: () => void }) {
  const symbol = useCurrency();
  const invalidate = useInvalidate();

  const [form, setForm] = React.useState<BillInput>({
    title: bill?.title ?? "",
    bill_type: bill?.bill_type ?? "Rent",
    provider: bill?.provider ?? "",
    period: bill?.period ?? new Date().toISOString().slice(0, 7),
    due_date: bill?.due_date ?? todayISO(),
    amount_paisa: bill?.amount_paisa ?? 0,
    is_recurring: bill?.is_recurring ?? false,
    recur_day: bill?.recur_day ?? null,
    notes: bill?.notes ?? "",
  });
  const [amount, setAmount] = React.useState(bill ? toRupeeString(bill.amount_paisa) : "");

  const save = useMutation({
    mutationFn: async () => {
      const payload: BillInput = {
        ...form,
        title: form.title.trim(),
        amount_paisa: toPaisa(amount),
        provider: form.provider?.trim() || null,
        period: form.period?.trim() || null,
        notes: form.notes?.trim() || null,
      };
      if (bill) await api.updateBill(bill.id, payload);
      else await api.createBill(payload);
    },
    onSuccess: () => {
      toast.success(bill ? "Bill updated." : "Bill added.");
      invalidate("bills", "dashboard", "notifications");
      onClose();
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Could not save."),
  });

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={bill ? "Edit bill" : "Add bill"}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>
            {bill ? "Save changes" : "Add bill"}
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-3">
        <Field label="Title" required className="col-span-2">
          <Input
            autoFocus
            value={form.title}
            onChange={(e) => setForm({ ...form, title: e.target.value })}
            placeholder="e.g. Shop rent — August"
          />
        </Field>
        <Field label="Type">
          <Select
            value={form.bill_type}
            onChange={(e) => setForm({ ...form, bill_type: e.target.value })}
          >
            {BILL_TYPES.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </Select>
        </Field>
        <Field label="Provider">
          <Input
            value={form.provider ?? ""}
            onChange={(e) => setForm({ ...form, provider: e.target.value })}
            placeholder="e.g. LESCO, landlord"
          />
        </Field>
        <Field label="Amount" required>
          <MoneyInput symbol={symbol} value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
        <Field label="Due date" required>
          <Input
            type="date"
            value={form.due_date}
            onChange={(e) => setForm({ ...form, due_date: e.target.value })}
          />
        </Field>
        <Field label="Period" hint="e.g. 2026-08">
          <Input
            value={form.period ?? ""}
            onChange={(e) => setForm({ ...form, period: e.target.value })}
          />
        </Field>
        <div className="flex items-end pb-2">
          <label className="flex cursor-pointer items-center gap-2 text-[13px]">
            <Checkbox
              checked={form.is_recurring}
              onChange={(e) => setForm({ ...form, is_recurring: e.target.checked })}
            />
            Repeats every month
          </label>
        </div>
        <Field label="Notes" className="col-span-2">
          <Textarea
            value={form.notes ?? ""}
            onChange={(e) => setForm({ ...form, notes: e.target.value })}
            className="min-h-16"
          />
        </Field>
      </div>
      {form.is_recurring && (
        <p className="mt-3 rounded-lg bg-[var(--info-soft)] px-3 py-2 text-[12px] text-[var(--info)]">
          When this bill is fully paid, next month's copy is created automatically.
        </p>
      )}
    </Dialog>
  );
}

function PayDialog({ bill, onClose }: { bill: BillRow; onClose: () => void }) {
  const symbol = useCurrency();
  const invalidate = useInvalidate();
  const outstanding = bill.amount_paisa - bill.paid_paisa;

  const [amount, setAmount] = React.useState(toRupeeString(outstanding));
  const [method, setMethod] = React.useState<PaymentMethod>("cash");
  const [reference, setReference] = React.useState("");
  const [date, setDate] = React.useState(todayISO());

  const pay = useMutation({
    mutationFn: () =>
      api.payBill(bill.id, toPaisa(amount), method, reference.trim() || null, date),
    onSuccess: () => {
      toast.success("Payment recorded and added to expenses.");
      invalidate("bills", "expenses", "dashboard", "notifications");
      onClose();
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Could not record payment."),
  });

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={`Pay ${bill.title}`}
      description={`${formatMoney(outstanding, { symbol })} outstanding`}
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={pay.isPending} onClick={() => pay.mutate()}>
            Record payment
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="Amount paid" required>
          <MoneyInput
            symbol={symbol}
            autoFocus
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Paid by">
            <Select value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)}>
              {(Object.keys(PAYMENT_LABELS) as PaymentMethod[]).map((m) => (
                <option key={m} value={m}>
                  {PAYMENT_LABELS[m]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Date">
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
        </div>
        <Field label="Reference">
          <Input
            value={reference}
            onChange={(e) => setReference(e.target.value)}
            placeholder="Receipt or transaction number"
          />
        </Field>
        <p className="rounded-lg bg-[var(--surface-2)] px-3 py-2 text-[12px] text-[var(--text-muted)]">
          This payment is added to your expenses automatically, so it is counted once in reports.
        </p>
      </div>
    </Dialog>
  );
}
