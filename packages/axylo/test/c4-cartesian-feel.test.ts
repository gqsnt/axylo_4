import fc from "fast-check";
import { expect, it } from "vitest";
import { areaDriver } from "../src/charts/area.js";
import { barDriver } from "../src/charts/bar.js";
import { bubbleDriver } from "../src/charts/bubble.js";
import { candlestickDriver } from "../src/charts/candlestick.js";
import { cartesian, cartesianDriver } from "../src/charts/cartesian.js";
import { dumbbellDriver } from "../src/charts/dumbbell.js";
import { heatmapDriver } from "../src/charts/heatmap.js";
import { line, lineDriver } from "../src/charts/line.js";
import { lollipopDriver } from "../src/charts/lollipop.js";
import { scatterDriver } from "../src/charts/scatter.js";
import { slopeDriver } from "../src/charts/slope.js";
import { waterfallDriver } from "../src/charts/waterfall.js";
import { tooltip } from "../src/features/tooltip.js";
import type { ChartDriver, Diagnostic, RenderEnv } from "../src/shell/contracts.js";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom.js";

const env: RenderEnv = {
  width: 640,
  height: 360,
  locale: "en-US",
  theme: { values: {}, forcedColors: false },
};

class Element extends FakeElement {
  constructor(doc: FakeDocument, tag: string, ns?: string) {
    super(doc, tag, ns);
    // CSSOM property writes also make it into serialized markup.
    for (const property of [
      "willChange",
      "position",
      "display",
      "outlineOffset",
      "right",
      "bottom",
    ]) {
      Object.defineProperty(this.style, property, {
        set: (value: string) => this.setAttribute("style", `${property}: ${value}`),
      });
    }
  }
  get localName() {
    return this.tagName;
  }
  set className(value: string) {
    this.setAttribute("class", value);
  }
  get parentElement() {
    return this.parentNode;
  }
  get lastElementChild() {
    return this.children.at(-1) ?? null;
  }
  override get id() {
    return super.id;
  }
  override set id(value: string) {
    this.setAttribute("id", value);
  }
  override get clientWidth() {
    return env.width;
  }
  override get clientHeight() {
    return env.height;
  }
}
class Document extends FakeDocument {
  override createElement(tag: string) {
    return new Element(this, tag);
  }
  override createElementNS(ns: string, tag: string) {
    return new Element(this, tag, ns);
  }
}

function draw<O, S, P, D>(
  driver: ChartDriver<O, S, P, D>,
  options: O,
  svg = new Document().createElement("svg"),
  renderEnv = env,
) {
  const diagnostics: Diagnostic[] = [];
  const prepared = driver.prepare(options, { report: (d) => diagnostics.push(d) });
  if (!prepared.ok) throw new Error("Chart rejected fixture");
  driver.measureAndRender(
    prepared.state,
    renderEnv,
    svg as unknown as SVGSVGElement,
    prepared.dirty,
  );
  return { svg, state: prepared.state, diagnostics };
}

const byClass = (root: FakeElement, name: string) =>
  root.all((node) => node.getAttribute("class")?.split(" ").includes(name) ?? false);
const markedSeries = (root: FakeElement) => [
  ...new Set(
    root
      .all((node) => node.hasAttribute("data-series"))
      .map((node) => node.getAttribute("data-series")),
  ),
];
const indices = (root: FakeElement) =>
  root
    .all((node) => node.hasAttribute("data-index"))
    .map((node) => node.getAttribute("data-index"));

it("paints a round dot for the only sample", () => {
  const { svg } = draw(lineDriver, {
    data: { x: [2], series: [{ values: [6] }] },
    xDomain: [0, 4],
    yDomain: [0, 8],
  });
  const mark = byClass(svg, "axylo-line")[0]!;
  // The 580 by 320 plot starts at (48,12). The data projects to (338,92).
  expect(mark.getAttribute("d")).toBe("M338,92L338,92");
  expect(mark.parentNode?.getAttribute("stroke-linecap")).toBe("round");
  expect(mark.getAttribute("data-series")).toBe("0");
});

