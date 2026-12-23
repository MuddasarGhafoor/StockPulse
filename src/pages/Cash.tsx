import * as React from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Lock, LockOpen, Wallet } from "lucide-react";
import { toast } from "sonner";
import { api, ApiError } from "@/lib/api";
import type { CashClosing, CashDay } from "@/lib/types";
import { formatMoney, toPaisa, toRupeeString } from "@/lib/money";
import { cn, formatDate, formatDateTime, todayISO } from "@/lib/utils";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorBlock,
  Field,
  Input,
  LoadingBlock,
  MoneyInput,
  PageHeader,
  Textarea,
} from "@/components/ui";
import { Column, DataTable, Pagination } from "@/components/table";
import { ConfirmDialog } from "@/components/overlays";
import { useCurrency, useInvalidate, useSession } from "@/app/providers";

const PAGE_SIZE = 30;

export default function CashPage() {
  const symbol = useCurrency();
  const [date, setDate] = React.useState(todayISO());
  const [page, setPage] = React.useState(1);

  const day = useQuery({ queryKey: ["cash", "day", date], queryFn: () => api.cashDay(date), staleTime: 0 });
  const history = useQuery({
    queryKey: ["cash", "list", page],
    queryFn: () => api.listCashClosings(page, PAGE_SIZE),
  });

  const columns: Column<CashClosing>[] = [
    { key: "date", header: "Day", width: "120px", cell: (c) => formatDate(c.closing_date) },
    {
      key: "expected",
      header: "Expected",
      width: "130px",
      align: "right",
      cell: (c) => formatMoney(c.expected_paisa, { symbol }),
    },
    {
      key: "counted",
      header: "Counted",
      width: "130px",
      align: "right",
      cell: (c) => formatMoney(c.counted_paisa, { symbol }),
    },
    {
      key: "difference",
      header: "Difference",
      width: "150px",
      cell: (c) => <Difference paisa={c.difference_paisa} symbol={symbol} />,
    },
    { key: "by", header: "Closed by", width: "140px", cell: (c) => c.closed_by ?? "-" },
    { key: "notes", header: "Notes", cell: (c) => c.notes ?? "-" },
  ];

  if (day.error) return <ErrorBlock error={day.error} onRetry={() => void day.refetch()} />;

  return (
    <div className="p-5">
      <PageHeader
        title="Cash closing"
        description="Count the drawer at the end of the day and see if anything is missing."
        actions={
          <Input
            type="date"
            className="w-40"
            aria-label="Day"
            value={date}
            max={todayISO()}
            onChange={(e) => e.target.value && setDate(e.target.value)}
          />
        }
      />

      {day.isLoading || !day.data ? (
        <LoadingBlock />
      ) : day.data.closing ? (
        <ClosedDay day={day.data} closing={day.data.closing} symbol={symbol} />
      ) : (
        <CountDay key={`${date}-${day.data.suggested_opening_paisa}`} day={day.data} symbol={symbol} />
      )}

      <Card className="mt-3">
        <CardHeader title="Closed days" />
        <DataTable
          columns={columns}
          rows={history.data?.items ?? []}
          loading={history.isLoading}
          rowKey={(c) => c.id}
          onRowClick={(c) => setDate(c.closing_date)}
          empty={
            <EmptyState
              icon={Wallet}
              title="No closed days yet"
              description="Each day you close is kept here with its difference."
            />
          }
        />
        {history.data && history.data.total > PAGE_SIZE && (
          <Pagination
            page={page}
            pageSize={PAGE_SIZE}
            total={history.data.total}
            onPageChange={setPage}
          />
        )}
      </Card>
    </div>
  );
}

function Difference({ paisa, symbol }: { paisa: number; symbol: string }) {
  if (paisa === 0) return <Badge tone="success">Matches</Badge>;
  const amount = formatMoney(Math.abs(paisa), { symbol });
  return paisa < 0 ? (
    <Badge tone="danger">{amount} missing</Badge>
  ) : (
    <Badge tone="warning">{amount} extra</Badge>
  );
}

