// Round 20 DX/SRE: a label is the page's data and often arrives as a JSON number (a year, an id). The
// DOM prints a number given as text, so a chart must draw 2021 as "2021": not throw a bare TypeError from
// a string method, and not measure the label as NaN characters wide.
import { describe, expect, it } from "vitest";
import type { ChartDriver } from "axylo/shell";
import * as axylo from "axylo";
import { renderToString } from "../src/index.js";

type AnyDriver = ChartDriver<unknown, unknown, unknown, never>;
const driver = (name: keyof typeof axylo): AnyDriver => axylo[name] as unknown as AnyDriver;

interface Case {
  readonly name: string;
  readonly driver: AnyDriver;
  readonly options: unknown;
  /** Labels given as numbers that the chart has room to draw in full at 640x360. */
  readonly drawn: readonly number[];
}

const YEARS = [2021, 2022, 2023, 2024, 2025];
const CASES: readonly Case[] = [
  {
    name: "bar categories",
    driver: driver("barDriver"),
    options: { label: "Bar", categories: YEARS.slice(0, 3), series: [{ name: "S", values: [1, 2, 3] }] },
    drawn: YEARS.slice(0, 3),
  },
  {
    name: "lollipop categories",
    driver: driver("lollipopDriver"),
    options: { label: "Lollipop", categories: YEARS.slice(0, 3), values: [95, 88, 99] },
    drawn: YEARS.slice(0, 3),
  },
  {
    name: "dumbbell categories",
    driver: driver("dumbbellDriver"),
    options: { label: "Dumbbell", categories: YEARS.slice(0, 3), start: [40, 65, 50], end: [85, 92, 88] },
    drawn: YEARS.slice(0, 3),
  },
  {
    name: "slope columns",
    driver: driver("slopeDriver"),
    options: { label: "Slope", columns: [2025, 2026], series: [{ name: "North", values: [30, 52] }] },
    drawn: [2025, 2026],
  },
  {
    name: "polarBar categories",
    driver: driver("polarBarDriver"),
    options: { label: "Rose", categories: YEARS.slice(0, 4), values: [14, 22, 18, 27] },
    drawn: YEARS.slice(0, 4),
  },
  {
    name: "radar axes",
    driver: driver("radarDriver"),
    options: { label: "Radar", axes: YEARS, series: [{ name: "A", values: [80, 65, 90, 75, 85] }] },
    drawn: YEARS,
  },
  {
    name: "donut slice labels",
    driver: driver("donutDriver"),
    options: { label: "Donut", labels: "inside", data: [{ label: 2021, value: 40 }, { label: 2022, value: 60 }] },
    drawn: [2021, 2022],
  },
  {
    name: "pie slice labels",
    driver: driver("pieDriver"),
    options: { label: "Pie", labels: "inside", data: [{ label: 2021, value: 40 }, { label: 2022, value: 60 }] },
    drawn: [2021, 2022],
  },
  {
    name: "heatmap row labels",
    driver: driver("heatmapDriver"),
    options: { label: "Heatmap", rows: 2, cols: 3, xLabels: ["A", "B", "C"], yLabels: [2021, 2022], values: [1, 4, 2, 5, 3, 6] },
    drawn: [2021, 2022],
  },
  {
    name: "parallel dimension labels",
    driver: driver("parallelDriver"),
    options: {
      label: "Parallel",
      names: ["M1", "M2", "M3"],
      dimensions: [
        { label: 2021, values: [12, 24, 18] },
        { label: 2022, values: [0.91, 0.96, 0.94] },
      ],
    },
    drawn: [2021, 2022],
  },
];

describe("@axylo/ssr: labels given as numbers", () => {
  for (const c of CASES)
    it(`${c.name}: a number is drawn as its decimal text`, () => {
      const { html } = renderToString(c.driver, c.options, { idPrefix: "t" });
      for (const label of c.drawn) expect(html).toContain(`>${label}</text>`);
      // A label measured as NaN characters wide puts NaN (or an ellipsis in place of the name) in the frame.
      expect(html).not.toMatch(/NaN|undefined/);
    });

  it("radar keeps an object axis's own name and range beside bare numeric axes", () => {
    const options = {
      label: "Radar",
      axes: [2021, { name: "Load", min: 0, max: 200 }, "Disk"],
      series: [{ name: "A", values: [50, 100, 25] }],
    };
    const { html } = renderToString(driver("radarDriver"), options, { idPrefix: "t" });
    for (const label of ["2021", "Load", "Disk"]) expect(html).toContain(`>${label}</text>`);
    expect(html).not.toMatch(/NaN|undefined|object/);
  });

  it("the data table writes a numeric series name and category as text", () => {
    const line = renderToString(
      driver("lineDriver"),
      { label: "Line", data: { x: [1, 2, 3], series: [{ name: 2024, values: [10, 22, 18] }] } },
      { includeTable: true, idPrefix: "t" },
    ).html;
    expect(line).toContain('<th scope="col">2024</th>');
    const funnel = renderToString(
      driver("funnelDriver"),
      { label: "Funnel", stages: [{ name: 2021, value: 1000 }, { name: 2022, value: 420 }] },
      { includeTable: true, idPrefix: "t" },
    ).html;
    expect(funnel).toContain("<td>2021</td>");
    expect(funnel).toContain("<td>2022</td>");
  });
});