it("gives every finite run a stroke without joining across gaps, including in dense plots", () => {
  fc.assert(
    fc.property(fc.array(fc.boolean(), { minLength: 1, maxLength: 600 }), (finite) => {
      const x = Float64Array.from(finite, (_, i) => i);
      const values = Float64Array.from(finite, (v) => (v ? 2 : NaN));
      const { svg } = draw(lineDriver, { data: { x, series: [{ values }] } }, undefined, {
        ...env,
        width: 140,
      });
      const path = byClass(svg, "axylo-line")[0]!.getAttribute("d")!;
      const runs = path.split("M").slice(1);
      const starts = finite.flatMap((v, i) => (v && !finite[i - 1] ? [i] : []));
      expect(runs).toHaveLength(starts.length);
      for (const [i, run] of runs.entries()) {
        expect(run).toContain("L");
        if (!finite[starts[i]! + 1]) {
          const points = run.split("L");
          expect(points).toEqual([points[0], points[0]]);
        }
      }
    }),
  );
});

it("uses the same custom labels on line ticks, the keyboard and the pointer", async () => {
  const doc = new Document();
  const host = doc.createElement("div");
  doc.body.append(host);
  const chart = line(
    host as unknown as HTMLElement,
    {
      data: { x: [0, 1, 2], series: [{ name: "Load", values: [0, 4, 10] }] },
      xAxis: { ticks: () => [0, 1, 2] },
      xFormat: (v) => `T${v}`,
      yFormat: (v) => `${v} kW`,
    },
    { size: env, features: [tooltip()] },
  );

  try {
    await chart.ready;
    const svg = host.find((node) => node.tagName === "svg")!;
    expect(byClass(svg, "axylo-x")[0]!.textContent).toContain("T1");
    expect(byClass(svg, "axylo-y")[0]!.textContent).toContain("4 kW");
    svg.dispatch("keydown", { key: "Home" });
    svg.dispatch("keydown", { key: "ArrowRight" });
    expect(chart.readout()?.text).toBe("Load, T1: 4 kW");
    const hover: unknown[] = [];
    chart.on("hover", (detail) => hover.push(detail));
    svg.dispatch("pointermove", { clientX: 338, clientY: 204 });
    expect(hover.at(-1)).toMatchObject({ index: 1, text: "Load, T1: 4 kW" });
  } finally {
    chart.destroy();
  }
});

it("honors the nested axis format, falls back on exceptions and keeps CSV numbers raw", () => {
  const { state, diagnostics, svg } = draw(lineDriver, {
    data: { x: [0, 1], series: [{ values: [5, NaN] }] },
    xAxis: { format: (v) => `T${v}` },
    yFormat: () => {
      throw new Error("fixture formatter");
    },
  });
  expect(byClass(svg, "axylo-y")[0]!.textContent).toContain("5");
  expect(lineDriver.readPoint(state, 0)?.text).toBe("Series 1, T0: 5");
  expect(lineDriver.readPoint(state, 1)?.text).toBe("Series 1, T1: No data");
  expect(lineDriver.table(state, 0, 2).rows).toEqual([
    ["T0", "5"],
    ["T1", "No data"],
  ]);
  expect(lineDriver.table(state, 0, 2, String).rows[0]).toEqual(["0", "5"]);
  expect(diagnostics.filter((d) => d.code === "AX160").map((d) => d.field)).toEqual(["yFormat"]);
});

it("renders dense scatter, bubble, heatmap and mixed Cartesian SVG without inline style", () => {
  const n = 10_000;
  const x = Float64Array.from({ length: n }, (_, i) => i % 100);
  const y = Float64Array.from({ length: n }, (_, i) => Math.floor(i / 100));
  const size = new Float64Array(n).fill(2);
  const scatter = draw(scatterDriver, { series: [{ x, y, color: "#123" }] }).svg;
  const bubble = draw(bubbleDriver, { series: [{ x, y, size, color: "#123" }], maxRadius: 2 }).svg;
  const heatmap = draw(heatmapDriver, { values: size, cols: 100 }).svg;
  const cartesian = draw(cartesianDriver, { layers: [{ kind: "scatter", x, y }] }).svg;
  for (const root of [scatter, bubble, heatmap, cartesian]) {
    expect(root.all((node) => node.hasAttribute("style") || node.style.props.size > 0)).toEqual([]);
  }
  for (const root of [scatter, bubble, heatmap]) {
    expect(root.all((node) => node.hasAttribute("data-axylo-dense"))).toHaveLength(1);
  }
  for (const root of [scatter, bubble]) {
    expect(markedSeries(root)).toEqual(["0"]);
    expect(indices(root)).toEqual([]);
  }

  draw(scatterDriver, { series: [{ x: [0], y: [0] }] }, scatter);
  draw(bubbleDriver, { series: [{ x: [0], y: [0], size: [1] }] }, bubble);
  draw(heatmapDriver, { values: [1], cols: 1 }, heatmap);
  for (const root of [scatter, bubble, heatmap]) {
    expect(root.all((node) => node.hasAttribute("data-axylo-dense"))).toEqual([]);
  }
});

