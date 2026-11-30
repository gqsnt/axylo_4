import { describe, expect, it } from "vitest";
import { bar, barDriver } from "../src/charts/bar";
import { bubble, bubbleDriver, bubbleRadius } from "../src/charts/bubble";
import { calendar, calendarDriver } from "../src/charts/calendar";
import { candlestick, candlestickDriver } from "../src/charts/candlestick";
import { cartesian, cartesianDriver } from "../src/charts/cartesian";
import { dumbbell, dumbbellDriver } from "../src/charts/dumbbell";
import { heatmap, heatmapDriver } from "../src/charts/heatmap";
import { histogram, histogramDriver } from "../src/charts/histogram";
import { line } from "../src/charts/line";
import { lollipop, lollipopDriver } from "../src/charts/lollipop";
import { scatter, scatterDriver } from "../src/charts/scatter";
import { slope, slopeDriver } from "../src/charts/slope";
import { waterfall, waterfallDriver } from "../src/charts/waterfall";
import type { ChartDriver, Diagnostic, FocusCoords, PlotRect, RenderEnv } from "../src/shell/contracts";
import { syncCharts } from "../src/sync";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom";

class DomNode extends FakeElement {
  get localName(): string {
    return this.tagName;
  }
  get parentElement(): FakeElement | null {
    return this.parentNode;
  }
  override get id(): string {
    return super.id;
  }
  override set id(value: string) {
    this.setAttribute("id", value);
  }
  get lastElementChild(): FakeElement | null {
    return this.children.at(-1) ?? null;
  }
  override get clientWidth(): number {
    return 480;
  }
  override get clientHeight(): number {
    return 320;
  }
}

class DomDoc extends FakeDocument {
  override createElement(tag: string): DomNode {
    return new DomNode(this, tag);
  }
  override createElementNS(ns: string, tag: string): DomNode {
    return new DomNode(this, tag, ns);
  }
}

const env: RenderEnv = {
  width: 480,
  height: 320,
  locale: "en-US",
  theme: { values: {}, forcedColors: false },
};
const tinyEnv: RenderEnv = { ...env, width: 20, height: 20 };

const sink = () => {
  const list: Diagnostic[] = [];
  return { list, report: (d: Diagnostic) => { list.push(d); } };
};
const prep = <O, S, P>(driver: ChartDriver<O, S, P>, options: NoInfer<O>): S => {
  const res = driver.prepare(options, sink());
  if (!res.ok) throw new Error(`${driver.kind} rejected fixture`);
  return res.state;
};
const makeSvg = () => new DomDoc().createElement("svg") as unknown as SVGSVGElement;
const makeHost = () => {
  const doc = new DomDoc();
  const el = doc.createElement("div");
  doc.body.append(el);
  return el as unknown as HTMLElement;
};

function expectInsidePlot(fc: FocusCoords | null, plot: PlotRect): asserts fc is FocusCoords {
  expect(fc).not.toBeNull();
  expect(Number.isFinite(fc!.x)).toBe(true);
  expect(Number.isFinite(fc!.y)).toBe(true);
  expect(fc!.x).toBeGreaterThanOrEqual(plot.left - 1e-6);
  expect(fc!.x).toBeLessThanOrEqual(plot.left + plot.width + 1e-6);
  expect(fc!.y).toBeGreaterThanOrEqual(plot.top - 1e-6);
  expect(fc!.y).toBeLessThanOrEqual(plot.top + plot.height + 1e-6);
  if (fc!.width !== undefined && fc!.height !== undefined) {
    expect(fc!.width).toBeGreaterThan(0);
    expect(fc!.height).toBeGreaterThan(0);
    expect(fc!.x + fc!.width).toBeLessThanOrEqual(plot.left + plot.width + 1e-6);
    expect(fc!.y + fc!.height).toBeLessThanOrEqual(plot.top + plot.height + 1e-6);
  } else {
    expect(fc!.r ?? 5).toBeGreaterThan(0);
  }
}

