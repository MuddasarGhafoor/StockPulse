import * as React from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowLeft, Ban, Printer, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { api, ApiError } from "@/lib/api";
import type { RefundMethod } from "@/lib/types";
import { formatMoney, toPaisa, toRupeeString } from "@/lib/money";
import { PAYMENT_LABELS, formatDate, formatDateTime } from "@/lib/utils";
import { perm } from "@/lib/permissions";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  Checkbox,
  Field,
  Input,
  LoadingBlock,
  MoneyInput,
  PageHeader,
  Select,
  StatusBadge,
  Textarea,
} from "@/components/ui";
import { Dialog, PromptDialog } from "@/components/overlays";
import { useCurrency, useInvalidate, useSession, useSettings } from "@/app/providers";

export default function SaleDetailPage() {
  const { id } = useParams();
  const saleId = Number(id);
  const navigate = useNavigate();
  const { can } = useSession();
  const { data: settings } = useSettings();
  const symbol = useCurrency();
  const invalidate = useInvalidate();

  const [returnOpen, setReturnOpen] = React.useState(false);
  const [voidOpen, setVoidOpen] = React.useState(false);

  const { data: sale, isLoading } = useQuery({
    queryKey: ["sale", saleId],
    queryFn: () => api.getSale(saleId),
    enabled: Number.isFinite(saleId),
  });

  const voidSale = useMutation({
    mutationFn: (reason: string) => api.voidSale(saleId, reason),
    onSuccess: () => {
      toast.success("Sale voided and stock returned.");
      invalidate("sale", "sales", "units", "dashboard");
      setVoidOpen(false);
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Could not void the sale."),
  });

  if (isLoading) return <LoadingBlock />;
  if (!sale) return <div className="p-8 text-center text-sm">Invoice not found.</div>;

  const returnable = sale.items.filter((i) => !i.is_returned);
  const canPrint = settings?.print_a4_enabled || settings?.print_thermal_enabled;

  return (
    <div className="p-5">
      <PageHeader
        title={`Invoice ${sale.invoice_no}`}
        description={`${formatDate(sale.sale_date)} · ${sale.customer_name ?? "Walk-in customer"}`}
        actions={
          <>
            <Button variant="ghost" onClick={() => navigate("/sales")}>
              <ArrowLeft className="h-4 w-4" /> Back
            </Button>
            {sale.status === "completed" && can(perm.SALES_VOID) && (
              <Button variant="ghost" onClick={() => setVoidOpen(true)}>
                <Ban className="h-4 w-4" /> Void
              </Button>
            )}
            {returnable.length > 0 && sale.status !== "voided" && can(perm.RETURNS_PROCESS) && (
              <Button variant="secondary" onClick={() => setReturnOpen(true)}>
                <RotateCcw className="h-4 w-4" /> Process return
              </Button>
            )}
            {canPrint && (
              <Button variant="primary" onClick={() => navigate(`/print/invoice/${sale.id}`)}>
                <Printer className="h-4 w-4" /> Print
              </Button>
            )}
          </>
        }
      />

      <div className="grid gap-3 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader
            title="Items"
            action={<StatusBadge status={sale.status} />}
          />
          <div className="divide-y divide-[var(--border)]">
            {sale.items.map((item) => (
              <div key={item.id} className="flex items-start gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-medium">
                    {item.description}
                    {item.is_returned && (
                      <Badge tone="danger" className="ml-2">
                        Returned
                      </Badge>
                    )}
                  </p>
                  <p className="font-mono text-[11px] text-[var(--text-subtle)]">
                    {item.sku}
                    {item.serial_no ? ` · ${item.serial_no}` : ""}
                  </p>
                  {item.warranty_until && (
                    <p className="mt-0.5 text-[11px] text-[var(--text-subtle)]">
                      Warranty until {formatDate(item.warranty_until)} ({item.warranty_days} days)
                      {!item.is_returned && sale.status !== "voided" && can(perm.RETURNS_PROCESS) && (
                        <button
                          className="ml-2 text-[var(--accent)] hover:underline"
                          onClick={() =>
                            navigate(`/warranty?code=${encodeURIComponent(item.sku ?? "")}`)
                          }
                        >
                          Start claim
                        </button>
                      )}
                    </p>
                  )}
                </div>
                <div className="text-right">
                  {item.discount_paisa > 0 && (
                    <p className="text-[11px] text-[var(--text-subtle)] line-through tnum">
                      {formatMoney(item.unit_price_paisa, { symbol })}
                    </p>
                  )}
                  <p className="tnum text-sm font-semibold">
                    {formatMoney(item.line_total_paisa, { symbol })}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </Card>

        <div className="space-y-3">
          <Card className="p-4">
            <div className="space-y-2 text-[13px]">
              <Row label="Subtotal" value={formatMoney(sale.subtotal_paisa, { symbol })} />
              {sale.discount_paisa > 0 && (
                <Row
                  label="Bill discount"
                  value={`- ${formatMoney(sale.discount_paisa, { symbol })}`}
                />
              )}
              {sale.tax_paisa > 0 && (
                <Row label="Tax" value={formatMoney(sale.tax_paisa, { symbol })} />
              )}
              <div className="flex items-center justify-between border-t border-[var(--border)] pt-2">
                <span className="font-semibold">Total</span>
                <span className="tnum text-lg font-bold text-[var(--accent)]">
                  {formatMoney(sale.total_paisa, { symbol })}
                </span>
              </div>
              <Row label="Paid" value={formatMoney(sale.paid_paisa, { symbol })} />
              {sale.change_paisa > 0 && (
                <Row label="Change given" value={formatMoney(sale.change_paisa, { symbol })} />
              )}
              {sale.refunded_paisa > 0 && (
                <Row label="Refunded" value={`- ${formatMoney(sale.refunded_paisa, { symbol })}`} />
              )}
              {sale.profit_paisa !== null && (
                <div className="flex items-center justify-between border-t border-[var(--border)] pt-2">
                  <span className="text-[var(--text-muted)]">Profit</span>
                  <span
                    className={`tnum font-semibold ${
                      sale.profit_paisa >= 0 ? "text-[var(--success)]" : "text-[var(--danger)]"
                    }`}
                  >
                    {formatMoney(sale.profit_paisa, { symbol })}
                  </span>
                </div>
              )}
            </div>
          </Card>

          <Card>
            <CardHeader title="Details" />
            <dl className="space-y-3 p-4 text-[13px]">
              <Detail label="Payment method" value={PAYMENT_LABELS[sale.payment_method]} />
              <Detail label="Reference" value={sale.payment_reference} />
              <Detail label="Customer" value={sale.customer_name} />
              <Detail label="Phone" value={sale.customer_phone} />
              <Detail label="Sold by" value={sale.sold_by} />
              <Detail label="Recorded" value={formatDateTime(sale.created_at)} />
              <Detail label="Notes" value={sale.notes} />
            </dl>
          </Card>
        </div>
      </div>

      {returnOpen && (
        <ReturnDialog
          sale={sale}
          onClose={() => setReturnOpen(false)}
          onDone={() => {
            setReturnOpen(false);
            invalidate("sale", "sales", "units", "returns", "dashboard");
          }}
        />
      )}

      <PromptDialog
        open={voidOpen}
        onOpenChange={setVoidOpen}
        title="Void this sale?"
        label="Reason for voiding"
        placeholder="e.g. Entered by mistake"
        confirmLabel="Void sale"
        loading={voidSale.isPending}
        onSubmit={(reason) => voidSale.mutate(reason)}
      />
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between">
      <span className="text-[var(--text-muted)]">{label}</span>
      <span className="tnum">{value}</span>
    </div>
  );
}

function Detail({ label, value }: { label: string; value?: string | null }) {
  if (!value) return null;
  return (
    <div>
      <dt className="text-[11px] uppercase tracking-wide text-[var(--text-subtle)]">{label}</dt>
      <dd className="mt-0.5">{value}</dd>
    </div>
  );
}

function ReturnDialog({
  sale,
  onClose,
  onDone,
}: {
  sale: import("@/lib/types").SaleDetail;
  onClose: () => void;
  onDone: () => void;
}) {
  const symbol = useCurrency();
  const returnable = sale.items.filter((i) => !i.is_returned);

  const [selected, setSelected] = React.useState<number[]>([]);
  const [restock, setRestock] = React.useState<Record<number, boolean>>({});
  const [reason, setReason] = React.useState("");
  const [method, setMethod] = React.useState<RefundMethod>("cash");
  const [refund, setRefund] = React.useState("");
  const [notes, setNotes] = React.useState("");

  const selectedTotal = returnable
    .filter((i) => selected.includes(i.id))
    .reduce((sum, i) => sum + i.refund_value_paisa, 0);

  React.useEffect(() => {
    setRefund(toRupeeString(selectedTotal));
  }, [selectedTotal]);

  const toggle = (itemId: number) =>
    setSelected((prev) =>
      prev.includes(itemId) ? prev.filter((i) => i !== itemId) : [...prev, itemId],
    );

  const submit = useMutation({
    mutationFn: () =>
      api.createReturn({
        sale_id: sale.id,
        items: selected.map((sale_item_id) => ({
          sale_item_id,
          restock: restock[sale_item_id] ?? true,
          condition_on_return: null,
        })),
        reason: reason.trim() || null,
        refund_method: method,
        refund_paisa: toPaisa(refund),
        notes: notes.trim() || null,
      }),
    onSuccess: (returnNo) => {
      toast.success(`Return ${returnNo} recorded.`);
      onDone();
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Could not process the return."),
  });

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title="Process a return"
      description={`Invoice ${sale.invoice_no}`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={selected.length === 0}
            loading={submit.isPending}
            onClick={() => submit.mutate()}
          >
            Record return
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div>
          <p className="mb-2 text-[13px] font-medium">Which items are coming back?</p>
          <div className="divide-y divide-[var(--border)] rounded-lg border border-[var(--border)]">
            {returnable.map((item) => {
              const checked = selected.includes(item.id);
              return (
                <div key={item.id} className="p-3">
                  <label className="flex cursor-pointer items-start gap-2.5">
                    <Checkbox checked={checked} onChange={() => toggle(item.id)} className="mt-0.5" />
                    <span className="min-w-0 flex-1">
                      <span className="block text-[13px] font-medium">{item.description}</span>
                      <span className="block font-mono text-[11px] text-[var(--text-subtle)]">
                        {item.sku}
                        {item.serial_no ? ` · ${item.serial_no}` : ""}
                      </span>
                    </span>
                    <span className="tnum text-[13px] font-semibold">
                      {formatMoney(item.refund_value_paisa, { symbol })}
                    </span>
                  </label>

                  {checked && (
                    <label className="mt-2 ml-6 flex cursor-pointer items-center gap-2 text-[12px] text-[var(--text-muted)]">
                      <Checkbox
                        checked={restock[item.id] ?? true}
                        onChange={(e) =>
                          setRestock((prev) => ({ ...prev, [item.id]: e.target.checked }))
                        }
                      />
                      Put back on sale - untick if it came back damaged
                    </label>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Field
            label="Refund amount"
            hint={`Paid for ${selected.length === 1 ? "this item" : "these items"}: ${formatMoney(selectedTotal, { symbol })}`}
          >
            <MoneyInput symbol={symbol} value={refund} onChange={(e) => setRefund(e.target.value)} />
          </Field>
          <Field label="Refund method">
            <Select value={method} onChange={(e) => setMethod(e.target.value as RefundMethod)}>
              <option value="cash">Cash</option>
              <option value="bank">Bank transfer</option>
              <option value="jazzcash">JazzCash</option>
              <option value="easypaisa">Easypaisa</option>
              <option value="exchange">Exchange (no cash back)</option>
            </Select>
          </Field>
        </div>

        <Field label="Reason">
          <Input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. Faulty screen, customer changed mind"
          />
        </Field>
        <Field label="Notes">
          <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} className="min-h-16" />
        </Field>
      </div>
    </Dialog>
  );
}
