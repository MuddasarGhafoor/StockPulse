/**
 * Money helpers. The backend stores every amount as an integer count of paisa
 * (1 rupee = 100 paisa), so nothing here ever does floating-point arithmetic on
 * a value that will be written back.
 */

export const PAISA = 100;

/** Parse user input in rupees into paisa. Accepts `1,45,000.50` and `145000`. */
export function toPaisa(input: string | number | null | undefined): number {
  if (input === null || input === undefined || input === "") return 0;
  if (typeof input === "number") return Math.round(input * PAISA);

  const cleaned = input.replace(/[\s,₨]/g, "").replace(/^\+/, "");
  if (cleaned === "" || cleaned === "-") return 0;
  const value = Number(cleaned);
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * PAISA);
}

/** Paisa to a plain editable string, e.g. `145000.5` -> "145000.50". */
export function toRupeeString(paisa: number | null | undefined): string {
  if (paisa === null || paisa === undefined) return "";
  return (paisa / PAISA).toFixed(2);
}

const grouper = new Intl.NumberFormat("en-PK", {
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

const grouperDecimal = new Intl.NumberFormat("en-PK", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/**
 * Display a paisa amount. Paisa are dropped unless the value actually has
 * them — shop prices are whole rupees and `Rs 145,000` reads better than
 * `Rs 145,000.00`.
 */
export function formatMoney(
  paisa: number | null | undefined,
  opts: { symbol?: string; forceDecimals?: boolean; sign?: boolean } = {},
): string {
  if (paisa === null || paisa === undefined) return "—";
  const { symbol = "Rs", forceDecimals = false, sign = false } = opts;
  const negative = paisa < 0;
  const abs = Math.abs(paisa);
  const rupees = abs / PAISA;
  const hasPaisa = abs % PAISA !== 0;

  const body = hasPaisa || forceDecimals ? grouperDecimal.format(rupees) : grouper.format(rupees);
  const prefix = negative ? "−" : sign ? "+" : "";
  return `${prefix}${symbol} ${body}`;
}

/** Compact form for dashboard tiles: 1.2L, 45K, 2.4Cr — the units shops use. */
export function formatMoneyShort(paisa: number | null | undefined, symbol = "Rs"): string {
  if (paisa === null || paisa === undefined) return "—";
  const negative = paisa < 0;
  const rupees = Math.abs(paisa) / PAISA;
  const prefix = negative ? "−" : "";

  if (rupees >= 10_000_000) return `${prefix}${symbol} ${(rupees / 10_000_000).toFixed(2)} Cr`;
  if (rupees >= 100_000) return `${prefix}${symbol} ${(rupees / 100_000).toFixed(2)} L`;
  if (rupees >= 1_000) return `${prefix}${symbol} ${(rupees / 1_000).toFixed(1)}K`;
  return `${prefix}${symbol} ${grouper.format(rupees)}`;
}

/** Basis points to a readable percentage, e.g. 1750 -> "17.5%". */
export function formatBp(bp: number | null | undefined): string {
  if (bp === null || bp === undefined) return "—";
  const pct = bp / 100;
  return `${Number.isInteger(pct) ? pct : pct.toFixed(2)}%`;
}

export function percentToBp(percent: string | number): number {
  const value = typeof percent === "number" ? percent : Number(percent);
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 100);
}

/** Margin of a sale line, in basis points. */
export function marginBp(revenuePaisa: number, costPaisa: number): number {
  if (revenuePaisa <= 0) return 0;
  return Math.round(((revenuePaisa - costPaisa) / revenuePaisa) * 10_000);
}
