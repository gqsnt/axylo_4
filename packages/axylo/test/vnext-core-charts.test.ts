import { resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { build } from "esbuild";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { area, areaDriver, type AreaHost } from "../src/charts/area";
import { bar, barDriver, type BarHost } from "../src/charts/bar";
import { histogram, histogramDriver, type HistogramHost } from "../src/charts/histogram";
import { scatter, scatterDriver, type ScatterHost } from "../src/charts/scatter";
import { donut, donutDriver, type DonutHost } from "../src/charts/donut";
import { pie, pieDriver, type PieHost } from "../src/charts/pie";
import { encodeBandPath } from "../src/charts/band-path";
import type {
  AnyFeature,
  ChartDriver,
  Diagnostic,
  DiagnosticSink,
  RenderEnv,
  ShellHost,
} from "../src/shell/contracts";
import { mount } from "../src/shell/index";
import { lookupOf } from "../src/shell/runtime";

const env: RenderEnv = {
  width: 400,
  height: 300,
  locale: "en-US",
  theme: { values: {}, forcedColors: false },
};
const collect = () => {
  const list: Diagnostic[] = [];
  return {
    list,
    report: (d: Diagnostic) => {
      list.push(d);
    },
  };
};
const prep = <O, S, P>(
  driver: ChartDriver<O, S, P>,
  options: NoInfer<O>,
  sink: DiagnosticSink = collect(),
): S => {
  const result = driver.prepare(options, sink);
  if (!result.ok) throw new Error(`${driver.kind} rejected fixture`);
  return result.state;
};
const fake = (n: FakeNode): SVGSVGElement => n as unknown as SVGSVGElement;
const svg = () => new FakeDocument().createElement("svg");
const marks = (el: FakeNode, cls: string) =>
  el.find("path").filter((p) => p.getAttribute("class")?.split(" ").includes(cls));
const standard = {
  data: {
    x: Float64Array.of(2, 0, 1, 3),
    series: [{ name: "A", values: Float64Array.of(-4, 2, NaN, 6) }],
  },
};

describe("vNext area", () => {
  it("sorts x without copying borrowed columns, reports gaps, and draws separate runs", () => {
    const sink = collect(),
      s = prep(areaDriver, standard, sink),
      el = svg();
    expect(s.x).toBe(standard.data.x);
    expect(s.ys[0]).toBe(standard.data.series[0]!.values);
    expect(sink.list[0]).toMatchObject({ code: "AX103", index: 2, count: 1 });
    areaDriver.measureAndRender(s, env, fake(el), 31);
    expect(marks(el, "axylo-area")[0]!.getAttribute("d")!.match(/M/g)).toHaveLength(2);
    expect(areaDriver.table(s, 0, 5).rows).toEqual([
      ["0", "2"],
      ["1", "No data"],
      ["2", "-4"],
      ["3", "6"],
    ]);
    expect(areaDriver.createLookup!(s).hit(48, 150)?.index).toBe(0);
  });

  it("stacks signed totals independently and reports incomplete slots", () => {
    const s = prep(areaDriver, {
      stacked: true,
      data: { x: [0, 1], series: [{ values: [3, NaN] }, { values: [-2, 8] }, { values: [5, 4] }] },
    });
    expect(s.bands.map((b) => [b.start![0], b.end[0]])).toEqual([
      [0, 3],
      [0, -2],
      [3, 8],
    ]);
    expect(areaDriver.readPoint(s, 2)?.point).toMatchObject({
      y: 5,
      positiveTotal: 8,
      negativeTotal: -2,
      incomplete: false,
    });
    expect(areaDriver.table(s, 0, 2).rows[1]!.at(-1)).toBe("Total 12 (incomplete)");
  });

  it("uses weighted wiggle offsets and preserves thickness", () => {
    const s = prep(areaDriver, {
      baseline: "wiggle",
      data: { x: [0, 1], series: [{ values: [2, 4] }, { values: [2, 2] }] },
    });
    expect(s.bands[0]!.start![1]).toBeCloseTo(-4 / 3);
    expect(s.bands[1]!.end[1]! - s.bands[1]!.start![1]!).toBeCloseTo(2);
    expect(s.yDomain[0]).toBeLessThanOrEqual(0);
  });

  it("keeps both extrema of both boundaries in the same pixel and splits an in-pixel gap", () => {
    const x = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 100];
    const low = [0, -4, 2, 0, 0, 0, -3, 0, 1, 0, 0];
    const high = [4, 4, 4, 9, 3, NaN, 5, 8, 2, 4, 4];
    const d = encodeBandPath(
      x,
      low,
      high,
      null,
      [0, 100],
      [-5, 10],
      { left: 0, top: 0, width: 2, height: 15 },
      1,
    );
    expect(d.match(/M/g)).toHaveLength(2);
    for (const coordinate of [
      "0.02,14",
      "0.04,8",
      "0.06,1",
      "0.08,7",
      "0.12,13",
      "0.14,2",
      "0.16,8",
    ])
      expect(d).toContain(coordinate);
  });
});

