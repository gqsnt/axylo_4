// Round 23 DX/SRE: a label is the page's data, and a group with no name is a SQL NULL that arrives as a
// JSON null (`GROUP BY region` over rows with no region). The chart must still draw: the slice, spoke,
// stage or step keeps its mark and has a blank name, as `textContent = null` prints no text. It must not
// throw a bare TypeError from a string method, refuse the whole chart, or draw the word "null" as a name.
import { describe, expect, it } from "vitest";
import type { ChartDriver } from "axylo/shell";
import * as axylo from "axylo";
import { renderToString } from "../src/index.js";

type AnyDriver = ChartDriver<unknown, unknown, unknown, never>;
const driver = (name: keyof typeof axylo): AnyDriver => axylo[name] as unknown as AnyDriver;

/** The text of every SVG <text> the chart drew, in document order. */
const drawnText = (html: string): string[] =>
  [...html.matchAll(/<text\b[^>]*>([^<]*)<\/text>/g)].map((m) => m[1]!);
const cells = (html: string): string[] =>
  [...html.matchAll(/<td>([^<]*)<\/td>/g)].map((m) => m[1]!);

interface Case {
  readonly name: string;
  readonly driver: AnyDriver;
  readonly options: unknown;
  /** Text the chart has room to draw at 640x360 beside the unnamed mark. */
  readonly drawn: readonly string[];
}

const SLICES = [
  { label: null, value: 40 },
  { label: "Beta", value: 60 },
];
const CASES: readonly Case[] = [
  {
    name: "donut, labels inside",
    driver: driver("donutDriver"),
    options: { label: "L", labels: "inside", data: SLICES },
    drawn: ["Beta"],
  },
  {
    name: "pie, labels inside",
    driver: driver("pieDriver"),
    options: { label: "L", labels: "inside", data: SLICES },
    drawn: ["Beta"],
  },
  // A callout row is the name, then " · " and the share: 40 of 100 and 60 of 100. A nameless row is the share alone.
  {
    name: "donut, callout labels",
    driver: driver("donutDriver"),
    options: { label: "L", labels: "callout", data: SLICES },
    drawn: ["40%", "Beta · 60%"],
  },
  {
    name: "donut, a slice with no label key",
    driver: driver("donutDriver"),
    options: { label: "L", labels: "inside", data: [{ value: 40 }, { label: "Beta", value: 60 }] },
    drawn: ["Beta"],
  },
  {
    name: "radar axis",
    driver: driver("radarDriver"),
    options: {
      label: "L",
      axes: ["Speed", null, "Range", "Cost", "Load"],
      series: [{ name: "A", values: [80, 65, 90, 75, 85] }],
    },
    drawn: ["Speed", "Range", "Cost", "Load"],
  },
  {
    name: "rose category",
    driver: driver("polarBarDriver"),
    options: {
      label: "L",
      mode: "rose",
      categories: ["North", null, "South", "West"],
      values: [14, 22, 18, 27],
    },
    drawn: ["North", "South", "West"],
  },
  {
    name: "radial bar category",
    driver: driver("polarBarDriver"),
    options: { label: "L", categories: ["North", null, "South", "West"], values: [14, 22, 18, 27] },
    drawn: ["North", "South", "West"],
  },
  // A stage label is the name, " · ", the value and its share of the top stage: 420 of 1,000 is 42%. A nameless
  // stage is labelled by its value and share alone.
  {
    name: "funnel stage",
    driver: driver("funnelDriver"),
    options: {
      label: "L",
      stages: [
        { name: null, value: 1000 },
        { name: "Paid", value: 420 },
      ],
    },
    drawn: ["1,000 (100%)", "Paid · 420 (42%)"],
  },
  {
    name: "waterfall step",
    driver: driver("waterfallDriver"),
    options: {
      label: "L",
      steps: [
        { label: null, value: 10 },
        { label: "Churn", value: -4 },
      ],
    },
    drawn: ["Churn"],
  },
  {
    name: "waterfall category",
    driver: driver("waterfallDriver"),
    options: { label: "L", categories: ["Start", null, "Churn"], values: [10, 5, -4] },
    drawn: ["Start", "Churn"],
  },
];