function Line({
  label,
  hint,
  paisa,
  symbol,
  strong,
}: {
  label: string;
  hint?: string;
  paisa: number;
  symbol: string;
  strong?: boolean;
}) {
  return (
    <div className={cn("flex items-baseline gap-3 px-4 py-2.5 text-[13px]", strong && "font-semibold")}>
      <span className="flex-1">
        {label}
        {hint && <span className="ml-2 text-[11px] font-normal text-[var(--text-subtle)]">{hint}</span>}
      </span>
      <span className="tnum">{formatMoney(paisa, { symbol })}</span>
    </div>
  );
}

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function CountDay({ day, symbol }: { day: CashDay; symbol: string }) {
  const invalidate = useInvalidate();
  const { moves } = day;
  const [opening, setOpening] = React.useState(toRupeeString(day.suggested_opening_paisa));
  const [added, setAdded] = React.useState("");
  const [takenOut, setTakenOut] = React.useState("");
  const [counted, setCounted] = React.useState("");
  const [notes, setNotes] = React.useState("");

  const expected =
    toPaisa(opening) +
    moves.sales_paisa -
    moves.refunds_paisa -
    moves.expenses_paisa +
    toPaisa(added) -
    toPaisa(takenOut);
  const hasCount = counted.trim() !== "";

  const close = useMutation({
    mutationFn: () =>
      api.closeCashDay({
        date: day.date,
        opening_paisa: toPaisa(opening),
        added_paisa: toPaisa(added),
        taken_out_paisa: toPaisa(takenOut),
        counted_paisa: toPaisa(counted),
        notes: notes.trim() || null,
      }),
    onSuccess: () => {
      toast.success(`${formatDate(day.date)} is closed.`);
      invalidate("cash");
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Could not close the day."),
  });

  return (
    <div className="grid gap-3 lg:grid-cols-2">
      <Card>
        <CardHeader title={`Cash on ${formatDate(day.date)}`} subtitle="From what was entered in the app." />
        <div className="divide-y divide-[var(--border)]">
          <Line label="In the drawer at the start" paisa={toPaisa(opening)} symbol={symbol} />
          <Line
            label="Cash sales"
            hint={count(moves.sale_count, "sale")}
            paisa={moves.sales_paisa}
            symbol={symbol}
          />
          <Line
            label="Cash refunds"
            hint={
              count(moves.refund_count, "return") +
              (moves.exchange_paisa > 0
                ? `, ${formatMoney(moves.exchange_paisa, { symbol })} of it exchanged`
                : "")
            }
            paisa={-moves.refunds_paisa}
            symbol={symbol}
          />
          <Line
            label="Cash expenses and bills"
            hint={count(moves.expense_count, "payment")}
            paisa={-moves.expenses_paisa}
            symbol={symbol}
          />
          {toPaisa(added) > 0 && <Line label="Added" paisa={toPaisa(added)} symbol={symbol} />}
          {toPaisa(takenOut) > 0 && (
            <Line label="Taken out" paisa={-toPaisa(takenOut)} symbol={symbol} />
          )}
          <Line label="Should be in the drawer" paisa={expected} symbol={symbol} strong />
        </div>
      </Card>

      <Card>
        <CardHeader title="Count the drawer" />
        <form
          className="space-y-4 p-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (hasCount) close.mutate();
          }}
        >
          <Field
            label="Cash at the start"
            hint={
              day.last_closed_date
                ? `Counted on ${formatDate(day.last_closed_date)}, plus any cash moves since.`
                : "What was in the drawer before the first sale."
            }
          >
            <MoneyInput symbol={symbol} value={opening} onChange={(e) => setOpening(e.target.value)} />
          </Field>
          <div className="grid grid-cols-2 gap-4">
            <Field label="Cash added" hint="Change brought from home or the bank.">
              <MoneyInput symbol={symbol} value={added} onChange={(e) => setAdded(e.target.value)} />
            </Field>
            <Field label="Cash taken out" hint="Taken to the bank or home.">
              <MoneyInput
                symbol={symbol}
                value={takenOut}
                onChange={(e) => setTakenOut(e.target.value)}
              />
            </Field>
          </div>
          <Field label="Cash counted now" required>
            <MoneyInput
              symbol={symbol}
              value={counted}
              autoFocus
              onChange={(e) => setCounted(e.target.value)}
            />
          </Field>
          <Field label="Notes">
            <Textarea className="min-h-14" value={notes} onChange={(e) => setNotes(e.target.value)} />
          </Field>
          <div className="flex items-center justify-between">
            {hasCount ? <Difference paisa={toPaisa(counted) - expected} symbol={symbol} /> : <span />}
            <Button type="submit" variant="primary" disabled={!hasCount} loading={close.isPending}>
              <Lock className="h-4 w-4" /> Close the day
            </Button>
          </div>
        </form>
      </Card>
    </div>
  );
}

function ClosedDay({
  day,
  closing,
  symbol,
}: {
  day: CashDay;
  closing: CashClosing;
  symbol: string;
}) {
  const { session } = useSession();
  const invalidate = useInvalidate();
  const [asking, setAsking] = React.useState(false);

  const reopen = useMutation({
    mutationFn: () => api.reopenCashDay(day.date),
    onSuccess: () => {
      setAsking(false);
      invalidate("cash");
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Could not reopen the day."),
  });

  return (
    <Card>
      <CardHeader
        title={`${formatDate(closing.closing_date)} is closed`}
        subtitle={`By ${closing.closed_by ?? "-"}, ${formatDateTime(closing.created_at)}`}
        action={
          session?.role === "owner" && (
            <Button size="sm" variant="ghost" onClick={() => setAsking(true)}>
              <LockOpen className="h-3.5 w-3.5" /> Reopen
            </Button>
          )
        }
      />
      {day.changed_since_closing && (
        <p className="mx-4 mt-4 rounded-lg bg-[var(--warning-soft)] px-3 py-2 text-[12px] text-[var(--warning)]">
          Cash was entered or changed for this day after it was counted, so these totals are no longer
          complete.{session?.role === "owner" ? " Reopen the day to count it again." : ""}
        </p>
      )}
      <div className="divide-y divide-[var(--border)]">
        <Line label="In the drawer at the start" paisa={closing.opening_paisa} symbol={symbol} />
        <Line label="Cash sales" paisa={closing.sales_paisa} symbol={symbol} />
        <Line label="Cash refunds" paisa={-closing.refunds_paisa} symbol={symbol} />
        <Line label="Cash expenses and bills" paisa={-closing.expenses_paisa} symbol={symbol} />
        <Line label="Added" paisa={closing.added_paisa} symbol={symbol} />
        <Line label="Taken out" paisa={-closing.taken_out_paisa} symbol={symbol} />
        <Line label="Should be in the drawer" paisa={closing.expected_paisa} symbol={symbol} strong />
        <Line label="Counted" paisa={closing.counted_paisa} symbol={symbol} strong />
      </div>
      <div className="flex items-center gap-3 border-t border-[var(--border)] px-4 py-3">
        <Difference paisa={closing.difference_paisa} symbol={symbol} />
        {closing.notes && <p className="text-[13px] text-[var(--text-muted)]">{closing.notes}</p>}
      </div>
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title="Reopen this day?"
        confirmLabel="Reopen"
        loading={reopen.isPending}
        message="The count will be removed so the day can be counted again. The activity log keeps the old numbers."
        onConfirm={() => reopen.mutate()}
      />
    </Card>
  );
}
