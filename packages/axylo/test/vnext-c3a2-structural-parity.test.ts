import { resolve } from "node:path";
import { build } from "esbuild";
import { describe, expect, it } from "vitest";
import type { ChartDriver, DiagnosticSink, FocusCoords, RenderEnv } from "../src/shell/contracts";
import { donut, donutDriver } from "../src/charts/donut";
import { pie, pieDriver } from "../src/charts/pie";
import { radar, radarDriver } from "../src/charts/radar";
import { polarBar, polarBarDriver, rose } from "../src/charts/polar-bar";
import { gauge, gaugeDriver } from "../src/charts/gauge";
import { bullet, bulletDriver } from "../src/charts/bullet";
import { funnel, funnelDriver, pyramid } from "../src/charts/funnel";
import { treemap, treemapDriver } from "../src/charts/treemap";
import { sunburst, sunburstDriver } from "../src/charts/sunburst";
import { sankey, sankeyDriver } from "../src/charts/sankey";
import { chord, chordDriver } from "../src/charts/chord";
import { dendrogram, icicle, tree, treeDriver } from "../src/charts/tree";
import { graph, graphDriver } from "../src/charts/graph";
import { parallel, parallelDriver } from "../src/charts/parallel";
import { syncCharts } from "../src/sync";
import { tooltip } from "../src/features/tooltip";

class FakeEl {
  localName: string;
  tagName: string;
  attrs = new Map<string, string>();
  children: FakeEl[] = [];
  parentNode: FakeEl | null = null;
  textContent: string | null = "";
  style: Record<string, string> = {};
  hidden = false;
  isConnected = true;
  private _w = 400;
  private _h = 300;
  listeners = new Map<string, Set<(e: unknown) => void>>();
  constructor(public ownerDocument: FakeDoc, tag: string) {
    this.localName = tag;
    this.tagName = tag.toUpperCase();
  }
  get clientWidth(): number { return this._w; }
  set clientWidth(v: number) { this._w = v; }
  get clientHeight(): number { return this._h; }
  set clientHeight(v: number) { this._h = v; }
  get className(): string { return this.attrs.get("class") ?? ""; }
  set className(v: string) { this.attrs.set("class", v); }
  get id(): string { return this.attrs.get("id") ?? ""; }
  set id(v: string) { this.attrs.set("id", v); }
  get firstChild(): FakeEl | null { return this.children[0] ?? null; }
  get lastElementChild(): FakeEl | null { return this.children[this.children.length - 1] ?? null; }
  get parentElement(): FakeEl | null { return this.parentNode; }
  setAttribute(k: string, v: string): void { this.attrs.set(k, v); }
  getAttribute(k: string): string | null { return this.attrs.get(k) ?? null; }
  hasAttribute(k: string): boolean { return this.attrs.has(k); }
  removeAttribute(k: string): void { this.attrs.delete(k); }
  append(...nodes: FakeEl[]): void { for (const n of nodes) this.insertBefore(n, null); }
  appendChild(n: FakeEl): FakeEl { return this.insertBefore(n, null); }
  insertBefore(n: FakeEl, ref: FakeEl | null): FakeEl {
    if (n.parentNode) n.remove();
    n.parentNode = this;
    const i = ref ? this.children.indexOf(ref) : -1;
    if (i >= 0) this.children.splice(i, 0, n);
    else this.children.push(n);
    return n;
  }
  remove(): void {
    if (!this.parentNode) return;
    const i = this.parentNode.children.indexOf(this);
    if (i >= 0) this.parentNode.children.splice(i, 1);
    this.parentNode = null;
  }
  addEventListener(type: string, fn: (e: unknown) => void): void {
    let s = this.listeners.get(type);
    if (!s) this.listeners.set(type, (s = new Set()));
    s.add(fn);
  }
  removeEventListener(type: string, fn: (e: unknown) => void): void {
    this.listeners.get(type)?.delete(fn);
  }
  dispatch(type: string, event: Record<string, unknown>): void {
    for (const fn of [...(this.listeners.get(type) ?? [])]) {
      if (typeof fn === "function") fn(event);
      else (fn as unknown as { handleEvent(e: unknown): void }).handleEvent(event);
    }
  }
  closest(sel: string): FakeEl | null {
    let cur: FakeEl | null = this;
    while (cur) {
      if (cur.localName === sel) return cur;
      cur = cur.parentNode;
    }
    return null;
  }
  getBoundingClientRect(): { left: number; top: number; width: number; height: number } {
    return { left: 0, top: 0, width: this._w, height: this._h };
  }
  focus(): void {}
  find(pred: (el: FakeEl) => boolean): FakeEl[] {
    const out: FakeEl[] = [];
    const walk = (n: FakeEl): void => {
      if (pred(n)) out.push(n);
      for (const c of n.children) walk(c);
    };
    walk(this);
    return out;
  }
}