describe("@axylo/ssr: a label that is null", () => {
  for (const c of CASES)
    it(`${c.name}: the chart draws, and the missing name is blank`, () => {
      const { html } = renderToString(c.driver, c.options, { idPrefix: "t" });
      const text = drawnText(html);
      for (const label of c.drawn) expect(text).toContain(label);
      for (const one of text) expect(one).not.toMatch(/null|undefined|NaN/);
      // Geometry measured from a name with no length would be NaN in an attribute.
      expect(html).not.toMatch(/="[^"]*NaN/);
    });

  it("rose categories given as numbers are measured by their digits and drawn (the radius was NaN)", () => {
    const { html } = renderToString(
      driver("polarBarDriver"),
      { label: "L", mode: "rose", categories: [2021, 2022, 2023, 2024], values: [14, 22, 18, 27] },
      { idPrefix: "t" },
    );
    expect(drawnText(html)).toEqual(expect.arrayContaining(["2021", "2022", "2023", "2024"]));
    expect(html).not.toMatch(/NaN/);
  });

  it("a funnel too narrow for its full labels fits the blank name instead of throwing", () => {
    const options = {
      label: "L",
      stages: [
        { name: null, value: 1000 },
        { name: "Paid", value: 420 },
      ],
    };
    for (const width of [90, 120, 160, 220])
      expect(() =>
        renderToString(driver("funnelDriver"), options, { idPrefix: "t", width }),
      ).not.toThrow();
  });

  it("donut and waterfall read and tabulate the unnamed mark with a blank name", () => {
    const donut = renderToString(
      driver("donutDriver"),
      { label: "L", data: SLICES },
      { includeTable: true, idPrefix: "t" },
    ).html;
    // Rows are label, value, share.
    expect(cells(donut)).toEqual(["", "40", "40%", "Beta", "60", "60%"]);
    const waterfall = renderToString(
      driver("waterfallDriver"),
      {
        label: "L",
        steps: [
          { label: null, value: 10 },
          { label: "Churn", value: -4 },
        ],
      },
      { includeTable: true, idPrefix: "t" },
    ).html;
    expect(cells(waterfall).filter((_, i) => i % 4 === 0)).toEqual(["", "Churn"]);
  });
});

describe("@axylo/ssr: a table cell that is null", () => {
  // The mounted table writes each cell with textContent, where null is no text. The server prints the same
  // table, so hydration finds an empty cell and not the word "null".
  const TABLES: readonly Case[] = [
    {
      name: "lollipop category",
      driver: driver("lollipopDriver"),
      options: { label: "L", categories: ["A", null, "C"], values: [95, 88, 99] },
      drawn: ["A", "", "C"],
    },
    {
      name: "dumbbell category",
      driver: driver("dumbbellDriver"),
      options: { label: "L", categories: ["A", null, "C"], start: [40, 65, 50], end: [85, 92, 88] },
      drawn: ["A", "", "C"],
    },
    {
      name: "polar bar category",
      driver: driver("polarBarDriver"),
      options: { label: "L", categories: ["A", null, "C"], values: [14, 22, 18] },
      drawn: ["A", "", "C"],
    },
    {
      name: "funnel stage",
      driver: driver("funnelDriver"),
      options: {
        label: "L",
        stages: [
          { name: "A", value: 9 },
          { name: null, value: 6 },
          { name: "C", value: 3 },
        ],
      },
      drawn: ["A", "", "C"],
    },
  ];
  for (const c of TABLES)
    it(`${c.name}: the row keeps its values under an empty first cell`, () => {
      const { html } = renderToString(c.driver, c.options, { includeTable: true, idPrefix: "t" });
      const all = cells(html);
      expect(all).not.toContain("null");
      // Three rows of equal width: the first cell of each is the category.
      const width = all.length / 3;
      expect(Number.isInteger(width)).toBe(true);
      expect(all.filter((_, i) => i % width === 0)).toEqual(c.drawn);
    });
});
