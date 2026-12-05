// Spec F6: text people read or hear shows the full integer part and at most six digits of the fraction, so
// `0.1 + 0.2` reads `0.3`. These charts used to print the double's seventeen digits (0.30000000000000004) in
// the screen-reader summary, the data table, and on the gauge, bullet and funnel themselves. CSV is the one
// place that keeps every digit: `toCsv` asks the driver's table for raw numbers.
import { describe, expect, it } from "vitest";
import type { ChartDriver } from "axylo/shell";
import {
  bulletDriver,
  chordDriver,
  donutDriver,
  funnelDriver,
  gaugeDriver,
  pieDriver,
  polarBarDriver,
  radarDriver,
  sankeyDriver,
  sunburstDriver,
  treeDriver,
  treemapDriver,
} from "axylo";
import { renderToString } from "../src/index.js";

// Sums and products every dashboard computes; neither is the decimal it looks like.
const A = 0.1 + 0.2; // 0.30000000000000004
const B = 1.1 * 3; // 3.3000000000000003
const TREE = {
  id: "r",
  label: "Root",
  children: [
    { id: "a", label: "Alpha", value: A },
    { id: "b", label: "Beta", value: B },
  ],
};
const SLICES = [
  { label: "Alpha", value: A },
  { label: "Beta", value: B },
];

interface Case {
  readonly name: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  readonly driver: ChartDriver<any, any, any, never>;
  readonly options: unknown;
}
const CASES: readonly Case[] = [
  { name: "donut", driver: donutDriver, options: { label: "Share", data: SLICES } },
  { name: "pie", driver: pieDriver, options: { label: "Share", data: SLICES } },
  {
    name: "polarBar",
    driver: polarBarDriver,
    options: { label: "Rose", categories: ["Alpha", "Beta"], values: [A, B] },
  },
  {
    name: "radar",
    driver: radarDriver,
    options: {
      label: "Profile",
      axes: ["P", "Q", "R"],
      series: [{ name: "S", values: [A, B, A] }],
    },
  },
  {
    name: "gauge",
    driver: gaugeDriver,
    options: { label: "Load", value: A, min: 0, max: B, target: 0.7 + 0.1 },
  },
  {
    name: "bullet",
    driver: bulletDriver,
    options: { label: "Revenue", value: A, target: B, ranges: [A, B] },
  },
  {
    name: "funnel",
    driver: funnelDriver,
    options: {
      label: "Funnel",
      stages: [
        { name: "Visit", value: B },
        { name: "Signup", value: A },
      ],
    },
  },
  {
    name: "sankey",
    driver: sankeyDriver,
    options: {
      label: "Flow",
      links: [
        { source: "In", target: "Alpha", value: A },
        { source: "In", target: "Beta", value: B },
      ],
    },
  },
  {
    name: "chord",
    driver: chordDriver,
    options: {
      label: "Trade",
      labels: ["Alpha", "Beta"],
      matrix: [
        [0, A],
        [B, 0],
      ],
    },
  },
  { name: "treemap", driver: treemapDriver, options: { label: "Org", data: TREE } },
  { name: "sunburst", driver: sunburstDriver, options: { label: "Org", data: TREE } },
  { name: "tree", driver: treeDriver, options: { label: "Org", data: TREE, layout: "icicle" } },
];

// Ten or more fraction digits never come from six kept digits of values this size.
const NOISE = /\d\.\d{10,}/;

describe("computed values read as the decimals they are (spec F6)", () => {
  it("the fixtures are the noisy doubles, not the decimals", () => {
    expect(String(A)).toBe("0.30000000000000004");
    expect(String(B)).toBe("3.3000000000000003");
  });

  for (const item of CASES) {
    it(`${item.name}: summary, marks and table carry no floating-point noise`, () => {
      const res = renderToString(item.driver, item.options, {
        width: 640,
        height: 360,
        idPrefix: "t",
        includeTable: true,
      });
      // Words only: text nodes and accessible names. Coordinates keep their own precision.
      const words = [...res.html.matchAll(/>([^<]+)<|aria-label="([^"]*)"/g)]
        .map((m) => m[1] ?? m[2])
        .join("\n");
      const table = /<table[\s\S]*<\/table>/.exec(res.html)?.[0] ?? "";
      expect(res.summary).not.toMatch(NOISE);
      expect(words).not.toMatch(NOISE);
      expect(table).not.toMatch(NOISE);
      // The table lists both values as F6 spells them.
      expect(table).toMatch(/(?<![\d.])0\.3(?![\d])/);
      expect(table).toMatch(/(?<![\d.])3\.3(?![\d])/);
    });

    it(`${item.name}: the CSV formatter still receives every digit`, () => {
      const prepared = item.driver.prepare(item.options, { report: () => {} });
      if (!prepared.ok) throw new Error(`${item.name} rejected its fixture`);
      const table = (
        item.driver as unknown as {
          table(
            state: unknown,
            page: number,
            size: number,
            raw: (v: number) => string,
          ): {
            rows: readonly (readonly string[])[];
          };
        }
      ).table(prepared.state, 0, 100, String);
      const cells = table.rows.flat();
      expect(cells).toContain("0.30000000000000004");
      expect(cells).toContain("3.3000000000000003");
    });
  }

  it("says the rounded value where it is read aloud and where it is drawn", () => {
    const donut = renderToString(donutDriver, { label: "Share", data: SLICES });
    expect(donut.summary).toContain("Alpha: 0.3 (");
    expect(donut.summary).toContain("Beta: 3.3 (");
    const gauge = renderToString(gaugeDriver, { label: "Load", value: A, min: 0, max: 1 });
    expect(gauge.summary).toContain("Value: 0.3 (30% of range)");
    expect(gauge.svg).toMatch(/<text[^>]*>0\.3<\/text>/);
    const funnel = renderToString(funnelDriver, {
      label: "Funnel",
      stages: [
        { name: "Visit", value: B },
        { name: "Signup", value: A },
      ],
    });
    expect(funnel.summary).toContain("Visit: 3.3 (100% of top)");
    const sankey = renderToString(sankeyDriver, {
      label: "Flow",
      links: [
        { source: "In", target: "Alpha", value: A },
        { source: "In", target: "Beta", value: B },
      ],
    });
    // 0.30000000000000004 + 3.3000000000000003 is 3.6000000000000005 as a double.
    expect(sankey.summary).toContain("total flow 3.6.");
  });
});