class FakeDoc {
  documentElement: FakeEl;
  defaultView: Record<string, unknown>;
  constructor() {
    this.documentElement = new FakeEl(this, "html");
    this.documentElement.attrs.set("lang", "en");
    this.defaultView = {
      devicePixelRatio: 1,
      getComputedStyle: () => ({ getPropertyValue: () => "1" }),
      ResizeObserver: class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
      requestAnimationFrame: (cb: () => void) => setTimeout(cb, 0) as unknown as number,
      cancelAnimationFrame: (id: number) => clearTimeout(id),
      addEventListener() {},
      removeEventListener() {},
    };
  }
  createElement(tag: string): FakeEl { return new FakeEl(this, tag); }
  createElementNS(_ns: string, tag: string): FakeEl { return new FakeEl(this, tag); }
}

const sink: DiagnosticSink = { report() {} };
const env: RenderEnv = { width: 400, height: 300, locale: "en", theme: { values: {}, forcedColors: false } };
const tinyEnv: RenderEnv = { width: 0, height: 0, locale: "en", theme: { values: {}, forcedColors: false } };
const narrowEnv: RenderEnv = { width: 10, height: 10, locale: "en", theme: { values: {}, forcedColors: false } };

const makeSvg = (): SVGSVGElement => new FakeDoc().createElementNS("http://www.w3.org/2000/svg", "svg") as unknown as SVGSVGElement;
const makeHost = (): HTMLElement => new FakeDoc().createElement("div") as unknown as HTMLElement;

const prep = <O, S, P>(driver: ChartDriver<O, S, P>, options: NoInfer<O>): S => {
  const res = driver.prepare(options, sink);
  if (!res.ok) throw new Error(`${driver.kind} rejected test fixture`);
  return res.state;
};

const expectFiniteFocus = (fc: FocusCoords | null, expectRect = false): FocusCoords => {
  expect(fc).not.toBeNull();
  const c = fc!;
  expect(Number.isFinite(c.x)).toBe(true);
  expect(Number.isFinite(c.y)).toBe(true);
  if (expectRect) {
    expect(c.width).toBeGreaterThan(0);
    expect(c.height).toBeGreaterThan(0);
    expect(Number.isFinite(c.width! + c.height!)).toBe(true);
  } else {
    expect(c.r).toBeGreaterThan(0);
  }
  return c;
};

const expectValidPlot = (geom: ReturnType<NonNullable<ChartDriver<unknown, unknown, unknown>["geometry"]>>): void => {
  expect(geom).not.toBeNull();
  const { left, top, width, height } = geom!.plot;
  expect(Number.isFinite(left + top + width + height)).toBe(true);
  expect(width).toBeGreaterThan(0);
  expect(height).toBeGreaterThan(0);
};

