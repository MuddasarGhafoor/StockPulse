import * as React from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Download, Receipt } from "lucide-react";
import { api } from "@/lib/api";
import type { SaleRow } from "@/lib/types";
import { formatMoney } from "@/lib/money";
import { PAYMENT_LABELS, daysAgoISO, downloadCsv, formatDate, todayISO } from "@/lib/utils";
import { perm } from "@/lib/permissions";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorBlock,
  Field,
  Input,
  PageHeader,
  StatusBadge,
} from "@/components/ui";
import { Column, DataTable, Pagination, SearchInput } from "@/components/table";
import { useCurrency, useSession } from "@/app/providers";

export default function SalesPage() {
  const navigate = useNavigate();
  const { can } = useSession();
  const symbol = useCurrency();
  const showProfit = can(perm.REPORTS_PROFIT);

  const [search, setSearch] = React.useState("");
  const [debounced, setDebounced] = React.useState("");
  const [from, setFrom] = React.useState(daysAgoISO(30));
  const [to, setTo] = React.useState(todayISO());
  const [page, setPage] = React.useState(1);

  React.useEffect(() => {
    const timer = setTimeout(() => {
      setDebounced(search);
      setPage(1);
    }, 250);
    return () => clearTimeout(timer);
  }, [search]);

  const filter = {
    search: debounced || null,
    from_date: from || null,
    to_date: to || null,
    page,
    page_size: 50,
  };

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["sales", filter],
    queryFn: () => api.listSales(filter),
  });

  const totals = React.useMemo(() => {
    const items = data?.items ?? [];
    return {
      revenue: items.reduce((s, r) => (r.status === "voided" ? s : s + r.total_paisa), 0),
      profit: items.reduce((s, r) => s + (r.profit_paisa ?? 0), 0),
    };
  }, [data]);

  const columns: Column<SaleRow>[] = [
    {
      key: "invoice",
      header: "Invoice",
      width: "120px",
      cell: (s) => <span className="font-mono text-[12px] font-medium">{s.invoice_no}</span>,
    },
    { key: "date", header: "Date", width: "112px", cell: (s) => formatDate(s.sale_date) },
    {
      key: "customer",
      header: "Customer",
      cell: (s) => (
        <div className="min-w-0">
          <p className="truncate">{s.customer_name ?? "Walk-in"}</p>
          {s.customer_phone && (
            <p className="truncate text-[11px] text-[var(--text-subtle)]">{s.customer_phone}</p>
          )}
        </div>
      ),
    },
    {
      key: "items",
      header: "Items",
      width: "64px",
      align: "right",
      cell: (s) => s.item_count,
    },
    {
      key: "payment",
      header: "Payment",
      width: "116px",
      cell: (s) => <Badge tone="neutral">{PAYMENT_LABELS[s.payment_method]}</Badge>,
    },
    {
      key: "status",
      header: "Status",
      width: "112px",
      cell: (s) => <StatusBadge status={s.status} />,
    },
    ...(showProfit
      ? [
          {
            key: "profit",
            header: "Profit",
            width: "116px",
            align: "right" as const,
            cell: (s: SaleRow) => (
              <span
                className={
                  (s.profit_paisa ?? 0) >= 0 ? "text-[var(--success)]" : "text-[var(--danger)]"
                }
              >
                {formatMoney(s.profit_paisa, { symbol })}
              </span>
            ),
          },
        ]
      : []),
    {
      key: "total",
      header: "Total",
      width: "128px",
      align: "right",
      cell: (s) => <span className="font-semibold">{formatMoney(s.total_paisa, { symbol })}</span>,
    },
  ];

  const exportCsv = () => {
    downloadCsv(
      `sales-${from}-to-${to}`,
      ["Invoice", "Date", "Customer", "Phone", "Items", "Payment", "Status", "Total"],
      (data?.items ?? []).map((s) => [
        s.invoice_no,
        s.sale_date,
        s.customer_name ?? "",
        s.customer_phone ?? "",
        s.item_count,
        s.payment_method,
        s.status,
        s.total_paisa / 100,
      ]),
    );
  };

  if (error) return <ErrorBlock error={error} onRetry={() => void refetch()} />;

  return (
    <div className="p-5">
      <PageHeader
        title="Sales"
        description={
          data
            ? `${data.total} invoice${data.total === 1 ? "" : "s"} · ${formatMoney(totals.revenue, { symbol })} on this page`
            : undefined
        }
        actions={
          <Button variant="ghost" onClick={exportCsv} disabled={!data?.items.length}>
            <Download className="h-4 w-4" /> Export
          </Button>
        }
      />

      <Card>
        <div className="flex flex-wrap items-end gap-2 border-b border-[var(--border)] p-3">
          <SearchInput
            value={search}
            onChange={setSearch}
            placeholder="Search invoice, customer, phone or serial…"
            className="min-w-64 flex-1"
          />
          <Field label="From" className="w-40">
            <Input
              type="date"
              value={from}
              onChange={(e) => {
                setFrom(e.target.value);
                setPage(1);
              }}
            />
          </Field>
          <Field label="To" className="w-40">
            <Input
              type="date"
              value={to}
              onChange={(e) => {
                setTo(e.target.value);
                setPage(1);
              }}
            />
          </Field>
        </div>

        <DataTable
          columns={columns}
          rows={data?.items ?? []}
          loading={isLoading}
          rowKey={(s) => s.id}
          onRowClick={(s) => navigate(`/sales/${s.id}`)}
          empty={
            <EmptyState
              icon={Receipt}
              title="No sales in this period"
              description="Try widening the date range."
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
