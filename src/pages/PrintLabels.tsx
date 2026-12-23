import * as React from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Printer } from "lucide-react";
import { api } from "@/lib/api";
import type { UnitRow } from "@/lib/types";
import { code128 } from "@/lib/barcode";
import { formatMoney } from "@/lib/money";
import { Button, Checkbox, ErrorBlock, Input, LoadingBlock, Select } from "@/components/ui";
import { useCurrency } from "@/app/providers";

interface Layout {
  label: string;
  /** Size of one label in millimetres. */
  width: number;
  height: number;
  /** Labels on one sheet; label printers have one per page. */
  columns: number;
  rows: number;
}

const LAYOUTS: Record<string, Layout> = {
  "50x25": { label: "50 x 25 mm label", width: 50, height: 25, columns: 1, rows: 1 },
  "40x30": { label: "40 x 30 mm label", width: 40, height: 30, columns: 1, rows: 1 },
  a4: { label: "A4 sheet, 24 labels (70 x 37 mm)", width: 70, height: 37, columns: 3, rows: 8 },
};

/** Remember the choices, because a shop always uses the same labels. */
function useStored<T extends string | boolean>(key: string, initial: T) {
  const [value, setValue] = React.useState<T>(() => {
    const saved = localStorage.getItem(key);
    if (saved === null) return initial;
    return (typeof initial === "boolean" ? saved === "true" : saved) as T;
  });
  const store = (next: T) => {
    localStorage.setItem(key, String(next));
    setValue(next);
  };
  return [value, store] as const;
}

