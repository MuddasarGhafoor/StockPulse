import * as React from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  Check,
  Laptop,
  Percent,
  Plus,
  Printer,
  Search,
  ShoppingCart,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { api, ApiError } from "@/lib/api";
import type { PaymentMethod, UnitRow } from "@/lib/types";
import { formatMoney, toPaisa, toRupeeString } from "@/lib/money";
import { CONDITION_SHORT, PAYMENT_LABELS, cn } from "@/lib/utils";
import { perm } from "@/lib/permissions";
import { Badge, Button, Card, Field, Input, MoneyInput, Select, Spinner } from "@/components/ui";
import { Dialog } from "@/components/overlays";
import { useCurrency, useInvalidate, useSession, useSettings } from "@/app/providers";

interface CartLine {
  unit: UnitRow;
  /** Price actually charged, in paisa. Starts at the listed price. */
  price: number;
  discount: number;
}

const METHODS: PaymentMethod[] = ["cash", "bank", "jazzcash", "easypaisa"];

export default function PosPage() {
  const navigate = useNavigate();
  const { can } = useSession();
  const { data: settings } = useSettings();
  const symbol = useCurrency();
  const invalidate = useInvalidate();

  const [term, setTerm] = React.useState("");
  const [debounced, setDebounced] = React.useState("");
  const [cart, setCart] = React.useState<CartLine[]>([]);
  const [customerName, setCustomerName] = React.useState("");
  const [customerPhone, setCustomerPhone] = React.useState("");
  const [orderDiscount, setOrderDiscount] = React.useState("");
  const [method, setMethod] = React.useState<PaymentMethod>("cash");
  const [reference, setReference] = React.useState("");
  const [paid, setPaid] = React.useState("");
  const [notes, setNotes] = React.useState("");
  const [receipt, setReceipt] = React.useState<{ id: number; invoice: string; change: number } | null>(
    null,
  );

  const searchRef = React.useRef<HTMLInputElement>(null);
  const cartRef = React.useRef(cart);
  cartRef.current = cart;

  React.useEffect(() => {
    const timer = setTimeout(() => setDebounced(term), 200);
    return () => clearTimeout(timer);
  }, [term]);

  const { data: results, isFetching } = useQuery({
    queryKey: ["pos-units", debounced],
    queryFn: () =>
      api.listUnits({
        search: debounced || null,
        statuses: ["in_stock"],
        page: 1,
        page_size: 40,
        sort: "newest",
      }),
  });

  const available = React.useMemo(
    () => (results?.items ?? []).filter((u) => !cart.some((line) => line.unit.id === u.id)),
    [results, cart],
  );

  const taxBp = settings?.tax_enabled ? settings.default_tax_bp : 0;

  const subtotal = cart.reduce((sum, line) => sum + line.price - line.discount, 0);
  const orderDiscountPaisa = Math.min(toPaisa(orderDiscount), subtotal);
  const mayDiscount = can(perm.POS_DISCOUNT);
  // What a line brings in once its share of the bill discount is taken off.
  const netOf = (line: CartLine) => {
    const amount = line.price - line.discount;
    return subtotal > 0 ? amount - (orderDiscountPaisa * amount) / subtotal : amount;
  };
  const taxable = subtotal - orderDiscountPaisa;
  const tax = Math.round((taxable * taxBp) / 10_000);
  const total = taxable + tax;
  const paidPaisa = paid.trim() === "" ? total : toPaisa(paid);
  const change = paidPaisa - total;

  const addToCart = (unit: UnitRow) => {
    setCart((prev) =>
      prev.some((l) => l.unit.id === unit.id)
        ? prev
        : [...prev, { unit, price: unit.price_paisa, discount: 0 }],
    );
    searchRef.current?.focus();
  };

  const removeLine = (id: number) => setCart((prev) => prev.filter((l) => l.unit.id !== id));

  const updateLine = (id: number, patch: Partial<CartLine>) =>
    setCart((prev) => prev.map((l) => (l.unit.id === id ? { ...l, ...patch } : l)));

  const reset = () => {
    setCart([]);
    setCustomerName("");
    setCustomerPhone("");
    setOrderDiscount("");
    setReference("");
    setPaid("");
    setNotes("");
    setMethod("cash");
  };

  const sale = useMutation({
    mutationFn: () =>
      api.createSale({
        items: cart.map((line) => ({
          unit_id: line.unit.id,
          unit_price_paisa: line.price,
          discount_paisa: line.discount,
        })),
        customer_name: customerName.trim() || null,
        customer_phone: customerPhone.trim() || null,
        order_discount_paisa: orderDiscountPaisa,
        tax_bp: settings?.tax_enabled ? taxBp : null,
        payment_method: method,
        payment_reference: reference.trim() || null,
        paid_paisa: paidPaisa,
        notes: notes.trim() || null,
      }),
    onSuccess: (result) => {
      setReceipt({ id: result.sale_id, invoice: result.invoice_no, change: result.change_paisa });
      reset();
      invalidate("dashboard", "pos-units", "sales", "notifications");
    },
    onError: (err) => {
      toast.error(err instanceof ApiError ? err.message : "Could not complete the sale.");
    },
  });

  // A barcode scanner types the code and presses Enter. Only an exact serial or
  // SKU is added, so a scan can never put a different laptop on the bill.
  const addByCode = async (code: string) => {
    try {
      const unit = await api.findUnitByCode(code);
      if (unit?.status === "in_stock") {
        if (cartRef.current.some((l) => l.unit.id === unit.id)) {
          toast.info(`${unit.sku} is already on this sale.`);
        } else {
          addToCart(unit);
        }
        setTerm((current) => (current.trim() === code ? "" : current));
        return;
      }
      toast.error(
        unit
          ? `${unit.sku} (${unit.title}) is not in stock. Its status is "${unit.status.replace("_", " ")}".`
          : `No laptop has the serial or SKU "${code}".`,
      );
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not look up that code.");
    }
    // Select the text so the next scan replaces it.
    searchRef.current?.select();
  };

  const onSearchKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    const code = e.currentTarget.value.trim();
    if (code) void addByCode(code);
  };

  if (!can(perm.POS_SELL)) {
    return (
      <div className="p-8 text-center text-sm text-[var(--text-muted)]">
        You do not have permission to make sales.
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0">
      {/* Stock picker */}
      <div className="flex min-w-0 flex-1 flex-col border-r border-[var(--border)]">
        <div className="border-b border-[var(--border)] bg-[var(--surface)] p-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-subtle)]" />
            <Input
              ref={searchRef}
              autoFocus
              value={term}
              onChange={(e) => setTerm(e.target.value)}
              onKeyDown={onSearchKey}
              placeholder="Scan a serial or SKU, or search by brand or model…"
              className="h-11 pl-9 text-[15px]"
            />
            {isFetching && (
              <Spinner className="absolute right-3 top-1/2 -translate-y-1/2" />
            )}
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          {available.length === 0 ? (
            <div className="py-16 text-center">
              <Laptop className="mx-auto mb-2 h-8 w-8 text-[var(--text-subtle)]" />
              <p className="text-sm text-[var(--text-muted)]">
                {debounced ? "No laptop in stock matches that." : "No laptops in stock."}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-3">
              {available.map((unit) => (
                <button
                  key={unit.id}
                  onClick={() => {
                    addToCart(unit);
                    setTerm("");
                  }}
                  className="group flex flex-col rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3 text-left transition-all hover:border-[var(--accent)] hover:shadow-[var(--shadow-card)]"
                >
                  <div className="mb-1 flex items-start justify-between gap-2">
                    <span className="font-mono text-[10px] text-[var(--text-subtle)]">
                      {unit.sku}
                    </span>
                    <Badge tone={unit.condition === "new" ? "success" : "neutral"}>
                      {CONDITION_SHORT[unit.condition]}
                    </Badge>
                  </div>
                  <p className="line-clamp-2 text-[13px] font-medium leading-snug text-[var(--text)]">
                    {unit.title}
                  </p>
                  {unit.serial_no && (
                    <p className="mt-0.5 truncate font-mono text-[10px] text-[var(--text-subtle)]">
                      {unit.serial_no}
                    </p>
                  )}
                  <div className="mt-auto flex items-end justify-between pt-2">
                    <span className="tnum text-[15px] font-semibold text-[var(--text)]">
                      {formatMoney(unit.price_paisa, { symbol })}
                    </span>
                    <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[var(--surface-2)] text-[var(--text-subtle)] transition-colors group-hover:bg-[var(--accent)] group-hover:text-[var(--accent-text)]">
                      <Plus className="h-3.5 w-3.5" />
                    </span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Cart / checkout */}
      <div className="flex w-[400px] shrink-0 flex-col bg-[var(--surface)]">
        <div className="flex items-center justify-between border-b border-[var(--border)] px-4 py-3">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <ShoppingCart className="h-4 w-4" />
            Current sale
            {cart.length > 0 && <Badge tone="accent">{cart.length}</Badge>}
          </h2>
          {cart.length > 0 && (
            <Button variant="ghost" size="sm" onClick={reset}>
              Clear
            </Button>
          )}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          {cart.length === 0 ? (
            <div className="px-4 py-12 text-center">
              <ShoppingCart className="mx-auto mb-2 h-8 w-8 text-[var(--text-subtle)]" />
              <p className="text-[13px] text-[var(--text-muted)]">
                Pick a laptop from the left to start a sale.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-[var(--border)]">
              {cart.map((line) => (
                <div key={line.unit.id} className="px-4 py-3">
                  <div className="mb-2 flex items-start gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="text-[13px] font-medium leading-snug">{line.unit.title}</p>
                      <p className="font-mono text-[10px] text-[var(--text-subtle)]">
                        {line.unit.sku}
                        {line.unit.serial_no ? ` · ${line.unit.serial_no}` : ""}
                      </p>
                    </div>
                    <button
                      onClick={() => removeLine(line.unit.id)}
                      className="rounded p-1 text-[var(--text-subtle)] hover:bg-[var(--danger-soft)] hover:text-[var(--danger)]"
                      aria-label="Remove"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="mb-1 block text-[10px] uppercase tracking-wide text-[var(--text-subtle)]">
                        Price
                      </label>
                      <LineAmount
                        symbol={symbol}
                        paisa={line.price}
                        disabled={!mayDiscount}
                        onChange={(price) => updateLine(line.unit.id, { price })}
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[10px] uppercase tracking-wide text-[var(--text-subtle)]">
                        Discount
                      </label>
                      <LineAmount
                        symbol={symbol}
                        paisa={line.discount}
                        disabled={!mayDiscount}
                        onChange={(discount) => updateLine(line.unit.id, { discount })}
                      />
                    </div>
                  </div>

                  {line.unit.min_price_paisa !== null &&
                    line.unit.min_price_paisa > 0 &&
                    netOf(line) < line.unit.min_price_paisa && (
                      <p className="mt-1.5 text-[11px] text-[var(--warning)]">
                        Below the minimum price of{" "}
                        {formatMoney(line.unit.min_price_paisa, { symbol })}
                        {!can(perm.POS_BELOW_MIN) && " - you cannot sell at this price."}
                      </p>
                    )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Totals and payment */}
        <div className="border-t border-[var(--border)] p-4">
          <div className="mb-3 grid grid-cols-2 gap-2">
            <Input
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
              placeholder="Customer name (optional)"
              className="h-8.5 text-[13px]"
            />
            <Input
              value={customerPhone}
              onChange={(e) => setCustomerPhone(e.target.value)}
              placeholder="Phone (optional)"
              className="h-8.5 text-[13px]"
            />
          </div>

          <div className="space-y-1.5 text-[13px]">
            <Row label="Subtotal" value={formatMoney(subtotal, { symbol })} />

            {mayDiscount && (
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1 text-[var(--text-muted)]">
                  <Percent className="h-3 w-3" /> Bill discount
                </span>
                <MoneyInput
                  symbol={symbol}
                  value={orderDiscount}
                  placeholder="0"
                  onChange={(e) => setOrderDiscount(e.target.value)}
                  className="h-7 w-28 text-[13px]"
                />
              </div>
            )}

            {taxBp > 0 && (
              <Row label={`Tax (${taxBp / 100}%)`} value={formatMoney(tax, { symbol })} />
            )}

            <div className="mt-2 flex items-center justify-between border-t border-[var(--border)] pt-2">
              <span className="font-semibold">Total</span>
              <span className="tnum text-xl font-bold text-[var(--accent)]">
                {formatMoney(total, { symbol })}
              </span>
            </div>
          </div>

          <div className="mt-3 grid grid-cols-2 gap-2">
            <Field label="Payment">
              <Select
                value={method}
                onChange={(e) => setMethod(e.target.value as PaymentMethod)}
                className="h-8.5 text-[13px]"
              >
                {METHODS.map((m) => (
                  <option key={m} value={m}>
                    {PAYMENT_LABELS[m]}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Received">
              <MoneyInput
                symbol={symbol}
                value={paid}
                placeholder={toRupeeString(total)}
                onChange={(e) => setPaid(e.target.value)}
                className="h-8.5 text-[13px]"
              />
            </Field>
          </div>

          {method !== "cash" && (
            <Input
              value={reference}
              onChange={(e) => setReference(e.target.value)}
              placeholder="Transaction / reference number"
              className="mt-2 h-8.5 text-[13px]"
            />
          )}

          {change > 0 && (
            <div className="mt-2 flex items-center justify-between rounded-lg bg-[var(--success-soft)] px-3 py-2">
              <span className="text-[13px] font-medium text-[var(--success)]">Change to return</span>
              <span className="tnum text-sm font-bold text-[var(--success)]">
                {formatMoney(change, { symbol })}
              </span>
            </div>
          )}
          {change < 0 && cart.length > 0 && (
            <p className="mt-2 rounded-lg bg-[var(--danger-soft)] px-3 py-2 text-[13px] text-[var(--danger)]">
              Short by {formatMoney(-change, { symbol })} - the bill must be paid in full.
            </p>
          )}

          <Button
            variant="primary"
            size="lg"
            className="mt-3 w-full"
            disabled={cart.length === 0 || change < 0}
            loading={sale.isPending}
            onClick={() => sale.mutate()}
          >
            <Check className="h-4 w-4" />
            Complete sale · {formatMoney(total, { symbol })}
          </Button>
        </div>
      </div>

      {/* Receipt confirmation */}
      <Dialog
        open={!!receipt}
        onOpenChange={(open) => !open && setReceipt(null)}
        title="Sale completed"
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setReceipt(null)}>
              <X className="h-4 w-4" /> Close
            </Button>
            <Button
              variant="secondary"
              onClick={() => receipt && navigate(`/sales/${receipt.id}`)}
            >
              View invoice
            </Button>
            <Button
              variant="primary"
              onClick={() => receipt && navigate(`/print/invoice/${receipt.id}`)}
            >
              <Printer className="h-4 w-4" /> Print
            </Button>
          </>
        }
      >
        {receipt && (
          <div className="text-center">
            <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-[var(--success-soft)]">
              <Check className="h-6 w-6 text-[var(--success)]" />
            </div>
            <p className="text-sm text-[var(--text-muted)]">Invoice</p>
            <p className="text-lg font-semibold">{receipt.invoice}</p>
            {receipt.change > 0 && (
              <p className="mt-2 text-[13px] text-[var(--text-muted)]">
                Return change of{" "}
                <span className="font-semibold text-[var(--success)]">
                  {formatMoney(receipt.change, { symbol })}
                </span>
              </p>
            )}
          </div>
        )}
      </Dialog>
    </div>
  );
}

/**
 * An amount on a cart line. Keeps exactly what was typed while the box is being
 * edited, so "1500." or a cleared box is not rewritten under the cursor.
 */
function LineAmount({
  symbol,
  paisa,
  disabled,
  onChange,
}: {
  symbol: string;
  paisa: number;
  disabled?: boolean;
  onChange: (paisa: number) => void;
}) {
  const [draft, setDraft] = React.useState<string | null>(null);
  return (
    <MoneyInput
      symbol={symbol}
      value={draft ?? (paisa ? toRupeeString(paisa) : "")}
      placeholder="0"
      disabled={disabled}
      onChange={(e) => {
        setDraft(e.target.value);
        onChange(toPaisa(e.target.value));
      }}
      onBlur={() => setDraft(null)}
      className="h-8 text-[13px]"
    />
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