describe("C3-A1 cartesian family v2 parity", () => {
  it("bar: horizontal focusCoords projects value on X and descending category on Y while keeping vertical intact", () => {
    expect(barDriver.defaultLookupMode).toBe("x");
    const hState = prep(barDriver, {
      categories: ["Alpha", "Beta", "Gamma"],
      series: [{ name: "S1", values: [10, 40, 25] }, { name: "S2", values: [20, NaN, 30] }],
      orientation: "horizontal",
    });
    expect(barDriver.geometry!(hState)).toBeNull();
    expect(barDriver.focusCoords!(hState, 0)).toBeNull();

    const svg = makeSvg();
    barDriver.measureAndRender(hState, env, svg, 31);
    const geom = barDriver.geometry!(hState);
    expect(geom?.plot.width).toBeGreaterThan(0);
    expect(geom?.xDomain).toBeDefined();
    expect(geom?.yDomain).toBeDefined();

    const f0 = barDriver.focusCoords!(hState, 0); // Alpha, S1 = 10
    const f2 = barDriver.focusCoords!(hState, 2); // Beta, S1 = 40
    const f4 = barDriver.focusCoords!(hState, 4); // Gamma, S1 = 25
    expectInsidePlot(f0, geom!.plot);
    expectInsidePlot(f2, geom!.plot);
    expectInsidePlot(f4, geom!.plot);
    expect(f0.r).toBe(5);
    // Larger value -> larger X; later category -> larger Y (top-to-bottom).
    expect(f2.x).toBeGreaterThan(f4.x);
    expect(f4.x).toBeGreaterThan(f0.x);
    expect(f0.y).toBeLessThan(f2.y);
    expect(f2.y).toBeLessThan(f4.y);
    // NaN value and invalid indices return null.
    expect(barDriver.focusCoords!(hState, 3)).toBeNull();
    expect(barDriver.focusCoords!(hState, -1)).toBeNull();
    expect(barDriver.focusCoords!(hState, 99)).toBeNull();
    expect(barDriver.focusCoords!(hState, 1.5)).toBeNull();

    // Key round-trip.
    expect(barDriver.keyOf!(hState, 4)).toBe("Gamma");
    expect(barDriver.resolveKey!(hState, "Gamma", 1)).toBe(5);
    expect(barDriver.resolveKey!(hState, "Absent")).toBe(-1);

    // Tiny plot clears geometry and focusCoords.
    barDriver.measureAndRender(hState, tinyEnv, svg, 31);
    expect(barDriver.geometry!(hState)).toBeNull();
    expect(barDriver.focusCoords!(hState, 0)).toBeNull();

    // Vertical bar unchanged.
    const vState = prep(barDriver, {
      categories: ["Alpha", "Beta"],
      series: [{ values: [10, 40] }],
    });
    barDriver.measureAndRender(vState, env, makeSvg(), 31);
    const vGeom = barDriver.geometry!(vState)!;
    const vf0 = barDriver.focusCoords!(vState, 0);
    const vf1 = barDriver.focusCoords!(vState, 1);
    expectInsidePlot(vf0, vGeom.plot);
    expectInsidePlot(vf1, vGeom.plot);
    expect(vf1.x).toBeGreaterThan(vf0.x);
    expect(vf1.y).toBeLessThan(vf0.y);
  });

  it("scatter: nearest lookup, geometry, focusCoords, and multi-series numeric keyOf/resolveKey", () => {
    expect(scatterDriver.defaultLookupMode).toBe("nearest");
    const s = prep(scatterDriver, {
      series: [
        { name: "A", x: [10, 20, 30], y: [5, 15, 25] },
        { name: "B", x: [10, 20, 30], y: [8, 18, 28] },
      ],
    });
    expect(scatterDriver.geometry!(s)).toBeNull();
    expect(scatterDriver.focusCoords!(s, 0)).toBeNull();

    const svg = makeSvg();
    scatterDriver.measureAndRender(s, env, svg, 31);
    const geom = scatterDriver.geometry!(s)!;
    expect(geom.xDomain).toBeDefined();
    expect(geom.yDomain).toBeDefined();

    for (let i = 0; i < 6; i++) {
      const fc = scatterDriver.focusCoords!(s, i);
      expectInsidePlot(fc, geom.plot);
      expect(fc.r).toBe(5);
      const reading = scatterDriver.readPoint(s, i)!;
      const key = scatterDriver.keyOf!(s, i);
      expect(key).toBe(reading.point.x);
      expect(scatterDriver.resolveKey!(s, key!, reading.point.seriesIndex)).toBe(i);
    }
    expect(scatterDriver.focusCoords!(s, -1)).toBeNull();
    expect(scatterDriver.focusCoords!(s, 6)).toBeNull();
    expect(scatterDriver.keyOf!(s, 99)).toBeNull();
    // Nearest inside domain, -1 outside domain or string.
    const near = scatterDriver.resolveKey!(s, 19.2, 1);
    expect(scatterDriver.readPoint(s, near)?.point).toMatchObject({ seriesIndex: 1, x: 20 });
    expect(scatterDriver.resolveKey!(s, 5)).toBe(-1);
    expect(scatterDriver.resolveKey!(s, 35)).toBe(-1);
    expect(scatterDriver.resolveKey!(s, "20")).toBe(-1);
    expect(scatterDriver.resolveKey!(s, NaN)).toBe(-1);

    scatterDriver.measureAndRender(s, tinyEnv, svg, 31);
    expect(scatterDriver.geometry!(s)).toBeNull();
    expect(scatterDriver.focusCoords!(s, 0)).toBeNull();
  });

  it("bubble: nearest lookup, geometry, radius+3 focusCoords, and label/x keyOf/resolveKey", () => {
    expect(bubbleDriver.defaultLookupMode).toBe("nearest");
    const labelled = prep(bubbleDriver, {
      maxRadius: 20,
      series: [
        { name: "G1", x: [1, 5], y: [10, 20], size: [4, 16], labels: ["One", "Five"] },
        { name: "G2", x: [1, 8], y: [12, 24], size: [9, 16], labels: ["One", "Eight"] },
      ],
    });
    expect(bubbleDriver.geometry!(labelled)).toBeNull();
    expect(bubbleDriver.focusCoords!(labelled, 0)).toBeNull();

    const svg = makeSvg();
    bubbleDriver.measureAndRender(labelled, env, svg, 31);
    const geom = bubbleDriver.geometry!(labelled)!;
    for (let i = 0; i < 4; i++) {
      const p = bubbleDriver.readPoint(labelled, i)!.point;
      const fc = bubbleDriver.focusCoords!(labelled, i);
      expectInsidePlot(fc, geom.plot);
      expect(fc.r).toBeCloseTo(bubbleRadius(p.size, 16, 20) + 3, 6);
      const key = bubbleDriver.keyOf!(labelled, i);
      expect(typeof key).toBe("string");
      expect(bubbleDriver.resolveKey!(labelled, key!, p.seriesIndex)).toBe(i);
    }
    // Duplicate label "One" resolves per seriesIndex; unique label "Eight" falls back across series.
    const idxS0 = bubbleDriver.resolveKey!(labelled, "One", 0);
    const idxS1 = bubbleDriver.resolveKey!(labelled, "One", 1);
    expect(idxS0).not.toBe(idxS1);
    expect(bubbleDriver.readPoint(labelled, idxS0)?.point.seriesIndex).toBe(0);
    expect(bubbleDriver.readPoint(labelled, idxS1)?.point.seriesIndex).toBe(1);
    expect(bubbleDriver.readPoint(labelled, bubbleDriver.resolveKey!(labelled, "Eight", 0))?.point.x).toBe(8);
    // Numeric x lookup also works on labelled bubble.
    expect(bubbleDriver.readPoint(labelled, bubbleDriver.resolveKey!(labelled, 5))?.point.x).toBe(5);
    expect(bubbleDriver.resolveKey!(labelled, "Missing")).toBe(-1);
    expect(bubbleDriver.resolveKey!(labelled, 100)).toBe(-1);
    expect(bubbleDriver.focusCoords!(labelled, -1)).toBeNull();
    expect(bubbleDriver.focusCoords!(labelled, 4)).toBeNull();

    // Unlabelled bubble falls back to numeric x for keyOf.
    const numeric = prep(bubbleDriver, { series: [{ x: [2, 6], y: [3, 7], size: [1, 4] }] });
    expect(bubbleDriver.keyOf!(numeric, 1)).toBe(6);
    expect(bubbleDriver.resolveKey!(numeric, 6)).toBe(1);

    bubbleDriver.measureAndRender(labelled, tinyEnv, svg, 31);
    expect(bubbleDriver.geometry!(labelled)).toBeNull();
    expect(bubbleDriver.focusCoords!(labelled, 0)).toBeNull();
  });

  it("histogram: x lookup, geometry, focusCoords, and midpoint/bin-range keyOf/resolveKey", () => {
    expect(histogramDriver.defaultLookupMode).toBe("x");
    const s = prep(histogramDriver, { values: [0, 1, 2, 3, 4, 8, 9, 10], bins: 5 });
    expect(histogramDriver.geometry!(s)).toBeNull();
    expect(histogramDriver.focusCoords!(s, 0)).toBeNull();

    const svg = makeSvg();
    histogramDriver.measureAndRender(s, env, svg, 31);
    const geom = histogramDriver.geometry!(s)!;
    expect(geom.xDomain).toEqual([0, 10]);

    for (let i = 0; i < 5; i++) {
      const rect = histogramDriver.focusCoords!(s, i)!;
      const { left, top, width, height } = geom.plot;
      const count = [2, 2, 1, 0, 3][i]!;
      const barHeight = height * count / geom.yDomain![1];
      expect(rect.x).toBeCloseTo(left + i * width / 5);
      expect(rect.y).toBeCloseTo(top + height - barHeight);
      expect(rect.width).toBeCloseTo(width / 5);
      expect(rect.height).toBeCloseTo(barHeight);
      const key = histogramDriver.keyOf!(s, i) as number;
      const bin = histogramDriver.readPoint(s, i)!.point;
      expect(key).toBeCloseTo((bin.start + bin.end) / 2, 10);
      expect(histogramDriver.resolveKey!(s, key)).toBe(i);
    }
    expect(histogramDriver.resolveKey!(s, 0)).toBe(0);
    expect(histogramDriver.resolveKey!(s, 10)).toBe(4);
    expect(histogramDriver.resolveKey!(s, -0.1)).toBe(-1);
    expect(histogramDriver.resolveKey!(s, 10.1)).toBe(-1);
    expect(histogramDriver.resolveKey!(s, "5")).toBe(-1);
    expect(histogramDriver.resolveKey!(s, NaN)).toBe(-1);
    expect(histogramDriver.focusCoords!(s, -1)).toBeNull();
    expect(histogramDriver.focusCoords!(s, 5)).toBeNull();

    histogramDriver.measureAndRender(s, tinyEnv, svg, 31);
    expect(histogramDriver.geometry!(s)).toBeNull();
    expect(histogramDriver.focusCoords!(s, 0)).toBeNull();
  });

  it("heatmap: nearest lookup, geometry, cell rect focusCoords, and row:col / label keyOf/resolveKey", () => {
    expect(heatmapDriver.defaultLookupMode).toBe("nearest");
    const s = prep(heatmapDriver, {
      yLabels: ["North", "South"],
      xLabels: ["Q1", "Q2", "Q3"],
      values: [1, 2, 3, 4, 5, 6],
    });
    expect(heatmapDriver.geometry!(s)).toBeNull();
    expect(heatmapDriver.focusCoords!(s, 0)).toBeNull();

    const svg = makeSvg();
    heatmapDriver.measureAndRender(s, env, svg, 31);
    const geom = heatmapDriver.geometry!(s)!;
    expect(geom.plot.width).toBeGreaterThan(0);

    for (let i = 0; i < 6; i++) {
      const fc = heatmapDriver.focusCoords!(s, i);
      expectInsidePlot(fc, geom.plot);
      expect(fc.width).toBeCloseTo(geom.plot.width / 3, 6);
      expect(fc.height).toBeCloseTo(geom.plot.height / 2, 6);
      const key = heatmapDriver.keyOf!(s, i);
      expect(heatmapDriver.resolveKey!(s, key!)).toBe(i);
    }
    expect(heatmapDriver.keyOf!(s, 4)).toBe("South:Q2");
    expect(heatmapDriver.resolveKey!(s, "1:1")).toBe(4);
    expect(heatmapDriver.resolveKey!(s, "Q3", 1)).toBe(5);
    expect(heatmapDriver.resolveKey!(s, "South")).toBe(3);
    expect(heatmapDriver.resolveKey!(s, "Missing")).toBe(-1);
    expect(heatmapDriver.resolveKey!(s, "9:9")).toBe(-1);
    expect(heatmapDriver.resolveKey!(s, 42)).toBe(-1);
    expect(heatmapDriver.focusCoords!(s, -1)).toBeNull();
    expect(heatmapDriver.focusCoords!(s, 6)).toBeNull();

    // Unlabelled heatmap uses 0-based "row:col".
    const raw = prep(heatmapDriver, { rows: 2, cols: 2, values: [1, 2, 3, 4] });
    expect(heatmapDriver.keyOf!(raw, 3)).toBe("1:1");
    expect(heatmapDriver.resolveKey!(raw, "1:1")).toBe(3);
    expect(heatmapDriver.resolveKey!(raw, "2:0")).toBe(-1);

    heatmapDriver.measureAndRender(s, tinyEnv, svg, 31);
    expect(heatmapDriver.geometry!(s)).toBeNull();
    expect(heatmapDriver.focusCoords!(s, 0)).toBeNull();
  });

  it("candlestick: x lookup, price-pane geometry, focusCoords at (x, close), and numeric keyOf/resolveKey", () => {
    expect(candlestickDriver.defaultLookupMode).toBe("x");
    const withVol = prep(candlestickDriver, {
      x: [100, 200, 300, 400],
      open: [10, 12, 11, 14],
      high: [15, 16, 14, 18],
      low: [9, 10, 10, 13],
      close: [12, 11, 13, 17],
      volume: [500, 800, 600, 900],
    });
    const noVol = prep(candlestickDriver, {
      x: [100, 200, 300],
      open: [10, 12, 11],
      high: [15, 16, 14],
      low: [9, 10, 10],
      close: [12, 11, 13],
    });
    expect(candlestickDriver.geometry!(withVol)).toBeNull();
    expect(candlestickDriver.focusCoords!(withVol, 0)).toBeNull();

    const svg = makeSvg();
    candlestickDriver.measureAndRender(withVol, env, svg, 31);
    candlestickDriver.measureAndRender(noVol, env, makeSvg(), 31);
    const gVol = candlestickDriver.geometry!(withVol)!;
    const gNoVol = candlestickDriver.geometry!(noVol)!;
    // Volume pane reduces the reported price pane height.
    expect(gVol.plot.height).toBeLessThan(gNoVol.plot.height);

    for (let i = 0; i < 4; i++) {
      const fc = candlestickDriver.focusCoords!(withVol, i);
      expectInsidePlot(fc, gVol.plot);
      expect(fc.r).toBe(5);
      const key = candlestickDriver.keyOf!(withVol, i);
      expect(candlestickDriver.resolveKey!(withVol, key!)).toBe(i);
    }
    expect(candlestickDriver.resolveKey!(withVol, 210)).toBe(1);
    expect(candlestickDriver.resolveKey!(withVol, 50)).toBe(-1);
    expect(candlestickDriver.resolveKey!(withVol, 500)).toBe(-1);
    expect(candlestickDriver.resolveKey!(withVol, "200")).toBe(-1);
    expect(candlestickDriver.focusCoords!(withVol, -1)).toBeNull();
    expect(candlestickDriver.focusCoords!(withVol, 4)).toBeNull();

    // Non-drawable OHLC candle returns null focusCoords; trailing NaN x does not break resolveKey.
    const withBad = prep(candlestickDriver, {
      x: [10, 20, NaN],
      open: [5, 5, 5],
      high: [4, 9, 9], // candle 0 has high < open -> non-drawable
      low: [3, 4, 4],
      close: [5, 8, 8],
    });
    candlestickDriver.measureAndRender(withBad, env, makeSvg(), 31);
    expect(candlestickDriver.focusCoords!(withBad, 0)).toBeNull();
    expect(candlestickDriver.focusCoords!(withBad, 1)).not.toBeNull();
    expect(candlestickDriver.keyOf!(withBad, 2)).toBeNull();
    expect(candlestickDriver.resolveKey!(withBad, 20)).toBe(1);
    expect(candlestickDriver.resolveKey!(withBad, 25)).toBe(-1);

    candlestickDriver.measureAndRender(withVol, tinyEnv, svg, 31);
    expect(candlestickDriver.geometry!(withVol)).toBeNull();
    expect(candlestickDriver.focusCoords!(withVol, 0)).toBeNull();
  });

  it("waterfall: x lookup, geometry, focusCoords, and category label keyOf/resolveKey", () => {
    expect(waterfallDriver.defaultLookupMode).toBe("x");
    const s = prep(waterfallDriver, {
      steps: [
        { label: "Start", value: 100 },
        { label: "Sales", value: 40 },
        { label: "Costs", value: -25 },
        { label: "End", kind: "total" },
      ],
    });
    expect(waterfallDriver.geometry!(s)).toBeNull();
    expect(waterfallDriver.focusCoords!(s, 0)).toBeNull();

    const svg = makeSvg();
    waterfallDriver.measureAndRender(s, env, svg, 31);
    const geom = waterfallDriver.geometry!(s)!;
    for (let i = 0; i < 4; i++) {
      expectInsidePlot(waterfallDriver.focusCoords!(s, i), geom.plot);
      const key = waterfallDriver.keyOf!(s, i);
      expect(waterfallDriver.resolveKey!(s, key!)).toBe(i);
    }
    expect(waterfallDriver.resolveKey!(s, "Missing")).toBe(-1);
    expect(waterfallDriver.resolveKey!(s, 0)).toBe(-1);
    expect(waterfallDriver.focusCoords!(s, -1)).toBeNull();
    expect(waterfallDriver.focusCoords!(s, 4)).toBeNull();

    waterfallDriver.measureAndRender(s, tinyEnv, svg, 31);
    expect(waterfallDriver.geometry!(s)).toBeNull();
    expect(waterfallDriver.focusCoords!(s, 0)).toBeNull();
  });

  it("lollipop: x lookup, orientation-aware geometry & focusCoords, categorical & shuffled numeric keys", () => {
    expect(lollipopDriver.defaultLookupMode).toBe("x");
    const h = prep(lollipopDriver, {
      orientation: "horizontal",
      categories: ["Alpha", "Beta", "Gamma"],
      series: [{ name: "A", values: [10, 30, 20] }, { name: "B", values: [15, 25, 35] }],
    });
    expect(lollipopDriver.geometry!(h)).toBeNull();
    expect(lollipopDriver.focusCoords!(h, 0)).toBeNull();

    const svg = makeSvg();
    lollipopDriver.measureAndRender(h, env, svg, 31);
    const gH = lollipopDriver.geometry!(h)!;
    const hf0 = lollipopDriver.focusCoords!(h, 0);
    const hf1 = lollipopDriver.focusCoords!(h, 1);
    expectInsidePlot(hf0, gH.plot);
    expectInsidePlot(hf1, gH.plot);
    // Horizontal: Beta (30) is further right and lower than Alpha (10).
    expect(hf1.x).toBeGreaterThan(hf0.x);
    expect(hf1.y).toBeGreaterThan(hf0.y);
    expect(lollipopDriver.keyOf!(h, 4)).toBe("Beta");
    expect(lollipopDriver.resolveKey!(h, "Beta", 1)).toBe(4);
    expect(lollipopDriver.resolveKey!(h, "Missing")).toBe(-1);
    expect(lollipopDriver.focusCoords!(h, -1)).toBeNull();
    expect(lollipopDriver.focusCoords!(h, 6)).toBeNull();

    // Vertical + shuffled numeric x.
    const v = prep(lollipopDriver, { x: [30, 10, 20], values: [5, 15, 10] });
    lollipopDriver.measureAndRender(v, env, makeSvg(), 31);
    const gV = lollipopDriver.geometry!(v)!;
    expectInsidePlot(lollipopDriver.focusCoords!(v, 1), gV.plot);
    expect(lollipopDriver.keyOf!(v, 1)).toBe(10);
    expect(lollipopDriver.resolveKey!(v, 10)).toBe(1);
    expect(lollipopDriver.resolveKey!(v, 20)).toBe(2);
    expect(lollipopDriver.resolveKey!(v, 99)).toBe(-1);

    lollipopDriver.measureAndRender(h, tinyEnv, svg, 31);
    expect(lollipopDriver.geometry!(h)).toBeNull();
    expect(lollipopDriver.focusCoords!(h, 0)).toBeNull();
  });

  it("dumbbell: nearest lookup, orientation-aware geometry & focusCoords, category keyOf/resolveKey", () => {
    expect(dumbbellDriver.defaultLookupMode).toBe("nearest");
    const h = prep(dumbbellDriver, {
      categories: ["Alpha", "Beta", "Gap"],
      start: [10, 20, NaN],
      end: [30, 50, NaN],
    });
    const v = prep(dumbbellDriver, {
      orientation: "vertical",
      categories: ["Alpha", "Beta"],
      start: [10, 20],
      end: [30, 50],
    });
    expect(dumbbellDriver.geometry!(h)).toBeNull();
    expect(dumbbellDriver.focusCoords!(h, 0)).toBeNull();

    const svg = makeSvg();
    dumbbellDriver.measureAndRender(h, env, svg, 31);
    dumbbellDriver.measureAndRender(v, env, makeSvg(), 31);
    const gH = dumbbellDriver.geometry!(h)!;
    const gV = dumbbellDriver.geometry!(v)!;
    const hf0 = dumbbellDriver.focusCoords!(h, 0);
    const hf1 = dumbbellDriver.focusCoords!(h, 1);
    expectInsidePlot(hf0, gH.plot);
    expectInsidePlot(hf1, gH.plot);
    expect(hf1.x).toBeGreaterThan(hf0.x);
    expect(hf1.y).toBeGreaterThan(hf0.y);
    // Double-NaN entry has no rendered mark.
    expect(dumbbellDriver.focusCoords!(h, 2)).toBeNull();

    const vf0 = dumbbellDriver.focusCoords!(v, 0);
    const vf1 = dumbbellDriver.focusCoords!(v, 1);
    expectInsidePlot(vf0, gV.plot);
    expectInsidePlot(vf1, gV.plot);
    expect(vf1.x).toBeGreaterThan(vf0.x);
    expect(vf1.y).toBeLessThan(vf0.y);

    expect(dumbbellDriver.keyOf!(h, 1)).toBe("Beta");
    expect(dumbbellDriver.resolveKey!(h, "Beta")).toBe(1);
    expect(dumbbellDriver.resolveKey!(h, "Absent")).toBe(-1);
    expect(dumbbellDriver.focusCoords!(h, -1)).toBeNull();

    dumbbellDriver.measureAndRender(h, tinyEnv, svg, 31);
    expect(dumbbellDriver.geometry!(h)).toBeNull();
    expect(dumbbellDriver.focusCoords!(h, 0)).toBeNull();
  });

  it("slope: nearest lookup, geometry, focusCoords, and column/series keyOf/resolveKey", () => {
    expect(slopeDriver.defaultLookupMode).toBe("nearest");
    const s = prep(slopeDriver, {
      columns: ["2020", "2024"],
      series: [
        { name: "Alpha", values: [20, 45] },
        { name: "Beta", values: [40, 25] },
      ],
    });
    expect(slopeDriver.geometry!(s)).toBeNull();
    expect(slopeDriver.focusCoords!(s, 0)).toBeNull();

    const svg = makeSvg();
    slopeDriver.measureAndRender(s, env, svg, 31);
    const geom = slopeDriver.geometry!(s)!;
    for (let i = 0; i < 4; i++) {
      expectInsidePlot(slopeDriver.focusCoords!(s, i), geom.plot);
      const p = slopeDriver.readPoint(s, i)!.point;
      const key = slopeDriver.keyOf!(s, i);
      expect(key).toBe(p.column);
      expect(slopeDriver.resolveKey!(s, key!, p.seriesIndex)).toBe(i);
    }
    // Also resolves by exact series name.
    expect(slopeDriver.resolveKey!(s, "Beta")).toBe(2);
    expect(slopeDriver.resolveKey!(s, "Absent")).toBe(-1);
    expect(slopeDriver.focusCoords!(s, -1)).toBeNull();
    expect(slopeDriver.focusCoords!(s, 4)).toBeNull();

    slopeDriver.measureAndRender(s, tinyEnv, svg, 31);
    expect(slopeDriver.geometry!(s)).toBeNull();
    expect(slopeDriver.focusCoords!(s, 0)).toBeNull();
  });

  it("calendar: nearest lookup, geometry, cell rect focusCoords, and ISO date keyOf/resolveKey", () => {
    expect(calendarDriver.defaultLookupMode).toBe("nearest");
    const s = prep(calendarDriver, {
      startDate: "2025-01-01",
      endDate: "2025-01-14",
      dates: ["2025-01-01", "2025-01-05", "2025-01-14"],
      values: [3, 9, 5],
    });
    expect(calendarDriver.geometry!(s)).toBeNull();
    expect(calendarDriver.focusCoords!(s, 0)).toBeNull();

    const svg = makeSvg();
    calendarDriver.measureAndRender(s, env, svg, 31);
    const geom = calendarDriver.geometry!(s)!;
    for (let i = 0; i < 14; i++) {
      const fc = calendarDriver.focusCoords!(s, i);
      expectInsidePlot(fc, geom.plot);
      expect(fc.width).toBeGreaterThan(0);
      expect(fc.height).toBeGreaterThan(0);
      const key = calendarDriver.keyOf!(s, i);
      expect(calendarDriver.resolveKey!(s, key!)).toBe(i);
    }
    expect(calendarDriver.keyOf!(s, 4)).toBe("2025-01-05");
    expect(calendarDriver.resolveKey!(s, "2025-01-05")).toBe(4);
    expect(calendarDriver.resolveKey!(s, "2025-02-01")).toBe(-1);
    expect(calendarDriver.resolveKey!(s, "2025-02-30")).toBe(-1);
    expect(calendarDriver.resolveKey!(s, "bad")).toBe(-1);
    expect(calendarDriver.resolveKey!(s, 123)).toBe(-1);
    expect(calendarDriver.focusCoords!(s, -1)).toBeNull();
    expect(calendarDriver.focusCoords!(s, 14)).toBeNull();

    calendarDriver.measureAndRender(s, tinyEnv, svg, 31);
    expect(calendarDriver.geometry!(s)).toBeNull();
    expect(calendarDriver.focusCoords!(s, 0)).toBeNull();
  });

  it("cartesian: nearest lookup, linear & log-scale geometry (projectY/invertY), focusCoords, and multi-layer keyOf/resolveKey", () => {
    expect(cartesianDriver.defaultLookupMode).toBe("nearest");
    // 1. Log-scale multi-layer chart.
    const logState = prep(cartesianDriver, {
      yScale: "log",
      yDomain: [1, 1000],
      layers: [
        { kind: "line", name: "L0", x: [1, 2, 3], y: [1, 10, 1000] },
        { kind: "scatter", name: "L1", x: [1, 2, 3], y: [10, 100, 500] },
      ],
    });
    expect(cartesianDriver.geometry!(logState)).toBeNull();
    expect(cartesianDriver.focusCoords!(logState, 0)).toBeNull();

    const svg = makeSvg();
    cartesianDriver.measureAndRender(logState, env, svg, 31);
    const gLog = cartesianDriver.geometry!(logState)!;
    expect(gLog.yDomain).toEqual([1, 1000]);
    expect(gLog.projectY).toBeTypeOf("function");
    expect(gLog.invertY).toBeTypeOf("function");
    // Exact log round-trip.
    for (const v of [1, 10, 100, 1000]) {
      const py = gLog.projectY!(v);
      expect(py).toBeGreaterThanOrEqual(gLog.plot.top - 1e-6);
      expect(py).toBeLessThanOrEqual(gLog.plot.top + gLog.plot.height + 1e-6);
      expect(gLog.invertY!(py)).toBeCloseTo(v, 6);
    }
    expect(Number.isNaN(gLog.projectY!(0))).toBe(true);
    expect(Number.isNaN(gLog.projectY!(-5))).toBe(true);

    for (let i = 0; i < 6; i++) {
      const fc = cartesianDriver.focusCoords!(logState, i);
      expectInsidePlot(fc, gLog.plot);
      const p = cartesianDriver.readPoint(logState, i)!.point;
      const key = cartesianDriver.keyOf!(logState, i);
      expect(key).toBe(p.x);
      expect(cartesianDriver.resolveKey!(logState, key!, p.layerIndex)).toBe(i);
    }
    expect(cartesianDriver.resolveKey!(logState, 99)).toBe(-1);
    expect(cartesianDriver.focusCoords!(logState, -1)).toBeNull();
    expect(cartesianDriver.focusCoords!(logState, 6)).toBeNull();

    cartesianDriver.measureAndRender(logState, tinyEnv, svg, 31);
    expect(cartesianDriver.geometry!(logState)).toBeNull();
    expect(cartesianDriver.focusCoords!(logState, 0)).toBeNull();

    // 2. Mixed grouped (boxplot) + numeric (line) layers on linear scale.
    const mixed = prep(cartesianDriver, {
      layers: [
        {
          kind: "boxplot",
          name: "Dist",
          groups: [
            { label: "Control", values: [2, 4, 6, 8] },
            { label: "Treatment", values: [5, 7, 9, 11] },
          ],
        },
        { kind: "line", name: "Trend", x: [0, 1], y: [5, 8] },
      ],
    });
    cartesianDriver.measureAndRender(mixed, env, makeSvg(), 31);
    const gMix = cartesianDriver.geometry!(mixed)!;
    expect(gMix.projectY).toBeUndefined();
    expectInsidePlot(cartesianDriver.focusCoords!(mixed, 0), gMix.plot);
    expectInsidePlot(cartesianDriver.focusCoords!(mixed, 3), gMix.plot);
    expect(cartesianDriver.keyOf!(mixed, 1)).toBe("Treatment");
    expect(cartesianDriver.resolveKey!(mixed, "Treatment", 0)).toBe(1);
    expect(cartesianDriver.resolveKey!(mixed, "Treatment")).toBe(1);
    expect(cartesianDriver.keyOf!(mixed, 3)).toBe(1);
    // Numeric key falls back from boxplot layer 0 to line layer 1.
    expect(cartesianDriver.resolveKey!(mixed, 1, 0)).toBe(3);
    expect(cartesianDriver.resolveKey!(mixed, "Missing")).toBe(-1);
  });

  it("keyed sync links numeric cartesian charts (line <-> scatter <-> candlestick <-> histogram <-> cartesian)", async () => {
    const cLine = line(makeHost(), { data: { x: [10, 20, 30], series: [{ values: [1, 2, 3] }] } }, { size: { width: 400, height: 240 } });
    const cScatter = scatter(makeHost(), { series: [{ x: [10, 20, 30], y: [4, 5, 6] }] }, { size: { width: 400, height: 240 } });
    const cCandle = candlestick(makeHost(), {
      x: [10, 20, 30], open: [1, 2, 3], high: [3, 4, 5], low: [0.5, 1.5, 2.5], close: [2, 3, 4],
    }, { size: { width: 400, height: 240 } });
    const cHist = histogram(makeHost(), { values: [10, 12, 20, 22, 30], bins: 3 }, { size: { width: 400, height: 240 } });
    const cCart = cartesian(makeHost(), { layers: [{ kind: "line", x: [10, 20, 30], y: [2, 4, 6] }] }, { size: { width: 480, height: 280 } });

    await Promise.all([cLine.ready, cScatter.ready, cCandle.ready, cHist.ready, cCart.ready]);
    const group = syncCharts([cLine, cScatter, cCandle, cHist, cCart]);

    cLine.focus(1); // x = 20
    expect(cScatter.readout()?.point.x).toBe(20);
    expect(cCandle.readout()?.point.x).toBe(20);
    expect(cHist.readout()?.index).toBe(1);
    expect(cCart.readout()?.point.x).toBe(20);

    // Reverse sync: candlestick -> line & scatter.
    cCandle.focus(2); // x = 30
    expect(cLine.readout()?.point.x).toBe(30);
    expect(cScatter.readout()?.point.x).toBe(30);
    expect(cCart.readout()?.point.x).toBe(30);

    group.destroy();
    cLine.destroy();
    cScatter.destroy();
    cCandle.destroy();
    cHist.destroy();
    cCart.destroy();
  });

  it("keyed sync links categorical & date charts (horizontal bar <-> waterfall <-> lollipop <-> dumbbell <-> slope <-> bubble <-> heatmap & calendar)", async () => {
    const hBarHost = makeHost();
    const cBar = bar(hBarHost, {
      orientation: "horizontal",
      categories: ["Alpha", "Beta", "Gamma"],
      series: [{ values: [10, 30, 20] }],
    }, { size: { width: 400, height: 240 } });
    const cWater = waterfall(makeHost(), {
      steps: [{ label: "Alpha", value: 10 }, { label: "Beta", value: 20 }, { label: "Gamma", kind: "total" }],
    }, { size: { width: 400, height: 240 } });
    const cLolli = lollipop(makeHost(), {
      orientation: "horizontal",
      categories: ["Alpha", "Beta", "Gamma"],
      values: [10, 30, 20],
    }, { size: { width: 400, height: 240 } });
    const cDumb = dumbbell(makeHost(), {
      categories: ["Alpha", "Beta", "Gamma"],
      start: [5, 10, 15],
      end: [12, 28, 22],
    }, { size: { width: 400, height: 240 } });
    const cSlope = slope(makeHost(), {
      columns: ["Alpha", "Beta", "Gamma"],
      series: [{ name: "S1", values: [10, 30, 20] }],
    }, { size: { width: 400, height: 240 } });
    const cBubble = bubble(makeHost(), {
      series: [{ x: [1, 2, 3], y: [10, 30, 20], size: [4, 9, 6], labels: ["Alpha", "Beta", "Gamma"] }],
    }, { size: { width: 400, height: 240 } });
    const cHeat = heatmap(makeHost(), {
      yLabels: ["R1"],
      xLabels: ["Alpha", "Beta", "Gamma"],
      values: [1, 2, 3],
    }, { size: { width: 400, height: 240 } });

    await Promise.all([cBar.ready, cWater.ready, cLolli.ready, cDumb.ready, cSlope.ready, cBubble.ready, cHeat.ready]);
    const group = syncCharts([cBar, cWater, cLolli, cDumb, cSlope, cBubble, cHeat]);

    cBar.focus(1); // "Beta"
    expect(cWater.readout()?.point.label).toBe("Beta");
    expect(cLolli.readout()?.point.category).toBe("Beta");
    expect(cDumb.readout()?.point.category).toBe("Beta");
    expect(cSlope.readout()?.point.column).toBe("Beta");
    expect(cBubble.readout()?.point.x).toBe(2);
    expect(cHeat.readout()?.point.colLabel).toBe("Beta");

    // Verify shell renders a non-empty focus ring for horizontal bar.
    await new Promise((r) => setTimeout(r, 20));
    const rings = (hBarHost as unknown as DomNode).all((n) => n.getAttribute("data-axylo-transient") === "1");
    expect(rings.length).toBeGreaterThan(0);
    expect(rings[0]!.getAttribute("d")!.length).toBeGreaterThan(0);

    group.destroy();
    cBar.destroy();
    cWater.destroy();
    cLolli.destroy();
    cDumb.destroy();
    cSlope.destroy();
    cBubble.destroy();
    cHeat.destroy();

    // ISO date sync: bar <-> calendar.
    const cDateBar = bar(makeHost(), {
      categories: ["2025-03-01", "2025-03-02", "2025-03-03"],
      series: [{ values: [5, 10, 7] }],
    }, { size: { width: 400, height: 240 } });
    const cCal = calendar(makeHost(), {
      dates: ["2025-03-01", "2025-03-02", "2025-03-03"],
      values: [5, 10, 7],
    }, { size: { width: 400, height: 240 } });
    await Promise.all([cDateBar.ready, cCal.ready]);
    const dateGroup = syncCharts([cDateBar, cCal]);
    cDateBar.focus(2);
    expect(cCal.readout()?.point.date).toBe("2025-03-03");
    cCal.focus(0);
    expect(cDateBar.readout()?.point.category).toBe("2025-03-01");
    dateGroup.destroy();
    cDateBar.destroy();
    cCal.destroy();
  });
});
