import type { Condition, UnitInput } from "./types";
import { toPaisa } from "./money";

/** The laptop details a column can hold, with the headings shops use for them. */
export const IMPORT_FIELDS = [
  { key: "brand", label: "Brand", names: ["brand", "company", "make", "manufacturer"] },
  { key: "series", label: "Model", names: ["model", "series", "laptop", "name", "item", "product", "description"] },
  { key: "serial", label: "Serial number", names: ["serial", "serialnumber", "serialno", "sn", "servicetag"] },
  { key: "cpu", label: "Processor", names: ["processor", "cpu", "core"] },
  { key: "cpu_gen", label: "Generation", names: ["generation", "gen", "cpugen"] },
  { key: "ram", label: "RAM", names: ["ram", "memory", "ramgb"] },
  { key: "storage", label: "Storage", names: ["storage", "ssd", "hdd", "harddisk", "hard", "disk", "storagegb"] },
  { key: "storage_type", label: "Storage type", names: ["storagetype", "disktype", "drivetype"] },
  { key: "gpu", label: "Graphics", names: ["graphics", "gpu", "graphicscard", "vga"] },
  { key: "display", label: "Screen size", names: ["screen", "screensize", "display", "displaysize", "lcd", "inches"] },
  { key: "color", label: "Colour", names: ["color", "colour"] },
  { key: "battery", label: "Battery health", names: ["battery", "batteryhealth"] },
  { key: "condition", label: "Condition", names: ["condition", "grade", "quality"] },
  { key: "cost", label: "Purchase cost", names: ["cost", "purchasecost", "purchaseprice", "buyingprice", "costprice", "purchase", "buy"] },
  { key: "price", label: "Selling price", names: ["price", "sellingprice", "saleprice", "sellprice", "retail", "retailprice", "sale"] },
  { key: "min_price", label: "Minimum price", names: ["minimumprice", "minprice", "minimum", "lowestprice"] },
  { key: "quantity", label: "Quantity", names: ["quantity", "qty", "pcs", "pieces", "units", "count"] },
  { key: "location", label: "Shelf / location", names: ["location", "shelf", "rack", "place"] },
  { key: "warranty", label: "Warranty (days)", names: ["warranty", "warrantydays"] },
  { key: "notes", label: "Notes", names: ["notes", "note", "remarks", "remark", "comments"] },
] as const;

export type ImportField = (typeof IMPORT_FIELDS)[number]["key"];
/** Column number per field; missing means the file does not have it. */
export type Mapping = Partial<Record<ImportField, number>>;

/** The headings of the example file. */
export const TEMPLATE = {
  headers: [
    "Brand", "Model", "Serial number", "Processor", "Generation", "RAM", "Storage", "Storage type",
    "Screen size", "Colour", "Condition", "Purchase cost", "Selling price", "Minimum price",
    "Quantity", "Location", "Warranty days", "Notes",
  ],
  rows: [
    ["HP", "ProBook 450 G8", "5CD1234ABC", "Intel Core i5", "11th", 8, 512, "NVMe SSD", 15.6, "Silver", "Used A", 78000, 95000, 90000, 1, "Rack A", 90, ""],
    ["Dell", "Latitude 5410", "", "Intel Core i5", "10th", 8, 256, "NVMe SSD", 14, "Black", "Used B", 62000, 78000, "", 5, "Rack B", 90, "Five of the same"],
  ],
};

const plain = (text: string) => text.toLowerCase().replace(/[^a-z]/g, "");

/** Match headings to fields: exact names first, then headings containing one. */
export function guessMapping(headers: string[]): Mapping {
  const mapping: Mapping = {};
  const taken = new Set<number>();
  const cleaned = headers.map(plain);
  const assign = (matches: (heading: string, name: string) => boolean) => {
    for (const field of IMPORT_FIELDS) {
      if (mapping[field.key] !== undefined) continue;
      // Earlier names are the better match, whatever order the columns are in.
      for (const name of field.names) {
        const index = cleaned.findIndex((h, i) => h !== "" && !taken.has(i) && matches(h, name));
        if (index >= 0) {
          mapping[field.key] = index;
          taken.add(index);
          break;
        }
      }
    }
  };
  assign((heading, name) => heading === name);
  // Short names such as "sn" appear inside too many other words.
  assign((heading, name) => name.length >= 4 && (heading.startsWith(name) || heading.endsWith(name)));
  return mapping;
}

/** "8GB", "8 GB DDR4", "1TB" and "512" all become gigabytes. */
export function parseGigabytes(text: string): number | null {
  const match = text.replace(/,/g, "").match(/(\d+(?:\.\d+)?)\s*(tb|t\b)?/i);
  if (!match) return null;
  const value = Number(match[1]) * (match[2] ? 1024 : 1);
  return Number.isInteger(value) && value > 0 ? value : null;
}

function parseStorageType(text: string): string | null {
  const t = text.toLowerCase();
  if (t.includes("nvme") || t.includes("m.2")) return "NVMe SSD";
  if (t.includes("ssd")) return "SATA SSD";
  if (t.includes("hdd") || t.includes("hard")) return "HDD";
  if (t.includes("emmc")) return "eMMC";
  return null;
}

/** Null when the text does not name a condition. */
export function parseCondition(text: string): Condition | null {
  const t = text.toLowerCase().replace(/[^a-z]+/g, " ").trim();
  if (/^(brand new|new|box pack|boxpack|sealed|pin pack)$/.test(t)) return "new";
  if (/open ?box/.test(t)) return "open_box";
  if (/refurb/.test(t)) return "refurbished";
  if (/^(used |grade )*c( grade)?$/.test(t)) return "used_c";
  if (/^(used |grade )*b( grade)?$/.test(t)) return "used_b";
  if (/^(used |grade )*a( grade| plus)?$/.test(t) || /^(used|like new)$/.test(t)) return "used_a";
  return null;
}

