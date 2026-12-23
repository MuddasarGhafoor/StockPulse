import * as React from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Printer } from "lucide-react";
import { api } from "@/lib/api";
import type { SaleDetail, ShopSettings } from "@/lib/types";
import { formatMoney } from "@/lib/money";
import { PAYMENT_LABELS, formatDate } from "@/lib/utils";
import { Button, LoadingBlock, Select } from "@/components/ui";

type Format = "a4" | "thermal";

/**
 * Standalone print view. Rendered without the app shell so the browser's print
 * output contains only the document. The page-size rules live in a <style> tag
 * here because `@page` cannot be set from a utility class.
 */
export default function PrintInvoicePage() {
  const { id } = useParams();
  const saleId = Number(id);
  const navigate = useNavigate();

  const { data: sale, isLoading } = useQuery({
    queryKey: ["sale", saleId],
    queryFn: () => api.getSale(saleId),
    enabled: Number.isFinite(saleId),
  });
  const { data: settings } = useQuery({ queryKey: ["settings"], queryFn: api.getSettings });

  const [format, setFormat] = React.useState<Format | null>(null);

  // Pick the shop's default the first time settings arrive, honouring which
  // formats are actually enabled.
  React.useEffect(() => {
    if (!settings || format) return;
    const preferred = settings.default_print_format;
    if (preferred === "thermal" && settings.print_thermal_enabled) setFormat("thermal");
    else if (settings.print_a4_enabled) setFormat("a4");
    else if (settings.print_thermal_enabled) setFormat("thermal");
    else setFormat("a4");
  }, [settings, format]);

  if (isLoading || !sale || !settings || !format) return <LoadingBlock />;

  return (
    <div className="print-page h-full overflow-y-auto bg-[var(--surface-2)]">
      <style>{`
        @page { size: ${format === "a4" ? "A4" : "80mm auto"}; margin: ${
          format === "a4" ? "12mm 10mm" : "3mm"
        }; }
        @media print {
          html, body { background: #fff !important; }
          .print-shell { padding: 0 !important; background: #fff !important; }
          .print-sheet { box-shadow: none !important; margin: 0 !important; width: auto !important; }
        }
      `}</style>

      {/* Toolbar - never printed */}
      <div className="no-print sticky top-0 z-10 flex items-center gap-2 border-b border-[var(--border)] bg-[var(--surface)] px-4 py-2.5">
        <Button variant="ghost" onClick={() => navigate(`/sales/${sale.id}`)}>
          <ArrowLeft className="h-4 w-4" /> Back
        </Button>
        <div className="ml-auto flex items-center gap-2">
          {settings.print_a4_enabled && settings.print_thermal_enabled && (
            <Select
              value={format}
              onChange={(e) => setFormat(e.target.value as Format)}
              className="h-9 w-44"
            >
              <option value="a4">A4 invoice</option>
              <option value="thermal">80mm receipt</option>
            </Select>
          )}
          <Button variant="primary" onClick={() => window.print()}>
            <Printer className="h-4 w-4" /> Print
          </Button>
        </div>
      </div>

      <div className="print-shell flex justify-center p-6">
        {format === "a4" ? (
          <A4Invoice sale={sale} settings={settings} />
        ) : (
          <ThermalReceipt sale={sale} settings={settings} />
        )}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* A4                                                                          */
/* -------------------------------------------------------------------------- */

function A4Invoice({ sale, settings }: { sale: SaleDetail; settings: ShopSettings }) {
  const symbol = settings.currency_symbol;

  return (
    <div
      className="print-sheet bg-white text-black shadow-lg"
      style={{ width: "210mm", minHeight: "297mm", padding: "14mm 12mm", fontSize: "11pt" }}
    >
      {/* Header */}
      <div className="flex items-start justify-between border-b-2 border-black pb-4">
        <div className="flex items-start gap-4">
          {settings.logo_base64 && (
            <img src={settings.logo_base64} alt="" style={{ maxHeight: "22mm", maxWidth: "40mm" }} />
          )}
          <div>
            <h1 style={{ fontSize: "20pt", fontWeight: 700, lineHeight: 1.1 }}>
              {settings.shop_name}
            </h1>
            {settings.tagline && (
              <p style={{ fontSize: "9pt", color: "#444" }}>{settings.tagline}</p>
            )}
            <div style={{ fontSize: "9pt", color: "#333", marginTop: "2mm", lineHeight: 1.5 }}>
              {settings.address && <div>{settings.address}</div>}
              {settings.city && <div>{settings.city}</div>}
              <div>
                {[settings.phone, settings.phone_alt].filter(Boolean).join(" · ")}
              </div>
              {settings.email && <div>{settings.email}</div>}
              {settings.ntn && <div>NTN: {settings.ntn}</div>}
            </div>
          </div>
        </div>

        <div style={{ textAlign: "right" }}>
          <h2 style={{ fontSize: "16pt", fontWeight: 700, letterSpacing: "0.05em" }}>INVOICE</h2>
          <table style={{ fontSize: "9.5pt", marginTop: "2mm", marginLeft: "auto" }}>
            <tbody>
              <tr>
                <td style={{ color: "#555", paddingRight: "4mm" }}>Invoice no.</td>
                <td style={{ fontWeight: 700, textAlign: "right" }}>{sale.invoice_no}</td>
              </tr>
              <tr>
                <td style={{ color: "#555", paddingRight: "4mm" }}>Date</td>
                <td style={{ textAlign: "right" }}>{formatDate(sale.sale_date)}</td>
              </tr>
              {sale.sold_by && (
                <tr>
                  <td style={{ color: "#555", paddingRight: "4mm" }}>Served by</td>
                  <td style={{ textAlign: "right" }}>{sale.sold_by}</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Customer */}
      {(sale.customer_name || sale.customer_phone) && (
        <div style={{ marginTop: "6mm", fontSize: "10pt" }}>
          <div style={{ color: "#555", fontSize: "8.5pt", textTransform: "uppercase", letterSpacing: "0.05em" }}>
            Billed to
          </div>
          <div style={{ fontWeight: 600, marginTop: "1mm" }}>
            {sale.customer_name ?? "Walk-in customer"}
          </div>
          {sale.customer_phone && <div style={{ color: "#333" }}>{sale.customer_phone}</div>}
        </div>
      )}

      {/* Items */}
      <table style={{ width: "100%", borderCollapse: "collapse", marginTop: "6mm", fontSize: "9.5pt" }}>
        <thead>
          <tr style={{ background: "#f0f0f0" }}>
            <th style={{ ...th, width: "8mm" }}>#</th>
            <th style={th}>Description</th>
            <th style={{ ...th, width: "34mm" }}>Serial no.</th>
            <th style={{ ...th, width: "26mm", textAlign: "right" }}>Price</th>
            <th style={{ ...th, width: "22mm", textAlign: "right" }}>Discount</th>
            <th style={{ ...th, width: "28mm", textAlign: "right" }}>Amount</th>
          </tr>
        </thead>
        <tbody>
          {sale.items.map((item, index) => (
            <tr key={item.id}>
              <td style={td}>{index + 1}</td>
              <td style={td}>
                <ItemName description={item.description} specsSize="8.5pt" weight={600} />
                <div style={{ fontSize: "8pt", color: "#555" }}>
                  {item.sku}
                  {item.warranty_days > 0 &&
                    ` · Warranty ${item.warranty_days} days${
                      item.warranty_until ? ` (to ${formatDate(item.warranty_until)})` : ""
                    }`}
                  {item.is_returned && " · RETURNED"}
                </div>
              </td>
              <td style={{ ...td, fontFamily: "monospace", fontSize: "8.5pt" }}>
                {item.serial_no ?? "-"}
              </td>
              <td style={{ ...td, textAlign: "right" }}>
                {formatMoney(item.unit_price_paisa, { symbol })}
              </td>
              <td style={{ ...td, textAlign: "right" }}>
                {item.discount_paisa > 0 ? formatMoney(item.discount_paisa, { symbol }) : "-"}
              </td>
              <td style={{ ...td, textAlign: "right", fontWeight: 600 }}>
                {formatMoney(item.line_total_paisa, { symbol })}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {/* Totals */}
      <div style={{ display: "flex", justifyContent: "flex-end", marginTop: "5mm" }}>
        <table style={{ fontSize: "10pt", minWidth: "75mm" }}>
          <tbody>
            <TotalRow label="Subtotal" value={formatMoney(sale.subtotal_paisa, { symbol })} />
            {sale.discount_paisa > 0 && (
              <TotalRow
                label="Bill discount"
                value={`- ${formatMoney(sale.discount_paisa, { symbol })}`}
              />
            )}
            {sale.tax_paisa > 0 && (
              <TotalRow label="Sales tax" value={formatMoney(sale.tax_paisa, { symbol })} />
            )}
            <tr style={{ borderTop: "2px solid #000" }}>
              <td style={{ padding: "2mm 4mm 2mm 0", fontWeight: 700, fontSize: "12pt" }}>Total</td>
              <td
                style={{
                  padding: "2mm 0",
                  textAlign: "right",
                  fontWeight: 700,
                  fontSize: "12pt",
                }}
              >
                {formatMoney(sale.total_paisa, { symbol })}
              </td>
            </tr>
            <TotalRow
              label={`Paid (${PAYMENT_LABELS[sale.payment_method]})`}
              value={formatMoney(sale.paid_paisa, { symbol })}
            />
            {sale.change_paisa > 0 && (
              <TotalRow label="Change" value={formatMoney(sale.change_paisa, { symbol })} />
            )}
          </tbody>
        </table>
      </div>

      {sale.payment_reference && (
        <p style={{ fontSize: "9pt", color: "#333", marginTop: "3mm" }}>
          Payment reference: {sale.payment_reference}
        </p>
      )}

      {/* Terms */}
      {settings.warranty_terms && (
        <div style={{ marginTop: "8mm", borderTop: "1px solid #ccc", paddingTop: "3mm" }}>
          <div style={{ fontSize: "8.5pt", fontWeight: 700, textTransform: "uppercase" }}>
            Warranty terms
          </div>
          <p style={{ fontSize: "8.5pt", color: "#333", marginTop: "1mm", lineHeight: 1.5 }}>
            {settings.warranty_terms}
          </p>
        </div>
      )}

      {/* Signatures */}
      <div style={{ display: "flex", justifyContent: "space-between", marginTop: "14mm" }}>
        <div style={{ width: "60mm", borderTop: "1px solid #000", paddingTop: "1.5mm", fontSize: "8.5pt" }}>
          Customer signature
        </div>
        <div style={{ width: "60mm", borderTop: "1px solid #000", paddingTop: "1.5mm", fontSize: "8.5pt", textAlign: "right" }}>
          For {settings.shop_name}
        </div>
      </div>

      {settings.invoice_footer && (
        <p style={{ textAlign: "center", fontSize: "9pt", color: "#555", marginTop: "8mm" }}>
          {settings.invoice_footer}
        </p>
      )}
    </div>
  );
}

/**
 * The laptop's name with its specification underneath. Invoices from before the
 * specification was recorded simply show the name.
 */
function ItemName({
  description,
  specsSize,
  weight,
}: {
  description: string;
  specsSize: string;
  weight: number;
}) {
  const [name, ...specs] = description.split(" / ");
  return (
    <>
      <div style={{ fontWeight: weight }}>{name}</div>
      {specs.length > 0 && <div style={{ fontSize: specsSize }}>{specs.join(" · ")}</div>}
    </>
  );
}

const th: React.CSSProperties = {
  border: "1px solid #ccc",
  padding: "2mm",
  textAlign: "left",
  fontWeight: 700,
  fontSize: "8.5pt",
  textTransform: "uppercase",
};

const td: React.CSSProperties = {
  border: "1px solid #ddd",
  padding: "2mm",
  verticalAlign: "top",
};

function TotalRow({ label, value }: { label: string; value: string }) {
  return (
    <tr>
      <td style={{ padding: "1mm 4mm 1mm 0", color: "#444" }}>{label}</td>
      <td style={{ padding: "1mm 0", textAlign: "right" }}>{value}</td>
    </tr>
  );
}

/* -------------------------------------------------------------------------- */
/* 80mm thermal                                                                */
/* -------------------------------------------------------------------------- */

function ThermalReceipt({ sale, settings }: { sale: SaleDetail; settings: ShopSettings }) {
  const symbol = settings.currency_symbol;
  const line = "--------------------------------";

  return (
    <div
      className="print-sheet bg-white text-black shadow-lg"
      style={{
        width: "80mm",
        padding: "4mm 3mm",
        fontFamily: "'Cascadia Mono', Consolas, monospace",
        fontSize: "9pt",
        lineHeight: 1.45,
      }}
    >
      <div style={{ textAlign: "center" }}>
        {settings.logo_base64 && (
          <img
            src={settings.logo_base64}
            alt=""
            style={{ maxHeight: "16mm", maxWidth: "50mm", margin: "0 auto 2mm" }}
          />
        )}
        <div style={{ fontSize: "12pt", fontWeight: 700 }}>{settings.shop_name}</div>
        {settings.address && <div style={{ fontSize: "8pt" }}>{settings.address}</div>}
        {settings.city && <div style={{ fontSize: "8pt" }}>{settings.city}</div>}
        {settings.phone && <div style={{ fontSize: "8pt" }}>Ph: {settings.phone}</div>}
      </div>

      <div style={{ margin: "2mm 0" }}>{line}</div>

      <div style={{ display: "flex", justifyContent: "space-between" }}>
        <span>{sale.invoice_no}</span>
        <span>{formatDate(sale.sale_date)}</span>
      </div>
      {sale.customer_name && <div>Customer: {sale.customer_name}</div>}
      {sale.customer_phone && <div>Phone: {sale.customer_phone}</div>}
      {sale.sold_by && <div>Served by: {sale.sold_by}</div>}

      <div style={{ margin: "2mm 0" }}>{line}</div>

      {sale.items.map((item) => (
        <div key={item.id} style={{ marginBottom: "2mm" }}>
          <ItemName description={item.description} specsSize="8pt" weight={700} />
          {item.serial_no && <div style={{ fontSize: "7.5pt" }}>S/N: {item.serial_no}</div>}
          <div style={{ display: "flex", justifyContent: "space-between" }}>
            <span style={{ fontSize: "8pt" }}>
              {item.discount_paisa > 0
                ? `${formatMoney(item.unit_price_paisa, { symbol })} - ${formatMoney(
                    item.discount_paisa,
                    { symbol },
                  )}`
                : ""}
            </span>
            <span>{formatMoney(item.line_total_paisa, { symbol })}</span>
          </div>
          {item.warranty_days > 0 && (
            <div style={{ fontSize: "7.5pt" }}>Warranty: {item.warranty_days} days</div>
          )}
        </div>
      ))}

      <div style={{ margin: "2mm 0" }}>{line}</div>

      <Row label="Subtotal" value={formatMoney(sale.subtotal_paisa, { symbol })} />
      {sale.discount_paisa > 0 && (
        <Row label="Discount" value={`-${formatMoney(sale.discount_paisa, { symbol })}`} />
      )}
      {sale.tax_paisa > 0 && <Row label="Tax" value={formatMoney(sale.tax_paisa, { symbol })} />}

      <div style={{ margin: "1mm 0" }}>{line}</div>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          fontSize: "12pt",
          fontWeight: 700,
        }}
      >
        <span>TOTAL</span>
        <span>{formatMoney(sale.total_paisa, { symbol })}</span>
      </div>
      <div style={{ margin: "1mm 0" }}>{line}</div>

      <Row label={PAYMENT_LABELS[sale.payment_method]} value={formatMoney(sale.paid_paisa, { symbol })} />
      {sale.change_paisa > 0 && (
        <Row label="Change" value={formatMoney(sale.change_paisa, { symbol })} />
      )}

      <div style={{ textAlign: "center", marginTop: "4mm", fontSize: "8pt" }}>
        {settings.invoice_footer && <div>{settings.invoice_footer}</div>}
        <div style={{ marginTop: "2mm" }}>Keep this receipt for warranty claims.</div>
      </div>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between" }}>
      <span>{label}</span>
      <span>{value}</span>
    </div>
  );
}
