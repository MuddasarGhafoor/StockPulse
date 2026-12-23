import * as React from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  Barcode,
  Download,
  FileSpreadsheet,
  Filter,
  Package,
  Plus,
  SlidersHorizontal,
} from "lucide-react";
import { api } from "@/lib/api";
import type { Condition, UnitFilter, UnitRow, UnitStatus } from "@/lib/types";
import { formatMoney } from "@/lib/money";
import { CONDITION_SHORT, downloadCsv, formatDate, todayISO } from "@/lib/utils";
import { perm } from "@/lib/permissions";
import {
  Badge,
  Button,
  Card,
  Checkbox,
  EmptyState,
  ErrorBlock,
  PageHeader,
  Select,
  StatusBadge,
} from "@/components/ui";
import { ChipFilter, Column, DataTable, Pagination, SearchInput } from "@/components/table";
import { useCurrency, useSession } from "@/app/providers";

const STATUS_OPTIONS: { value: UnitStatus; label: string }[] = [
  { value: "in_stock", label: "In stock" },
  { value: "sold", label: "Sold" },
  { value: "damaged", label: "Damaged" },
  { value: "written_off", label: "Written off" },
];

const CONDITION_OPTIONS: { value: Condition; label: string }[] = [
  { value: "new", label: "New" },
  { value: "open_box", label: "Open box" },
  { value: "refurbished", label: "Refurbished" },
  { value: "used_a", label: "Used A" },
  { value: "used_b", label: "Used B" },
  { value: "used_c", label: "Used C" },
];

