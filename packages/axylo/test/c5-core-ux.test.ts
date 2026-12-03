// Campaign 5 core UX: column readings, scrub marks, area fades, rounded bar caps and the feel sheet.
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { lineDriver } from "../src/charts/line";
import { areaDriver } from "../src/charts/area";
import { barDriver } from "../src/charts/bar";
import { AXYLO_FEEL_CHROME_CSS, AXYLO_FEEL_READOUT_CSS } from "../src/theme/feel-css";
import type { ColumnReading } from "../src/shell/runtime";

const sink = { report() {} };
const plot = { left: 48, top: 12, width: 580, height: 248 };
type Describing = { describe?: (index: number) => ColumnReading | null };

describe("C5 column readings", () => {
  it("line: describe(index) reads every series at the hit's x column, with the reading's formats", () => {
    const r = lineDriver.prepare(
      {
        data: {
          x: [0, 10, 20],
          series: [
            { name: "A", values: [1, 2, 3] },
            { name: "B", values: [4, 5, 6], color: "red" },
          ],
        },
        yDomain: [0, 10],
        xFormat: (v) => `x=${v}`,
        yFormat: (v) => `${v} u`,
      },
      sink,
    );
    if (!r.ok) throw new Error("prepare");
    r.state.plot = plot;
    const lookup = lineDriver.createLookup!(r.state) as Describing;
    // Series-major numbering: index 4 is series B (1 * 3) at rank 1.
    const col = lookup.describe!(4)!;
    expect(col.header).toBe("x=10");
    expect(col.rows.map((row) => [row.index, row.seriesIndex, row.name, row.value])).toEqual([
      [1, 0, "A", "2 u"],
      [4, 1, "B", "5 u"],
    ]);
    expect(col.rows[1]!.color).toBe("red");
    expect(lookup.describe!(6)).toBeNull();
  });

  it("line: hoverColumn puts the guide at the projected x and one dot per listed series", () => {
    const r = lineDriver.prepare(
      {
        data: { x: [0, 10, 20], series: [{ values: [0, 5, 10] }, { values: [10, 5, NaN] }] },
        yDomain: [0, 10],
      },
      sink,
    );
    if (!r.ok) throw new Error("prepare");
    r.state.plot = plot;
    const m = lineDriver.hoverColumn!(r.state, 1, [0, 1])!;
    expect(m.x).toBeCloseTo(48 + 290);
    expect(m.top).toBe(12);
    expect(m.height).toBe(248);
    expect(m.dots.map((d) => d.y)).toEqual([12 + 124, 12 + 124]);
    // Only listed (visible) series get a dot, and a missing value gets none.
    expect(lineDriver.hoverColumn!(r.state, 1, [1])!.dots).toHaveLength(1);
    expect(lineDriver.hoverColumn!(r.state, 2, [0, 1])!.dots).toHaveLength(1);
  });

  it("area and bar: describe reads the whole rank (rank-major numbering) with category headers", () => {
    const a = areaDriver.prepare(
      {
        data: {
          x: [1, 2],
          series: [
            { name: "P", values: [3, 4] },
            { name: "Q", values: [5, 6] },
          ],
        },
      },
      sink,
    );
    if (!a.ok) throw new Error("prepare");
    a.state.plot = plot;
    const col = (areaDriver.createLookup!(a.state) as Describing).describe!(3)!;
    expect(col.header).toBe("2");
    expect(col.rows.map((row) => [row.index, row.name, row.value])).toEqual([
      [2, "P", "4"],
      [3, "Q", "6"],
    ]);
    const b = barDriver.prepare(
      {
        categories: ["Mon", "Tue"],
        series: [
          { name: "S", values: [1, 2] },
          { name: "T", values: [3, 4] },
        ],
        mode: "stacked",
      },
      sink,
    );
    if (!b.ok) throw new Error("prepare");
    const bc = (barDriver.createLookup!(b.state) as Describing).describe!(1)!;
    expect(bc.header).toBe("Mon");
    expect(bc.rows.map((row) => row.value)).toEqual(["1", "3"]);
  });

  it("for any aligned data, every row of a column shares the rank of the index it was asked for", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 6 }),
        fc.integer({ min: 1, max: 12 }),
        fc.nat(),
        (series, n, pick) => {
          const x = Array.from({ length: n }, (_, i) => i);
          const r = lineDriver.prepare(
            {
              data: {
                x,
                series: Array.from({ length: series }, () => ({ values: x.map((v) => v * 2) })),
              },
            },
            sink,
          );
          if (!r.ok) return false;
          r.state.plot = plot;
          const index = pick % (n * series);
          const col = (lineDriver.createLookup!(r.state) as Describing).describe!(index)!;
          return (
            col.rows.length === series &&
            col.rows.every((row, s) => row.seriesIndex === s && row.index % n === index % n)
          );
        },
      ),
    );
  });
});

describe("C5 feel sheet", () => {
  it("styles the structured readout surface, glide, lift, scrub, emphasis and pill legend", () => {
    for (const needle of [
      "padding:8px 10px",
      "border-radius:10px",
      "#20232b",
      "color-mix(in srgb,var(--axylo-tip-bg) 98%,transparent)",
      ".axylo-tip-glide{transition:transform 100ms cubic-bezier(.16,1,.3,1)}",
      ".axylo-tip-head{font-weight:600}",
      ".axylo-tip-row{display:grid",
      ".axylo-hover{fill:var(--axylo-hover-fill,#ffffff3d);",
      '[data-axylo-emphasis="1"] [data-series="1"]',
    ])
      expect(AXYLO_FEEL_READOUT_CSS).toContain(needle);
    expect(AXYLO_FEEL_READOUT_CSS).not.toContain("backdrop-filter");
    // Glide never runs under reduced motion: the guard strips every transition on the readout.
    expect(AXYLO_FEEL_READOUT_CSS).toMatch(
      /prefers-reduced-motion: reduce\)\{[^}]*\.axylo-tooltip[^}]*transition:none!important/,
    );
    expect(AXYLO_FEEL_CHROME_CSS).toMatch(
      /\.axylo-legend button \{[^}]*appearance: none;[^}]*border-radius: 999px;[^}]*padding: 2px 7px;[^}]*transition: opacity 140ms, background-color 140ms/,
    );
    expect(AXYLO_FEEL_CHROME_CSS).toMatch(
      /\[aria-pressed="false"\] \{ color: var\(--axylo-muted, var\(--axylo-default-muted\)\); text-decoration: line-through; \}/,
    );
    expect(AXYLO_FEEL_CHROME_CSS).toMatch(
      /\[aria-pressed="false"\] \.axylo-legend-swatch \{ opacity: \.45; \}/,
    );
  });
});