export default function PrintLabelsPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const symbol = useCurrency();
  const ids = (params.get("ids") ?? "").split(",").map(Number).filter(Boolean);

  const [size, setSize] = useStored<string>("sp.label.size", "50x25");
  const [showPrice, setShowPrice] = useStored<boolean>("sp.label.price", true);
  const [showSerial, setShowSerial] = useStored<boolean>("sp.label.serial", false);
  const [skip, setSkip] = React.useState("0");
  const layout = LAYOUTS[size] ?? LAYOUTS["50x25"];
  const perSheet = layout.columns * layout.rows;

  const { data: units, error, isLoading } = useQuery({
    queryKey: ["units", "labels", ids],
    queryFn: async () => {
      const found: UnitRow[] = [];
      for (let start = 0; start < ids.length; start += 500) {
        const part = ids.slice(start, start + 500);
        const page = await api.listUnits({ ids: part, sort: "sku", page: 1, page_size: 500 });
        found.push(...page.items);
      }
      return found;
    },
  });

  if (error) return <ErrorBlock error={error} />;
  if (isLoading || !units) return <LoadingBlock />;

  // Labels already used on the first sheet stay empty.
  const empty = perSheet > 1 ? Math.min(Math.max(0, Number(skip) || 0), perSheet - 1) : 0;
  const cells: (UnitRow | null)[] = [...Array<null>(empty).fill(null), ...units];
  const sheets: (UnitRow | null)[][] = [];
  for (let i = 0; i < cells.length; i += perSheet) sheets.push(cells.slice(i, i + perSheet));

  return (
    <div className="print-page h-full overflow-y-auto bg-[var(--surface-2)]">
      <style>{`
        @page { size: ${perSheet > 1 ? "A4" : `${layout.width}mm ${layout.height}mm`}; margin: 0; }
        .label-sheet { break-after: page; }
        .label-sheet:last-child { break-after: auto; }
      `}</style>

      <div className="no-print sticky top-0 z-10 flex flex-wrap items-center gap-4 border-b border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 text-[13px]">
        <Button variant="ghost" onClick={() => navigate(-1)}>
          <ArrowLeft className="h-4 w-4" /> Back
        </Button>
        <label className="flex items-center gap-2">
          <Checkbox checked={showPrice} onChange={(e) => setShowPrice(e.target.checked)} /> Price
        </label>
        <label className="flex items-center gap-2">
          <Checkbox checked={showSerial} onChange={(e) => setShowSerial(e.target.checked)} /> Serial
          number
        </label>
        {perSheet > 1 && (
          <label className="flex items-center gap-2">
            Labels already used
            <Input
              type="number"
              min={0}
              max={perSheet - 1}
              className="w-18"
              value={skip}
              onChange={(e) => setSkip(e.target.value)}
            />
          </label>
        )}
        <div className="ml-auto flex items-center gap-2">
          <Select
            aria-label="Label size"
            className="w-64"
            value={size}
            onChange={(e) => setSize(e.target.value)}
          >
            {Object.entries(LAYOUTS).map(([key, option]) => (
              <option key={key} value={key}>
                {option.label}
              </option>
            ))}
          </Select>
          <Button variant="primary" disabled={units.length === 0} onClick={() => window.print()}>
            <Printer className="h-4 w-4" /> Print {units.length} label{units.length === 1 ? "" : "s"}
          </Button>
        </div>
      </div>

      <div className="flex flex-col items-center gap-4 p-6 print:block print:p-0">
        {sheets.map((sheet, i) => (
          <div
            key={i}
            className="label-sheet shadow-[var(--shadow-card)] print:shadow-none"
            style={{
              display: "grid",
              gridTemplateColumns: `repeat(${layout.columns}, ${layout.width}mm)`,
              gridAutoRows: `${layout.height}mm`,
              width: `${layout.columns * layout.width}mm`,
              background: "#fff",
              color: "#000",
            }}
          >
            {sheet.map((unit, j) =>
              unit ? (
                <Label
                  key={unit.id}
                  unit={unit}
                  layout={layout}
                  price={showPrice ? formatMoney(unit.price_paisa, { symbol }) : null}
                  serial={showSerial ? unit.serial_no : null}
                />
              ) : (
                <div key={`empty-${j}`} />
              ),
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

const PADDING = 2;
/** One dot of a common 203 dpi label printer. */
const DOT = 0.125;

function Label({
  unit,
  layout,
  price,
  serial,
}: {
  unit: UnitRow;
  layout: Layout;
  price: string | null;
  serial: string | null;
}) {
  const [name, ...specs] = unit.title.split(" / ");
  const barcode = code128(unit.sku);
  // Bars a whole number of printer dots wide stay sharp enough to scan.
  const room = layout.width - 2 * PADDING;
  const module = barcode
    ? Math.min(0.375, Math.max(DOT, Math.floor(room / barcode.width / DOT) * DOT))
    : 0;
  const line: React.CSSProperties = {
    width: "100%",
    overflow: "hidden",
    whiteSpace: "nowrap",
    textOverflow: "ellipsis",
    textAlign: "center",
  };

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "space-between",
        padding: `1.5mm ${PADDING}mm`,
        overflow: "hidden",
        fontFamily: "Arial, sans-serif",
        lineHeight: 1.15,
        fontSize: "6.5pt",
      }}
    >
      <div style={{ ...line, fontSize: "8pt", fontWeight: 700 }}>{name}</div>
      {specs.length > 0 && <div style={line}>{specs.join(" · ")}</div>}
      {barcode && (
        <svg
          viewBox={`0 0 ${barcode.width} 10`}
          preserveAspectRatio="none"
          shapeRendering="crispEdges"
          role="img"
          aria-label={unit.sku}
          style={{ width: `${barcode.width * module}mm`, flex: "1 1 0", minHeight: "6mm", margin: "0.7mm 0" }}
        >
          {barcode.bars.map((bar) => (
            <rect key={bar.x} x={bar.x} y={0} width={bar.width} height={10} fill="#000" />
          ))}
        </svg>
      )}
      <div style={{ ...line, display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
        <span style={{ fontFamily: "Consolas, monospace", fontSize: "7.5pt" }}>{unit.sku}</span>
        {price && <span style={{ fontSize: "9pt", fontWeight: 700 }}>{price}</span>}
      </div>
      {serial && <div style={line}>S/N {serial}</div>}
    </div>
  );
}