describe("vNext bar", () => {
  it("draws grouped categorical, horizontal and signed bars on a zero-inclusive value axis", () => {
    const sink = collect(),
      el = svg();
    const s = prep(
      barDriver,
      {
        categories: ["January", "February"],
        series: [{ values: [4, -3] }, { values: [-2, 6] }],
        orientation: "horizontal",
        yDomain: [2, 10],
      },
      sink,
    );
    expect(s.yDomain).toEqual([0, 10]);
    expect(sink.list[0]?.code).toBe("AX110");
    barDriver.measureAndRender(s, env, fake(el), 31);
    expect(marks(el, "axylo-bar")).toHaveLength(2);
    // February has eight characters. Its gutter is 8 × 7px plus 12px of breathing room.
    expect(marks(el, "axylo-zero")[0]!.getAttribute("d")).toBe("M68,12v260");
    expect(barDriver.readPoint(s, 3)?.point).toMatchObject({ category: "February", y: 6 });
    expect(barDriver.createLookup!(s).hit(80, 55)?.index).toBe(0);
  });

  it("keeps exact numeric values and caps dense geometry while retaining both signed extrema", () => {
    const x = Uint32Array.from({ length: 10_000 }, (_, i) => i);
    const values = Float64Array.from(x, (i) => (i === 9_990 ? -100 : i === 9_999 ? 100 : 1));
    const sink = collect(),
      el = svg();
    const s = prep(barDriver, { data: { x, series: [{ values }] }, mode: "stacked" }, sink);
    barDriver.measureAndRender(s, env, fake(el), 31);
    const paths = marks(el, "axylo-bar");
    expect(paths).toHaveLength(1);
    const d = paths[0]!.getAttribute("d")!;
    expect(d.match(/M/g)!.length).toBeLessThanOrEqual(680);
    expect(d).toMatch(/,12h/);
    expect(d).toMatch(/,142h[^v]+v130h/);
    expect(barDriver.readPoint(s, 9_990)?.point).toMatchObject({ y: -100, negativeTotal: -100 });
    expect(sink.list.some((d) => d.code === "AX132")).toBe(true);
  });

  it.each(["vertical", "horizontal"] as const)(
    "picks only the exact %s grouped bar",
    (orientation) => {
      fc.assert(
        fc.property(
          fc.integer({ min: 1, max: 4 }),
          fc.integer({ min: 6, max: 10 }),
          (short, tall) => {
            const s = prep(barDriver, {
              categories: ["A", "B"],
              series: [
                { name: "Tall", values: [tall, -tall] },
                { name: "Short", values: [short, -short] },
              ],
              yDomain: [-10, 10],
              orientation,
            });
            barDriver.measureAndRender(s, env, fake(svg()), 31);
            const { left, top, width, height } = barDriver.geometry!(s)!.plot;
            const horizontal = orientation === "horizontal";
            const lookup = barDriver.createLookup!(s);
            const pick = (category: number, value: number) => {
              const unit = (value + 10) / 20;
              return horizontal
                ? lookup.hit(left + unit * width, top + category * height, "x")
                : lookup.hit(left + category * width, top + (1 - unit) * height, "x");
            };
            expect(pick(0.24, 5)).toEqual({ index: 0, distance: 0 });
            expect(pick(0.26, 5)).toBeNull();
            expect(pick(0.26, short / 2)).toEqual({ index: 1, distance: 0 });
            expect(pick(0.5, 1)).toBeNull();
            expect(pick(0.74, -5)).toEqual({ index: 2, distance: 0 });
            expect(pick(0.76, -short / 2)).toEqual({ index: 3, distance: 0 });
            expect(barDriver.readPoint(s, 1)?.text).toBe(`A: Short: ${short}, Tall: ${tall}`);
          },
        ),
        { numRuns: 20 },
      );
    },
  );
});

