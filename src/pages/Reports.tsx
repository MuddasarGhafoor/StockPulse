import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import * as Tabs from "@radix-ui/react-tabs";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip as ReTooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Download } from "lucide-react";
import { api } from "@/lib/api";
import { formatBp, formatMoney, formatMoneyShort } from "@/lib/money";
import type { PaymentMethod } from "@/lib/types";
import {
  cn,
  daysAgoISO,
  downloadCsv,
  formatDate,
  monthStartISO,
  PAYMENT_LABELS,
  todayISO,
} from "@/lib/utils";
import { perm } from "@/lib/permissions";
import {
  Button,
  Card,
  CardHeader,
  EmptyState,
  Field,
  Input,
  LoadingBlock,
  PageHeader,
  Select,
  Stat,
} from "@/components/ui";
import { Column, DataTable } from "@/components/table";
import { useCurrency, useSession, useTheme } from "@/app/providers";

const CHART_COLORS = [
  "var(--accent)",
  "var(--success)",
  "var(--warning)",
  "var(--info)",
  "var(--danger)",
  "oklch(60% 0.14 320)",
  "oklch(62% 0.12 40)",
  "var(--text-subtle)",
];

type TabKey = "sales" | "profit" | "inventory" | "expenses" | "pl";

export default function ReportsPage() {
  const { can } = useSession();
  const symbol = useCurrency();
  const showProfit = can(perm.REPORTS_PROFIT);

  const [tab, setTab] = React.useState<TabKey>("sales");
  const [from, setFrom] = React.useState(monthStartISO(2));
  const [to, setTo] = React.useState(todayISO());

  const preset = (days: number | "month" | "year") => {
    if (days === "month") {
      setFrom(monthStartISO());
      setTo(todayISO());
    } else if (days === "year") {
      setFrom(`${new Date().getFullYear()}-01-01`);
      setTo(todayISO());
    } else {
      setFrom(daysAgoISO(days));
      setTo(todayISO());
    }
  };

  return (
    <div className="p-5">
      <PageHeader title="Reports" description="How the shop is doing, in numbers." />

      <Card className="mb-3">
        <div className="flex flex-wrap items-end gap-2 p-3">
          <Field label="From" className="w-40">
            <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </Field>
          <Field label="To" className="w-40">
            <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </Field>
          <div className="flex gap-1.5 pb-0.5">
            <Button size="sm" variant="ghost" onClick={() => preset(7)}>
              7 days
            </Button>
            <Button size="sm" variant="ghost" onClick={() => preset(30)}>
              30 days
            </Button>
            <Button size="sm" variant="ghost" onClick={() => preset("month")}>
              This month
            </Button>
            <Button size="sm" variant="ghost" onClick={() => preset("year")}>
              This year
            </Button>
          </div>
        </div>
      </Card>

      <Tabs.Root value={tab} onValueChange={(v) => setTab(v as TabKey)}>
        <Tabs.List className="mb-3 flex gap-1 border-b border-[var(--border)]">
          {[
            { value: "sales", label: "Sales" },
            ...(showProfit ? [{ value: "profit", label: "Profit" }] : []),
            { value: "inventory", label: "Inventory" },
            { value: "expenses", label: "Expenses" },
            ...(showProfit ? [{ value: "pl", label: "Profit & Loss" }] : []),
          ].map((t) => (
            <Tabs.Trigger
              key={t.value}
              value={t.value}
              className={cn(
                "-mb-px border-b-2 px-3 py-2 text-[13px] font-medium transition-colors",
                tab === t.value
                  ? "border-[var(--accent)] text-[var(--accent)]"
                  : "border-transparent text-[var(--text-muted)] hover:text-[var(--text)]",
              )}
            >
              {t.label}
            </Tabs.Trigger>
          ))}
        </Tabs.List>

        <Tabs.Content value="sales">
          <SalesReport from={from} to={to} symbol={symbol} showProfit={showProfit} />
        </Tabs.Content>
        {showProfit && (
          <Tabs.Content value="profit">
            <ProfitReport from={from} to={to} symbol={symbol} />
          </Tabs.Content>
        )}
        <Tabs.Content value="inventory">
          <InventoryReport symbol={symbol} showCost={can(perm.COST_VIEW)} />
        </Tabs.Content>
        <Tabs.Content value="expenses">
          <ExpenseReport from={from} to={to} symbol={symbol} />
        </Tabs.Content>
        {showProfit && (
          <Tabs.Content value="pl">
            <ProfitLossReport from={from} to={to} symbol={symbol} />
          </Tabs.Content>
        )}
      </Tabs.Root>
    </div>
  );
}

