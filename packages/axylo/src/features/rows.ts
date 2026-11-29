// axylo/features/rows: row objects to borrowed-ready Float64Array columns, for callers whose data is per row.
export interface RowFields<Row> {
  readonly x: keyof Row & string;
  readonly y: readonly (keyof Row & string)[] | (keyof Row & string);
}
export interface RowColumns {
  readonly x: Float64Array;
  readonly series: readonly { readonly name: string; readonly values: Float64Array }[];
}

/** Finite numbers and Dates (as epoch ms) pass; anything else, including a missing field, becomes NaN (a gap). */
const num = (v: unknown): number => {
  const n = typeof v === "number" ? v : v instanceof Date ? v.getTime() : NaN;
  // ±Infinity cannot be drawn either; normalising it here keeps "non-finite means gap" one rule.
  return Number.isFinite(n) ? n : NaN;
};

export function fromRows<Row extends object>(
  rows: readonly Row[],
  fields: RowFields<Row>,
): RowColumns {
  const ys = typeof fields.y === "string" ? [fields.y] : fields.y;
  const n = rows.length,
    x = new Float64Array(n);
  const series = ys.map((name) => ({ name, values: new Float64Array(n) }));
  for (let i = 0; i < n; i++) {
    const r = rows[i] as Record<string, unknown>;
    x[i] = num(r[fields.x]);
    for (const s of series) s.values[i] = num(r[s.name]);
  }
  return { x, series };
}