describe("C3-A2 v2 ChartDriver parity: polar & funnel drivers", () => {
  it("donut & pie: geometry, mid-radius/mid-angle focusCoords, Other key, tiny-plot safety", () => {
    for (const drv of [donutDriver, pieDriver]) {
      expect(drv.defaultLookupMode).toBe("nearest");
      const slices = Array.from({ length: 10 }, (_, i) => ({ label: `S${i + 1}`, value: (10 - i) * 10 }));
      const s = prep(drv, { data: slices });
      expect(drv.geometry!(s)).toBeNull();
      expect(drv.focusCoords!(s, 0)).toBeNull();

      drv.measureAndRender(s, env, makeSvg(), 31);
      expectValidPlot(drv.geometry!(s));
      const fc0 = expectFiniteFocus(drv.focusCoords!(s, 0));
      expect(fc0.r).toBe(6);
      // Grouped Other slice sits at index slices.length (10)
      expect(drv.keyOf!(s, 0)).toBe("S1");
      expect(drv.keyOf!(s, 10)).toBe("Other");
      expect(drv.resolveKey!(s, "S1")).toBe(0);
      expect(drv.resolveKey!(s, "Other")).toBe(10);
      expect(drv.resolveKey!(s, "Missing")).toBe(-1);
      expect(drv.keyOf!(s, -1)).toBeNull();
      expect(drv.keyOf!(s, 1.5)).toBeNull();
      expect(drv.focusCoords!(s, -1)).toBeNull();
      expect(drv.focusCoords!(s, 99)).toBeNull();
      // Folded slice (index 9 is inside Other, not drawn individually) returns null for focusCoords
      expect(drv.focusCoords!(s, 9)).toBeNull();
      // Other slice itself has drawn focusCoords
      expectFiniteFocus(drv.focusCoords!(s, 10));

      // Tiny plot returns null
      drv.measureAndRender(s, tinyEnv, makeSvg(), 31);
      expect(drv.geometry!(s)).toBeNull();
      expect(drv.focusCoords!(s, 0)).toBeNull();
    }
  });

  it("radar: geometry, vertex focusCoords, axis keyOf & resolveKey with seriesIndex", () => {
    expect(radarDriver.defaultLookupMode).toBe("nearest");
    const s = prep(radarDriver, {
      axes: ["Speed", "Power", "Range", "Armor"],
      series: [
        { name: "Alpha", values: [80, 60, 70, 90] },
        { name: "Beta", values: [50, NaN, 90, 40] },
      ],
    });
    expect(radarDriver.geometry!(s)).toBeNull();
    expect(radarDriver.focusCoords!(s, 0)).toBeNull();

    radarDriver.measureAndRender(s, env, makeSvg(), 31);
    expectValidPlot(radarDriver.geometry!(s));
    const fc0 = expectFiniteFocus(radarDriver.focusCoords!(s, 0));
    // Axis 0 is at 12 o'clock: x === cx === 200, y < cy === 150
    expect(fc0.x).toBeCloseTo(200, 3);
    expect(fc0.y).toBeLessThan(150);
    // NaN vertex (series 1, axis 1 -> index 5) returns null
    expect(radarDriver.focusCoords!(s, 5)).toBeNull();
    // Valid vertex on series 1, axis 2 -> index 6
    expectFiniteFocus(radarDriver.focusCoords!(s, 6));

    expect(radarDriver.keyOf!(s, 2)).toBe("Range");
    expect(radarDriver.keyOf!(s, 6)).toBe("Range");
    expect(radarDriver.resolveKey!(s, "Range")).toBe(2);
    expect(radarDriver.resolveKey!(s, "Range", 1)).toBe(6);
    expect(radarDriver.resolveKey!(s, "Range", 99)).toBe(6);
    expect(radarDriver.resolveKey!(s, "Absent")).toBe(-1);

    radarDriver.measureAndRender(s, narrowEnv, makeSvg(), 31);
    expect(radarDriver.geometry!(s)).toBeNull();
    expect(radarDriver.focusCoords!(s, 0)).toBeNull();
  });

  it("polar-bar (radial, rose, stacked): geometry, wedge midpoint focusCoords, category keyOf & resolveKey", () => {
    expect(polarBarDriver.defaultLookupMode).toBe("nearest");
    for (const mode of ["radial", "rose", "stacked"] as const) {
      const s = prep(polarBarDriver, {
        mode,
        categories: ["North", "East", "South", "West"],
        series: [
          { name: "S1", values: [10, 20, 30, 0] },
          { name: "S2", values: [15, 25, 35, 10] },
        ],
      });
      expect(polarBarDriver.geometry!(s)).toBeNull();
      expect(polarBarDriver.focusCoords!(s, 0)).toBeNull();

      polarBarDriver.measureAndRender(s, env, makeSvg(), 31);
      expectValidPlot(polarBarDriver.geometry!(s));
      expectFiniteFocus(polarBarDriver.focusCoords!(s, 0));
      expectFiniteFocus(polarBarDriver.focusCoords!(s, 3));
      // Zero-value wedge (West, S1 -> index 6) has no drawn wedge -> null
      expect(polarBarDriver.focusCoords!(s, 6)).toBeNull();

      expect(polarBarDriver.keyOf!(s, 2)).toBe("East");
      expect(polarBarDriver.keyOf!(s, 3)).toBe("East");
      expect(polarBarDriver.resolveKey!(s, "East")).toBe(2);
      expect(polarBarDriver.resolveKey!(s, "East", 1)).toBe(3);
      expect(polarBarDriver.resolveKey!(s, "Missing")).toBe(-1);

      polarBarDriver.measureAndRender(s, narrowEnv, makeSvg(), 31);
      expect(polarBarDriver.geometry!(s)).toBeNull();
      expect(polarBarDriver.focusCoords!(s, 0)).toBeNull();
    }
  });

  it("gauge: geometry, arc tip/target/zone focusCoords, label/band keyOf & resolveKey", () => {
    expect(gaugeDriver.defaultLookupMode).toBe("nearest");
    const s = prep(gaugeDriver, {
      label: "CPU",
      value: 72,
      min: 0,
      max: 100,
      target: 85,
      zones: [
        { from: 0, to: 50, label: "Healthy" },
        { from: 50, to: 100, label: "Warning" },
      ],
    });
    expect(gaugeDriver.geometry!(s)).toBeNull();
    expect(gaugeDriver.focusCoords!(s, 0)).toBeNull();

    gaugeDriver.measureAndRender(s, env, makeSvg(), 31);
    expectValidPlot(gaugeDriver.geometry!(s));
    for (let i = 0; i < 4; i++) expectFiniteFocus(gaugeDriver.focusCoords!(s, i));
    expect(gaugeDriver.focusCoords!(s, 4)).toBeNull();

    expect(gaugeDriver.keyOf!(s, 0)).toBe("CPU");
    expect(gaugeDriver.keyOf!(s, 1)).toBe("Target");
    expect(gaugeDriver.keyOf!(s, 2)).toBe("Healthy");
    expect(gaugeDriver.keyOf!(s, 3)).toBe("Warning");
    expect(gaugeDriver.resolveKey!(s, "CPU")).toBe(0);
    expect(gaugeDriver.resolveKey!(s, "Value")).toBe(0);
    expect(gaugeDriver.resolveKey!(s, "Target")).toBe(1);
    expect(gaugeDriver.resolveKey!(s, "Warning")).toBe(3);
    expect(gaugeDriver.resolveKey!(s, "Unknown")).toBe(-1);

    gaugeDriver.measureAndRender(s, narrowEnv, makeSvg(), 31);
    expect(gaugeDriver.geometry!(s)).toBeNull();
    expect(gaugeDriver.focusCoords!(s, 0)).toBeNull();
  });

  it("bullet (horizontal & vertical): geometry, measure bar end focusCoords, exact item label keys", () => {
    expect(bulletDriver.defaultLookupMode).toBe("nearest");
    for (const orientation of ["horizontal", "vertical"] as const) {
      const s = prep(bulletDriver, {
        orientation,
        items: [
          { label: "Revenue", value: 75, target: 90, max: 100, ranges: [50, 80, 100] },
          { label: "Profit", value: 40, target: 60, max: 100, ranges: [30, 70, 100] },
        ],
      });
      expect(bulletDriver.geometry!(s)).toBeNull();
      expect(bulletDriver.focusCoords!(s, 0)).toBeNull();

      bulletDriver.measureAndRender(s, env, makeSvg(), 31);
      expectValidPlot(bulletDriver.geometry!(s));
      const fc0 = expectFiniteFocus(bulletDriver.focusCoords!(s, 0));
      const fc1 = expectFiniteFocus(bulletDriver.focusCoords!(s, 1));
      if (orientation === "horizontal") expect(fc0.x).toBeGreaterThan(fc1.x);
      else expect(fc0.y).toBeLessThan(fc1.y);

      expect(bulletDriver.keyOf!(s, 0)).toBe("Revenue");
      expect(bulletDriver.keyOf!(s, 1)).toBe("Profit");
      expect(bulletDriver.resolveKey!(s, "Profit")).toBe(1);
      expect(bulletDriver.resolveKey!(s, "Other")).toBe(-1);

      bulletDriver.measureAndRender(s, narrowEnv, makeSvg(), 31);
      expect(bulletDriver.geometry!(s)).toBeNull();
      expect(bulletDriver.focusCoords!(s, 0)).toBeNull();
    }
  });

  it("funnel & pyramid: geometry, stage center focusCoords, stage name keyOf & resolveKey", () => {
    expect(funnelDriver.defaultLookupMode).toBe("nearest");
    for (const mode of ["funnel", "pyramid"] as const) {
      const s = prep(funnelDriver, {
        mode,
        stages: [
          { name: "Visits", value: 1000 },
          { name: "Signups", value: 400 },
          { name: "Paid", value: 120 },
        ],
      });
      expect(funnelDriver.geometry!(s)).toBeNull();
      expect(funnelDriver.focusCoords!(s, 0)).toBeNull();

      funnelDriver.measureAndRender(s, env, makeSvg(), 31);
      expectValidPlot(funnelDriver.geometry!(s));
      const fc0 = expectFiniteFocus(funnelDriver.focusCoords!(s, 0));
      const fc2 = expectFiniteFocus(funnelDriver.focusCoords!(s, 2));
      expect(fc0.x).toBeCloseTo(fc2.x, 3);
      expect(fc2.y).toBeGreaterThan(fc0.y);

      expect(funnelDriver.keyOf!(s, 1)).toBe("Signups");
      expect(funnelDriver.resolveKey!(s, "Paid")).toBe(2);
      expect(funnelDriver.resolveKey!(s, "Missing")).toBe(-1);

      funnelDriver.measureAndRender(s, narrowEnv, makeSvg(), 31);
      expect(funnelDriver.geometry!(s)).toBeNull();
      expect(funnelDriver.focusCoords!(s, 0)).toBeNull();
    }
  });
});

