import { describe, expect, it } from "vitest";
import type { ChartDriver, Diagnostic } from "axylo/shell";
import type { CartesianOptions, TreeOptions } from "axylo";
import {
  candlestickDriver,
  cartesianDriver,
  dumbbellDriver,
  lineDriver,
  slopeDriver,
  treeDriver,
} from "axylo";
import { renderToString } from "../src/index.js";

// Geometry that cannot be drawn: any of these inside a path or a coordinate blanks the mark in every browser.
const BROKEN = /NaN|Infinity|undefined/;
const SUM = 0.7 + 0.2 + 0.1; // 0.9999999999999999: one rounding step below 1

interface NearEqualCase {
  readonly name: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  readonly driver: ChartDriver<any, any, any, never>;
  readonly options: (a: number, b: number) => unknown;
}

const NEAR_EQUAL: readonly NearEqualCase[] = [
  {
    name: "line",
    driver: lineDriver,
    options: (a, b) => ({
      label: "Share",
      data: { x: [1, 2, 3], series: [{ name: "Total", values: [a, b, a] }] },
    }),
  },
  {
    name: "cartesian line layer",
    driver: cartesianDriver,
    options: (a, b) => ({
      label: "Share",
      layers: [{ kind: "line", name: "Total", x: [1, 2, 3], y: [a, b, a] }],
    }),
  },
  {
    name: "dumbbell",
    driver: dumbbellDriver,
    options: (a, b) => ({
      label: "Share",
      categories: ["North", "South"],
      start: [a, a],
      end: [b, b],
    }),
  },
  {
    name: "slope",
    driver: slopeDriver,
    options: (a, b) => ({
      label: "Share",
      columns: ["2025", "2026"],
      series: [{ name: "North", values: [a, b] }],
    }),
  },
  {
    name: "candlestick",
    driver: candlestickDriver,
    options: (a, b) => ({
      label: "Share",
      x: [1, 2],
      open: [a, a],
      high: [b, b],
      low: [a, a],
      close: [b, b],
    }),
  },
];

describe("values that differ only by floating-point rounding still draw", () => {
  for (const item of NEAR_EQUAL) {
    for (const [a, b] of [
      [SUM, 1],
      [1e15, 1e15 + 0.125],
    ] as const) {
      it(`${item.name} draws ${a} and ${b} with finite geometry`, () => {
        const res = renderToString(item.driver, item.options(a, b), {
          width: 640,
          height: 360,
          idPrefix: "t",
        });
        expect(res.svg).toMatch(/<path\b/);
        expect(res.svg).not.toMatch(BROKEN);
      });
    }
  }
});

describe("cartesian layer kind that is not one of the eight kinds", () => {
  // Untyped callers are the point of these cases, so the options are cast past the typed kind union.
  const options = (strict?: boolean): CartesianOptions =>
    ({
      label: "Combo",
      strict,
      layers: [
        { kind: "bar", name: "Units", x: [1, 2, 3], y: [10, 14, 12] },
        { kind: "lines", name: "Target", x: [1, 2, 3], y: [11, 13, 15] },
      ],
    }) as unknown as CartesianOptions;

  it("is reported as an error naming the layer, and the chart shows its error state instead of throwing", () => {
    const seen: Diagnostic[] = [];
    const res = renderToString(cartesianDriver, options(), {
      sink: { report: (d) => seen.push(d) },
    });
    const error = seen.find((d) => d.severity === "error");
    expect(error?.code).toBe("AX199");
    expect(error?.field).toBe("layers[1]");
    expect(error?.message).toContain("lines");
    expect(res.summary).toContain("Chart data could not be plotted.");
    expect(res.svg).not.toMatch(BROKEN);
    // The marks are withheld, the rows are not: the table still lists the three rows of each layer.
    const table = renderToString(cartesianDriver, options(), { includeTable: true }).html;
    expect(table.match(/<tr>/g)?.length).toBe(1 + 3 + 3);
  });

  it("is rejected by a strict chart", () => {
    expect(() => renderToString(cartesianDriver, options(true))).toThrow(
      // c30 widened the strict message to `(CODE field: message)` (message is dev-only); pin code and layer.
      /rejected options \(AX199 layers\[1\][:)]/,
    );
  });

  for (const kind of ["", "constructor", "__proto__", "toString"]) {
    it(`does not mistake ${JSON.stringify(kind)} for a kind`, () => {
      const seen: Diagnostic[] = [];
      const res = renderToString(
        cartesianDriver,
        {
          label: "Combo",
          layers: [{ kind, name: "Target", x: [1, 2, 3], y: [11, 13, 15] }],
        } as unknown as CartesianOptions,
        { sink: { report: (d) => seen.push(d) } },
      );
      expect(
        seen.some((d) => d.code === "AX199" && d.severity === "error" && d.field === "layers[0]"),
      ).toBe(true);
      expect(res.summary).toContain("Chart data could not be plotted.");
    });
  }
});

describe("tree with an empty layout", () => {
  it("falls back to the default tree layout instead of throwing while summarising", () => {
    const data = {
      id: "root",
      label: "Company",
      children: [
        { id: "a", label: "A", value: 2 },
        { id: "b", label: "B", value: 3 },
      ],
    };
    const fallback = renderToString(
      treeDriver,
      { label: "Org", data, layout: "" as unknown as TreeOptions["layout"] },
      { idPrefix: "t" },
    );
    const tree = renderToString(treeDriver, { label: "Org", data }, { idPrefix: "t" });
    expect(fallback.summary).toBe(tree.summary);
    expect(fallback.svg).toBe(tree.svg);
  });
});

describe("renderToString with a size that is not a number", () => {
  const options = {
    label: "Trend",
    data: { x: [1, 2, 3, 4], series: [{ name: "A", values: [10, 22, 18, 30] }] },
  };

  for (const bad of [NaN, Infinity, -Infinity]) {
    it(`uses the default 640 by 360 for ${bad} (as from Number(query.w)) instead of writing it into the SVG`, () => {
      const fallback = renderToString(lineDriver, options, {
        width: bad,
        height: bad,
        idPrefix: "t",
      });
      const defaults = renderToString(lineDriver, options, { idPrefix: "t" });
      expect(fallback.svg).not.toMatch(BROKEN);
      expect(fallback.svg).toContain('width="640"');
      expect(fallback.svg).toContain('height="360"');
      expect(fallback.svg).toBe(defaults.svg);
    });
  }

  it("keeps a finite size as given", () => {
    const res = renderToString(lineDriver, options, { width: 320, height: 200, idPrefix: "t" });
    expect(res.svg).toContain('viewBox="0 0 320 200"');
  });
});
