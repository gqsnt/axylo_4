import { build } from "esbuild";
import fc from "fast-check";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { boxplot, boxplotDriver, type BoxplotOptions } from "../src/charts/boxplot.js";
import { horizon, horizonDriver, type HorizonOptions } from "../src/charts/horizon.js";
import { ridgeline, ridgelineDriver, type RidgelineOptions } from "../src/charts/ridgeline.js";
import { violin, violinDriver, type ViolinOptions } from "../src/charts/violin.js";
import { tooltip } from "../src/features/external-css.js";
import * as root from "../src/index.js";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom.js";

const size = { width: 640, height: 320 };

class ChartElement extends FakeElement {
  override get id() {
    return super.id;
  }
  override set id(value: string) {
    this.setAttribute("id", value);
  }
  get localName() {
    return this.namespaceURI ? this.tagName : this.tagName.toLowerCase();
  }
  get className() {
    return this.getAttribute("class") ?? "";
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
  override getBoundingClientRect() {
    const [, , width = 0, height = 0] = this.getAttribute("viewBox")?.split(" ").map(Number) ?? [];
    return { left: 0, top: 0, width, height };
  }
  override insertBefore(child: FakeElement, before: FakeElement | null) {
    if (child.namespaceURI) (this.ownerDocument as ChartDocument).svgMutations++;
    return super.insertBefore(child, before);
  }
  override remove() {
    if (this.parentNode && this.namespaceURI) (this.ownerDocument as ChartDocument).svgMutations++;
    super.remove();
  }
}

class ChartDocument extends FakeDocument {
  svgMutations = 0;
  private readonly callbacks: FrameRequestCallback[] = [];
  constructor() {
    super();
    Object.defineProperty(this, "defaultView", {
      value: {
        getComputedStyle: () => ({ getPropertyValue: () => "2" }),
        requestAnimationFrame: (cb: FrameRequestCallback) => this.callbacks.push(cb),
        cancelAnimationFrame() {},
      },
    });
  }
  override createElement(name: string) {
    return new ChartElement(this, name);
  }
  override createElementNS(ns: string, name: string) {
    return new ChartElement(this, name, ns);
  }
  frame() {
    for (const cb of this.callbacks.splice(0)) cb(0);
  }
}

function setup() {
  const doc = new ChartDocument(),
    host = doc.createElement("div");
  doc.body.append(host);
  return { doc, host, target: host as unknown as HTMLElement };
}

const elements = (node: FakeElement, cls: string) =>
  node.all((child) => child.getAttribute("class")?.split(" ").includes(cls) ?? false);
const svgOf = (host: FakeElement) => elements(host, "axylo-svg")[0]!;
const rowsOf = (host: FakeElement) =>
  host.all((el) => el.tagName === "tr").map((row) => row.children.map((cell) => cell.textContent));
const pathOf = (host: FakeElement, cls: string) => elements(host, cls)[0]?.getAttribute("d");
const move = (host: FakeElement, x: number, y: number) =>
  svgOf(host).dispatch("pointermove", { clientX: x, clientY: y, pointerType: "mouse" });

const boxes: BoxplotOptions = {
  label: "Measurements",
  series: [
    { name: "North", values: new Float64Array([0, 1, 2, 3, 4, 5, 6, 40]) },
    { name: "South", values: [2, 2, 2] },
  ],
};
const violins: ViolinOptions = {
  series: [
    { name: "North", values: [-2, 0, 2] },
    { name: "South", values: [4] },
  ],
  bandwidth: 1,
  points: 5,
};
const ridges: RidgelineOptions = {
  x: [0, 1, 2, 3],
  series: [
    { name: "North", values: [1, 3, 2, 1] },
    { name: "South", values: [1, 2, 1, 3] },
  ],
  overlap: 0.5,
};
const horizons: HorizonOptions = {
  x: [0, 1, 2],
  series: [
    { name: "North", values: [-6, 0, 6] },
    { name: "South", values: [1, NaN, -1] },
  ],
  positiveColor: "#3785c6",
  negativeColor: "#d04b54",
};

const fixtures = [
  {
    name: "boxplot",
    mark: "axylo-boxplot-whiskers",
    pointer: [193, 268],
    reading: 0,
    text: /North: median 3.5/,
    row: ["North", "8", "0", "0", "1.75", "3.5", "5.25", "6", "40"],
    mount: (target: HTMLElement) => boxplot(target, boxes, { size, features: [tooltip()] }),
  },
  {
    name: "violin",
    mark: "axylo-violin-density",
    pointer: [193, 180],
    reading: 0,
    text: /North: median 0/,
    row: ["North", "3", "0", "-2", "-1", "0", "1", "2", "1"],
    mount: (target: HTMLElement) => violin(target, violins, { size, features: [tooltip()] }),
  },
  {
    name: "ridgeline",
    mark: "axylo-ridgeline-stroke",
    pointer: [241, 15],
    reading: 1,
    text: /North, 1: 3/,
    row: ["North", "0", "1"],
    mount: (target: HTMLElement) => ridgeline(target, ridges, { size, features: [tooltip()] }),
  },
  {
    name: "horizon",
    mark: "axylo-horizon-band",
    pointer: [48, 35],
    reading: 0,
    text: /0: North: -6/,
    row: ["0", "-6", "1"],
    mount: (target: HTMLElement) => horizon(target, horizons, { size, features: [tooltip()] }),
  },
] as const;

describe.each(fixtures)("$name mount", ({ mount, mark, pointer, reading, text, row }) => {
  it("reuses its existing SVG nodes on resize", async () => {
    const { doc, host, target } = setup(),
      chart = mount(target);
    try {
      doc.frame();
      await chart.ready;
      const svg = svgOf(host),
        initial = svg.all(() => true);
      const oldPath = pathOf(svg, mark),
        mutations = doc.svgMutations;
      expect(oldPath).toBeTruthy();
      chart.resize(648, 324);
      doc.frame();
      expect(svg.getAttribute("viewBox")).toBe("0 0 648 324");
      expect(pathOf(svg, mark)).not.toBe(oldPath);
      expect(doc.svgMutations).toBe(mutations);
      const next = svg.all(() => true);
      expect(next).toHaveLength(initial.length);
      next.forEach((node, i) => expect(node).toBe(initial[i]));
      expect(svg.all((el) => el.hasAttribute("style") || el.tagName === "style")).toHaveLength(0);
    } finally {
      chart.destroy();
    }
  });

  it("uses the same datum for hover and focus and opens a semantic table on demand", async () => {
    const { doc, host, target } = setup(),
      chart = mount(target);
    const hover = vi.fn();
    try {
      doc.frame();
      await chart.ready;
      chart.focus(reading);
      expect(chart.readout()?.text).toMatch(text);
      expect(
        svgOf(host).find((el) => el.hasAttribute("data-axylo-transient") && !!el.getAttribute("d")),
      ).not.toBeNull();
      chart.on("hover", hover);
      move(host, pointer[0], pointer[1]);
      expect(hover).toHaveBeenLastCalledWith(
        expect.objectContaining({ index: reading, text: expect.stringMatching(text) }),
      );
      expect(elements(host, "axylo-tooltip")[0]?.textContent).toMatch(text);
      expect(rowsOf(host)).toEqual([]);
      chart.openTable();
      expect(rowsOf(host)[1]).toEqual(row);
      expect(host.find((el) => el.tagName === "table")).not.toBeNull();
      expect(host.all((el) => el.tagName === "th").map((el) => el.getAttribute("scope"))).toContain(
        "row",
      );
      chart.closeTable();
      expect(rowsOf(host)).toEqual([]);
    } finally {
      chart.destroy();
    }
  });
});

it("renders R-7 quartiles, Tukey whiskers and the actual outlier", async () => {
  const { doc, target, host } = setup(),
    chart = boxplot(target, boxes, { size });
  try {
    doc.frame();
    await chart.ready;
    chart.focus(0);
    expect(chart.readout()?.point).toMatchObject({
      count: 8,
      min: 0,
      q1: 1.75,
      median: 3.5,
      q3: 5.25,
      max: 40,
      whiskerLow: 0,
      whiskerHigh: 6,
      outliers: Float64Array.of(40),
    });
    expect(elements(host, "axylo-boxplot-iqr")).toHaveLength(2);
    // The full [0, 40] domain spans 280 CSS px. The IQR spans 3.5 units.
    expect(Number(elements(host, "axylo-boxplot-iqr")[0]!.getAttribute("height"))).toBeCloseTo(
      24.5,
    );
    expect(pathOf(host, "axylo-boxplot-outliers")?.match(/a2\.5,2\.5/g)).toHaveLength(2);
  } finally {
    chart.destroy();
  }
});

it("uses the same density grid on both sides of each violin and can hide the inner marks", async () => {
  const { doc, target, host } = setup(),
    chart = violin(target, violins, { size });
  try {
    doc.frame();
    await chart.ready;
    const d = pathOf(host, "axylo-violin-density")!;
    const coordinates = [...d.matchAll(/[ML](-?[\d.]+),(-?[\d.]+)/g)].map(([, x, y]) => [+x!, +y!]);
    expect(coordinates).toHaveLength(10);
    for (let i = 0; i < 5; i++) {
      const [left, right] = [coordinates[i]!, coordinates[9 - i]!];
      expect(left[1]).toBe(right[1]);
      expect(left[0]! + right[0]!).toBeCloseTo(386, 1);
    }
    expect(elements(host, "axylo-violin-iqr")).toHaveLength(2);
    expect(elements(host, "axylo-violin-median")).toHaveLength(2);
    chart.update({ ...violins, inner: false });
    doc.frame();
    expect(elements(host, "axylo-violin-iqr")).toHaveLength(0);
    expect(elements(host, "axylo-violin-median")).toHaveLength(0);
    expect(pathOf(host, "axylo-violin-density")).toBe(d);
  } finally {
    chart.destroy();
  }
});

it("lays out ridges with a shared x axis and the requested vertical overlap", async () => {
  const { doc, host, target } = setup(),
    chart = ridgeline(target, ridges, { size });
  try {
    doc.frame();
    await chart.ready;
    const areas = elements(host, "axylo-ridgeline-area");
    const baseline = (el: FakeElement) => Number(el.getAttribute("d")?.match(/V([\d.]+)H/)?.[1]);
    expect(areas).toHaveLength(2);
    // Two half-overlapping lanes occupy 1.5 lane heights within a 280 px plot.
    expect(baseline(areas[1]!) - baseline(areas[0]!)).toBeCloseTo(280 / 3, 1);
    expect(pathOf(host, "axylo-ridgeline-stroke")?.match(/C/g)).toHaveLength(3);
    const labels = svgOf(host)
      .all((el) => el.tagName === "text")
      .map((el) => el.textContent);
    expect(labels).toEqual(expect.arrayContaining(["North", "South", "0", "3"]));
    chart.focus(1);
    svgOf(host).dispatch("keydown", { key: "ArrowDown" });
    expect(chart.readout()?.point).toMatchObject({ seriesName: "South", x: 1, y: 2 });
    chart.update({ ...ridges, overlap: 0 });
    doc.frame();
    const next = elements(host, "axylo-ridgeline-area");
    expect(baseline(next[1]!) - baseline(next[0]!)).toBeCloseTo(140);
  } finally {
    chart.destroy();
  }
});

it("estimates ridgelines directly from samples when x is omitted", async () => {
  const { doc, target, host } = setup();
  const chart = ridgeline(
    target,
    {
      series: [
        { name: "Single", values: [0] },
        { name: "Missing", values: [NaN] },
      ],
    },
    { size },
  );
  try {
    doc.frame();
    await chart.ready;
    expect(elements(host, "axylo-ridgeline-area")).toHaveLength(1);
    chart.openTable();
    expect(rowsOf(host)[0]).toEqual(["Series", "X", "Relative density"]);
    // At zero, the bandwidth fallback is 0.9 and the support starts three bandwidths below zero.
    expect(rowsOf(host)[1]?.slice(0, 2)).toEqual(["Single", "-2.7"]);
    chart.openTable(1);
    expect(rowsOf(host).at(-1)).toEqual(["Missing", "No data", "No data"]);
  } finally {
    chart.destroy();
  }
});

it("folds sign-specific horizon bands through the interpolated zero and both magnitude edges", async () => {
  const { doc, host, target } = setup();
  const options = { ...horizons, x: [0, 1], series: [{ name: "North", values: [-6, 6] }] };
  const chart = horizon(target, options, { size });
  try {
    doc.frame();
    await chart.ready;
    const bands = elements(host, "axylo-horizon-band");
    expect(bands).toHaveLength(6);
    const byBand = (band: number, sign: string) =>
      bands.find(
        (el) =>
          el.getAttribute("data-band") === String(band) &&
          el.getAttribute("data-polarity") === sign,
      )!;
    const positive = byBand(1, "positive"),
      negative = byBand(1, "negative");
    expect(positive.getAttribute("fill")).toBe("#3785c6");
    expect(negative.getAttribute("fill")).toBe("#d04b54");
    // Interpolate -6 to 6 over 580 px starting at 48. Zero sits at 338 and +2 one sixth further.
    const upperEdge = positive.getAttribute("d")?.match(/^M338,292L([\d.]+),12/)?.[1];
    expect(Number(upperEdge)).toBeCloseTo(338 + 580 / 6, 1);
    expect(negative.getAttribute("d")).toContain("L338,292");
    expect(Number(byBand(3, "positive").getAttribute("fill-opacity"))).toBeGreaterThan(
      Number(positive.getAttribute("fill-opacity")),
    );
    expect(elements(host, "axylo-horizon-baseline")).toHaveLength(1);
    chart.update({ ...options, bands: 1 });
    doc.frame();
    expect(elements(host, "axylo-horizon-band")).toHaveLength(2);
  } finally {
    chart.destroy();
  }
});

it("skips non-finite observations, shows singletons and empty data, and keeps strict updates atomic", async () => {
  const options = {
    series: [
      { name: "Singleton", values: [2] },
      { name: "Missing", values: [NaN] },
      { name: "Empty", values: [] },
    ],
  };
  const mount = [
    {
      create: (target: HTMLElement) => boxplot(target, options, { size }),
      mark: "axylo-boxplot-median",
    },
    {
      create: (target: HTMLElement) => violin(target, options, { size }),
      mark: "axylo-violin-density",
    },
    {
      create: (target: HTMLElement) =>
        ridgeline(target, { ...options, x: [0], series: options.series.slice(0, 2) }, { size }),
      mark: "axylo-ridgeline-point",
    },
    {
      create: (target: HTMLElement) =>
        horizon(target, { ...options, x: [0], series: options.series.slice(0, 2) }, { size }),
      mark: "axylo-horizon-band",
    },
  ];
  for (const { create, mark } of mount) {
    const { doc, host, target } = setup(),
      chart = create(target);
    try {
      doc.frame();
      await chart.ready;
      expect(chart.diagnostics()).toEqual(
        expect.arrayContaining([expect.objectContaining({ code: "AX103", index: 0 })]),
      );
      expect(elements(host, mark)).toHaveLength(mark === "axylo-horizon-band" ? 3 : 1);
      expect(
        svgOf(host).all((el) =>
          [...el.attributes.values()].some((value) => /NaN|Infinity/.test(value)),
        ),
      ).toEqual([]);
      chart.openTable();
      expect(rowsOf(host).flat()).toContain("No data");
      chart.update({ series: [], x: [] });
      doc.frame();
      expect(elements(host, mark)).toHaveLength(0);
    } finally {
      chart.destroy();
    }
  }
  const { doc, host, target } = setup(),
    chart = boxplot(target, { ...boxes, strict: true }, { size });
  try {
    doc.frame();
    await chart.ready;
    const before = pathOf(host, "axylo-boxplot-whiskers");
    chart.update({ ...options, strict: true });
    doc.frame();
    chart.focus(0);
    expect(chart.readout()?.point.seriesName).toBe("North");
    expect(pathOf(host, "axylo-boxplot-whiskers")).toBe(before);
  } finally {
    chart.destroy();
  }
});

it("keeps an internal gap in the SVG and in the table for an unplottable series observation", async () => {
  const { doc, target, host } = setup();
  const options = { x: [0, 1, 2, 3, 4], series: [{ name: "Run", values: [1, 2, NaN, 2, 1] }] };
  const chart = ridgeline(target, options, { size, features: [tooltip()] });
  try {
    doc.frame();
    await chart.ready;
    expect(pathOf(host, "axylo-ridgeline-stroke")?.match(/M/g)).toHaveLength(2);
    move(host, 338, 140);
    expect(elements(host, "axylo-tooltip")).toHaveLength(0);
    chart.openTable();
    expect(rowsOf(host)[3]).toEqual(["Run", "2", "No data"]);
  } finally {
    chart.destroy();
  }
});

it("keeps quartiles ordered and whiskers inside the observed range for arbitrary finite samples", async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.array(fc.integer({ min: -100, max: 100 }), { minLength: 1, maxLength: 30 }),
      async (values) => {
        const { doc, target } = setup();
        const chart = boxplot(target, { series: [{ values }] }, { size });
        try {
          doc.frame();
          await chart.ready;
          chart.focus(0);
          const { min, whiskerLow, q1, median, q3, whiskerHigh, max, outliers } =
            chart.readout()!.point;
          const ordered = [min, whiskerLow, q1, median, q3, whiskerHigh, max];
          expect(ordered).toEqual([...ordered].sort((a, b) => a - b));
          expect([min, max]).toEqual([Math.min(...values), Math.max(...values)]);
          const margin = 1.5 * (q3 - q1);
          expect(Array.from(outliers)).toEqual(
            values.filter((v) => v < q1 - margin || v > q3 + margin).sort((a, b) => a - b),
          );
        } finally {
          chart.destroy();
        }
      },
    ),
    { numRuns: 35 },
  );
});

