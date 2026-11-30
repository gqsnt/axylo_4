// Multi-series readout at one x: at most eight rows, then "+N more". A gap reads "no data" and is never
// interpolated. Pure (Node-safe): the caller supplies the formatter shared with ticks, keyboard and table.

export const READOUT_MAX_ROWS = 8;
export const NO_DATA = "no data";

export interface ReadoutRow {
  readonly name: string;
  /** null, undefined and non-finite numbers are gaps. */
  readonly value: number | null | undefined;
}

export interface ReadoutOptions {
  /** The heading line, usually the formatted x. */
  readonly header?: string;
  readonly format?: (value: number) => string;
  /** Skips a row (hidden by the legend mask); skipped rows count toward neither the limit nor "+N more". */
  readonly visible?: (index: number) => boolean;
  readonly maxRows?: number;
}

export interface Readout {
  readonly header: string | null;
  /** One "name: value" line per shown series, in input order. */
  readonly rows: readonly string[];
  /** How many visible series did not fit. */
  readonly more: number;
  /** Header, rows and the "+N more" line joined by newlines. */
  readonly text: string;
}

const isGap = (v: number | null | undefined): v is null | undefined =>
  v == null || !Number.isFinite(v);

export function formatReadout(
  series: readonly ReadoutRow[],
  options: ReadoutOptions = {},
): Readout {
  const max = options.maxRows ?? READOUT_MAX_ROWS;
  const format = options.format ?? String;
  const rows: string[] = [];
  let more = 0;
  for (let i = 0; i < series.length; i++) {
    if (options.visible && !options.visible(i)) continue;
    if (rows.length >= max) {
      more++;
      continue;
    }
    const row = series[i]!;
    rows.push(`${row.name}: ${isGap(row.value) ? NO_DATA : format(row.value)}`);
  }
  const header = options.header ?? null;
  const lines = header === null ? rows.slice() : [header, ...rows];
  if (more) lines.push(`+${more} more`);
  return { header, rows, more, text: lines.join("\n") };
}

/** Stack totals at one x: positives and negatives are summed apart; gaps add nothing. */
export function stackTotals(
  values: ArrayLike<number | null | undefined>,
  visible?: (index: number) => boolean,
): { readonly positive: number; readonly negative: number } {
  let positive = 0,
    negative = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (isGap(v) || (visible && !visible(i))) continue;
    if (v > 0) positive += v;
    else negative += v;
  }
  return { positive, negative };
}