describe("C3-A2 v2 ChartDriver parity: hierarchy, flow, network & parallel drivers", () => {
  const treeData = {
    label: "Total",
    children: [
      {
        label: "North",
        children: [
          { label: "Alpha", value: 40 },
          { label: "Beta", value: 60 },
        ],
      },
      { label: "Gamma", value: 100 },
    ],
  };

  it("treemap & sunburst: geometry, rect vs arc focusCoords, drill-aware resolveKey, hidden/tiny null safety", () => {
    expect(treemapDriver.defaultLookupMode).toBe("nearest");
    expect(sunburstDriver.defaultLookupMode).toBe("nearest");

    // Treemap
    const ts = prep(treemapDriver, { data: treeData });
    expect(treemapDriver.geometry!(ts)).toBeNull();
    expect(treemapDriver.focusCoords!(ts, 0)).toBeNull();

    treemapDriver.measureAndRender(ts, env, makeSvg(), 31);
    expectValidPlot(treemapDriver.geometry!(ts));
    const rootRect = expectFiniteFocus(treemapDriver.focusCoords!(ts, 0), true);
    expect(rootRect.width).toBe(400);
    expect(rootRect.height).toBe(300);
    const alphaIdx = treemapDriver.resolveKey!(ts, "Alpha");
    expect(alphaIdx).toBeGreaterThan(0);
    expect(treemapDriver.keyOf!(ts, alphaIdx)).toBe("Alpha");
    expectFiniteFocus(treemapDriver.focusCoords!(ts, alphaIdx), true);
    expect(treemapDriver.resolveKey!(ts, "Missing")).toBe(-1);

    // Drill into North (index 1): Gamma is outside drilled subtree -> resolveKey returns -1
    const northIdx = treemapDriver.resolveKey!(ts, "North");
    treemapDriver.navigate(ts, northIdx, "Enter");
    expect(treemapDriver.geometry!(ts)).toBeNull();
    expect(treemapDriver.focusCoords!(ts, northIdx)).toBeNull();
    expect(treemapDriver.resolveKey!(ts, "Gamma")).toBe(-1);
    expect(treemapDriver.resolveKey!(ts, "Alpha")).toBe(alphaIdx);
    treemapDriver.measureAndRender(ts, env, makeSvg(), 31);
    expectFiniteFocus(treemapDriver.focusCoords!(ts, alphaIdx), true);

    // Tiny plot (0x0) returns null
    treemapDriver.measureAndRender(ts, tinyEnv, makeSvg(), 31);
    expect(treemapDriver.geometry!(ts)).toBeNull();
    expect(treemapDriver.focusCoords!(ts, alphaIdx)).toBeNull();

    // Sunburst
    const ss = prep(sunburstDriver, { data: treeData });
    expect(sunburstDriver.geometry!(ss)).toBeNull();
    expect(sunburstDriver.focusCoords!(ss, 0)).toBeNull();

    sunburstDriver.measureAndRender(ss, env, makeSvg(), 31);
    expectValidPlot(sunburstDriver.geometry!(ss));
    const rootDot = expectFiniteFocus(sunburstDriver.focusCoords!(ss, 0));
    expect(rootDot.x).toBeCloseTo(200, 3);
    expect(rootDot.y).toBeCloseTo(150, 3);
    expect(rootDot.r).toBe(6);
    const sGamma = sunburstDriver.resolveKey!(ss, "Gamma");
    expect(sGamma).toBeGreaterThan(0);
    const gammaDot = expectFiniteFocus(sunburstDriver.focusCoords!(ss, sGamma));
    expect(gammaDot.r).toBe(6);
    expect(Math.hypot(gammaDot.x - 200, gammaDot.y - 150)).toBeGreaterThan(10);

    sunburstDriver.measureAndRender(ss, tinyEnv, makeSvg(), 31);
    expect(sunburstDriver.geometry!(ss)).toBeNull();
    expect(sunburstDriver.focusCoords!(ss, sGamma)).toBeNull();
  });

  it("sankey: geometry, node rect & ribbon midpoint focusCoords, node id/label & source->target keys", () => {
    expect(sankeyDriver.defaultLookupMode).toBe("nearest");
    const s = prep(sankeyDriver, {
      nodes: [
        { id: "src", label: "Source" },
        { id: "mid", label: "Middle" },
        { id: "dst", label: "Target" },
      ],
      links: [
        { source: "src", target: "mid", value: 60 },
        { source: "mid", target: "dst", value: 60 },
      ],
    });
    expect(sankeyDriver.geometry!(s)).toBeNull();
    expect(sankeyDriver.focusCoords!(s, 0)).toBeNull();

    sankeyDriver.measureAndRender(s, env, makeSvg(), 31);
    expectValidPlot(sankeyDriver.geometry!(s));
    expectFiniteFocus(sankeyDriver.focusCoords!(s, 0), true);
    const linkFc = expectFiniteFocus(sankeyDriver.focusCoords!(s, 3));
    expect(linkFc.r).toBe(5);
    // Ribbon midpoint must hit the exact same link index in sankeyLookup!
    expect(sankeyDriver.createLookup!(s).hit(linkFc.x, linkFc.y)?.index).toBe(3);

    expect(sankeyDriver.keyOf!(s, 0)).toBe("src");
    expect(sankeyDriver.keyOf!(s, 3)).toBe("src->mid");
    expect(sankeyDriver.resolveKey!(s, "src")).toBe(0);
    expect(sankeyDriver.resolveKey!(s, "Source")).toBe(0);
    expect(sankeyDriver.resolveKey!(s, "src->mid")).toBe(3);
    expect(sankeyDriver.resolveKey!(s, "Middle->Target")).toBe(4);
    expect(sankeyDriver.resolveKey!(s, "nope->nope")).toBe(-1);

    sankeyDriver.measureAndRender(s, narrowEnv, makeSvg(), 31);
    expect(sankeyDriver.geometry!(s)).toBeNull();
    expect(sankeyDriver.focusCoords!(s, 0)).toBeNull();
  });

  it("chord: geometry, group arc & chord midpoint focusCoords, group & source->target keys", () => {
    expect(chordDriver.defaultLookupMode).toBe("nearest");
    const s = prep(chordDriver, {
      labels: ["East", "West", "South"],
      matrix: [
        [0, 30, 10],
        [20, 0, 15],
        [5, 10, 0],
      ],
    });
    expect(chordDriver.geometry!(s)).toBeNull();
    expect(chordDriver.focusCoords!(s, 0)).toBeNull();

    chordDriver.measureAndRender(s, env, makeSvg(), 31);
    expectValidPlot(chordDriver.geometry!(s));
    const grpFc = expectFiniteFocus(chordDriver.focusCoords!(s, 0));
    expect(grpFc.r).toBe(6);
    const chordFc = expectFiniteFocus(chordDriver.focusCoords!(s, 3));
    expect(chordFc.r).toBe(5);

    expect(chordDriver.keyOf!(s, 1)).toBe("West");
    expect(chordDriver.keyOf!(s, 3)).toBe("East->West");
    expect(chordDriver.resolveKey!(s, "West")).toBe(1);
    expect(chordDriver.resolveKey!(s, "East->West")).toBe(3);
    expect(chordDriver.resolveKey!(s, "East->Missing")).toBe(-1);

    chordDriver.measureAndRender(s, narrowEnv, makeSvg(), 31);
    expect(chordDriver.geometry!(s)).toBeNull();
    expect(chordDriver.focusCoords!(s, 0)).toBeNull();
  });

  it("tree, dendrogram, icicle: geometry, circle vs rect focusCoords, node keyOf & resolveKey", () => {
    expect(treeDriver.defaultLookupMode).toBe("nearest");
    for (const layout of ["tree", "dendrogram", "icicle"] as const) {
      const s = prep(treeDriver, { data: treeData, layout });
      expect(treeDriver.geometry!(s)).toBeNull();
      expect(treeDriver.focusCoords!(s, 0)).toBeNull();

      treeDriver.measureAndRender(s, env, makeSvg(), 31);
      expectValidPlot(treeDriver.geometry!(s));
      const idx = treeDriver.resolveKey!(s, "Beta");
      expect(idx).toBeGreaterThan(0);
      expect(treeDriver.keyOf!(s, idx)).toBe("Beta");
      expectFiniteFocus(treeDriver.focusCoords!(s, idx), layout === "icicle");
      expect(treeDriver.resolveKey!(s, "Absent")).toBe(-1);

      treeDriver.measureAndRender(s, narrowEnv, makeSvg(), 31);
      expect(treeDriver.geometry!(s)).toBeNull();
      expect(treeDriver.focusCoords!(s, idx)).toBeNull();
    }
  });

  it("graph: geometry, node (r = nodeR + 3) & edge midpoint focusCoords, id & source->target keys", () => {
    expect(graphDriver.defaultLookupMode).toBe("nearest");
    const s = prep(graphDriver, {
      layout: "fixed",
      nodes: [
        { id: "a", label: "Alpha", x: 0, y: 0 },
        { id: "b", label: "Beta", x: 10, y: 10 },
      ],
      edges: [
        { source: "a", target: "b" },
        { source: "a", target: "a" },
      ],
    });
    expect(graphDriver.geometry!(s)).toBeNull();
    expect(graphDriver.focusCoords!(s, 0)).toBeNull();

    graphDriver.measureAndRender(s, env, makeSvg(), 31);
    expectValidPlot(graphDriver.geometry!(s));
    const n0 = expectFiniteFocus(graphDriver.focusCoords!(s, 0));
    const n1 = expectFiniteFocus(graphDriver.focusCoords!(s, 1));
    expect(n0.r).toBe(8); // RADIUS (5) + 3
    const e0 = expectFiniteFocus(graphDriver.focusCoords!(s, 2));
    expect(e0.x).toBeCloseTo((n0.x + n1.x) / 2, 3);
    expect(e0.y).toBeCloseTo((n0.y + n1.y) / 2, 3);
    // Self-loop midpoint
    expectFiniteFocus(graphDriver.focusCoords!(s, 3));

    expect(graphDriver.keyOf!(s, 0)).toBe("a");
    expect(graphDriver.keyOf!(s, 2)).toBe("a->b");
    expect(graphDriver.keyOf!(s, 3)).toBe("a->a");
    expect(graphDriver.resolveKey!(s, "a")).toBe(0);
    expect(graphDriver.resolveKey!(s, "Beta")).toBe(1);
    expect(graphDriver.resolveKey!(s, "a->b")).toBe(2);
    expect(graphDriver.resolveKey!(s, "Alpha->Beta")).toBe(2);
    expect(graphDriver.resolveKey!(s, "b->a")).toBe(-1);

    graphDriver.measureAndRender(s, narrowEnv, makeSvg(), 31);
    expect(graphDriver.geometry!(s)).toBeNull();
    expect(graphDriver.focusCoords!(s, 0)).toBeNull();
  });

  it("parallel: geometry, focused & first-valid-axis focusCoords, row keyOf & brush-aware resolveKey", () => {
    expect(parallelDriver.defaultLookupMode).toBe("nearest");
    const s = prep(parallelDriver, {
      names: ["Alpha", "Beta", "Gamma"],
      dimensions: [
        { label: "D1", values: [10, NaN, 30] },
        { label: "D2", values: [100, 200, 300] },
        { label: "D3", values: [1, 2, 3] },
      ],
    });
    expect(parallelDriver.geometry!(s)).toBeNull();
    expect(parallelDriver.focusCoords!(s, 0)).toBeNull();

    parallelDriver.measureAndRender(s, env, makeSvg(), 31);
    expectValidPlot(parallelDriver.geometry!(s));
    const fc0 = expectFiniteFocus(parallelDriver.focusCoords!(s, 0));
    expect(fc0.r).toBe(5);
    // Row 1 ("Beta") has NaN on D1 (index 3 = row 1, axis 0): falls back to first valid axis D2 (axis 1)!
    const fcGap = expectFiniteFocus(parallelDriver.focusCoords!(s, 3));
    const fcD2 = expectFiniteFocus(parallelDriver.focusCoords!(s, 4));
    expect(fcGap.x).toBeCloseTo(fcD2.x, 3);
    expect(fcGap.y).toBeCloseTo(fcD2.y, 3);

    expect(parallelDriver.keyOf!(s, 0)).toBe("Alpha");
    expect(parallelDriver.keyOf!(s, 4)).toBe("Beta");
    expect(parallelDriver.resolveKey!(s, "Gamma")).toBe(6);
    expect(parallelDriver.resolveKey!(s, 2)).toBe(6);
    expect(parallelDriver.resolveKey!(s, "Absent")).toBe(-1);

    // Brushed out row returns -1
    const brushed = prep(parallelDriver, {
      names: ["Alpha", "Beta", "Gamma"],
      dimensions: [
        { label: "D1", values: [10, 20, 30] },
        { label: "D2", values: [100, 200, 300] },
      ],
      brushes: { 0: [15, 25] },
    });
    expect(parallelDriver.resolveKey!(brushed, "Beta")).toBe(0);
    expect(parallelDriver.resolveKey!(brushed, "Alpha")).toBe(-1);
    expect(parallelDriver.resolveKey!(brushed, 0)).toBe(-1);

    parallelDriver.measureAndRender(s, narrowEnv, makeSvg(), 31);
    expect(parallelDriver.geometry!(s)).toBeNull();
    expect(parallelDriver.focusCoords!(s, 0)).toBeNull();
  });
});