describe("vNext histogram", () => {
  it("applies Sturges, Scott with sample variance, and FD with interpolated quartiles", () => {
    const values = Float64Array.of(0, 1, 2, 3, 4, 5, 6, 7);
    for (const [bins, count] of [
      ["sturges", 4],
      ["scott", 2],
      ["fd", 2],
      [undefined, 2],
    ] as const) {
      const s = prep(histogramDriver, { values, bins });
      expect(s.options.values).toBe(values);
      expect(s.counts).toHaveLength(count);
    }
  });

  it("uses left-closed bins and includes the maximum in the final bin", () => {
    const s = prep(histogramDriver, { values: [0, 1, 2, 4, NaN, Infinity], bins: 2 });
    expect(histogramDriver.table(s, 0, 2)).toMatchObject({
      columns: ["Bin Start", "Bin End", "Count", "Share"],
      rows: [
        ["0", "2", "2", "50%"],
        ["2", "4", "2", "50%"],
      ],
    });
    expect(histogramDriver.readPoint(s, 1)?.point).toEqual({
      start: 2,
      end: 4,
      count: 2,
      share: 0.5,
    });
    const el = svg();
    histogramDriver.measureAndRender(s, env, fake(el), 31);
    expect(histogramDriver.createLookup!(s).hit(218, 200)?.index).toBe(1);
    expect(marks(el, "axylo-bin")[0]!.getAttribute("d")).toContain("H218");
  });

  it("rounds computed boundaries for display while preserving the original boundary for CSV", () => {
    const s = prep(histogramDriver, { values: [-0.809, -0.1, 0.4, 0.568], bins: 3 });
    expect(histogramDriver.readPoint(s, 1)?.text).toBe("-0.35 to 0.109 (exclusive end): 1, 25%");
    expect(histogramDriver.table(s, 0, 3).rows[1]).toEqual(["-0.35", "0.109", "1", "25%"]);
    const raw = histogramDriver.readPoint(s, 1)!.point;
    expect(histogramDriver.table(s, 0, 3, String).rows[1]?.slice(0, 2)).toEqual([
      String(raw.start),
      String(raw.end),
    ]);

    const close = prep(histogramDriver, { values: [1, 1.000000000000001], bins: 2 });
    expect(histogramDriver.table(close, 0, 2).rows[1]?.[1]).toBe("1.000000000000001");
  });

  it("preserves constants and rejects non-finite samples only in strict mode", () => {
    const sink = collect(),
      values = [5, 5, NaN, 5];
    const s = prep(histogramDriver, { values }, sink);
    expect([...s.edges]).toEqual([4.5, 5.5]);
    expect([...s.counts]).toEqual([3]);
    expect(sink.list[0]).toMatchObject({ code: "AX103", index: 2, count: 1 });
    expect(histogramDriver.prepare({ values, strict: true }, sink, s).ok).toBe(false);
    expect(histogramDriver.readPoint(s, 0)?.point.count).toBe(3);
  });

  it("conserves all finite counts across rules and floating-point extremities", () => {
    fc.assert(
      fc.property(
        fc.array(fc.oneof(fc.double({ noNaN: true }), fc.constant(NaN)), { maxLength: 80 }),
        fc.constantFrom<"sturges" | "fd" | "scott" | number>("sturges", "fd", "scott", 9),
        (values, bins) => {
          const s = prep(histogramDriver, { values, bins });
          expect(s.counts.reduce((a, b) => a + b, 0)).toBe(values.filter(Number.isFinite).length);
          for (let i = 1; i < s.edges.length; i++)
            expect(s.edges[i]).toBeGreaterThan(s.edges[i - 1]!);
        },
      ),
    );
  });
});