/** Rupees as typed by people: "Rs. 85,000/-", "PKR 85000", "85k". */
export function parseAmount(text: string): number | null {
  const cleaned = text.toLowerCase().replace(/rs\.?|pkr|₨|\/-|[\s,]/g, "");
  if (cleaned === "") return 0;
  const match = cleaned.match(/^(\d+(?:\.\d+)?)(k?)$/);
  if (!match) return null;
  return toPaisa(Number(match[1]) * (match[2] ? 1000 : 1));
}

function parseWhole(text: string): number | null {
  const match = text.replace(/,/g, "").match(/^(\d+)(\.0+)?\s*(%|days?|pcs|years?|months?)?$/i);
  if (!match) return null;
  const unit = match[3]?.toLowerCase() ?? "";
  return Number(match[1]) * (unit.startsWith("year") ? 365 : unit.startsWith("month") ? 30 : 1);
}

export interface ImportDefaults {
  condition: Condition;
  warranty_days: number;
}

export interface ImportRow {
  /** Row number in the file. */
  line: number;
  brand: string;
  unit: UnitInput;
  quantity: number;
  problems: string[];
}

/** Turn the file into laptops, noting everything that needs attention. */
export function parseRows(
  rows: string[][],
  lines: number[],
  mapping: Mapping,
  defaults: ImportDefaults,
  knownBrands: string[],
): ImportRow[] {
  const seen = new Map<string, number>();

  return rows.map((row, i) => {
    const line = lines[i];
    const problems: string[] = [];
    const get = (field: ImportField) => {
      const column = mapping[field];
      return column === undefined ? "" : (row[column] ?? "").trim();
    };
    const amount = (field: ImportField, label: string) => {
      const value = parseAmount(get(field));
      if (value === null) problems.push(`${label} "${get(field)}" is not a number`);
      return value ?? 0;
    };
    const whole = (field: ImportField, label: string) => {
      const text = get(field);
      if (!text) return null;
      const value = parseWhole(text);
      if (value === null) problems.push(`${label} "${text}" is not a number`);
      return value;
    };

    let brand = get("brand");
    let series = get("series");
    // "HP ProBook 450" with no brand column still names its brand.
    const inName = knownBrands.find((b) => series.toLowerCase().startsWith(`${b.toLowerCase()} `));
    if (inName && (!brand || brand.toLowerCase() === inName.toLowerCase())) {
      brand = inName;
      series = series.slice(inName.length).trim();
    }
    brand = knownBrands.find((b) => b.toLowerCase() === brand.toLowerCase()) ?? brand;
    if (!brand) problems.push("No brand");
    if (!series) problems.push("No model");

    const conditionText = get("condition");
    const condition = conditionText ? parseCondition(conditionText) : defaults.condition;
    if (!condition) problems.push(`Condition "${conditionText}" is not known`);

    const quantity = whole("quantity", "Quantity") ?? 1;
    if (quantity < 1 || quantity > 500) problems.push("Quantity must be between 1 and 500");

    const serial = get("serial");
    if (serial) {
      const first = seen.get(serial.toLowerCase());
      if (first !== undefined) problems.push(`Same serial number as row ${first}`);
      else seen.set(serial.toLowerCase(), line);
      if (quantity > 1) problems.push("One serial number cannot be for several laptops");
    }

    const battery = whole("battery", "Battery health");
    if (battery !== null && battery > 100) problems.push("Battery health is above 100%");

    const cost = amount("cost", "Cost");
    const price = amount("price", "Price");
    const minimum = amount("min_price", "Minimum price");
    if (price <= 0) problems.push("No selling price");
    else if (minimum > price) problems.push("Minimum price is above the selling price");

    const size = (field: "ram" | "storage", label: string) => {
      const text = get(field);
      if (!text) return null;
      const value = parseGigabytes(text);
      if (value === null) problems.push(`${label} "${text}" is not a size`);
      return value;
    };
    const displaySize = Number(get("display").match(/\d+(\.\d+)?/)?.[0] ?? NaN);
    const warranty = whole("warranty", "Warranty") ?? defaults.warranty_days;
    const orNull = (field: ImportField) => get(field) || null;

    return {
      line,
      brand,
      quantity,
      problems,
      unit: {
        serial_no: serial || null,
        brand_id: 0,
        brand_name: brand,
        series,
        model_name: null,
        cpu: orNull("cpu"),
        cpu_gen: orNull("cpu_gen"),
        ram_gb: size("ram", "RAM"),
        ram_type: null,
        storage_gb: size("storage", "Storage"),
        storage_type: get("storage_type")
          ? (parseStorageType(get("storage_type")) ?? get("storage_type"))
          : parseStorageType(get("storage")),
        storage2_gb: null,
        storage2_type: null,
        gpu: orNull("gpu"),
        gpu_vram_gb: null,
        display_size: displaySize >= 7 && displaySize <= 21 ? displaySize : null,
        display_resolution: null,
        display_panel: null,
        touchscreen: false,
        os: null,
        keyboard_backlit: false,
        fingerprint: false,
        battery_health_pct: battery,
        color: orNull("color"),
        condition: condition ?? defaults.condition,
        condition_notes: null,
        release_year: null,
        cost_paisa: cost,
        extra_cost_paisa: 0,
        price_paisa: price,
        min_price_paisa: minimum,
        location: orNull("location"),
        warranty_type: warranty > 0 ? "shop" : "none",
        warranty_days: warranty,
        notes: orNull("notes"),
      },
    };
  });
}