describe("C3-A2 shell focus rings, keyed cross-chart sync, tooltip & bare imports", () => {
  it("cross-chart keyed sync aligns donut <-> funnel <-> treemap <-> polarBar <-> bullet <-> parallel by label", async () => {
    const h1 = makeHost(), h2 = makeHost(), h3 = makeHost(), h4 = makeHost(), h5 = makeHost(), h6 = makeHost();
    const cDonut = donut(h1, {
      data: [
        { label: "Alpha", value: 40 },
        { label: "Beta", value: 35 },
        { label: "Gamma", value: 25 },
      ],
    }, { size: { width: 400, height: 300 } });
    // Intentionally different ordering on funnel, treemap, polarBar, bullet, parallel!
    const cFunnel = funnel(h2, {
      stages: [
        { name: "Gamma", value: 100 },
        { name: "Alpha", value: 60 },
        { name: "Beta", value: 20 },
      ],
    }, { size: { width: 400, height: 300 } });
    const cTreemap = treemap(h3, {
      data: {
        label: "All",
        children: [
          { label: "Beta", value: 35 },
          { label: "Gamma", value: 25 },
          { label: "Alpha", value: 40 },
        ],
      },
    }, { size: { width: 400, height: 300 } });
    const cPolar = polarBar(h4, {
      categories: ["Gamma", "Beta", "Alpha"],
      values: [25, 35, 40],
    }, { size: { width: 400, height: 300 } });
    const cBullet = bullet(h5, {
      items: [
        { label: "Beta", value: 35, max: 100 },
        { label: "Alpha", value: 40, max: 100 },
      ],
    }, { size: { width: 400, height: 300 } });
    const cParallel = parallel(h6, {
      names: ["Gamma", "Alpha", "Beta"],
      dimensions: [
        { label: "A", values: [1, 2, 3] },
        { label: "B", values: [10, 20, 30] },
      ],
    }, { size: { width: 400, height: 300 } });

    await Promise.all([cDonut.ready, cFunnel.ready, cTreemap.ready, cPolar.ready, cBullet.ready, cParallel.ready]);
    const group = syncCharts([cDonut, cFunnel, cTreemap, cPolar, cBullet, cParallel]);

    // Focus "Beta" (index 1) on donut -> all 5 peers sync to "Beta" at their own indices!
    cDonut.focus(1);
    expect(cDonut.readout()?.point.label).toBe("Beta");
    expect(cFunnel.readout()?.point.name).toBe("Beta");
    expect(cTreemap.readout()?.point.label).toBe("Beta");
    expect(cPolar.readout()?.point.categoryName).toBe("Beta");
    expect(cBullet.readout()?.point.label).toBe("Beta");
    expect(cParallel.readout()?.point.name).toBe("Beta");

    // Focus "Gamma" (absent in bullet!) on treemap -> funnel, donut, polar, parallel move to Gamma; bullet stays on Beta!
    const gammaTreemapIdx = treemapDriver.resolveKey!(
      (await import("../src/shell/runtime")).internalsOf(cTreemap)!.state() as never,
      "Gamma",
    );
    cTreemap.focus(gammaTreemapIdx);
    expect(cDonut.readout()?.point.label).toBe("Gamma");
    expect(cFunnel.readout()?.point.name).toBe("Gamma");
    expect(cPolar.readout()?.point.categoryName).toBe("Gamma");
    expect(cParallel.readout()?.point.name).toBe("Gamma");
    expect(cBullet.readout()?.point.label).toBe("Beta");

    // Wait one rAF so focus rings repaint and verify .axylo-overlay transient focus paths are populated
    await new Promise((r) => setTimeout(r, 20));
    for (const host of [h1, h2, h3, h4, h5, h6]) {
      const rings = (host as unknown as FakeEl).find((el) => el.getAttribute("data-axylo-transient") === "1");
      expect(rings.length).toBeGreaterThan(0);
      expect(rings[0]!.getAttribute("d")!.length).toBeGreaterThan(0);
    }

    group.destroy();
    for (const c of [cDonut, cFunnel, cTreemap, cPolar, cBullet, cParallel]) c.destroy();
  });

  it("all remaining mounted presets (pie, rose, radar, gauge, pyramid, sunburst, sankey, chord, tree, dendrogram, icicle, graph) paint focus rings & work with tooltip", async () => {
    const mounts = [
      pie(makeHost(), { data: [{ label: "A", value: 10 }, { label: "B", value: 20 }] }, { size: { width: 320, height: 240 }, features: [tooltip()] }),
      rose(makeHost(), { categories: ["N", "E", "S"], values: [10, 20, 30] }, { size: { width: 320, height: 240 }, features: [tooltip()] }),
      radar(makeHost(), { axes: ["A", "B", "C"], series: [{ values: [10, 20, 30] }] }, { size: { width: 320, height: 240 }, features: [tooltip()] }),
      gauge(makeHost(), { value: 65, target: 80, zones: [{ from: 0, to: 100, label: "All" }] }, { size: { width: 320, height: 240 }, features: [tooltip()] }),
      pyramid(makeHost(), { stages: [{ name: "Top", value: 50 }, { name: "Bottom", value: 100 }] }, { size: { width: 320, height: 240 }, features: [tooltip()] }),
      sunburst(makeHost(), { data: { label: "R", children: [{ label: "A", value: 10 }, { label: "B", value: 20 }] } }, { size: { width: 320, height: 240 }, features: [tooltip()] }),
      sankey(makeHost(), { links: [{ source: "A", target: "B", value: 10 }] }, { size: { width: 320, height: 240 }, features: [tooltip()] }),
      chord(makeHost(), { labels: ["A", "B"], matrix: [[0, 10], [5, 0]] }, { size: { width: 320, height: 240 }, features: [tooltip()] }),
      tree(makeHost(), { data: { label: "R", children: [{ label: "A", value: 10 }] } }, { size: { width: 320, height: 240 }, features: [tooltip()] }),
      dendrogram(makeHost(), { data: { label: "R", children: [{ label: "A", value: 10 }] } }, { size: { width: 320, height: 240 }, features: [tooltip()] }),
      icicle(makeHost(), { data: { label: "R", children: [{ label: "A", value: 10 }] } }, { size: { width: 320, height: 240 }, features: [tooltip()] }),
      graph(makeHost(), { nodes: [{ id: "a" }, { id: "b" }], edges: [{ source: "a", target: "b" }] }, { size: { width: 320, height: 240 }, features: [tooltip()] }),
    ];
    await Promise.all(mounts.map((c) => c.ready));
    for (const c of mounts) c.focus(0);
    await new Promise((r) => setTimeout(r, 20));
    const { internalsOf } = await import("../src/shell/runtime");
    for (const c of mounts) {
      const inner = internalsOf(c)!;
      expect(inner.hasKeys).toBe(true);
      expect(inner.host.defaultLookupMode).toBe("nearest");
      expectValidPlot(inner.host.geometry!());
      const rings = (inner.svg as unknown as FakeEl).find((el) => el.getAttribute("data-axylo-transient") === "1");
      expect(rings.length).toBe(1);
      expect(rings[0]!.getAttribute("d")!.length).toBeGreaterThan(0);
      c.destroy();
    }
  });

  it("all 14 non-cartesian driver bare imports shake to 0 B", async () => {
    const names = [
      "donut", "pie", "radar", "polar-bar", "gauge", "bullet", "funnel",
      "treemap", "sunburst", "sankey", "chord", "tree", "graph", "parallel",
    ];
    for (const name of names) {
      const file = resolve("packages/axylo/src/charts", `${name}.ts`);
      const r = await build({
        stdin: { contents: `import '${file}';`, resolveDir: process.cwd() },
        bundle: true,
        write: false,
        format: "esm",
        minify: true,
        treeShaking: true,
        ignoreAnnotations: true,
        logLevel: "silent",
        define: { __DEV__: "false", __BENCH__: "false" },
      });
      expect(r.outputFiles[0]!.contents.byteLength, `${name} bare import`).toBe(0);
    }
  });
});