describe("vNext scatter", () => {
  it("batches above 2,000 and preserves every translucent disk and its alpha layers", () => {
    const x = new Float64Array(2_001),
      y = new Float64Array(2_001);
    for (const [opacity, count] of [
      [1, 1],
      [0.5, 2_001],
    ] as const) {
      const el = svg(),
        s = prep(scatterDriver, { series: [{ x, y, opacity, color: "#336699" }] });
      scatterDriver.measureAndRender(s, env, fake(el), 31);
      const paths = marks(el, "axylo-point");
      expect(
        paths.reduce((sum, p) => sum + (p.getAttribute("d")?.match(/M/g)?.length ?? 0), 0),
      ).toBe(count);
      expect(paths).toHaveLength(count);
      expect(paths[0]?.getAttribute("fill-opacity")).toBe(String(opacity));
      expect(scatterDriver.table(s, 0, 3).total).toBe(2_001);
      expect(scatterDriver.createLookup!(s).hit(218, 142)?.index).toBe(2_000);
    }
    const el = svg(),
      s = prep(scatterDriver, { series: [{ x: x.subarray(1), y: y.subarray(1) }] });
    scatterDriver.measureAndRender(s, env, fake(el), 31);
    expect(el.find("circle")).toHaveLength(2_000);
  });
  it("isolates huge paths and clears the hint after a smaller update", () => {
    const el = svg();
    const x = Float64Array.from({ length: 6_000 }, (_, i) => i % 100);
    const y = Float64Array.from(x, (_, i) => Math.floor(i / 100));
    const s = prep(scatterDriver, { series: [{ x, y, color: "#336699" }] });
    scatterDriver.measureAndRender(s, env, fake(el), 31);
    expect(marks(el, "axylo-point")[0]!.getAttribute("d")!.length).toBeGreaterThanOrEqual(65_536);
    expect(el.children[4]!.getAttribute("data-axylo-dense")).toBe("");
    scatterDriver.measureAndRender(
      prep(scatterDriver, { series: [{ x: [1], y: [2] }] }),
      env,
      fake(el),
      31,
    );
    expect(el.children[4]!.getAttribute("data-axylo-dense")).toBeNull();
  });
  it("orders exact coordinates by x and y, even across independently sampled series", () => {
    const s = prep(scatterDriver, {
      series: [
        { x: [3, 1], y: [2, 3] },
        { x: [1], y: [2] },
      ],
    });
    expect(scatterDriver.table(s, 0, 4).rows).toEqual([
      ["Series 2", "1", "2"],
      ["Series 1", "1", "3"],
      ["Series 1", "3", "2"],
    ]);
    expect(scatterDriver.readPoint(s, 1)?.point.pointIndex).toBe(1);
  });
});

const slices = [
  { label: "One", value: 1 },
  { label: "Three", value: 3 },
  { label: "Zero", value: 0 },
  { label: "Missing", value: null },
];
describe("vNext polar", () => {
  for (const d of [donutDriver, pieDriver] as const) {
    it(`${d.kind}: prepares exact shares, paged data and a clockwise hit test`, () => {
      const s = prep(d, { data: slices }),
        el = svg();
      d.measureAndRender(s, env, fake(el), 31);
      expect(marks(el, "axylo-slice")).toHaveLength(2);
      expect(d.summary(s)).toContain(
        "One: 1 (25%). Three: 3 (75%). Zero: 0 (0%). Missing: No data.",
      );
      expect(d.table(s, 1, 2)).toMatchObject({
        columns: ["Label", "Value", "Share"],
        rows: [
          ["Zero", "0", "0%"],
          ["Missing", "No data", "—"],
        ],
        total: 4,
      });
      expect(d.navigate(s, 0, "ArrowRight")).toBe(1);
      expect(d.createLookup!(s).hit(270, 80)?.index).toBe(0);
      expect(d.createLookup!(s).hit(100, 150)?.index).toBe(1);
      expect(d.createLookup!(s).hit(200, 150)?.index ?? null).toBe(d.kind === "pie" ? 0 : null);
      expect(d.createLookup!(s).hit(0, 0)).toBeNull();
    });

    it(`${d.kind}: draws a 100% slice and handles zero, non-finite and negative values`, () => {
      const el = svg(),
        s = prep(d, { data: [{ label: "Only", value: 9 }] }),
        sink = collect();
      d.measureAndRender(s, env, fake(el), 31);
      expect(marks(el, "axylo-slice")[0]!.getAttribute("d")!.match(/A/g)).toHaveLength(
        d.kind === "pie" ? 2 : 4,
      );
      expect(d.readPoint(s, 0)?.point.share).toBe(1);
      const zero = [{ label: "Zero", value: 0 }];
      expect(d.prepare({ data: zero, strict: true }, sink, s).ok).toBe(false);
      expect(d.summary(prep(d, { data: zero }))).toContain("No positive values");
      expect(d.prepare({ data: [{ label: "Invalid", value: -1 }], strict: true }, sink, s).ok).toBe(
        false,
      );
      expect(
        d.prepare({ data: [{ label: "Invalid", value: NaN }], strict: true }, sink, s).ok,
      ).toBe(false);
      expect(sink.list.map((d) => d.code)).toEqual(["AX120", "AX103"]);
      expect(d.readPoint(s, 0)?.point.value).toBe(9);
    });
  }
  it("groups only excess positive slices and retains original table rows", () => {
    const sink = collect(),
      data = Array.from({ length: 10 }, (_, i) => ({ label: String(i), value: i }));
    const s = prep(donutDriver, { data }, sink),
      el = svg();
    donutDriver.measureAndRender(s, env, fake(el), 31);
    expect(marks(el, "axylo-slice")).toHaveLength(8);
    expect(sink.list[0]).toMatchObject({ code: "AX121", count: 9 });
    expect(donutDriver.table(s, 0, 1).rows).toEqual([["0", "0", "0%"]]);
    expect(donutDriver.readPoint(s, 10)?.point).toEqual({
      index: 10,
      label: "Other (2)",
      value: 3,
      share: 3 / 45,
    });
  });
});