function useChartColors() {
  const { resolved } = useTheme();
  return {
    grid: resolved === "dark" ? "oklch(31% 0.015 258)" : "oklch(89% 0.007 250)",
    axis: resolved === "dark" ? "oklch(60% 0.012 250)" : "oklch(50% 0.015 255)",
    tooltip: {
      background: "var(--surface)",
      border: "1px solid var(--border)",
      borderRadius: 8,
      fontSize: 12,
      color: "var(--text)",
    },
  };
}

function SalesReport({
  from,
  to,
  symbol,
  showProfit,
}: {
  from: string;
  to: string;
  symbol: string;
  showProfit: boolean;
}) {
  const [groupBy, setGroupBy] = React.useState("day");
  const colors = useChartColors();
  const { data, isLoading } = useQuery({
    queryKey: ["report-sales", from, to, groupBy],
    queryFn: () => api.salesReport(from, to, groupBy),
  });

  if (isLoading) return <LoadingBlock />;
  if (!data) return null;

  const chart = data.rows.map((r) => ({ ...r, rupees: r.total_paisa / 100 }));
  const average = data.count > 0 ? Math.round(data.total_paisa / data.count) : 0;

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label="Total sales" value={formatMoney(data.total_paisa, { symbol })} tone="accent" />
        <Stat label="Invoices" value={data.count} />
        <Stat label="Average sale" value={formatMoney(average, { symbol })} />
        <Stat label="Refunds" value={formatMoney(data.refunds_paisa, { symbol })} tone="warning" />
        {showProfit && (
          <Stat
            label="Total profit"
            value={formatMoney(
              data.rows.reduce((s, r) => s + (r.profit_paisa ?? 0), 0),
              { symbol },
            )}
            tone="success"
          />
        )}
      </div>

      <Card>
        <CardHeader
          title="Sales over time"
          action={
            <div className="flex items-center gap-2">
              <Select
                value={groupBy}
                onChange={(e) => setGroupBy(e.target.value)}
                className="h-8 w-32 text-[13px]"
              >
                <option value="day">By day</option>
                <option value="month">By month</option>
                <option value="year">By year</option>
              </Select>
              <Button
                size="sm"
                variant="ghost"
                onClick={() =>
                  downloadCsv(
                    `sales-report-${from}-to-${to}`,
                    [
                      "Period",
                      "Invoices",
                      "Subtotal",
                      "Discount",
                      "Tax",
                      "Total",
                      "Refunds",
                      ...(showProfit ? ["Profit"] : []),
                    ],
                    data.rows.map((r) => [
                      r.period,
                      r.count,
                      r.subtotal_paisa / 100,
                      r.discount_paisa / 100,
                      r.tax_paisa / 100,
                      r.total_paisa / 100,
                      r.refunds_paisa / 100,
                      ...(showProfit ? [(r.profit_paisa ?? 0) / 100] : []),
                    ]),
                  )
                }
              >
                <Download className="h-3.5 w-3.5" /> CSV
              </Button>
            </div>
          }
        />
        {chart.length === 0 ? (
          <EmptyState title="No sales in this period" />
        ) : (
          <div className="h-64 p-3">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={chart}>
                <CartesianGrid strokeDasharray="3 3" stroke={colors.grid} vertical={false} />
                <XAxis
                  dataKey="period"
                  tick={{ fontSize: 11, fill: colors.axis }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fontSize: 11, fill: colors.axis }}
                  axisLine={false}
                  tickLine={false}
                  width={56}
                  tickFormatter={(v: number) => (v >= 1000 ? `${v / 1000}K` : `${v}`)}
                />
                <ReTooltip
                  contentStyle={colors.tooltip}
                  formatter={(v: number) => [formatMoney(v * 100, { symbol }), "Sales"]}
                />
                <Line
                  type="monotone"
                  dataKey="rupees"
                  stroke="var(--accent)"
                  strokeWidth={2}
                  dot={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}
      </Card>

      <Card>
        <CardHeader title="How customers paid" />
        <div className="divide-y divide-[var(--border)]">
          {data.by_payment_method.map(([method, count, amount]) => (
            <div key={method} className="flex items-center justify-between px-4 py-2.5 text-[13px]">
              <span>{PAYMENT_LABELS[method as PaymentMethod] ?? method}</span>
              <span className="text-[var(--text-muted)]">{count} sales</span>
              <span className="tnum font-semibold">{formatMoney(amount, { symbol })}</span>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}

function ProfitReport({ from, to, symbol }: { from: string; to: string; symbol: string }) {
  const [groupBy, setGroupBy] = React.useState("brand");
  const { data, isLoading } = useQuery({
    queryKey: ["report-profit", from, to, groupBy],
    queryFn: () => api.profitReport(from, to, groupBy),
  });

  if (isLoading) return <LoadingBlock />;
  const rows = data ?? [];

  const columns: Column<(typeof rows)[number]>[] = [
    { key: "label", header: groupBy === "brand" ? "Brand" : groupBy, cell: (r) => r.label },
    { key: "units", header: "Sold", align: "right", width: "80px", cell: (r) => r.units_sold },
    {
      key: "revenue",
      header: "Revenue",
      align: "right",
      width: "132px",
      cell: (r) => formatMoney(r.revenue_paisa, { symbol }),
    },
    {
      key: "cost",
      header: "Cost",
      align: "right",
      width: "132px",
      cell: (r) => (
        <span className="text-[var(--text-muted)]">{formatMoney(r.cost_paisa, { symbol })}</span>
      ),
    },
    {
      key: "profit",
      header: "Profit",
      align: "right",
      width: "132px",
      cell: (r) => (
        <span
          className={cn(
            "font-semibold",
            r.profit_paisa >= 0 ? "text-[var(--success)]" : "text-[var(--danger)]",
          )}
        >
          {formatMoney(r.profit_paisa, { symbol })}
        </span>
      ),
    },
    {
      key: "margin",
      header: "Margin",
      align: "right",
      width: "88px",
      cell: (r) => formatBp(r.margin_bp),
    },
  ];

  return (
    <Card>
      <CardHeader
        title="Profit breakdown"
        subtitle="After bill discounts, without tax. Returned laptops are left out."
        action={
          <div className="flex items-center gap-2">
            <Select
              value={groupBy}
              onChange={(e) => setGroupBy(e.target.value)}
              className="h-8 w-36 text-[13px]"
            >
              <option value="brand">By brand</option>
              <option value="condition">By condition</option>
              <option value="month">By month</option>
              <option value="seller">By salesperson</option>
            </Select>
            <Button
              size="sm"
              variant="ghost"
              onClick={() =>
                downloadCsv(
                  `profit-${groupBy}-${from}-to-${to}`,
                  [groupBy, "Units sold", "Revenue", "Cost", "Profit", "Margin %"],
                  rows.map((r) => [
                    r.label,
                    r.units_sold,
                    r.revenue_paisa / 100,
                    r.cost_paisa / 100,
                    r.profit_paisa / 100,
                    (r.margin_bp / 100).toFixed(2),
                  ]),
                )
              }
            >
              <Download className="h-3.5 w-3.5" /> CSV
            </Button>
          </div>
        }
      />
      <DataTable
        columns={columns}
        rows={rows}
        rowKey={(r) => r.label}
        empty={<EmptyState title="No sales in this period" />}
      />
    </Card>
  );
}

function InventoryReport({ symbol, showCost }: { symbol: string; showCost: boolean }) {
  const colors = useChartColors();
  const { data, isLoading } = useQuery({
    queryKey: ["report-inventory"],
    queryFn: api.inventoryReport,
  });

  if (isLoading) return <LoadingBlock />;
  if (!data) return null;

  const potentialProfit = data.total_retail_paisa - (data.total_cost_paisa ?? 0);

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Laptops in stock" value={data.total_units} />
        {showCost && (
          <Stat
            label="Money invested"
            value={formatMoneyShort(data.total_cost_paisa, symbol)}
            tone="warning"
          />
        )}
        <Stat
          label="Retail value"
          value={formatMoneyShort(data.total_retail_paisa, symbol)}
          tone="accent"
        />
        {showCost && (
          <Stat
            label="Profit if all sold"
            value={formatMoneyShort(potentialProfit, symbol)}
            tone="success"
          />
        )}
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <Card>
          <CardHeader title="Stock age" subtitle="Where your money is sitting" />
          {data.aging.length === 0 ? (
            <EmptyState title="No stock" />
          ) : (
            <div className="h-64 p-3">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={data.aging.map(([bucket, count, value]) => ({
                    bucket,
                    count,
                    rupees: value / 100,
                  }))}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke={colors.grid} vertical={false} />
                  <XAxis
                    dataKey="bucket"
                    tick={{ fontSize: 10, fill: colors.axis }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    tick={{ fontSize: 11, fill: colors.axis }}
                    axisLine={false}
                    tickLine={false}
                    width={40}
                  />
                  <ReTooltip
                    cursor={{ fill: "var(--surface-2)" }}
                    contentStyle={colors.tooltip}
                    formatter={(v: number, name) =>
                      name === "count" ? [`${v} laptops`, "Units"] : [formatMoney(v * 100, { symbol }), "Value"]
                    }
                  />
                  <Bar dataKey="count" radius={[4, 4, 0, 0]} barSize={40}>
                    {data.aging.map((_, i) => (
                      <Cell
                        key={i}
                        fill={i >= 3 ? "var(--danger)" : i === 2 ? "var(--warning)" : "var(--accent)"}
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>

        <Card>
          <CardHeader title="By condition" />
          {data.by_condition.length === 0 ? (
            <EmptyState title="No stock" />
          ) : (
            <div className="h-64 p-3">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={data.by_condition.map(([label, count]) => ({ name: label, value: count }))}
                    dataKey="value"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    innerRadius={45}
                    outerRadius={80}
                    paddingAngle={2}
                  >
                    {data.by_condition.map((_, i) => (
                      <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />
                    ))}
                  </Pie>
                  <ReTooltip contentStyle={colors.tooltip} />
                </PieChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>
      </div>

      <Card>
        <CardHeader
          title="By brand"
          action={
            <Button
              size="sm"
              variant="ghost"
              onClick={() =>
                downloadCsv(
                  "stock-by-brand",
                  ["Brand", "Units", ...(showCost ? ["Cost value"] : []), "Retail value"],
                  data.by_brand.map(([b, c, cost, retail]) => [
                    b,
                    c,
                    ...(showCost ? [(cost ?? 0) / 100] : []),
                    retail / 100,
                  ]),
                )
              }
            >
              <Download className="h-3.5 w-3.5" /> CSV
            </Button>
          }
        />
        <div className="divide-y divide-[var(--border)]">
          {data.by_brand.map(([brand, count, cost, retail]) => (
            <div key={brand} className="flex items-center gap-4 px-4 py-2.5 text-[13px]">
              <span className="w-28 font-medium">{brand}</span>
              <span className="w-20 text-[var(--text-muted)]">{count} units</span>
              {showCost && (
                <span className="tnum w-32 text-right text-[var(--text-muted)]">
                  {formatMoney(cost, { symbol })}
                </span>
              )}
              <span className="tnum ml-auto font-semibold">{formatMoney(retail, { symbol })}</span>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}

function ExpenseReport({ from, to, symbol }: { from: string; to: string; symbol: string }) {
  const colors = useChartColors();
  const { data, isLoading } = useQuery({
    queryKey: ["report-expenses", from, to],
    queryFn: () => api.expenseReport(from, to),
  });

  if (isLoading) return <LoadingBlock />;
  if (!data) return null;

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Total spent" value={formatMoney(data.total_paisa, { symbol })} tone="danger" />
        <Stat label="Categories used" value={data.by_category.length} />
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <Card>
          <CardHeader title="Where the money went" />
          {data.by_category.length === 0 ? (
            <EmptyState title="No expenses in this period" />
          ) : (
            <div className="h-72 p-3">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={data.by_category.map(([name, , amount]) => ({
                      name,
                      value: amount / 100,
                    }))}
                    dataKey="value"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    outerRadius={90}
                    paddingAngle={2}
                  >
                    {data.by_category.map((_, i) => (
                      <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />
                    ))}
                  </Pie>
                  <ReTooltip
                    contentStyle={colors.tooltip}
                    formatter={(v: number) => formatMoney(v * 100, { symbol })}
                  />
                </PieChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>

        <Card>
          <CardHeader
            title="By category"
            action={
              <Button
                size="sm"
                variant="ghost"
                onClick={() =>
                  downloadCsv(
                    `expenses-${from}-to-${to}`,
                    ["Category", "Entries", "Total"],
                    data.by_category.map(([c, n, amount]) => [c, n, amount / 100]),
                  )
                }
              >
                <Download className="h-3.5 w-3.5" /> CSV
              </Button>
            }
          />
          <div className="divide-y divide-[var(--border)]">
            {data.by_category.map(([category, count, amount], i) => (
              <div key={category} className="flex items-center gap-3 px-4 py-2.5 text-[13px]">
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ background: CHART_COLORS[i % CHART_COLORS.length] }}
                />
                <span className="flex-1 truncate">{category}</span>
                <span className="text-[var(--text-subtle)]">{count}</span>
                <span className="tnum w-28 text-right font-semibold">
                  {formatMoney(amount, { symbol })}
                </span>
              </div>
            ))}
          </div>
        </Card>
      </div>
    </div>
  );
}

function ProfitLossReport({ from, to, symbol }: { from: string; to: string; symbol: string }) {
  const { data, isLoading } = useQuery({
    queryKey: ["report-pl", from, to],
    queryFn: () => api.profitAndLoss(from, to),
  });

  if (isLoading) return <LoadingBlock />;
  if (!data) return null;

  const profitable = data.net_profit_paisa >= 0;

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Revenue" value={formatMoneyShort(data.revenue_paisa, symbol)} tone="accent" />
        <Stat label="Gross profit" value={formatMoneyShort(data.gross_profit_paisa, symbol)} />
        <Stat label="Expenses" value={formatMoneyShort(data.expenses_paisa, symbol)} tone="warning" />
        <Stat
          label="Net profit"
          value={formatMoneyShort(data.net_profit_paisa, symbol)}
          tone={profitable ? "success" : "danger"}
        />
      </div>

      <Card>
        <CardHeader
          title={`Profit & loss · ${formatDate(from)} to ${formatDate(to)}`}
          action={
            <Button
              size="sm"
              variant="ghost"
              onClick={() =>
                downloadCsv(
                  `profit-and-loss-${from}-to-${to}`,
                  ["Line", "Amount"],
                  [
                    ["Revenue (excluding tax)", data.revenue_paisa / 100],
                    ["Refunds (excluding tax)", -data.refunds_paisa / 100],
                    ["Cost of goods sold", -data.cogs_paisa / 100],
                    ["Gross profit", data.gross_profit_paisa / 100],
                    ...data.expenses_by_category.map(
                      ([c, amount]) => [`Expense - ${c}`, -amount / 100] as [string, number],
                    ),
                    ["Written-off stock", -data.damage_losses_paisa / 100],
                    ["Net profit", data.net_profit_paisa / 100],
                  ],
                )
              }
            >
              <Download className="h-3.5 w-3.5" /> CSV
            </Button>
          }
        />
        <div className="p-4">
          <table className="w-full text-[13px]">
            <tbody>
              <PLRow label="Sales revenue" note="Excluding sales tax collected" value={data.revenue_paisa} symbol={symbol} />
              <PLRow label="Refunds to customers" value={-data.refunds_paisa} symbol={symbol} />
              <PLRow
                label="Cost of goods sold"
                note="Laptops that came back are not counted"
                value={-data.cogs_paisa}
                symbol={symbol}
              />
              <PLRow label="Gross profit" value={data.gross_profit_paisa} symbol={symbol} bold border />
              {data.expenses_by_category.map(([category, amount]) => (
                <PLRow key={category} label={category} value={-amount} symbol={symbol} indent />
              ))}
              <PLRow label="Total expenses" value={-data.expenses_paisa} symbol={symbol} border />
              <PLRow label="Written-off stock" value={-data.damage_losses_paisa} symbol={symbol} />
              <PLRow
                label="Net profit"
                value={data.net_profit_paisa}
                symbol={symbol}
                bold
                border
                large
              />
            </tbody>
          </table>

          {data.tax_collected_paisa > 0 && (
            <p className="mt-4 rounded-lg bg-[var(--surface-2)] px-3 py-2 text-[12px] text-[var(--text-muted)]">
              {formatMoney(data.tax_collected_paisa, { symbol })} of sales tax was collected in this
              period. It is not counted as revenue because it is payable onward.
            </p>
          )}
        </div>
      </Card>
    </div>
  );
}

function PLRow({
  label,
  note,
  value,
  symbol,
  bold,
  border,
  indent,
  large,
}: {
  label: string;
  note?: string;
  value: number;
  symbol: string;
  bold?: boolean;
  border?: boolean;
  indent?: boolean;
  large?: boolean;
}) {
  return (
    <tr className={cn(border && "border-t border-[var(--border)]")}>
      <td className={cn("py-2", indent && "pl-6", bold && "font-semibold")}>
        {label}
        {note && <span className="block text-[11px] text-[var(--text-subtle)]">{note}</span>}
      </td>
      <td
        className={cn(
          "tnum py-2 text-right",
          bold && "font-semibold",
          large && "text-base",
          value < 0 ? "text-[var(--danger)]" : bold ? "text-[var(--success)]" : "",
        )}
      >
        {formatMoney(value, { symbol })}
      </td>
    </tr>
  );
}
