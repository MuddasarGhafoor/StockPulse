import * as React from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { BadgeIndianRupee, Download, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { api, ApiError } from "@/lib/api";
import type { ExpenseInput, ExpenseRow, PaymentMethod } from "@/lib/types";
import { formatMoney, toPaisa, toRupeeString } from "@/lib/money";
import { PAYMENT_LABELS, downloadCsv, formatDate, monthStartISO, todayISO } from "@/lib/utils";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorBlock,
  Field,
  Input,
  MoneyInput,
  PageHeader,
  Select,
  Stat,
  Textarea,
} from "@/components/ui";
import { Column, DataTable, Pagination } from "@/components/table";
import { ConfirmDialog, Dialog, PromptDialog } from "@/components/overlays";
import { useCurrency, useInvalidate } from "@/app/providers";

export default function ExpensesPage() {
  const symbol = useCurrency();
  const invalidate = useInvalidate();

  const [from, setFrom] = React.useState(monthStartISO());
  const [to, setTo] = React.useState(todayISO());
  const [categoryId, setCategoryId] = React.useState<number | null>(null);
  const [page, setPage] = React.useState(1);
  const [editing, setEditing] = React.useState<ExpenseRow | null>(null);
  const [creating, setCreating] = React.useState(false);
  const [deleting, setDeleting] = React.useState<ExpenseRow | null>(null);
  const [newCategory, setNewCategory] = React.useState(false);

  const { data: categories } = useQuery({
    queryKey: ["expense-categories"],
    queryFn: api.listExpenseCategories,
  });

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["expenses", from, to, categoryId, page],
    queryFn: () => api.listExpenses(from || null, to || null, categoryId, page, 50),
  });

  const total = (data?.items ?? []).reduce((sum, e) => sum + e.amount_paisa, 0);

  const remove = useMutation({
    mutationFn: (id: number) => api.deleteExpense(id),
    onSuccess: () => {
      toast.success("Expense deleted.");
      invalidate("expenses", "dashboard");
      setDeleting(null);
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Could not delete."),
  });

  const addCategory = useMutation({
    mutationFn: (name: string) => api.createExpenseCategory(name),
    onSuccess: () => {
      toast.success("Category added.");
      invalidate("expense-categories");
      setNewCategory(false);
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Could not add category."),
  });

  const columns: Column<ExpenseRow>[] = [
    { key: "date", header: "Date", width: "112px", cell: (e) => formatDate(e.expense_date) },
    {
      key: "category",
      header: "Category",
      width: "150px",
      cell: (e) => <Badge tone="neutral">{e.category ?? "Uncategorised"}</Badge>,
    },
    {
      key: "description",
      header: "Description",
      cell: (e) => (
        <div className="min-w-0">
          <p className="truncate">{e.description ?? "-"}</p>
          {e.payee && <p className="truncate text-[11px] text-[var(--text-subtle)]">{e.payee}</p>}
        </div>
      ),
    },
    {
      key: "method",
      header: "Paid by",
      width: "116px",
      cell: (e) => PAYMENT_LABELS[e.payment_method],
    },
    {
      key: "amount",
      header: "Amount",
      width: "128px",
      align: "right",
      cell: (e) => <span className="font-semibold">{formatMoney(e.amount_paisa, { symbol })}</span>,
    },
    {
      key: "actions",
      header: "",
      width: "84px",
      cell: (e) => (
        <div className="flex items-center gap-1">
          {e.bill_id ? (
            <Badge tone="info">From bill</Badge>
          ) : (
            <>
              <button
                onClick={(ev) => {
                  ev.stopPropagation();
                  setEditing(e);
                }}
                className="rounded p-1 text-[var(--text-subtle)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
                aria-label="Edit"
              >
                <Pencil className="h-3.5 w-3.5" />
              </button>
              <button
                onClick={(ev) => {
                  ev.stopPropagation();
                  setDeleting(e);
                }}
                className="rounded p-1 text-[var(--text-subtle)] hover:bg-[var(--danger-soft)] hover:text-[var(--danger)]"
                aria-label="Delete"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </>
          )}
        </div>
      ),
    },
  ];

  if (error) return <ErrorBlock error={error} onRetry={() => void refetch()} />;

  return (
    <div className="p-5">
      <PageHeader
        title="Expenses"
        description="Everything the shop spends, outside buying stock."
        actions={
          <>
            <Button variant="ghost" onClick={() => setNewCategory(true)}>
              New category
            </Button>
            <Button
              variant="ghost"
              disabled={!data?.items.length}
              onClick={() =>
                downloadCsv(
                  `expenses-${from}-to-${to}`,
                  ["Date", "Category", "Description", "Payee", "Method", "Amount"],
                  (data?.items ?? []).map((e) => [
                    e.expense_date,
                    e.category ?? "",
                    e.description ?? "",
                    e.payee ?? "",
                    e.payment_method,
                    e.amount_paisa / 100,
                  ]),
                )
              }
            >
              <Download className="h-4 w-4" /> Export
            </Button>
            <Button variant="primary" onClick={() => setCreating(true)}>
              <Plus className="h-4 w-4" /> Add expense
            </Button>
          </>
        }
      />

      <div className="mb-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          label="Total in period"
          value={formatMoney(total, { symbol })}
          hint={`${data?.total ?? 0} entries`}
          tone="danger"
          icon={BadgeIndianRupee}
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
          <Field label="Category" className="w-52">
            <Select
              value={categoryId ?? ""}
              onChange={(e) => {
                setCategoryId(e.target.value ? Number(e.target.value) : null);
                setPage(1);
              }}
            >
              <option value="">All categories</option>
              {(categories ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </Field>
        </div>

        <DataTable
          columns={columns}
          rows={data?.items ?? []}
          loading={isLoading}
          rowKey={(e) => e.id}
          empty={
            <EmptyState
              icon={BadgeIndianRupee}
              title="No expenses in this period"
              action={
                <Button variant="primary" onClick={() => setCreating(true)}>
                  <Plus className="h-4 w-4" /> Add expense
                </Button>
              }
            />
          }
        />
        {data && (
          <Pagination page={data.page} pageSize={data.page_size} total={data.total} onPageChange={setPage} />
        )}
      </Card>

      {(creating || editing) && (
        <ExpenseDialog
          expense={editing}
          categories={categories ?? []}
          onClose={() => {
            setCreating(false);
            setEditing(null);
          }}
        />
      )}

      <PromptDialog
        open={newCategory}
        onOpenChange={setNewCategory}
        title="New expense category"
        label="Category name"
        placeholder="e.g. Generator fuel"
        confirmLabel="Add"
        loading={addCategory.isPending}
        onSubmit={(name) => addCategory.mutate(name)}
      />

      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(open) => !open && setDeleting(null)}
        title="Delete this expense?"
        destructive
        confirmLabel="Delete"
        loading={remove.isPending}
        message={
          deleting
            ? `${deleting.description ?? "This expense"} - ${formatMoney(deleting.amount_paisa, { symbol })}`
            : ""
        }
        onConfirm={() => deleting && remove.mutate(deleting.id)}
      />
    </div>
  );
}

function ExpenseDialog({
  expense,
  categories,
  onClose,
}: {
  expense: ExpenseRow | null;
  categories: { id: number; name: string }[];
  onClose: () => void;
}) {
  const symbol = useCurrency();
  const invalidate = useInvalidate();

  const [form, setForm] = React.useState<ExpenseInput>({
    category_id: expense?.category_id ?? categories[0]?.id ?? null,
    expense_date: expense?.expense_date ?? todayISO(),
    amount_paisa: expense?.amount_paisa ?? 0,
    payee: expense?.payee ?? "",
    description: expense?.description ?? "",
    payment_method: expense?.payment_method ?? "cash",
    reference: expense?.reference ?? "",
  });
  const [amount, setAmount] = React.useState(
    expense ? toRupeeString(expense.amount_paisa) : "",
  );

  const save = useMutation({
    mutationFn: async () => {
      const payload: ExpenseInput = {
        ...form,
        amount_paisa: toPaisa(amount),
        payee: form.payee?.trim() || null,
        description: form.description?.trim() || null,
        reference: form.reference?.trim() || null,
      };
      if (expense) await api.updateExpense(expense.id, payload);
      else await api.createExpense(payload);
    },
    onSuccess: () => {
      toast.success(expense ? "Expense updated." : "Expense recorded.");
      invalidate("expenses", "dashboard");
      onClose();
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Could not save."),
  });

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={expense ? "Edit expense" : "Add expense"}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>
            {expense ? "Save changes" : "Add expense"}
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-3">
        <Field label="Amount" required>
          <MoneyInput
            symbol={symbol}
            autoFocus
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </Field>
        <Field label="Date" required>
          <Input
            type="date"
            value={form.expense_date ?? ""}
            onChange={(e) => setForm({ ...form, expense_date: e.target.value })}
          />
        </Field>
        <Field label="Category">
          <Select
            value={form.category_id ?? ""}
            onChange={(e) =>
              setForm({ ...form, category_id: e.target.value ? Number(e.target.value) : null })
            }
          >
            <option value="">Uncategorised</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Paid by">
          <Select
            value={form.payment_method}
            onChange={(e) =>
              setForm({ ...form, payment_method: e.target.value as PaymentMethod })
            }
          >
            {(Object.keys(PAYMENT_LABELS) as PaymentMethod[]).map((m) => (
              <option key={m} value={m}>
                {PAYMENT_LABELS[m]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Paid to" className="col-span-2">
          <Input
            value={form.payee ?? ""}
            onChange={(e) => setForm({ ...form, payee: e.target.value })}
            placeholder="Who received the money"
          />
        </Field>
        <Field label="Description" className="col-span-2">
          <Textarea
            value={form.description ?? ""}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
            className="min-h-16"
          />
        </Field>
        <Field label="Reference" className="col-span-2">
          <Input
            value={form.reference ?? ""}
            onChange={(e) => setForm({ ...form, reference: e.target.value })}
            placeholder="Receipt or transaction number"
          />
        </Field>
      </div>
    </Dialog>
  );
}
