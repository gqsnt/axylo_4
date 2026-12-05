import sizeCaps from "../../../scripts/size-caps.json" with { type: "json" };
import { resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { build } from "esbuild";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { bubble, bubbleDriver, bubbleRadius, type BubbleHost } from "../src/charts/bubble";
import { candlestick, candlestickDriver, type CandlestickHost } from "../src/charts/candlestick";
import { heatmap, heatmapBucket, heatmapDriver, type HeatmapHost } from "../src/charts/heatmap";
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

const { sourceGzip9Bytes } = sizeCaps;

const env: RenderEnv = {
  width: 400,
  height: 300,
  locale: "en-US",
  theme: { values: {}, forcedColors: false },
};
const collect = () => {
  const list: Diagnostic[] = [];
  return { list, report: (d: Diagnostic) => void list.push(d) };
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
const all = (el: FakeNode): FakeNode[] => [el, ...el.children.flatMap(all)];
const cls = (el: FakeNode, name: string) =>
  all(el).filter((p) => p.getAttribute("class")?.split(" ").includes(name));
const codes = (sink: { list: Diagnostic[] }) => sink.list.map((d) => d.code);
void fc;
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

const ohlc = {
  x: Float64Array.of(0, 1, 2),
  open: Float64Array.of(10, 12, 11),
  high: Float64Array.of(13, 14, 12),
  low: Float64Array.of(9, 11, 8),
  close: Float64Array.of(12, 11, 11.5),
  volume: Float64Array.of(100, 200, 50),
};
const moves = (el: FakeNode, name: string) =>
  cls(el, name).reduce((sum, p) => sum + (p.getAttribute("d")?.match(/M/g)?.length ?? 0), 0);

describe("vNext candlestick", () => {
  it("draws rising and falling candles, wicks and a separate volume pane", () => {
    const el = svg(),
      s = prep(candlestickDriver, ohlc);
    candlestickDriver.measureAndRender(s, env, fake(el), 31);
    expect(moves(el, "axylo-candle-up")).toBe(2);
    expect(moves(el, "axylo-candle-down")).toBe(1);
    expect(moves(el, "axylo-wick")).toBe(3);
    expect(moves(el, "axylo-volume-up")).toBe(2);
    expect(moves(el, "axylo-volume-down")).toBe(1);
    // The price pane ends above the volume pane: the lowest low sits above the plot bottom (12 + 260).
    const wick = cls(el, "axylo-wick")[0]!.getAttribute("d")!;
    const lows = [...wick.matchAll(/V([\d.]+)/g)].map((m) => Number(m[1]));
    expect(Math.max(...lows)).toBeLessThan(272 - 50);
    expect(candlestickDriver.summary(s)).toContain("3 candles");
  });
  it("reports invalid OHLC rows with AX180, keeps them in the table, and rejects them under strict", () => {
    const sink = collect();
    const bad = { ...ohlc, high: Float64Array.of(13, 11.5, 12) };
    const s = prep(candlestickDriver, bad, sink);
    expect(codes(sink)).toEqual(["AX180"]);
    expect(sink.list[0]).toMatchObject({ index: 1, count: 1 });
    expect(candlestickDriver.table(s, 0, 10).rows[1]).toEqual([
      "1",
      "12",
      "11.5",
      "11",
      "11",
      "200",
    ]);
    expect(candlestickDriver.prepare({ ...bad, strict: true }, collect()).ok).toBe(false);
    const el = svg();
    candlestickDriver.measureAndRender(s, env, fake(el), 31);
    expect(moves(el, "axylo-wick")).toBe(2);
    const neg = collect();
    prep(candlestickDriver, { ...ohlc, volume: Float64Array.of(1, -1, 2) }, neg);
    expect(codes(neg)).toEqual(["AX181"]);
  });
  for (const n of [10_000, 50_000])
    it(`keeps ${n} candles within 60 SVG nodes and readings exact`, () => {
      const x = Float64Array.from({ length: n }, (_, i) => i);
      const open = Float64Array.from(x, (i) => 100 + Math.sin(i / 50) * 10);
      const close = Float64Array.from(x, (i) => open[i]! + (i % 2 ? 1 : -1));
      const high = Float64Array.from(x, (i) => Math.max(open[i]!, close[i]!) + 2);
      const low = Float64Array.from(x, (i) => Math.min(open[i]!, close[i]!) - 2);
      const volume = Float64Array.from(x, (i) => i % 7);
      const el = svg(),
        s = prep(candlestickDriver, { x, open, high, low, close, volume });
      candlestickDriver.measureAndRender(s, env, fake(el), 31);
      expect(all(el).length).toBeLessThanOrEqual(60);
      expect(moves(el, "axylo-wick")).toBeLessThanOrEqual(340);
      expect(candlestickDriver.table(s, 0, 1).total).toBe(n);
      expect(candlestickDriver.readPoint(s, n - 1)?.point.close).toBe(close[n - 1]);
    });
  it("navigates candles by keyboard, pages the table, and finds candles by binary search", () => {
    const s = prep(candlestickDriver, ohlc);
    expect(candlestickDriver.navigate(s, 0, "ArrowRight")).toBe(1);
    expect(candlestickDriver.navigate(s, 1, "End")).toBe(2);
    expect(candlestickDriver.table(s, 0, 2).columns).toEqual([
      "X",
      "Open",
      "High",
      "Low",
      "Close",
      "Volume",
    ]);
    expect(candlestickDriver.readPoint(s, 0)?.text).toBe(
      "0: open 10, high 13, low 9, close 12, volume 100",
    );
    const el = svg();
    candlestickDriver.measureAndRender(s, env, fake(el), 31);
    // x = 1 projects to the middle of the 340 px plot that starts at 48.
    expect(candlestickDriver.createLookup!(s).hit(218, 100)?.index).toBe(1);
    expect(candlestickDriver.createLookup!(s).hit(10, 100)).toBeNull();
  });
  it("draws volume in its own layer outside the price clip, without stale bars after update or resize", () => {
    const el = svg(),
      s = prep(candlestickDriver, ohlc);
    candlestickDriver.measureAndRender(s, env, fake(el), 31);
    const series = cls(el, "axylo-series")[0]!;
    expect(cls(series, "axylo-volume-up")).toEqual([]);
    const layers = () => cls(el, "axylo-volume");
    expect(layers()).toHaveLength(1);
    expect(el.children).toContain(layers()[0]);
    expect(moves(layers()[0]!, "axylo-volume-up") + moves(layers()[0]!, "axylo-volume-down")).toBe(
      3,
    );
    // Volume pane: the bottom fifth of the 260 px plot (52 px), ending at 12 + 260; the tallest bar (200) fills it.
    const d = cls(el, "axylo-volume-down")[0]!.getAttribute("d")!;
    expect(d).toMatch(/^M[\d.]+,220h/);
    candlestickDriver.measureAndRender(s, env, fake(el), 31);
    candlestickDriver.measureAndRender(s, { ...env, width: 500 }, fake(el), 31);
    expect(layers()).toHaveLength(1);
    expect(moves(el, "axylo-volume-up") + moves(el, "axylo-volume-down")).toBe(3);
    const next = prep(candlestickDriver, { ...ohlc, volume: undefined });
    candlestickDriver.measureAndRender(next, env, fake(el), 31);
    expect(layers()).toEqual([]);
    const text = candlestickDriver.summary(s);
    expect(text).toContain("x from 0 to 2");
    expect(text).toContain("volume up to 200");
  });
  it("scales dense volume against the largest visible column, reports overflowing columns, and skips off-domain rows", () => {
    // xDomain [0, 340] over the 340 px plot: x = i / 2 puts candles 2c and 2c + 1 in pixel column c.
    const n = 680;
    const x = Float64Array.from({ length: n + 1 }, (_, i) => (i < n ? i / 2 : 1000));
    const open = Float64Array.from(x, () => 10);
    const close = Float64Array.from(x, () => 11);
    const high = Float64Array.from(x, (_, i) => (i < n ? 12 : 500));
    const low = Float64Array.from(x, () => 9);
    // Column 0 sums to 20, column 1 to 40; the off-domain row would dominate if it were binned.
    const volume = Float64Array.from(x, (_, i) => (i < 2 ? 10 : i < 4 ? 20 : i < n ? 0 : 1e6));
    const sink = collect(),
      el = svg(),
      s = prep(candlestickDriver, { x, open, high, low, close, volume, xDomain: [0, 340] }, sink);
    candlestickDriver.measureAndRender(s, env, fake(el), 31);
    const d = cls(el, "axylo-volume-up")[0]!.getAttribute("d")!;
    expect(d).toContain("M48,246h1V272");
    expect(d).toContain("M49,220h1V272");
    const wick = cls(el, "axylo-wick")[0]!.getAttribute("d")!;
    expect(wick).not.toContain("M387.5,12V");
    expect(moves(el, "axylo-wick")).toBe(340);
    expect(codes(sink)).toEqual([]);
    const huge = Float64Array.from(volume, (v, i) => (i < 2 ? 1.5e308 : i < 4 ? 20 : v));
    const over = collect(),
      el2 = svg(),
      s2 = prep(
        candlestickDriver,
        { x, open, high, low, close, volume: huge, xDomain: [0, 340] },
        over,
      );
    candlestickDriver.measureAndRender(s2, env, fake(el2), 31);
    expect(over.list).toMatchObject([{ code: "AX181", field: "volume", count: 1 }]);
    const d2 = cls(el2, "axylo-volume-up")[0]!.getAttribute("d")!;
    expect(d2).toContain("M48,220h1V272");
    expect(d2).toContain("M49,220h1V272");
    expect(d2).not.toMatch(/NaN|Infinity/);
  });
  it("validates each non-finite OHLC or volume value without leaking it into markup", () => {
    const sink = collect();
    const s = prep(
      candlestickDriver,
      {
        ...ohlc,
        high: Float64Array.of(13, Infinity, 12),
        volume: Float64Array.of(100, 200, Infinity),
      },
      sink,
    );
    expect(sink.list).toMatchObject([
      { code: "AX103", field: "x", index: 1, count: 1 },
      { code: "AX103", field: "volume", index: 2, count: 1 },
    ]);
    const el = svg();
    candlestickDriver.measureAndRender(s, env, fake(el), 31);
    expect(
      all(el)
        .map((p) => p.getAttribute("d") ?? "")
        .join(""),
    ).not.toMatch(/NaN|Infinity/);
    expect(moves(el, "axylo-volume-up") + moves(el, "axylo-volume-down")).toBe(1);
    expect(
      candlestickDriver.prepare(
        { ...ohlc, volume: Float64Array.of(1, NaN, 2), strict: true },
        collect(),
      ).ok,
    ).toBe(false);
  });
  it("hits only drawn candles while the table keeps every row", () => {
    const s = prep(candlestickDriver, { ...ohlc, high: Float64Array.of(13, 11.5, 12) });
    const el = svg();
    candlestickDriver.measureAndRender(s, env, fake(el), 31);
    // x = 1 (the omitted row) is equidistant from x = 0 and x = 2; the tie goes to the earlier candle.
    expect(candlestickDriver.createLookup!(s).hit(218, 100)?.index).toBe(0);
    expect(candlestickDriver.createLookup!(s).hit(380, 100)?.index).toBe(2);
    expect(candlestickDriver.table(s, 0, 10).total).toBe(3);
    const gap = prep(candlestickDriver, { ...ohlc, x: Float64Array.of(0, NaN, 2) });
    candlestickDriver.measureAndRender(gap, env, fake(svg()), 31);
    expect(candlestickDriver.createLookup!(gap).hit(218, 100)?.index).toBe(0);
    // A non-finite x ahead of out-of-order rows must not hide the disorder from the binary search.
    const mixed = prep(candlestickDriver, {
      x: Float64Array.of(2, NaN, 0, 1),
      open: Float64Array.of(10, 10, 10, 10),
      high: Float64Array.of(13, 13, 13, 13),
      low: Float64Array.of(9, 9, 9, 9),
      close: Float64Array.of(12, 12, 12, 12),
    });
    candlestickDriver.measureAndRender(mixed, env, fake(svg()), 31);
    // Hits are drawable ranks; reading the rank back must give the x = 0 candle (source row 2).
    const rank = candlestickDriver.createLookup!(mixed).hit(56, 100)!.index;
    expect(candlestickDriver.readPoint(mixed, rank)?.point).toMatchObject({ index: 2, x: 0 });
    expect(candlestickDriver.table(mixed, 0, 10).total).toBe(4);
  });
  it("places the shared x labels below the volume pane, and resets them when volume is removed", () => {
    const el = svg(),
      s = prep(candlestickDriver, ohlc);
    candlestickDriver.measureAndRender(s, env, fake(el), 31);
    const xg = cls(el, "axylo-x")[0]!;
    const shift = (): number =>
      Number(/translate\(0,([\d.]+)\)/.exec(xg.getAttribute("transform") ?? "")?.[1] ?? 0);
    const ticks = () => xg.children.filter((t) => t.getAttribute("class") !== "axylo-axis-title");
    expect(ticks().length).toBeGreaterThan(0);
    // The volume pane ends at the plot base 12 + 260; every placed tick must sit below it.
    for (const t of ticks()) expect(Number(t.getAttribute("y")) + shift()).toBeGreaterThan(272);
    candlestickDriver.measureAndRender(
      prep(candlestickDriver, { ...ohlc, volume: undefined }),
      env,
      fake(el),
      31,
    );
    expect(xg.getAttribute("transform")).toBeNull();
  });
});

describe("vNext heatmap", () => {
  it("an accepted update from a larger to a smaller grid replaces the prior layer and clears stale cells", () => {
    const el = svg();
    const big = prep(heatmapDriver, {
      cols: 4,
      rows: 3,
      values: Float64Array.from({ length: 12 }, (_, i) => i),
    });
    heatmapDriver.measureAndRender(big, env, fake(el), 31);
    const small = prep(heatmapDriver, { cols: 2, rows: 1, values: [1, 2] });
    heatmapDriver.measureAndRender(small, env, fake(el), 31);
    expect(cls(el, "axylo-heatmap")).toHaveLength(1);
    expect(cls(el, "axylo-cell")).toHaveLength(2);
  });
  it("custom stops render the given endpoints and the midpoint stop at mid", () => {
    const el = svg();
    const s = prep(heatmapDriver, {
      cols: 3,
      values: [0, 10, 100],
      color: {
        scheme: "diverging",
        domain: [0, 100],
        mid: 10,
        stops: ["#000000", "#808080", "#ffffff"],
      },
    });
    heatmapDriver.measureAndRender(s, env, fake(el), 31);
    const fills = cls(el, "axylo-cell").map((n) => n.getAttribute("fill"));
    expect(fills[0]).toBe("#000000");
    expect(fills[2]).toBe("#ffffff");
    expect(fills[1]).toBe("#808080");
  });

  const matrix = {
    xLabels: ["a", "b", "c"],
    yLabels: ["r1", "r2"],
    values: Float64Array.of(1, 2, 3, 4, NaN, 6),
  };
  it("renders a matrix of cells and reads row, column and value", () => {
    const el = svg(),
      s = prep(heatmapDriver, matrix);
    heatmapDriver.measureAndRender(s, env, fake(el), 31);
    expect(all(el).filter((n) => n.getAttribute("class") === "axylo-cell")).toHaveLength(5);
    expect(heatmapDriver.readPoint(s, 4)?.text).toBe("r2, b: No data");
    expect(heatmapDriver.readPoint(s, 5)?.text).toBe("r2, c: 6");
    expect(heatmapDriver.table(s, 0, 2)).toMatchObject({
      columns: ["Row", "Column", "Value"],
      total: 6,
    });
    heatmapDriver.measureAndRender(s, env, fake(el), 31);
    expect(all(el).filter((n) => n.getAttribute("class") === "axylo-cell")).toHaveLength(5);
  });
  it("moves focus in two dimensions", () => {
    const s = prep(heatmapDriver, matrix);
    expect(heatmapDriver.navigate(s, 0, "ArrowRight")).toBe(1);
    expect(heatmapDriver.navigate(s, 0, "ArrowLeft")).toBe(0);
    expect(heatmapDriver.navigate(s, 1, "ArrowDown")).toBe(4);
    expect(heatmapDriver.navigate(s, 4, "ArrowUp")).toBe(1);
    expect(heatmapDriver.navigate(s, 4, "ArrowDown")).toBe(4);
    expect(heatmapDriver.navigate(s, 4, "Home")).toBe(3);
    expect(heatmapDriver.navigate(s, 3, "End")).toBe(5);
  });
  it("finds any cell from coordinates in constant time", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 2 }), fc.integer({ min: 0, max: 1 }), (col, row) => {
        const s = prep(heatmapDriver, matrix);
        heatmapDriver.measureAndRender(s, env, fake(svg()), 31);
        // Cell centres: plot is 340 × 260 from (48, 12).
        const hit = heatmapDriver.createLookup!(s).hit(
          48 + (col + 0.5) * (340 / 3),
          12 + (row + 0.5) * 130,
        );
        return hit?.index === row * 3 + col;
      }),
    );
  });
  it("batches 10,000 cells into at most one path per color bucket", () => {
    const values = Float64Array.from({ length: 10_000 }, (_, i) => i);
    const el = svg(),
      s = prep(heatmapDriver, { cols: 100, rows: 100, values });
    heatmapDriver.measureAndRender(s, env, fake(el), 31);
    const paths = cls(el, "axylo-cell");
    expect(paths.length).toBeLessThanOrEqual(32);
    expect(paths.every((p) => p.tagName === "path")).toBe(true);
    // Same-colour row runs merge into one subpath, so there are fewer subpaths than cells, but the runs must
    // still tile the whole 340 × 260 plot exactly once.
    expect(moves(el, "axylo-cell")).toBeGreaterThan(0);
    expect(moves(el, "axylo-cell")).toBeLessThan(10_000);
    let area = 0;
    for (const p of paths)
      for (const [, x0, y0, x1, y1] of p
        .getAttribute("d")!
        .matchAll(/M([\d.-]+),([\d.-]+)H([\d.-]+)V([\d.-]+)H[\d.-]+Z/g))
        area += (Number(x1) - Number(x0)) * (Number(y1) - Number(y0));
    expect(area).toBeCloseTo(340 * 260, 6);
    expect(new Set(paths.map((p) => p.getAttribute("fill"))).size).toBe(paths.length);
  });
  it("preserves exact row runs and invalid crosses across path batches and resizes", () => {
    const row = [0, 0, 1, 1, NaN, 0, Infinity, 1];
    const rows = 1200;
    const hasData = (r: number) => r % 11 !== 0;
    const values = Float64Array.from({ length: row.length * rows }, (_, i) =>
      hasData(Math.floor(i / row.length)) ? row[i % row.length]! : NaN,
    );
    const el = svg(),
      s = prep(heatmapDriver, {
        cols: row.length,
        rows,
        values,
        color: { stops: ["#000000", "#ffffff"] },
      });

    for (const cellWidth of [42.5, 50, 42.5]) {
      // The unlabelled plot has 48px left, 12px top and 2px-tall cells.
      heatmapDriver.measureAndRender(
        s,
        { ...env, width: 60 + row.length * cellWidth, height: 40 + rows * 2 },
        fake(el),
        2,
      );
      const x = (col: number) => 48 + cellWidth * col;
      const path = (ranges: readonly (readonly [number, number])[]) =>
        Array.from({ length: rows }, (_, r) =>
          hasData(r)
            ? ranges
                .map(([a, b]) => `M${x(a)},${12 + 2 * r}H${x(b)}V${14 + 2 * r}H${x(a)}Z`)
                .join("")
            : "",
        ).join("");
      expect(
        cls(el, "axylo-cell").map((p) => [p.getAttribute("fill"), p.getAttribute("d")]),
      ).toEqual([
        [
          "#000000",
          path([
            [0, 2],
            [5, 6],
          ]),
        ],
        [
          "#ffffff",
          path([
            [2, 4],
            [7, 8],
          ]),
        ],
      ]);
      const crossed = Array.from({ length: rows }, (_, r) =>
        hasData(r) ? `M${x(6)},${12 + 2 * r}l${cellWidth},2m0,-2l${-cellWidth},2` : "",
      ).join("");
      expect(cls(el, "axylo-cell-invalid").map((p) => p.getAttribute("d"))).toEqual([crossed]);
      expect(cls(el, "axylo-heatmap")[0]!.getAttribute("data-axylo-dense")).toBe("");
    }
  });
  it("marks a large invalid path as dense even when no cells have a colour", () => {
    const values = new Float64Array(4000).fill(-Infinity);
    const el = svg(),
      sink = collect(),
      s = prep(heatmapDriver, { cols: 40, rows: 100, values }, sink);
    heatmapDriver.measureAndRender(s, { ...env, width: 460, height: 240 }, fake(el), 31);
    expect(cls(el, "axylo-cell")).toHaveLength(0);
    expect(cls(el, "axylo-cell-invalid")).toHaveLength(1);
    expect(moves(el, "axylo-cell-invalid")).toBe(values.length);
    expect(cls(el, "axylo-heatmap")[0]!.getAttribute("data-axylo-dense")).toBe("");
    expect(sink.list).toEqual([expect.objectContaining({ code: "AX183", count: 4000, index: 0 })]);
  });
  it("keeps retained heap close to the size of the dense SVG paths", () => {
    const gc = globalThis.gc;
    expect(gc, "Vitest forks must expose GC for retention checks").toBeTypeOf("function");
    const cols = 250,
      rows = 400,
      values = Float64Array.from({ length: cols * rows }, (_, i) =>
        i % 23 === 0 ? NaN : i % 17 === 0 ? Infinity : i % 2,
      );
    const el = svg(),
      s = prep(heatmapDriver, { cols, rows, values });
    gc!();
    gc!();
    const before = process.memoryUsage().heapUsed;
    heatmapDriver.measureAndRender(s, env, fake(el), 31);
    gc!();
    gc!();
    const retained = process.memoryUsage().heapUsed - before;
    // Measure before inspecting the path text since string operations can flatten it.
    const chars = el.children[0]!.children.reduce(
      (total, node) => total + (node.getAttribute("d")?.length ?? 0),
      0,
    );
    expect(chars).toBeGreaterThan(10 * values.length);
    expect(retained).toBeLessThan(4 * chars);
  });
  it("keeps value text on batched cells that are large enough to hold it", () => {
    // 21 × 25 = 525 cells crosses the 500-cell batching threshold, yet each cell is ≥ 28 × 14 px here.
    const values = Float64Array.from({ length: 525 }, (_, i) => i);
    const el = svg(),
      s = prep(heatmapDriver, { cols: 21, rows: 25, values, showValues: true });
    heatmapDriver.measureAndRender(s, { ...env, width: 1000, height: 800 }, fake(el), 31);
    expect(cls(el, "axylo-cell").every((p) => p.tagName === "path")).toBe(true);
    const texts = cls(el, "axylo-cell-value");
    expect(texts.length).toBe(525);
    expect(texts[524]!.textContent).toBe("524");
  });
  it("reports finite data wholly outside the domain, and recovers an invalid diverging domain symmetrically", () => {
    const out = collect();
    prep(
      heatmapDriver,
      { cols: 2, rows: 1, values: Float64Array.of(10, 20), color: { domain: [0, 1] } },
      out,
    );
    expect(codes(out)).toContain("AX184");
    const bad = collect();
    // mid 0 is outside [1, 2], so the domain is rejected and the data domain [-3, 5] becomes symmetric about 0.
    const s = prep(
      heatmapDriver,
      {
        cols: 2,
        rows: 1,
        values: Float64Array.of(-3, 5),
        color: { scheme: "diverging", domain: [1, 2] },
      },
      bad,
    );
    expect(codes(bad)).toContain("AX184");
    expect([s.low, s.high]).toEqual([-5, 5]);
  });
  it("maps mid to the neutral bucket in an asymmetric diverging domain", () => {
    // Domain [-1, 9] with mid 0: a linear map would put 0 at 10 % of the scale, not at the neutral centre.
    expect(heatmapBucket(0, -1, 9, 0)).toBe(heatmapBucket(0, -1, 1, 0));
    expect(heatmapBucket(-1, -1, 9, 0)).toBe(0);
    expect(heatmapBucket(9, -1, 9, 0)).toBe(heatmapBucket(1e9, -1, 1, 0));
  });
  it("reports invalid values and color options, and rejects them under strict", () => {
    const sink = collect();
    prep(
      heatmapDriver,
      { cols: 2, values: [1, Infinity], color: { scheme: "diverging", domain: [0, 1], mid: 5 } },
      sink,
    );
    expect(codes(sink)).toEqual(["AX183", "AX184"]);
    expect(
      heatmapDriver.prepare({ cols: 2, values: [1, Infinity], strict: true }, collect()).ok,
    ).toBe(false);
    expect(heatmapDriver.prepare({ cols: 2, values: [1, 2, 3] }, collect()).ok).toBe(false);
  });
});