export default function InventoryPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { can } = useSession();
  const symbol = useCurrency();
  const showCost = can(perm.COST_VIEW);

  const [search, setSearch] = React.useState("");
  const [debounced, setDebounced] = React.useState("");
  const [statuses, setStatuses] = React.useState<UnitStatus[]>(["in_stock"]);
  const [conditions, setConditions] = React.useState<Condition[]>([]);
  const [brandIds, setBrandIds] = React.useState<number[]>([]);
  const [sort, setSort] = React.useState(params.get("sort") ?? "newest");
  const [page, setPage] = React.useState(1);
  const [showFilters, setShowFilters] = React.useState(false);

  React.useEffect(() => {
    const timer = setTimeout(() => {
      setDebounced(search);
      setPage(1);
    }, 250);
    return () => clearTimeout(timer);
  }, [search]);

  const filter: UnitFilter = {
    search: debounced || null,
    statuses,
    conditions,
    brand_ids: brandIds,
    sort,
    page,
    page_size: 50,
  };

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["units", filter],
    queryFn: () => api.listUnits(filter),
  });

  const { data: brands } = useQuery({ queryKey: ["brands"], queryFn: api.listBrands });

  const exportCsv = () => {
    const rows = (data?.items ?? []).map((u) => [
      u.sku,
      u.serial_no ?? "",
      u.brand,
      u.series,
      u.cpu ?? "",
      u.ram_gb ?? "",
      u.storage_gb ?? "",
      CONDITION_SHORT[u.condition],
      u.status,
      showCost ? (u.cost_paisa ?? 0) / 100 : "",
      u.price_paisa / 100,
      u.age_days,
    ]);
    downloadCsv(
      `stock-${todayISO()}`,
      [
        "SKU",
        "Serial",
        "Brand",
        "Series",
        "CPU",
        "RAM (GB)",
        "Storage (GB)",
        "Condition",
        "Status",
        "Cost",
        "Price",
        "Days in stock",
      ],
      rows,
    );
  };

  // Kept while paging and searching, so labels can be collected from anywhere.
  const [selected, setSelected] = React.useState<Set<number>>(new Set());
  const onPage = data?.items ?? [];
  const allOnPage = onPage.length > 0 && onPage.every((u) => selected.has(u.id));
  const select = (ids: number[], on: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      ids.forEach((id) => (on ? next.add(id) : next.delete(id)));
      return next;
    });

  const columns: Column<UnitRow>[] = [
    {
      key: "select",
      header: (
        <Checkbox
          aria-label="Select all on this page"
          checked={allOnPage}
          onChange={(e) =>
            select(
              onPage.map((u) => u.id),
              e.target.checked,
            )
          }
        />
      ),
      width: "36px",
      cell: (u) => (
        <span onClick={(e) => e.stopPropagation()}>
          <Checkbox
            aria-label={`Select ${u.sku}`}
            checked={selected.has(u.id)}
            onChange={(e) => select([u.id], e.target.checked)}
          />
        </span>
      ),
    },
    {
      key: "sku",
      header: "SKU",
      width: "96px",
      cell: (u) => <span className="font-mono text-[11px] text-[var(--text-muted)]">{u.sku}</span>,
    },
    {
      key: "laptop",
      header: "Laptop",
      cell: (u) => (
        <div className="min-w-0">
          <p className="truncate font-medium text-[var(--text)]">{u.title}</p>
          {u.serial_no && (
            <p className="truncate font-mono text-[11px] text-[var(--text-subtle)]">
              {u.serial_no}
            </p>
          )}
        </div>
      ),
    },
    {
      key: "condition",
      header: "Condition",
      width: "100px",
      cell: (u) => (
        <Badge tone={u.condition === "new" ? "success" : "neutral"}>
          {CONDITION_SHORT[u.condition]}
        </Badge>
      ),
    },
    {
      key: "status",
      header: "Status",
      width: "104px",
      cell: (u) => <StatusBadge status={u.status} />,
    },
    {
      key: "age",
      header: "Age",
      width: "80px",
      align: "right",
      cell: (u) => (
        <span
          className={
            u.status === "in_stock" && u.age_days >= 90
              ? "font-medium text-[var(--warning)]"
              : "text-[var(--text-muted)]"
          }
        >
          {u.age_days}d
        </span>
      ),
    },
    ...(showCost
      ? [
          {
            key: "cost",
            header: "Cost",
            width: "108px",
            align: "right" as const,
            cell: (u: UnitRow) => (
              <span className="text-[var(--text-muted)]">
                {formatMoney(u.cost_paisa, { symbol })}
              </span>
            ),
          },
        ]
      : []),
    {
      key: "price",
      header: "Price",
      width: "116px",
      align: "right",
      cell: (u) => <span className="font-semibold">{formatMoney(u.price_paisa, { symbol })}</span>,
    },
  ];

  if (error) return <ErrorBlock error={error} onRetry={() => void refetch()} />;

  return (
    <div className="p-5">
      <PageHeader
        title="Inventory"
        description={
          data ? `${data.total} laptop${data.total === 1 ? "" : "s"} matching your filters` : undefined
        }
        actions={
          <>
            {selected.size > 0 && (
              <>
                <Button variant="ghost" onClick={() => setSelected(new Set())}>
                  Clear selection
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => navigate(`/print/labels?ids=${[...selected].join(",")}`)}
                >
                  <Barcode className="h-4 w-4" /> Print {selected.size} label
                  {selected.size === 1 ? "" : "s"}
                </Button>
              </>
            )}
            <Button variant="ghost" onClick={exportCsv} disabled={!data?.items.length}>
              <Download className="h-4 w-4" /> Export
            </Button>
            {can(perm.INVENTORY_EDIT) && (
              <Button variant="secondary" onClick={() => navigate("/inventory/import")}>
                <FileSpreadsheet className="h-4 w-4" /> Import
              </Button>
            )}
            {can(perm.INVENTORY_EDIT) && (
              <Button variant="primary" onClick={() => navigate("/inventory/new")}>
                <Plus className="h-4 w-4" /> Add laptops
              </Button>
            )}
          </>
        }
      />

      <Card>
        <div className="flex flex-wrap items-center gap-2 border-b border-[var(--border)] p-3">
          <SearchInput
            value={search}
            onChange={setSearch}
            placeholder="Search by serial, SKU, brand, model or CPU…"
            className="min-w-64 flex-1"
          />
          <Select
            value={sort}
            onChange={(e) => setSort(e.target.value)}
            className="w-44"
            aria-label="Sort"
          >
            <option value="newest">Newest first</option>
            <option value="oldest">Oldest first</option>
            <option value="age">Longest in stock</option>
            <option value="price_desc">Price: high to low</option>
            <option value="price_asc">Price: low to high</option>
            <option value="brand">Brand A-Z</option>
            <option value="sku">SKU</option>
          </Select>
          <Button
            variant={showFilters ? "secondary" : "ghost"}
            onClick={() => setShowFilters((v) => !v)}
          >
            <SlidersHorizontal className="h-4 w-4" /> Filters
          </Button>
        </div>

        {showFilters && (
          <div className="space-y-3 border-b border-[var(--border)] bg-[var(--surface-2)] p-3">
            <div>
              <p className="mb-1.5 flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-subtle)]">
                <Filter className="h-3 w-3" /> Status
              </p>
              <ChipFilter
                options={STATUS_OPTIONS}
                selected={statuses}
                onChange={(v) => {
                  setStatuses(v);
                  setPage(1);
                }}
              />
            </div>
            <div>
              <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-subtle)]">
                Condition
              </p>
              <ChipFilter
                options={CONDITION_OPTIONS}
                selected={conditions}
                onChange={(v) => {
                  setConditions(v);
                  setPage(1);
                }}
              />
            </div>
            {brands && brands.length > 0 && (
              <div>
                <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-subtle)]">
                  Brand
                </p>
                <ChipFilter
                  options={brands
                    .filter((b) => b.unit_count > 0)
                    .map((b) => ({ value: String(b.id), label: `${b.name} (${b.unit_count})` }))}
                  selected={brandIds.map(String)}
                  onChange={(values) => {
                    setBrandIds(values.map(Number));
                    setPage(1);
                  }}
                />
              </div>
            )}
          </div>
        )}

        <DataTable
          columns={columns}
          rows={data?.items ?? []}
          loading={isLoading}
          rowKey={(u) => u.id}
          onRowClick={(u) => navigate(`/inventory/${u.id}`)}
          empty={
            <EmptyState
              icon={Package}
              title={debounced ? "No laptops match your search" : "No laptops in stock"}
              description={
                debounced
                  ? "Try a different search term or clear your filters."
                  : "Add your stock to start selling."
              }
              action={
                can(perm.INVENTORY_EDIT) && !debounced ? (
                  <Button variant="primary" onClick={() => navigate("/inventory/new")}>
                    <Plus className="h-4 w-4" /> Add laptops
                  </Button>
                ) : undefined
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