type Listener = (event: { key: string; preventDefault(): void }) => void;
class FakeNode {
  get lastElementChild(): FakeNode | null {
    return this.children[this.children.length - 1] ?? null;
  }
  insertBefore(n: FakeNode, _ref: FakeNode | null): FakeNode {
    this.append(n);
    return n;
  }
  children: FakeNode[] = [];
  parentNode: FakeNode | null = null;
  style = { willChange: "" };
  get localName(): string {
    return this.tagName;
  }
  hasAttribute(k: string): boolean {
    return this.attrs.has(k);
  }
  removeAttribute(k: string): void {
    this.attrs.delete(k);
  }
  appendChild(n: FakeNode): FakeNode {
    this.append(n);
    return n;
  }
  attrs = new Map<string, string>();
  listeners = new Map<string, Set<Listener>>();
  textContent: string | null = "";
  className = "";
  id = "";
  type = "";
  disabled = false;
  clientWidth = 400;
  clientHeight = 300;
  constructor(
    readonly tagName: string,
    readonly ownerDocument: FakeDocument,
  ) {}
  setAttribute(k: string, v: string): void {
    this.attrs.set(k, v);
  }
  getAttribute(k: string): string | null {
    return this.attrs.get(k) ?? null;
  }
  append(...nodes: FakeNode[]): void {
    for (const n of nodes) {
      n.parentNode = this;
      this.children.push(n);
    }
  }
  replaceChildren(...nodes: FakeNode[]): void {
    for (const c of this.children) c.parentNode = null;
    this.children = [];
    this.append(...nodes);
  }
  remove(): void {
    if (this.parentNode)
      this.parentNode.children = this.parentNode.children.filter((c) => c !== this);
    this.parentNode = null;
  }
  addEventListener(t: string, l: Listener): void {
    let s = this.listeners.get(t);
    if (!s) this.listeners.set(t, (s = new Set()));
    s.add(l);
    this.ownerDocument.activeListeners++;
  }
  removeEventListener(t: string, l: Listener): void {
    if (this.listeners.get(t)?.delete(l)) this.ownerDocument.activeListeners--;
  }
  dispatch(t: string, key = ""): void {
    for (const l of [...(this.listeners.get(t) ?? [])]) l({ key, preventDefault() {} });
  }
  focus(): void {
    this.ownerDocument.activeElement = this;
  }
  count(): number {
    return this.children.reduce((n, c) => n + 1 + c.count(), 0);
  }
  find(tag: string): FakeNode[] {
    return this.children.flatMap((c) => [...(c.tagName === tag ? [c] : []), ...c.find(tag)]);
  }
}
class FakeDocument {
  activeListeners = 0;
  activeElement: FakeNode | null = null;
  reads = 0;
  log: string[] = [];
  observers = 0;
  documentElement: FakeNode;
  defaultView: Record<string, unknown>;
  constructor() {
    this.documentElement = new FakeNode("html", this);
    const doc = this;
    this.defaultView = {
      getComputedStyle: () => {
        doc.reads++;
        doc.log.push("style");
        return { getPropertyValue: (n: string) => (n === "--axylo-stylesheet" ? "1" : "") };
      },
      matchMedia: () => ({
        matches: false,
        addEventListener: () => {
          doc.observers++;
        },
        removeEventListener: () => {
          doc.observers--;
        },
      }),
      ResizeObserver: class {
        constructor(_cb: unknown) {
          doc.observers++;
        }
        observe() {}
        unobserve() {}
        disconnect() {
          doc.observers--;
        }
      },
      MutationObserver: class {
        constructor(_cb: unknown) {
          doc.observers++;
        }
        observe() {}
        disconnect() {
          doc.observers--;
        }
      },
    };
  }
  createElement(tag: string): FakeNode {
    return new FakeNode(tag, this);
  }
  createElementNS(_ns: string, tag: string): FakeNode {
    return new FakeNode(tag, this);
  }
}