describe("vNext bubble", () => {
  it("maps size to area: r ∝ √size", () => {
    expect(bubbleRadius(16, 16, 24)).toBe(24);
    expect(bubbleRadius(4, 16, 24)).toBe(12);
    fc.assert(
      fc.property(
        fc.double({ min: 0.001, max: 1e6, noNaN: true }),
        fc.double({ min: 0.001, max: 1e6, noNaN: true }),
        (a, b) => {
          const max = Math.max(a, b);
          const ra = bubbleRadius(a, max, 30),
            rb = bubbleRadius(b, max, 30);
          return Math.abs((ra * ra) / (rb * rb) - a / b) <= 1e-9 * Math.max(1, a / b);
        },
      ),
    );
  });
  it("reports negative sizes with AX187, leaves them undrawn but in the table, and rejects them under strict", () => {
    const sink = collect();
    const options = { series: [{ x: [1, 2, 3], y: [1, 2, 3], size: [1, -2, 4] }] };
    const s = prep(bubbleDriver, options, sink);
    expect(codes(sink)).toEqual(["AX187"]);
    expect(sink.list[0]!.count).toBe(1);
    const el = svg();
    bubbleDriver.measureAndRender(s, env, fake(el), 31);
    expect(el.find("circle")).toHaveLength(2);
    const table = bubbleDriver.table(s, 0, 5);
    expect(table.columns).toEqual(["Series", "X", "Y", "Size"]);
    expect(table.total).toBe(3);
    expect(table.rows.map((row) => row[3])).toEqual(["1", "-2", "4"]);
    expect(bubbleDriver.prepare({ ...options, strict: true }, collect()).ok).toBe(false);
  });
  it("batches 10,000 bubbles, culls only opaque same-pixel disks and keeps translucent ones", () => {
    const x = new Float64Array(10_000),
      y = new Float64Array(10_000),
      size = new Float64Array(10_000).fill(1);
    const opaque = svg();
    bubbleDriver.measureAndRender(
      prep(bubbleDriver, { series: [{ x, y, size, color: "#336699" }] }),
      env,
      fake(opaque),
      31,
    );
    expect(moves(opaque, "axylo-point")).toBe(1);
    const translucent = svg();
    const t = prep(bubbleDriver, { series: [{ x, y, size, opacity: 0.5, color: "#336699" }] });
    bubbleDriver.measureAndRender(t, env, fake(translucent), 31);
    expect(moves(translucent, "axylo-point")).toBe(10_000);
    // Translucent disks are never culled, but the path count per series stays bounded.
    expect(cls(translucent, "axylo-point").length).toBeLessThanOrEqual(9);
    expect(bubbleDriver.table(t, 0, 1).total).toBe(10_000);
    // Different radii at one pixel are different marks and are never culled.
    const mixed = svg();
    const radii = Float64Array.from(size, (_, i) => 1 + (i % 2) * 99);
    bubbleDriver.measureAndRender(
      prep(bubbleDriver, { series: [{ x, y, size: radii, color: "#336699" }] }),
      env,
      fake(mixed),
      31,
    );
    expect(moves(mixed, "axylo-point")).toBe(2);
  });
  it("composes coincident translucent disks with cumulative source-over alpha", () => {
    const emitted = (count: number, alpha?: number, paint?: string) => {
      const el = svg();
      const x = new Float64Array(count),
        y = new Float64Array(count),
        size = new Float64Array(count).fill(1);
      // 1,001 rows force the batched path; one far-away row keeps the domain non-degenerate.
      x[count - 1] = 1;
      y[count - 1] = 1;
      bubbleDriver.measureAndRender(
        prep(bubbleDriver, {
          series: [
            {
              x,
              y,
              size,
              ...(alpha === undefined ? {} : { opacity: alpha }),
              // Known-alpha composition needs a literal paint; variables are layered per copy.
              color: paint ?? "#336699",
            },
          ],
        }),
        env,
        fake(el),
        31,
      );
      const paths = cls(el, "axylo-point");
      // Combined opacity at the coincident spot: 1 - Π(1 - a_path) over paths covering it.
      const at = paths.filter((p) => (p.getAttribute("d") ?? "").split("M").length > 2);
      return {
        el,
        paths,
        opacity: 1 - at.reduce((t, p) => t * (1 - Number(p.getAttribute("fill-opacity"))), 1),
      };
    };
    const dense = emitted(10_000, 0.01);
    expect(moves(dense.el, "axylo-point")).toBe(10_000);
    expect(dense.paths.length).toBeLessThanOrEqual(4);
    expect(dense.opacity).toBeCloseTo(-Math.expm1(9_999 * Math.log1p(-0.01)), 2);
    expect(dense.opacity).toBeGreaterThan(0.99);
    const moderate = emitted(1_101, 0.0005);
    expect(moves(moderate.el, "axylo-point")).toBe(1_101);
    const expected = 1 - 0.9995 ** 1_100;
    expect(expected).toBeLessThan(0.5);
    expect(Math.abs(moderate.opacity - expected)).toBeLessThan(0.003);
    // Hex alpha (0x80 / 255) must compose like numeric opacity, not paint the union once.
    for (const paint of ["#ff000080", "#f008"]) {
      const hex = emitted(1_001, undefined, paint);
      expect(moves(hex.el, "axylo-point")).toBe(1_001);
      for (const p of hex.paths) expect(p.getAttribute("fill")).toMatch(/^#(?:f00|ff0000)$/);
      expect(hex.opacity).toBeGreaterThan(0.99);
    }
  });
  it("draws zero-size bubbles in dense SVG as hollow markers with stroke opacity", () => {
    const x = Float64Array.from({ length: 2_000 }, (_, i) => i % 50);
    const y = Float64Array.from(x, (_, i) => Math.floor(i / 50));
    const size = new Float64Array(2_000);
    const el = svg();
    bubbleDriver.measureAndRender(
      prep(bubbleDriver, { series: [{ x, y, size, opacity: 0.4 }] }),
      env,
      fake(el),
      31,
    );
    const hollow = cls(el, "axylo-point").filter((p) => p.getAttribute("fill") === "none");
    expect(hollow.length).toBe(1);
    expect(hollow[0]!.getAttribute("stroke-opacity")).toBe("0.4");
  });
  it("lookup skips invisible coincident bubbles, AX187 names the first source row, labels are read", () => {
    const sink = collect();
    const s = prep(
      bubbleDriver,
      {
        series: [
          { name: "A", x: [0, 10], y: [0, 10], size: [1, 1], labels: ["alpha", "beta"] },
          { name: "B", x: [0, 3], y: [0, 3], size: [1, -1], opacity: 0 },
        ],
      },
      sink,
    );
    expect(sink.list.find((d) => d.code === "AX187")).toMatchObject({
      field: "series[1].size",
      index: 1,
    });
    const el = svg();
    bubbleDriver.measureAndRender(s, env, fake(el), 31);
    const lookup = bubbleDriver.createLookup!(s);
    const seen = new Set<number>();
    for (let px = 0; px <= 400; px += 4)
      for (let py = 0; py <= 300; py += 4) {
        const hit = lookup.hit(px, py);
        if (hit) seen.add(hit.index);
      }
    expect(seen.has(0)).toBe(true);
    expect(seen.has(1)).toBe(false);
    expect(bubbleDriver.readPoint(s, 0)!.text).toContain("alpha");
    expect(bubbleDriver.summary(s)).toMatch(
      /3 bubbles, 2 series, x .+ to .+, y .+ to .+; 1 omitted/,
    );
  });
  it("isolates path data at 65,536 characters", () => {
    const x = Float64Array.from({ length: 6_000 }, (_, i) => i % 100);
    const y = Float64Array.from(x, (_, i) => Math.floor(i / 100));
    const el = svg();
    bubbleDriver.measureAndRender(
      prep(bubbleDriver, { series: [{ x, y, size: new Float64Array(6_000).fill(1) }] }),
      env,
      fake(el),
      31,
    );
    expect(cls(el, "axylo-point")[0]!.getAttribute("d")!.length).toBeGreaterThanOrEqual(65_536);
    expect(el.children[4]!.getAttribute("data-axylo-dense")).toBe("");
  });
});

it("candlestick, heatmap and bubble mounts build lookups only on pointer intent and roll back rejected updates", async () => {
  await lazy(
    bubbleDriver,
    { series: [{ x: [0], y: [0], size: [1] }] },
    { strict: true, series: [{ x: [0], y: [0], size: [-1] }] },
    218,
    142,
  );
  await lazy(
    heatmapDriver,
    { cols: 1, values: [1] },
    { strict: true, cols: 1, values: [Infinity] },
    218,
    142,
  );
  await lazy(
    candlestickDriver,
    { x: [0], open: [1], high: [2], low: [0], close: [1] },
    { strict: true, x: [0], open: [1], high: [0], low: [0], close: [1] },
    218,
    142,
  );
});

for (const chart of ["candlestick", "heatmap", "bubble"] as const) {
  it(`${chart}: shakes bare imports to zero bytes and stays within its gzip-9 cap`, async () => {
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
    for (const prod of [true, false])
      expect((await bundle(`import '${file}';`, prod)).outputFiles[0]!.contents.byteLength).toBe(0);
    const result = await bundle(`export * from '${file}';`, true);
    const paths = Object.keys(result.metafile.inputs);
    expect(paths.some((p) => p.endsWith("/shell/runtime.ts"))).toBe(true);
    expect(paths.filter((p) => /src\/(?:core|dom|data|kinds|hierarchy|theme)\//.test(p))).toEqual(
      [],
    );
    const bytes = gzipSync(result.outputFiles[0]!.contents, { level: 9 }).length;
    console.log(`${chart} ${bytes} B gz9`);
    expect(bytes).toBeLessThanOrEqual(sourceGzip9Bytes[`axylo/charts/${chart}`]);
  });
}

// Compile-time checks for the two-overload feature signature.
const tools = { id: "tools", setup: () => ({ capability: { answer: 42 } }) } as const;
function typecheck(
  element: HTMLElement,
  maybe: readonly [typeof tools] | undefined,
  lists: [AnyFeature<CandlestickHost>[], AnyFeature<HeatmapHost>[], AnyFeature<BubbleHost>[]],
) {
  candlestick(element, ohlc, { features: [tools] }).tools.answer satisfies number;
  heatmap(element, { cols: 1, values: [1] }, { features: [tools] }).tools.answer satisfies number;
  bubble(element, { series: [] }, { features: [tools] }).tools.answer satisfies number;
  // @ts-expect-error A potentially absent list does not promise a capability.
  void bubble(element, { series: [] }, { features: maybe }).tools;
  // @ts-expect-error A dynamic list does not promise a capability.
  void heatmap(element, { cols: 1, values: [1] }, { features: lists[1] }).tools;
  // @ts-expect-error Duplicate literal feature ids are rejected.
  candlestick(element, ohlc, { features: [tools, tools] });
  void lists;
}
void typecheck;

describe("vNext bubble culling guard", () => {
  it("keeps and composes coincident bubbles whose variable paint is translucent or unknown", () => {
    const count = 1_001;
    const x = new Float64Array(count),
      y = new Float64Array(count),
      size = new Float64Array(count).fill(1);
    // One far-away row keeps the domain non-degenerate.
    x[count - 1] = 1;
    y[count - 1] = 1;
    const drawn = (values: Record<string, string>, color?: string) => {
      const el = svg();
      bubbleDriver.measureAndRender(
        prep(bubbleDriver, { series: [{ x, y, size, ...(color ? { color } : {}) }] }),
        { ...env, theme: { values, forcedColors: false } },
        fake(el),
        31,
      );
      const paths = cls(el, "axylo-point");
      // Paths covering the coincident spot; each layer composites over the previous ones.
      const covering = paths.filter((p) => (p.getAttribute("d") ?? "").includes("M"));
      return { moves: moves(el, "axylo-point"), paths: covering };
    };
    for (const [values, color] of [
      [{ "--axylo-series-1": "#0000ff80" }, undefined],
      [{ "--axylo-series-1": "var(--host-paint)" }, undefined],
      [{ "--host-paint": "#0000ff80" }, "var(--host-paint)"],
      [{ "--host-paint": "var(--host-paint)" }, "var(--host-paint)"],
      [{}, "var(--host-paint)"],
      // Variables resolve at the mark, so a root-read opaque value or the default palette is unconfirmed.
      [{ "--host-paint": "#0000ff" }, "var(--host-paint)"],
      [{}, undefined],
    ] as const) {
      const out = drawn(values, color);
      expect(out.moves).toBe(count);
      // Every coincident copy sits in its own path, so the unknown paint alpha accumulates.
      expect(out.paths.length).toBeGreaterThanOrEqual(count - 1);
      for (const p of out.paths) expect(p.getAttribute("fill-opacity")).toBe("1");
    }
    // A literal opaque hex is confirmed and culls coincident disks.
    expect(drawn({}, "#0000ff").moves).toBe(2);
  });
});