it.each(["boxplot", "violin", "ridgeline", "horizon"] as const)(
  "%s is exported at the root and a bare source import emits 0 B",
  async (name) => {
    const resolveDir = fileURLToPath(new URL("../src", import.meta.url));
    expect(root[name]).toBe({ boxplot, violin, ridgeline, horizon }[name]);
    const outputs = await Promise.all(
      [true, false].map((dev) =>
        build({
          stdin: { contents: `import './charts/${name}.ts';`, resolveDir },
          bundle: true,
          minify: true,
          write: false,
          format: "esm",
          target: "es2022",
          ignoreAnnotations: true,
          define: { __DEV__: String(dev) },
          logLevel: "silent",
        }),
      ),
    );
    for (const output of outputs) expect(output.outputFiles[0]!.contents.byteLength).toBe(0);
  },
);

it("reports invalid options and unalignable x coordinates through the chart diagnostic sink", () => {
  const sink = { report: vi.fn() };
  expect(boxplotDriver.prepare({ ...boxes, whiskerFactor: -1 }, sink).ok).toBe(false);
  expect(violinDriver.prepare({ ...violins, bandwidth: Infinity }, sink).ok).toBe(false);
  expect(ridgelineDriver.prepare({ ...ridges, overlap: 1 }, sink).ok).toBe(false);
  expect(horizonDriver.prepare({ ...horizons, bands: 2.5 }, sink).ok).toBe(false);
  expect(horizonDriver.prepare({ ...horizons, x: [0, 0, 2] }, sink).ok).toBe(false);
  expect(horizonDriver.prepare({ ...horizons, x: [0, 1] }, sink).ok).toBe(false);
  expect(sink.report.mock.calls.map(([d]) => [d.code, d.field])).toEqual([
    ["AX150", "whiskerFactor"],
    ["AX150", "bandwidth"],
    ["AX150", "overlap"],
    ["AX150", "bands"],
    ["AX108", "x"],
    ["AX100", "series[0].values"],
  ]);
});

