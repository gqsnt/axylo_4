// toCsv() promises "numbers are exact, never display text", and the raw-number formatter it hands every
// driver is documented as "exact finite numbers, empty for missing". A driver that answers a missing number
// with its screen placeholder ("No data", "—") puts text in a numeric column: pandas and R then read the
// whole column as strings, and a spreadsheet's COUNTA counts the placeholder as a data point.
import { describe, expect, it } from "vitest";
import { boxplotDriver } from "../src/charts/boxplot";
import { cartesianDriver } from "../src/charts/cartesian";
import { ridgelineDriver } from "../src/charts/ridgeline";
import { violinDriver } from "../src/charts/violin";
import { rawNumber } from "../src/shell/runtime";

interface Tabled {
  prepare(options: never, sink: { report(): void }): { ok: boolean; state?: unknown };
  table(
    state: never,
    page: number,
    size: number,
    raw?: (v: number) => string,
  ): {
    columns: readonly string[];
    rows: readonly (readonly string[])[];
  };
}
function tables(driver: unknown, options: unknown) {
  const d = driver as Tabled,
    out = d.prepare(options as never, { report() {} });
  if (!out.ok) throw new Error("prepare failed");
  return {
    raw: d.table(out.state as never, 0, 100, rawNumber),
    shown: d.table(out.state as never, 0, 100),
  };
}
/** A CSV number cell: empty for missing, or the shortest round-trip text of one finite double. */
const exact = (cell: string) =>
  cell === "" || (Number.isFinite(Number(cell)) && String(Number(cell)) === cell);

const CASES = [
  {
    name: "boxplot with an empty category",
    driver: boxplotDriver,
    options: {
      series: [
        { name: "A", values: [1, 2, 3, 4, 5] },
        { name: "Empty", values: [] },
      ],
    },
    numeric: ["Count", "Missing", "Lower whisker", "Q1", "Median", "Q3", "Upper whisker"],
    // The empty category's five-number summary, in column order.
    missing: [[1, ["", "", "", "", ""]]] as const,
    from: "Lower whisker",
  },
  {
    name: "violin with an empty category",
    driver: violinDriver,
    options: {
      series: [
        { name: "A", values: [1, 2, 3, 4, 5] },
        { name: "Empty", values: [] },
      ],
    },
    numeric: ["Count", "Missing", "Minimum", "Q1", "Median", "Q3", "Maximum", "Bandwidth"],
    missing: [[1, ["", "", "", "", "", ""]]] as const,
    from: "Minimum",
  },
  {
    name: "ridgeline with a gap in a sampled series",
    driver: ridgelineDriver,
    options: { x: [1, 2, 3], series: [{ name: "A", values: [1, NaN, 3] }] },
    numeric: ["X", "Value"],
    missing: [[1, [""]]] as const,
    from: "Value",
  },
  {
    name: "ridgeline with a series that has no samples",
    driver: ridgelineDriver,
    // The empty lane comes first so its one row is on the first page, ahead of A's density grid.
    options: {
      series: [
        { name: "Empty", values: [] },
        { name: "A", values: [1, 2, 3, 4, 5] },
      ],
    },
    numeric: ["X", "Relative density"],
    missing: [[0, ["", ""]]] as const,
    from: "X",
  },
  {
    name: "cartesian line layer (no low/high columns of its own)",
    driver: cartesianDriver,
    options: { layers: [{ kind: "line", name: "Rate", x: [1, 2, 3], y: [1, 5, 8] }] },
    numeric: ["X", "Value", "Low", "High"],
    missing: [[0, ["", ""]]] as const,
    from: "Low",
  },
];

describe("raw (CSV) tables: a missing number is an empty cell, never display text", () => {
  for (const c of CASES)
    it(c.name, () => {
      const { raw, shown } = tables(c.driver, c.options);
      const at = c.numeric.map((name) => raw.columns.indexOf(name));
      expect(at.every((i) => i >= 0)).toBe(true);
      for (const row of raw.rows)
        for (const i of at)
          expect([raw.columns[i], row[i], exact(row[i]!)]).toEqual([raw.columns[i], row[i], true]);
      const start = raw.columns.indexOf(c.from);
      for (const [r, cells] of c.missing)
        expect(raw.rows.at(r)!.slice(start, start + cells.length)).toEqual(cells);
      // The on-screen data table still says what is absent in words: only the CSV changes.
      for (const [r, cells] of c.missing)
        for (const cell of shown.rows.at(r)!.slice(start, start + cells.length))
          expect(["No data", "—"]).toContain(cell);
    });
});