it("mounts Cartesian plot and table control without inline styles", async () => {
  const doc = new Document();
  const host = doc.createElement("div");
  doc.body.append(host);
  const chart = cartesian(host as unknown as HTMLElement, {
    layers: [{ kind: "line", x: [0, 1], y: [2, 3] }],
  });
  try {
    await chart.ready;
    expect(
      byClass(host, "axylo-cartesian-table-button").map((button) => button.textContent),
    ).toEqual(["View as table"]);
    expect(host.all((node) => node.hasAttribute("style") || node.style.props.size > 0)).toEqual([]);
  } finally {
    chart.destroy();
  }
});

it("uses reading indices on sparse XY marks, even with shuffled x and gaps", () => {
  const x = [2, 0, 1];
  const y = [2, NaN, 1];
  const series = [
    { x, y },
    { x: [0], y: [0], radius: 7 },
  ];
  const scatter = draw(scatterDriver, { series });
  expect(markedSeries(scatter.svg)).toEqual(["0", "1"]);
  expect(indices(scatter.svg)).toEqual(["2", "1", "0"]);
  expect(scatterDriver.readPoint(scatter.state, 2)?.point).toMatchObject({
    seriesIndex: 0,
    pointIndex: 0,
  });
  expect(scatterDriver.focusCoords!(scatter.state, 0)).toMatchObject({ x: 48, y: 332 });

  const bubble = draw(bubbleDriver, {
    series: series.map((s) => ({ ...s, size: s.x.map(() => 1) })),
  });
  expect(indices(bubble.svg)).toEqual(["0", "1", "2"]);
  expect(
    byClass(bubble.svg, "axylo-point").map((point) => point.getAttribute("data-series")),
  ).toEqual(["1", "0", "0"]);
});

it("identifies continuous and categorical series without expanding batched marks", () => {
  const series = [{ values: [1, 2] }, { values: [2, 1] }];
  const x = [0, 1];
  const categories = ["A", "B"];
  const line = draw(lineDriver, { data: { x, series } }).svg;
  const area = draw(areaDriver, { data: { x, series } }).svg;
  const bar = draw(barDriver, { categories, series }).svg;
  const candles = draw(candlestickDriver, {
    x,
    open: [1, 2],
    high: [3, 3],
    low: [0, 0],
    close: [2, 1],
  }).svg;
  const waterfall = draw(waterfallDriver, { categories, values: [1, 2] }).svg;
  const lollipop = draw(lollipopDriver, { categories, series }).svg;
  const dumbbell = draw(dumbbellDriver, { categories, start: [1, 2], end: [2, 1] }).svg;
  const slope = draw(slopeDriver, { columns: categories, series }).svg;
  for (const root of [line, area, bar, lollipop, slope])
    expect(markedSeries(root)).toEqual(["0", "1"]);
  for (const root of [candles, waterfall, dumbbell]) expect(markedSeries(root)).toEqual(["0"]);
  for (const root of [line, area, bar, candles]) expect(indices(root)).toEqual([]);
  expect(indices(waterfall)).toEqual(["0", "1"]);
  expect(indices(lollipop)).toEqual(["0", "1", "2", "3"]);
  expect(indices(dumbbell)).toEqual(["0", "1", "0", "1"]);
  expect(indices(slope)).toEqual(["0", "1", "2", "3"]);
});
