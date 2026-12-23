import * as React from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { AlertTriangle, Download, FileSpreadsheet, Save } from "lucide-react";
import { toast } from "sonner";
import { api, ApiError } from "@/lib/api";
import type { Condition } from "@/lib/types";
import {
  guessMapping,
  IMPORT_FIELDS,
  parseRows,
  TEMPLATE,
  type ImportRow,
  type Mapping,
} from "@/lib/stockImport";
import { formatMoney } from "@/lib/money";
import { CONDITION_LABELS, CONDITION_SHORT, downloadCsv, todayISO } from "@/lib/utils";
import { perm } from "@/lib/permissions";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  Field,
  Input,
  PageHeader,
  Select,
} from "@/components/ui";
import { Column, DataTable } from "@/components/table";
import { useCurrency, useInvalidate, useSession, useSettings } from "@/app/providers";

const MAX_LAPTOPS = 2000;
const PREVIEW = 100;

interface Sheet {
  file: string;
  headers: string[];
  rows: string[][];
  lines: number[];
  /** Serial numbers from the file that are already in stock, in lower case. */
  known: Set<string>;
}

export default function InventoryImportPage() {
  const navigate = useNavigate();
  const { can } = useSession();
  const { data: settings } = useSettings();
  const symbol = useCurrency();
  const invalidate = useInvalidate();
  const { data: brands } = useQuery({ queryKey: ["brands"], queryFn: api.listBrands });

  const [sheet, setSheet] = React.useState<Sheet | null>(null);
  const [mapping, setMapping] = React.useState<Mapping>({});
  const [condition, setCondition] = React.useState<Condition>("used_a");
  const [supplier, setSupplier] = React.useState("");
  const [billNo, setBillNo] = React.useState("");
  const [date, setDate] = React.useState(todayISO());

  const serials = async (rows: string[][], column: number | undefined) => {
    if (column === undefined) return new Set<string>();
    const found = rows.map((r) => r[column]?.trim()).filter(Boolean);
    return new Set((await api.knownSerials(found)).map((s) => s.toLowerCase()));
  };

  const read = useMutation({
    mutationFn: async () => {
      const path = await openDialog({
        title: "Choose your stock list",
        multiple: false,
        filters: [{ name: "Excel or CSV", extensions: ["xlsx", "xls", "xlsm", "xlsb", "ods", "csv"] }],
      });
      if (typeof path !== "string") return null;
      const data = await api.readStockFile(path);
      const guess = guessMapping(data.headers);
      const known = await serials(data.rows, guess.serial);
      return { sheet: { ...data, known, file: path.split(/[\\/]/).pop() ?? path }, guess };
    },
    onSuccess: (result) => {
      if (!result) return;
      setSheet(result.sheet);
      setMapping(result.guess);
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Could not read that file."),
  });

  const setColumn = async (field: keyof Mapping, value: string) => {
    const column = value === "" ? undefined : Number(value);
    setMapping((prev) => ({ ...prev, [field]: column }));
    if (field === "serial" && sheet) {
      const known = await serials(sheet.rows, column);
      setSheet((prev) => prev && { ...prev, known });
    }
  };

  const parsed = React.useMemo(() => {
    if (!sheet) return [];
    const rows = parseRows(
      sheet.rows,
      sheet.lines,
      mapping,
      { condition, warranty_days: settings?.default_warranty_days ?? 0 },
      (brands ?? []).map((b) => b.name),
    );
    for (const row of rows) {
      if (row.unit.serial_no && sheet.known.has(row.unit.serial_no.toLowerCase())) {
        row.problems.push("This serial number is already in stock");
      }
    }
    return rows;
  }, [sheet, mapping, condition, settings, brands]);

  const ready = parsed.filter((r) => r.problems.length === 0);
  const wrong = parsed.filter((r) => r.problems.length > 0);
  const laptops = ready.reduce((sum, r) => sum + r.quantity, 0);
  const newBrands = [
    ...new Set(
      ready
        .map((r) => r.brand)
        .filter((name) => !brands?.some((b) => b.name.toLowerCase() === name.toLowerCase())),
    ),
  ];

  const save = useMutation({
    mutationFn: () =>
      api.createUnitsBulk(
        {
          purchase_date: date || todayISO(),
          supplier_name: supplier.trim() || null,
          supplier_phone: null,
          bill_no: billNo.trim() || null,
          notes: `Imported from ${sheet?.file}`,
        },
        ready.flatMap((r) => Array.from({ length: r.quantity }, () => r.unit)),
      ),
    onSuccess: (result) => {
      toast.success(`${result.created} laptop${result.created === 1 ? "" : "s"} added to stock.`, {
        duration: 12_000,
        action: {
          label: "Print labels",
          onClick: () => navigate(`/print/labels?ids=${result.ids.join(",")}`),
        },
      });
      invalidate("units", "dashboard", "brands", "batches");
      navigate("/inventory");
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Could not add the laptops."),
  });

  if (!can(perm.INVENTORY_EDIT)) {
    return (
      <div className="p-8 text-center text-sm text-[var(--text-muted)]">
        You do not have permission to add stock.
      </div>
    );
  }

  const columns: Column<ImportRow>[] = [
    { key: "line", header: "Row", width: "56px", cell: (r) => r.line },
    {
      key: "laptop",
      header: "Laptop",
      cell: (r) => (
        <div>
          <p className="font-medium">
            {r.brand} {r.unit.series}
          </p>
          <p className="text-[11px] text-[var(--text-subtle)]">
            {[
              [r.unit.cpu, r.unit.cpu_gen].filter(Boolean).join(" "),
              r.unit.ram_gb && `${r.unit.ram_gb}GB RAM`,
              r.unit.storage_gb && `${r.unit.storage_gb}GB ${r.unit.storage_type ?? ""}`,
              r.unit.serial_no,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
          {r.problems.length > 0 && (
            <p className="text-[12px] font-medium text-[var(--danger)]">{r.problems.join(". ")}.</p>
          )}
        </div>
      ),
    },
    {
      key: "condition",
      header: "Condition",
      width: "100px",
      cell: (r) => <Badge>{CONDITION_SHORT[r.unit.condition]}</Badge>,
    },
    { key: "quantity", header: "Qty", width: "60px", align: "right", cell: (r) => r.quantity },
    {
      key: "cost",
      header: "Cost",
      width: "110px",
      align: "right",
      cell: (r) => formatMoney(r.unit.cost_paisa, { symbol }),
    },
    {
      key: "price",
      header: "Price",
      width: "110px",
      align: "right",
      cell: (r) => formatMoney(r.unit.price_paisa, { symbol }),
    },
  ];

  return (
    <div className="p-5">
      <PageHeader
        title="Import laptops"
        description="Add your stock from an Excel or CSV file, one laptop or model per row."
        actions={
          <>
            <Button variant="ghost" onClick={() => navigate("/inventory")}>
              Cancel
            </Button>
            <Button
              variant="ghost"
              onClick={() => downloadCsv("stock-example", TEMPLATE.headers, TEMPLATE.rows)}
            >
              <Download className="h-4 w-4" /> Example file
            </Button>
            {sheet && (
              <>
                <Button variant="secondary" loading={read.isPending} onClick={() => read.mutate()}>
                  Choose another file
                </Button>
                <Button
                  variant="primary"
                  disabled={laptops === 0 || laptops > MAX_LAPTOPS}
                  loading={save.isPending}
                  onClick={() => save.mutate()}
                >
                  <Save className="h-4 w-4" /> Add {laptops} laptop{laptops === 1 ? "" : "s"}
                </Button>
              </>
            )}
          </>
        }
      />

      {!sheet ? (
        <Card>
          <EmptyState
            icon={FileSpreadsheet}
            title="Choose your stock list"
            description="The first row should hold the column names. Any order works, and you can check everything before it is added."
            action={
              <Button variant="primary" loading={read.isPending} onClick={() => read.mutate()}>
                Choose file
              </Button>
            }
          />
        </Card>
      ) : (
        <div className="space-y-3">
          <Card>
            <CardHeader title="Columns" subtitle={`Which column of ${sheet.file} holds what.`} />
            <div className="grid grid-cols-2 gap-3 p-4 md:grid-cols-4 xl:grid-cols-5">
              {IMPORT_FIELDS.map((field) => (
                <Field key={field.key} label={field.label}>
                  <Select
                    value={mapping[field.key] ?? ""}
                    onChange={(e) => void setColumn(field.key, e.target.value)}
                  >
                    <option value="">Not in the file</option>
                    {sheet.headers.map((header, i) => (
                      <option key={i} value={i}>
                        {header || `Column ${i + 1}`}
                      </option>
                    ))}
                  </Select>
                </Field>
              ))}
            </div>
          </Card>

          <Card>
            <CardHeader title="For all of them" />
            <div className="grid grid-cols-2 gap-3 p-4 lg:grid-cols-4">
              <Field label="Purchase date">
                <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
              </Field>
              <Field label="Supplier / market">
                <Input value={supplier} onChange={(e) => setSupplier(e.target.value)} />
              </Field>
              <Field label="Bill number">
                <Input value={billNo} onChange={(e) => setBillNo(e.target.value)} />
              </Field>
              <Field label="Condition when the file has none">
                <Select value={condition} onChange={(e) => setCondition(e.target.value as Condition)}>
                  {Object.entries(CONDITION_LABELS).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
          </Card>

          {laptops > MAX_LAPTOPS && (
            <Notice tone="danger">
              Add at most {MAX_LAPTOPS} laptops at a time. Split the file into smaller ones.
            </Notice>
          )}
          {newBrands.length > 0 && (
            <Notice tone="info">New brands that will be created: {newBrands.join(", ")}.</Notice>
          )}

          {wrong.length > 0 && (
            <Card>
              <CardHeader
                title={`${wrong.length} row${wrong.length === 1 ? "" : "s"} will be left out`}
                subtitle="Fix them in the file and choose it again, or add the others without them."
                action={<AlertTriangle className="h-4 w-4 text-[var(--danger)]" />}
              />
              <Preview columns={columns} rows={wrong} />
            </Card>
          )}
          <Card>
            <CardHeader title={`${ready.length} row${ready.length === 1 ? "" : "s"} ready to add`} />
            <Preview columns={columns} rows={ready} />
          </Card>
        </div>
      )}
    </div>
  );
}

function Preview({ columns, rows }: { columns: Column<ImportRow>[]; rows: ImportRow[] }) {
  return (
    <>
      <DataTable
        columns={columns}
        rows={rows.slice(0, PREVIEW)}
        rowKey={(r) => r.line}
        dense
        empty={<EmptyState title="Nothing to add yet" description="Check the columns above." />}
      />
      {rows.length > PREVIEW && (
        <p className="border-t border-[var(--border)] px-4 py-2.5 text-[12px] text-[var(--text-subtle)]">
          And {rows.length - PREVIEW} more.
        </p>
      )}
    </>
  );
}

function Notice({ tone, children }: { tone: "info" | "danger"; children: React.ReactNode }) {
  return (
    <p
      className="rounded-lg px-3 py-2 text-[13px]"
      style={{ background: `var(--${tone}-soft)`, color: `var(--${tone})` }}
    >
      {children}
    </p>
  );
}
