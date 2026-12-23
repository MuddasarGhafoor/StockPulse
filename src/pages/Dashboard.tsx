import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip as ReTooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  AlertTriangle,
  ArrowRight,
  Clock,
  FileText,
  Package,
  Receipt,
  TrendingUp,
  Wallet,
  Wrench,
} from "lucide-react";
import { api } from "@/lib/api";
import { formatMoney, formatMoneyShort } from "@/lib/money";
import { formatDate } from "@/lib/utils";
import { perm } from "@/lib/permissions";
import {
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorBlock,
  LoadingBlock,
  PageHeader,
  Stat,
} from "@/components/ui";
import { useCurrency, useSession, useTheme } from "@/app/providers";

const BRAND_COLORS = [
  "var(--accent)",
  "var(--success)",
  "var(--warning)",
  "var(--info)",
  "var(--danger)",
  "var(--text-subtle)",
];

export default function DashboardPage() {
  const navigate = useNavigate();
  const { session, can } = useSession();
  const symbol = useCurrency();
  const { resolved } = useTheme();

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["dashboard"],
    queryFn: api.dashboard,
    refetchInterval: 60_000,
  });

  if (isLoading) return <LoadingBlock />;
  if (error) return <ErrorBlock error={error} onRetry={() => void refetch()} />;
  if (!data) return null;

  const gridColor = resolved === "dark" ? "oklch(31% 0.015 258)" : "oklch(89% 0.007 250)";
  const axisColor = resolved === "dark" ? "oklch(60% 0.012 250)" : "oklch(50% 0.015 255)";

  const trend = data.sales_trend.map((point) => ({
    ...point,
    label: point.date.slice(5),
    rupees: point.total_paisa / 100,
  }));

  const firstName = session?.full_name.split(" ")[0] ?? "";
  const hour = new Date().getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";

  return (
    <div className="p-5">
      <PageHeader
        title={`${greeting}${firstName ? `, ${firstName}` : ""}`}
        description={`Here is how ${formatDate(new Date().toISOString().slice(0, 10))} is going.`}
        actions={
          <Button variant="secondary" onClick={() => navigate("/reports")}>
            <TrendingUp className="h-4 w-4" /> Reports
          </Button>
        }
      />

      {/* Headline numbers */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          label="Today's sales"
          value={formatMoney(data.today_sales_paisa, { symbol })}
          hint={`${data.today_sale_count} sale${data.today_sale_count === 1 ? "" : "s"}`}
          tone="accent"
          icon={Receipt}
        />
        <Stat
          label="This month"
          value={formatMoneyShort(data.month_sales_paisa, symbol)}
          hint={`${data.sold_this_month} laptop${data.sold_this_month === 1 ? "" : "s"} sold`}
          icon={TrendingUp}
        />
        {can(perm.REPORTS_PROFIT) ? (
          <Stat
            label="Profit this month"
            value={formatMoneyShort(data.month_profit_paisa, symbol)}
            hint={
              data.month_expenses_paisa !== null
                ? `${formatMoneyShort(data.month_expenses_paisa, symbol)} expenses`
                : undefined
            }
            tone={(data.month_profit_paisa ?? 0) >= 0 ? "success" : "danger"}
            icon={Wallet}
          />
        ) : (
          <Stat
            label="Laptops in stock"
            value={data.stock_count}
            hint={`Worth ${formatMoneyShort(data.stock_retail_value_paisa, symbol)}`}
            icon={Package}
          />
        )}
        <Stat
          label="Stock on hand"
          value={data.stock_count}
          hint={
            data.stock_cost_value_paisa !== null
              ? `${formatMoneyShort(data.stock_cost_value_paisa, symbol)} invested`
              : `Retail ${formatMoneyShort(data.stock_retail_value_paisa, symbol)}`
          }
          tone={data.stock_count === 0 ? "danger" : "neutral"}
          icon={Package}
        />
      </div>

      {/* Things needing attention */}
      {(data.dead_stock_count > 0 ||
        data.unpaid_bills_count > 0 ||
        data.damaged_count > 0 ||
        data.pending_maintenance > 0) && (
        <div className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
          {data.dead_stock_count > 0 && (
            <AttentionCard
              icon={Clock}
              tone="warning"
              label="Slow-moving stock"
              value={`${data.dead_stock_count} laptop${data.dead_stock_count === 1 ? "" : "s"}`}
              hint="Sitting too long — consider a price change"
              onClick={() => navigate("/inventory?sort=age")}
            />
          )}
          {data.unpaid_bills_count > 0 && (
            <AttentionCard
              icon={FileText}
              tone="danger"
              label="Unpaid bills"
              value={formatMoney(data.unpaid_bills_paisa, { symbol })}
              hint={`${data.unpaid_bills_count} outstanding`}
              onClick={() => navigate("/bills")}
            />
          )}
          {data.damaged_count > 0 && (
            <AttentionCard
              icon={AlertTriangle}
              tone="warning"
              label="Damaged stock"
              value={`${data.damaged_count} unit${data.damaged_count === 1 ? "" : "s"}`}
              hint="Needs a decision"
              onClick={() => navigate("/damages")}
            />
          )}
          {data.pending_maintenance > 0 && (
            <AttentionCard
              icon={Wrench}
              tone="info"
              label="Shop maintenance"
              value={`${data.pending_maintenance} task${data.pending_maintenance === 1 ? "" : "s"}`}
              hint="Still pending"
              onClick={() => navigate("/maintenance")}
            />
          )}
        </div>
      )}

      <div className="mt-3 grid gap-3 lg:grid-cols-3">
        {/* Sales trend */}
        <Card className="lg:col-span-2">
          <CardHeader title="Sales — last 14 days" subtitle="Daily totals" />
          <div className="h-64 p-3">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={trend} margin={{ top: 6, right: 6, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id="salesFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="var(--accent)" stopOpacity={0.28} />
                    <stop offset="100%" stopColor="var(--accent)" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 11, fill: axisColor }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fontSize: 11, fill: axisColor }}
                  axisLine={false}
                  tickLine={false}
                  width={54}
                  tickFormatter={(v: number) =>
                    v >= 100000 ? `${(v / 100000).toFixed(1)}L` : v >= 1000 ? `${v / 1000}K` : `${v}`
                  }
                />
                <ReTooltip
                  contentStyle={{
                    background: "var(--surface)",
                    border: "1px solid var(--border)",
                    borderRadius: 8,
                    fontSize: 12,
                    color: "var(--text)",
                  }}
                  formatter={(value: number) => [formatMoney(value * 100, { symbol }), "Sales"]}
                />
                <Area
                  type="monotone"
                  dataKey="rupees"
                  stroke="var(--accent)"
                  strokeWidth={2}
                  fill="url(#salesFill)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </Card>

        {/* Top brands */}
        <Card>
          <CardHeader title="Top brands" subtitle="This month, by value" />
          {data.top_brands.length === 0 ? (
            <EmptyState title="No sales yet this month" />
          ) : (
            <div className="h-64 p-3">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={data.top_brands.map((b) => ({ ...b, rupees: b.total_paisa / 100 }))}
                  layout="vertical"
                  margin={{ top: 4, right: 8, left: 0, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke={gridColor} horizontal={false} />
                  <XAxis type="number" hide />
                  <YAxis
                    type="category"
                    dataKey="brand"
                    tick={{ fontSize: 11, fill: axisColor }}
                    axisLine={false}
                    tickLine={false}
                    width={62}
                  />
                  <ReTooltip
                    cursor={{ fill: "var(--surface-2)" }}
                    contentStyle={{
                      background: "var(--surface)",
                      border: "1px solid var(--border)",
                      borderRadius: 8,
                      fontSize: 12,
                      color: "var(--text)",
                    }}
                    formatter={(value: number, _n, item) => [
                      `${formatMoney(value * 100, { symbol })} · ${item.payload.count} sold`,
                      item.payload.brand,
                    ]}
                  />
                  <Bar dataKey="rupees" radius={[0, 4, 4, 0]} barSize={18}>
                    {data.top_brands.map((_, i) => (
                      <Cell key={i} fill={BRAND_COLORS[i % BRAND_COLORS.length]} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>
      </div>

      {/* Recent sales */}
      <Card className="mt-3">
        <CardHeader
          title="Recent sales"
          action={
            <Button variant="ghost" size="sm" onClick={() => navigate("/sales")}>
              View all <ArrowRight className="h-3.5 w-3.5" />
            </Button>
          }
        />
        {data.recent_sales.length === 0 ? (
          <EmptyState
            icon={Receipt}
            title="No sales yet"
            description="Your first sale will appear here."
            action={
              can(perm.POS_SELL) ? (
                <Button variant="primary" onClick={() => navigate("/pos")}>
                  Make a sale
                </Button>
              ) : undefined
            }
          />
        ) : (
          <div className="divide-y divide-[var(--border)]">
            {data.recent_sales.map((sale) => (
              <button
                key={sale.id}
                onClick={() => navigate(`/sales/${sale.id}`)}
                className="flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-[var(--surface-2)]"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] font-medium text-[var(--text)]">
                    {sale.invoice_no}
                    {sale.customer_name ? ` · ${sale.customer_name}` : ""}
                  </p>
                  <p className="text-[11px] text-[var(--text-subtle)]">
                    {formatDate(sale.sale_date)} · {sale.item_count} item
                    {sale.item_count === 1 ? "" : "s"}
                  </p>
                </div>
                <span className="tnum text-sm font-semibold">
                  {formatMoney(sale.total_paisa, { symbol })}
                </span>
              </button>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}

function AttentionCard({
  icon: Icon,
  tone,
  label,
  value,
  hint,
  onClick,
}: {
  icon: React.ComponentType<{ className?: string }>;
  tone: "warning" | "danger" | "info";
  label: string;
  value: string;
  hint: string;
  onClick: () => void;
}) {
  const colors = {
    warning: "text-[var(--warning)] bg-[var(--warning-soft)]",
    danger: "text-[var(--danger)] bg-[var(--danger-soft)]",
    info: "text-[var(--info)] bg-[var(--info-soft)]",
  }[tone];

  return (
    <button
      onClick={onClick}
      className="flex items-center gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3 text-left shadow-[var(--shadow-card)] transition-colors hover:bg-[var(--surface-2)]"
    >
      <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${colors}`}>
        <Icon className="h-4.5 w-4.5" />
      </div>
      <div className="min-w-0">
        <p className="truncate text-[13px] font-semibold text-[var(--text)]">{value}</p>
        <p className="truncate text-[11px] text-[var(--text-subtle)]">{label} · {hint}</p>
      </div>
    </button>
  );
}
