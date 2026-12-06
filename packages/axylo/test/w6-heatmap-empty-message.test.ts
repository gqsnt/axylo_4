import { expect, it } from "vitest";
import { heatmapDriver, type HeatmapOptions } from "../src/charts/heatmap";
import type { Diagnostic } from "../src/shell/contracts";

// Spec 3.5 AX100: the rejection names what does not fit. An empty grid has matching counts (0 values, 0 × 0), so
// "has 0 entries; the grid needs 0 × 0" stated an equality as the fault; the message must name the empty grid.
const rejection = (options: HeatmapOptions): Diagnostic => {
  const notes: Diagnostic[] = [];
  expect(heatmapDriver.prepare(options, { report: (d) => notes.push(d) }).ok).toBe(false);
  expect(notes).toHaveLength(1);
  expect(notes[0]).toMatchObject({ code: "AX100", severity: "error", field: "values" });
  return notes[0]!;
};

it.each([
  ["no values", { values: [] }],
  ["empty labels", { values: [], xLabels: [], yLabels: [] }],
  ["a fractional column count", { values: [1, 2, 3, 4, 5], cols: 2.5, rows: 2 }],
] as const)("heatmap with %s says the grid itself is unusable", (_name, options) => {
  const { message } = rejection(options as HeatmapOptions);
  expect(message).toMatch(/at least one whole column and row/);
  expect(message).not.toMatch(/entries/);
});

it("heatmap with a usable grid and the wrong number of values still reports both counts", () => {
  expect(rejection({ values: [1, 2, 3, 4, 5], cols: 3, rows: 2 }).message).toBe(
    "The values column has 5 entries; the grid needs 3 × 2.",
  );
});
