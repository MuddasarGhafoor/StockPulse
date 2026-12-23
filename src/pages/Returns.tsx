import * as React from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { RotateCcw, Search } from "lucide-react";
import { api } from "@/lib/api";
import type { ReturnRow } from "@/lib/types";
import { formatMoney } from "@/lib/money";
import { daysAgoISO, formatDate, todayISO } from "@/lib/utils";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorBlock,
  Field,
  Input,
  PageHeader,
  Stat,
} from "@/components/ui";
import { Column, DataTable, Pagination } from "@/components/table";
import { useCurrency } from "@/app/providers";

export default function ReturnsPage() {
  const navigate = useNavigate();
  const symbol = useCurrency();
  const [from, setFrom] = React.useState(daysAgoISO(90));
  const [to, setTo] = React.useState(todayISO());
  const [page, setPage] = React.useState(1);

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["returns", from, to, page],
    queryFn: () => api.listReturns(from || null, to || null, page, 50),
  });

  const totalRefunded = (data?.items ?? []).reduce((sum, r) => sum + r.refund_paisa, 0);
  const itemsReturned = (data?.items ?? []).reduce((sum, r) => sum + r.item_count, 0);

  const columns: Column<ReturnRow>[] = [
    {
      key: "no",
      header: "Return",
      width: "120px",
      cell: (r) => <span className="font-mono text-[12px] font-medium">{r.return_no}</span>,
    },
    {
      key: "invoice",
      header: "Against invoice",
      width: "130px",
      cell: (r) => (
        <button
          onClick={(e) => {
            e.stopPropagation();
            navigate(`/sales/${r.sale_id}`);
          }}
          className="font-mono text-[12px] text-[var(--accent)] hover:underline"
        >
          {r.invoice_no}
        </button>
      ),
    },
    { key: "date", header: "Date", width: "112px", cell: (r) => formatDate(r.return_date) },
    { key: "customer", header: "Customer", cell: (r) => r.customer_name ?? "Walk-in" },
    { key: "reason", header: "Reason", cell: (r) => r.reason ?? "—" },
    {
      key: "items",
      header: "Items",
      width: "64px",
      align: "right",
      cell: (r) => r.item_count,
    },
    {
      key: "method",
      header: "Refund via",
      width: "112px",
      cell: (r) => <Badge tone="neutral">{r.refund_method}</Badge>,
    },
    {
      key: "refund",
      header: "Refunded",
      width: "124px",
      align: "right",
      cell: (r) => (
        <span className="font-semibold text-[var(--danger)]">
          {formatMoney(r.refund_paisa, { symbol })}
        </span>
      ),
    },
  ];

  if (error) return <ErrorBlock error={error} onRetry={() => void refetch()} />;

  return (
    <div className="p-5">
      <PageHeader
        title="Returns"
        description="Items customers brought back, and what was refunded."
      />

      <div className="mb-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Returns in period" value={data?.total ?? 0} icon={RotateCcw} />
        <Stat label="Items returned" value={itemsReturned} />
        <Stat
          label="Refunded (this page)"
          value={formatMoney(totalRefunded, { symbol })}
          tone="danger"
        />
      </div>

      <Card>
        <div className="flex flex-wrap items-end gap-2 border-b border-[var(--border)] p-3">
          <Field label="From" className="w-40">
            <Input type="date" value={from} onChange={(e) => { setFrom(e.target.value); setPage(1); }} />
          </Field>
          <Field label="To" className="w-40">
            <Input type="date" value={to} onChange={(e) => { setTo(e.target.value); setPage(1); }} />
          </Field>
          <p className="ml-auto max-w-md text-[12px] text-[var(--text-subtle)]">
            To start a return, open the invoice from Sales and choose “Process return”.
          </p>
        </div>

        <DataTable
          columns={columns}
          rows={data?.items ?? []}
          loading={isLoading}
          rowKey={(r) => r.id}
          empty={
            <EmptyState
              icon={RotateCcw}
              title="No returns in this period"
              description="Returns are created from an invoice in the Sales screen."
              action={
                <Button variant="secondary" onClick={() => navigate("/sales")}>
                  <Search className="h-4 w-4" /> Find an invoice
                </Button>
              }
            />
          }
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
    </div>
  );
}