async function lazy<O, S, P>(
  d: ChartDriver<O, S, P>,
  options: NoInfer<O>,
  rejected: NoInfer<O>,
  x: number,
  y: number,
) {
  const root = new FakeDocument().createElement("div");
  let calls = 0,
    host!: ShellHost<O, P>;
  const chart = mount(
    root as unknown as HTMLElement,
    {
      ...d,
      createLookup: (s: S) => {
        calls++;
        return d.createLookup!(s);
      },
    },
    {
      options,
      features: [
        {
          id: "probe",
          setup(h: ShellHost<O, P>) {
            host = h;
          },
        },
      ],
    },
  );
  await chart.ready;
  const svg = root.find("svg")[0]!;
  expect(calls).toBe(0);
  svg.dispatch("keydown", "ArrowRight");
  const before = chart.readout();
  expect(before?.index).toBe(0);
  expect(calls).toBe(0);
  const index = lookupOf(host);
  expect(index?.hit(x, y)?.index).toBe(0);
  expect(calls).toBe(1);
  chart.update(rejected);
  expect(host.options()).toBe(options);
  expect(chart.readout()).toEqual(before);
  expect(lookupOf(host)).toBe(index);
  chart.openTable();
  expect(root.find("table")).toHaveLength(1);
  chart.destroy();
}

it("scatter and polar shell mounts build their indexes only on pointer intent and roll back rejected updates", async () => {
  await lazy(
    scatterDriver,
    { series: [{ x: [0], y: [0] }] },
    { strict: true, series: [{ x: [0], y: [NaN] }] },
    218,
    142,
  );
  await lazy(
    donutDriver,
    { data: slices },
    { strict: true, data: [{ label: "Zero", value: 0 }] },
    270,
    80,
  );
  await lazy(
    pieDriver,
    { data: slices },
    { strict: true, data: [{ label: "Negative", value: -1 }] },
    270,
    80,
  );
});

