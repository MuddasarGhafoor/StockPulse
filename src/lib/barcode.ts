/**
 * Code 128 (set B), the barcode every shop scanner reads out of the box.
 *
 * Each symbol is six bar/space widths; the index is the symbol's value.
 */
const PATTERNS =
  "212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 114131 311141 411131 211412 211214 211232".split(
    " ",
  );
const START_B = 104;
const STOP = "2331112";
/** Empty space a scanner needs on both sides. */
const QUIET = 10;

export interface Barcode {
  /** Total width in modules, quiet zones included. */
  width: number;
  bars: { x: number; width: number }[];
}

/** Null when the text has characters this barcode cannot hold. */
export function code128(text: string): Barcode | null {
  if (!text || !/^[\x20-\x7e]+$/.test(text)) return null;
  const values = Array.from(text, (c) => c.charCodeAt(0) - 32);
  const checksum = values.reduce((sum, value, i) => sum + value * (i + 1), START_B) % 103;
  const widths =
    [START_B, ...values, checksum].map((value) => PATTERNS[value]).join("") + STOP;

  const bars: Barcode["bars"] = [];
  let x = QUIET;
  Array.from(widths, Number).forEach((width, i) => {
    if (i % 2 === 0) bars.push({ x, width });
    x += width;
  });
  return { width: x + QUIET, bars };
}
