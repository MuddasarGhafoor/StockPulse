import * as React from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ScanLine, Search, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { api, ApiError } from "@/lib/api";
import type { ClaimOutcome, ClaimStatus, PaymentMethod, SoldItem, WarrantyClaim } from "@/lib/types";
import { formatMoney, toPaisa } from "@/lib/money";
import { cn, formatDate, PAYMENT_LABELS } from "@/lib/utils";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  Field,
  Input,
  MoneyInput,
  PageHeader,
  Select,
  Textarea,
} from "@/components/ui";
import { Column, DataTable, Pagination } from "@/components/table";
import { Dialog } from "@/components/overlays";
import { useCurrency, useInvalidate } from "@/app/providers";

const PAGE_SIZE = 50;

const STATUS: Record<ClaimStatus, { label: string; tone: "info" | "warning" | "success" | "neutral" }> = {
  received: { label: "Received", tone: "info" },
  repairing: { label: "In repair", tone: "warning" },
  ready: { label: "Ready to collect", tone: "success" },
  closed: { label: "Closed", tone: "neutral" },
};

const OUTCOME: Record<ClaimOutcome, string> = {
  repaired: "Repaired and given back",
  rejected: "Not covered, given back",
  returned: "Refunded or exchanged",
};

const nameOf = (description: string) => description.split(" / ")[0];