it("retains a hollow position between horizon runs, and sorts x without mutating borrowed columns", async () => {
  const { doc, host, target } = setup();
  const x = Float64Array.of(4, 1, 0, 3, 2);
  const values = Float64Array.of(3, 2, 1, 2, NaN);
  const chart = horizon(
    target,
    { x, series: [{ name: "Run", values }], bands: 1 },
    { size, features: [tooltip()] },
  );
  try {
    doc.frame();
    await chart.ready;
    expect(pathOf(host, "axylo-horizon-band")?.match(/M/g)).toHaveLength(2);
    move(host, 338, 100);
    expect(elements(host, "axylo-tooltip")).toHaveLength(0);
    doc.frame();
    move(host, 483, 100);
    expect(elements(host, "axylo-tooltip")[0]?.textContent).toBe("3: Run: 2");
    chart.openTable();
    expect(rowsOf(host).slice(1)).toEqual([
      ["0", "1"],
      ["1", "2"],
      ["2", "No data"],
      ["3", "2"],
      ["4", "3"],
    ]);
    expect(x).toEqual(Float64Array.of(4, 1, 0, 3, 2));
    expect(values).toEqual(Float64Array.of(3, 2, 1, 2, NaN));
  } finally {
    chart.destroy();
  }
});

it("keeps all four new chart modules out of the lean line bundle", async () => {
  const result = await build({
    stdin: {
      contents: "export { line } from './charts/line.ts';",
      resolveDir: fileURLToPath(new URL("../src", import.meta.url)),
    },
    bundle: true,
    minify: true,
    write: false,
    format: "esm",
    target: "es2022",
    define: { __DEV__: "false" },
    metafile: true,
    logLevel: "silent",
  });
  expect(
    Object.keys(result.metafile!.inputs).filter((path) =>
      /charts[/\\](?:boxplot|violin|ridgeline|horizon)\.ts$/.test(path),
    ),
  ).toEqual([]);
});