const caps = { area: 16, bar: 16, histogram: 15, scatter: 16, donut: 12, pie: 10 };
for (const [chart, limit] of Object.entries(caps)) {
  it(`${chart}: shakes bare imports to zero bytes and keeps chart families isolated`, async () => {
    const file = resolve("packages/axylo/src/charts", chart + ".ts");
    const bundle = (contents: string, prod: boolean) =>
      build({
        stdin: { contents, resolveDir: process.cwd() },
        bundle: true,
        write: false,
        format: "esm",
        minify: prod,
        treeShaking: true,
        ignoreAnnotations: true,
        metafile: true,
        logLevel: "silent",
        define: { __DEV__: String(!prod), __BENCH__: "false" },
      });
    for (const prod of [true, false]) {
      expect((await bundle(`import '${file}';`, prod)).outputFiles[0]!.contents.byteLength).toBe(0);
    }
    const result = await bundle(`export * from '${file}';`, true);
    const paths = Object.keys(result.metafile.inputs);
    expect(paths.some((p) => p.endsWith("/shell/runtime.ts"))).toBe(true);
    expect(paths.filter((p) => /src\/(?:core|dom|data|kinds|hierarchy|theme)\//.test(p))).toEqual(
      [],
    );
    if (chart === "donut" || chart === "pie")
      expect(paths.filter((p) => /cartesian|aligned-core/.test(p))).toEqual([]);
    else expect(paths.filter((p) => /(?:donut|pie)\.ts$/.test(p))).toEqual([]);
    const bytes = gzipSync(result.outputFiles[0]!.contents, { level: 9 }).length;
    console.log(`${chart} ${bytes} B gz9`);
    expect(bytes).toBeLessThanOrEqual(limit * 1024);
  });
}

const tools = { id: "tools", setup: () => ({ capability: { answer: 42 } }) } as const;

// Compile-time checks for feature lists and capability inference.
function typecheckArea(
  element: HTMLElement,
  maybe: readonly [typeof tools] | undefined,
  list: readonly AnyFeature<AreaHost>[],
) {
  const options = standard;
  const handle = area(element, options, { features: [tools] });
  handle.tools.answer satisfies number;
  const optional = area(element, options, { features: maybe });
  // @ts-expect-error A potentially absent list does not promise a capability.
  optional.tools;
  const dynamic = area(element, options, { features: list });
  // @ts-expect-error A dynamic list does not promise a capability.
  dynamic.tools;
  // @ts-expect-error Duplicate literal feature ids are rejected.
  area(element, options, { features: [tools, tools] });
  // @ts-expect-error Features cannot replace base methods.
  area(element, options, { features: [{ ...tools, id: "update" }] });
  // @ts-expect-error The feature host cannot be wider than the actual host.
  area(element, options, { features: [{ id: "wrong", setup(_host: { wrong: true }) {} }] });
}
void typecheckArea;

// Compile-time checks for feature lists and capability inference.
function typecheckBar(
  element: HTMLElement,
  maybe: readonly [typeof tools] | undefined,
  list: readonly AnyFeature<BarHost>[],
) {
  const options = { categories: [], series: [] };
  const handle = bar(element, options, { features: [tools] });
  handle.tools.answer satisfies number;
  const optional = bar(element, options, { features: maybe });
  // @ts-expect-error A potentially absent list does not promise a capability.
  optional.tools;
  const dynamic = bar(element, options, { features: list });
  // @ts-expect-error A dynamic list does not promise a capability.
  dynamic.tools;
  // @ts-expect-error Duplicate literal feature ids are rejected.
  bar(element, options, { features: [tools, tools] });
  // @ts-expect-error Features cannot replace base methods.
  bar(element, options, { features: [{ ...tools, id: "update" }] });
  // @ts-expect-error The feature host cannot be wider than the actual host.
  bar(element, options, { features: [{ id: "wrong", setup(_host: { wrong: true }) {} }] });
}
void typecheckBar;

// Compile-time checks for feature lists and capability inference.
function typecheckHistogram(
  element: HTMLElement,
  maybe: readonly [typeof tools] | undefined,
  list: readonly AnyFeature<HistogramHost>[],
) {
  const options = { values: [] };
  const handle = histogram(element, options, { features: [tools] });
  handle.tools.answer satisfies number;
  const optional = histogram(element, options, { features: maybe });
  // @ts-expect-error A potentially absent list does not promise a capability.
  optional.tools;
  const dynamic = histogram(element, options, { features: list });
  // @ts-expect-error A dynamic list does not promise a capability.
  dynamic.tools;
  // @ts-expect-error Duplicate literal feature ids are rejected.
  histogram(element, options, { features: [tools, tools] });
  // @ts-expect-error Features cannot replace base methods.
  histogram(element, options, { features: [{ ...tools, id: "update" }] });
  // @ts-expect-error The feature host cannot be wider than the actual host.
  histogram(element, options, { features: [{ id: "wrong", setup(_host: { wrong: true }) {} }] });
}
void typecheckHistogram;

// Compile-time checks for feature lists and capability inference.
function typecheckScatter(
  element: HTMLElement,
  maybe: readonly [typeof tools] | undefined,
  list: readonly AnyFeature<ScatterHost>[],
) {
  const options = { series: [] };
  const handle = scatter(element, options, { features: [tools] });
  handle.tools.answer satisfies number;
  const optional = scatter(element, options, { features: maybe });
  // @ts-expect-error A potentially absent list does not promise a capability.
  optional.tools;
  const dynamic = scatter(element, options, { features: list });
  // @ts-expect-error A dynamic list does not promise a capability.
  dynamic.tools;
  // @ts-expect-error Duplicate literal feature ids are rejected.
  scatter(element, options, { features: [tools, tools] });
  // @ts-expect-error Features cannot replace base methods.
  scatter(element, options, { features: [{ ...tools, id: "update" }] });
  // @ts-expect-error The feature host cannot be wider than the actual host.
  scatter(element, options, { features: [{ id: "wrong", setup(_host: { wrong: true }) {} }] });
}
void typecheckScatter;

// Compile-time checks for feature lists and capability inference.
function typecheckDonut(
  element: HTMLElement,
  maybe: readonly [typeof tools] | undefined,
  list: readonly AnyFeature<DonutHost>[],
) {
  const options = { data: slices };
  const handle = donut(element, options, { features: [tools] });
  handle.tools.answer satisfies number;
  const optional = donut(element, options, { features: maybe });
  // @ts-expect-error A potentially absent list does not promise a capability.
  optional.tools;
  const dynamic = donut(element, options, { features: list });
  // @ts-expect-error A dynamic list does not promise a capability.
  dynamic.tools;
  // @ts-expect-error Duplicate literal feature ids are rejected.
  donut(element, options, { features: [tools, tools] });
  // @ts-expect-error Features cannot replace base methods.
  donut(element, options, { features: [{ ...tools, id: "update" }] });
  // @ts-expect-error The feature host cannot be wider than the actual host.
  donut(element, options, { features: [{ id: "wrong", setup(_host: { wrong: true }) {} }] });
}
void typecheckDonut;

// Compile-time checks for feature lists and capability inference.
function typecheckPie(
  element: HTMLElement,
  maybe: readonly [typeof tools] | undefined,
  list: readonly AnyFeature<PieHost>[],
) {
  const options = { data: slices };
  const handle = pie(element, options, { features: [tools] });
  handle.tools.answer satisfies number;
  const optional = pie(element, options, { features: maybe });
  // @ts-expect-error A potentially absent list does not promise a capability.
  optional.tools;
  const dynamic = pie(element, options, { features: list });
  // @ts-expect-error A dynamic list does not promise a capability.
  dynamic.tools;
  // @ts-expect-error Duplicate literal feature ids are rejected.
  pie(element, options, { features: [tools, tools] });
  // @ts-expect-error Features cannot replace base methods.
  pie(element, options, { features: [{ ...tools, id: "update" }] });
  // @ts-expect-error The feature host cannot be wider than the actual host.
  pie(element, options, { features: [{ id: "wrong", setup(_host: { wrong: true }) {} }] });
}
void typecheckPie;

describe("vNext scatter culling guard", () => {
  it("keeps every coincident disk whose host-scoped variable paint is translucent or unknown", () => {
    const x = new Float64Array(2_001),
      y = new Float64Array(2_001);
    const drawn = (values: Record<string, string>, color?: string) => {
      const el = svg(),
        s = prep(scatterDriver, { series: [{ x, y, ...(color ? { color } : {}) }] });
      scatterDriver.measureAndRender(
        s,
        { ...env, theme: { values, forcedColors: false } },
        fake(el),
        31,
      );
      return marks(el, "axylo-point").reduce(
        (sum, p) => sum + (p.getAttribute("d")?.match(/M/g)?.length ?? 0),
        0,
      );
    };
    expect(drawn({ "--axylo-series-1": "#00ff0080" })).toBe(2_001);
    expect(drawn({ "--axylo-series-1": "var(--host-paint)" })).toBe(2_001);
    expect(drawn({ "--host-paint": "#00ff0080" }, "var(--host-paint)")).toBe(2_001);
    expect(drawn({ "--host-paint": "var(--host-paint)" }, "var(--host-paint)")).toBe(2_001);
    expect(drawn({}, "var(--host-paint)")).toBe(2_001);
    expect(drawn({}, "#1234567")).toBe(2_001);
    // A variable is resolved at the mark, where a host ancestor may override what the theme root
    // read, so even a root-confirmed opaque value or the default palette keeps every disk.
    expect(drawn({ "--host-paint": "#00ff00" }, "var(--host-paint)")).toBe(2_001);
    expect(drawn({ "--axylo-series-1": "#00ff00" })).toBe(2_001);
    expect(drawn({})).toBe(2_001);
    // Only a whole literal opaque hex at full opacity is confirmed and culls to one disk.
    expect(drawn({}, "#00ff00")).toBe(1);
    expect(drawn({}, "#0f0f")).toBe(1);
  });
});