export default function WarrantyPage() {
  const symbol = useCurrency();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [text, setText] = React.useState(params.get("code") ?? "");
  const [code, setCode] = React.useState(params.get("code") ?? "");
  const [closed, setClosed] = React.useState(false);
  const [page, setPage] = React.useState(1);
  const [starting, setStarting] = React.useState<SoldItem | null>(null);
  const [managing, setManaging] = React.useState<WarrantyClaim | null>(null);

  const sold = useQuery({
    queryKey: ["claims", "sold", code],
    queryFn: () => api.findSold(code),
    enabled: code !== "",
    staleTime: 0,
  });
  const claims = useQuery({
    queryKey: ["claims", "list", closed, page],
    queryFn: () => api.listClaims(closed, page, PAGE_SIZE),
  });

  const columns: Column<WarrantyClaim>[] = [
    {
      key: "no",
      header: "Claim",
      width: "110px",
      cell: (c) => (
        <div>
          <p className="font-mono text-[12px]">{c.claim_no}</p>
          <p className="text-[11px] text-[var(--text-subtle)]">{formatDate(c.claim_date)}</p>
        </div>
      ),
    },
    {
      key: "laptop",
      header: "Laptop",
      cell: (c) => (
        <div>
          <p className="font-medium">{nameOf(c.description)}</p>
          <p className="text-[12px] text-[var(--text-muted)]">{c.problem}</p>
          <p className="font-mono text-[11px] text-[var(--text-subtle)]">
            {[c.sku, c.serial_no].filter(Boolean).join(" · ")}
          </p>
        </div>
      ),
    },
    {
      key: "customer",
      header: "Customer",
      width: "170px",
      cell: (c) => (
        <div>
          <p>{c.customer_name ?? "Walk-in customer"}</p>
          <p className="text-[11px] text-[var(--text-subtle)]">{c.customer_phone}</p>
        </div>
      ),
    },
    {
      key: "warranty",
      header: "Warranty",
      width: "110px",
      cell: (c) =>
        c.in_warranty ? <Badge tone="success">Covered</Badge> : <Badge tone="danger">Expired</Badge>,
    },
    {
      key: "status",
      header: closed ? "Result" : "Status",
      width: "190px",
      cell: (c) =>
        c.outcome ? (
          <div>
            <p>{OUTCOME[c.outcome]}</p>
            <p className="text-[11px] text-[var(--text-subtle)]">
              {formatDate(c.closed_date)}
              {c.cost_paisa > 0 && `, cost ${formatMoney(c.cost_paisa, { symbol })}`}
            </p>
          </div>
        ) : (
          <Badge tone={STATUS[c.status].tone}>{STATUS[c.status].label}</Badge>
        ),
    },
  ];

  return (
    <div className="p-5">
      <PageHeader
        title="Warranty claims"
        description="Look up a sold laptop, check its warranty and follow the repair."
      />

      <Card className="mb-3">
        <form
          className="flex gap-2 p-3"
          onSubmit={(e) => {
            e.preventDefault();
            setCode(text.trim());
          }}
        >
          <Input
            autoFocus
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Scan the laptop, or type its serial number, SKU, invoice number or the customer's phone"
          />
          <Button type="submit" variant="primary" loading={sold.isFetching} disabled={!text.trim()}>
            <Search className="h-4 w-4" /> Find
          </Button>
        </form>
        {code !== "" && sold.data && (
          <div className="divide-y divide-[var(--border)] border-t border-[var(--border)]">
            {sold.data.length === 0 && (
              <EmptyState
                icon={ScanLine}
                title="No sold laptop found"
                description="Check the number, or look for the invoice in Sales."
              />
            )}
            {sold.data.map((item) => (
              <div key={item.sale_item_id} className="flex items-center gap-4 px-4 py-3">
                <div className="min-w-0 flex-1 text-[13px]">
                  <p className="font-medium">{item.description}</p>
                  <p className="text-[12px] text-[var(--text-muted)]">
                    {item.customer_name ?? "Walk-in customer"}, {formatDate(item.sale_date)},{" "}
                    <button
                      className="text-[var(--accent)] hover:underline"
                      onClick={() => navigate(`/sales/${item.sale_id}`)}
                    >
                      {item.invoice_no}
                    </button>
                  </p>
                  <p className="font-mono text-[11px] text-[var(--text-subtle)]">
                    {[item.sku, item.serial_no].filter(Boolean).join(" · ")}
                  </p>
                </div>
                {item.is_returned ? (
                  <Badge tone="neutral">Returned to the shop</Badge>
                ) : (
                  <>
                    <WarrantyBadge item={item} />
                    {item.open_claim_no ? (
                      <Badge tone="info">Open claim {item.open_claim_no}</Badge>
                    ) : (
                      <Button size="sm" variant="primary" onClick={() => setStarting(item)}>
                        Start claim
                      </Button>
                    )}
                  </>
                )}
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card>
        <CardHeader
          title={closed ? "Closed claims" : "Open claims"}
          action={
            <div className="flex gap-1">
              {[false, true].map((value) => (
                <Button
                  key={String(value)}
                  size="sm"
                  variant={closed === value ? "secondary" : "ghost"}
                  onClick={() => {
                    setClosed(value);
                    setPage(1);
                  }}
                >
                  {value ? "Closed" : "Open"}
                </Button>
              ))}
            </div>
          }
        />
        <DataTable
          columns={columns}
          rows={claims.data?.items ?? []}
          loading={claims.isLoading}
          rowKey={(c) => c.id}
          onRowClick={closed ? undefined : setManaging}
          empty={
            <EmptyState
              icon={ShieldCheck}
              title={closed ? "No closed claims" : "No open claims"}
              description="Scan a laptop above when a customer brings one back."
            />
          }
        />
        {claims.data && claims.data.total > PAGE_SIZE && (
          <Pagination
            page={page}
            pageSize={PAGE_SIZE}
            total={claims.data.total}
            onPageChange={setPage}
          />
        )}
      </Card>

      {starting && <StartDialog item={starting} onClose={() => setStarting(null)} />}
      {managing && <ManageDialog claim={managing} onClose={() => setManaging(null)} />}
    </div>
  );
}

function WarrantyBadge({ item }: { item: SoldItem }) {
  if (!item.warranty_until) return <Badge tone="danger">Sold without warranty</Badge>;
  return item.in_warranty ? (
    <Badge tone="success">Covered until {formatDate(item.warranty_until)}</Badge>
  ) : (
    <Badge tone="danger">Expired {formatDate(item.warranty_until)}</Badge>
  );
}

function StartDialog({ item, onClose }: { item: SoldItem; onClose: () => void }) {
  const invalidate = useInvalidate();
  const [problem, setProblem] = React.useState("");
  const [name, setName] = React.useState(item.customer_name ?? "");
  const [phone, setPhone] = React.useState(item.customer_phone ?? "");
  const [notes, setNotes] = React.useState("");

  const create = useMutation({
    mutationFn: () =>
      api.createClaim({
        sale_item_id: item.sale_item_id,
        problem,
        customer_name: name,
        customer_phone: phone,
        notes,
      }),
    onSuccess: (claimNo) => {
      toast.success(`Claim ${claimNo} started.`);
      invalidate("claims");
      onClose();
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Could not start the claim."),
  });

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title="Start a warranty claim"
      description={nameOf(item.description)}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={!problem.trim()}
            loading={create.isPending}
            onClick={() => create.mutate()}
          >
            Start claim
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {!item.in_warranty && (
          <p className="rounded-lg bg-[var(--warning-soft)] px-3 py-2 text-[12px] text-[var(--warning)]">
            This laptop is not under warranty any more. You can still take it in.
          </p>
        )}
        <Field label="What is wrong?" required>
          <Textarea autoFocus value={problem} onChange={(e) => setProblem(e.target.value)} />
        </Field>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Customer">
            <Input value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="Phone">
            <Input value={phone} onChange={(e) => setPhone(e.target.value)} />
          </Field>
        </div>
        <Field label="Notes" hint="Such as a charger or bag that came with it.">
          <Input value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
      </div>
    </Dialog>
  );
}

function ManageDialog({ claim, onClose }: { claim: WarrantyClaim; onClose: () => void }) {
  const symbol = useCurrency();
  const invalidate = useInvalidate();
  const [status, setStatus] = React.useState<ClaimStatus>(claim.status);
  const [notes, setNotes] = React.useState(claim.notes ?? "");
  const [outcome, setOutcome] = React.useState<ClaimOutcome>("repaired");
  const [cost, setCost] = React.useState("");
  const [method, setMethod] = React.useState<PaymentMethod>("cash");

  const save = useMutation({
    mutationFn: () =>
      status === "closed"
        ? api.closeClaim(claim.id, {
            outcome,
            cost_paisa: toPaisa(cost),
            payment_method: method,
            notes,
          })
        : api.updateClaim(claim.id, status, notes),
    onSuccess: () => {
      toast.success(status === "closed" ? `${claim.claim_no} is closed.` : "Claim updated.");
      invalidate("claims", "expenses", "dashboard", "cash");
      onClose();
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Could not save the claim."),
  });

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={claim.claim_no}
      description={`${nameOf(claim.description)}: ${claim.problem}`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>
            {status === "closed" ? "Close claim" : "Save"}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Where is it now?">
          <div className="grid grid-cols-4 gap-2">
            {(Object.keys(STATUS) as ClaimStatus[]).map((value) => (
              <button
                key={value}
                type="button"
                onClick={() => setStatus(value)}
                className={cn(
                  "rounded-lg border px-2 py-2 text-[12px] font-medium transition-colors",
                  status === value
                    ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                    : "border-[var(--border-strong)] text-[var(--text-muted)] hover:bg-[var(--surface-2)]",
                )}
              >
                {STATUS[value].label}
              </button>
            ))}
          </div>
        </Field>

        {status === "closed" && (
          <>
            <Field
              label="How did it end?"
              hint={
                outcome === "returned"
                  ? "Record the refund itself with Process return on the invoice."
                  : undefined
              }
            >
              <Select value={outcome} onChange={(e) => setOutcome(e.target.value as ClaimOutcome)}>
                {Object.entries(OUTCOME).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </Select>
            </Field>
            <div className="grid grid-cols-2 gap-4">
              <Field label="Cost to the shop" hint="Added to your expenses.">
                <MoneyInput symbol={symbol} value={cost} onChange={(e) => setCost(e.target.value)} />
              </Field>
              <Field label="Paid with">
                <Select value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)}>
                  {Object.entries(PAYMENT_LABELS).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
          </>
        )}

        <Field label="Notes">
          <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
      </div>
    </Dialog>
  );
}
