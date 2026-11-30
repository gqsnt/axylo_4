import { describe, expect, it } from "vitest";
import type { ChartDriver, DiagnosticSink, FocusCoords, RenderEnv } from "../src/shell/contracts";
import { donutDriver } from "../src/charts/donut";
import { pieDriver } from "../src/charts/pie";
import { radarDriver } from "../src/charts/radar";
import { polarBarDriver } from "../src/charts/polar-bar";
import { gaugeDriver } from "../src/charts/gauge";
import { bulletDriver } from "../src/charts/bullet";
import { funnelDriver } from "../src/charts/funnel";
import { treemapDriver } from "../src/charts/treemap";
import { sunburstDriver } from "../src/charts/sunburst";
import { sankeyDriver } from "../src/charts/sankey";
import { chordDriver } from "../src/charts/chord";
import { treeDriver } from "../src/charts/tree";
import { graphDriver } from "../src/charts/graph";
import { parallelDriver } from "../src/charts/parallel";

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
  constructor(
    public ownerDocument: FakeDoc,
    tag: string,
  ) {
    this.localName = tag;
    this.tagName = tag.toUpperCase();
  }
  get clientWidth(): number {
    return this._w;
  }
  set clientWidth(v: number) {
    this._w = v;
  }
  get clientHeight(): number {
    return this._h;
  }
  set clientHeight(v: number) {
    this._h = v;
  }
  get className(): string {
    return this.attrs.get("class") ?? "";
  }
  set className(v: string) {
    this.attrs.set("class", v);
  }
  get id(): string {
    return this.attrs.get("id") ?? "";
  }
  set id(v: string) {
    this.attrs.set("id", v);
  }
  get firstChild(): FakeEl | null {
    return this.children[0] ?? null;
  }
  get lastElementChild(): FakeEl | null {
    return this.children[this.children.length - 1] ?? null;
  }
  get parentElement(): FakeEl | null {
    return this.parentNode;
  }
  setAttribute(k: string, v: string): void {
    this.attrs.set(k, v);
  }
  getAttribute(k: string): string | null {
    return this.attrs.get(k) ?? null;
  }
  hasAttribute(k: string): boolean {
    return this.attrs.has(k);
  }
  removeAttribute(k: string): void {
    this.attrs.delete(k);
  }
  append(...nodes: FakeEl[]): void {
    for (const n of nodes) this.insertBefore(n, null);
  }
  appendChild(n: FakeEl): FakeEl {
    return this.insertBefore(n, null);
  }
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
  createElement(tag: string): FakeEl {
    return new FakeEl(this, tag);
  }
  createElementNS(_ns: string, tag: string): FakeEl {
    return new FakeEl(this, tag);
  }
}

const sink: DiagnosticSink = { report() {} };
const env: RenderEnv = {
  width: 400,
  height: 300,
  locale: "en",
  theme: { values: {}, forcedColors: false },
};
const makeSvg = (): SVGSVGElement =>
  new FakeDoc().createElementNS("http://www.w3.org/2000/svg", "svg") as unknown as SVGSVGElement;

const prep = <O, S, P>(driver: ChartDriver<O, S, P>, options: NoInfer<O>): S => {
  const res = driver.prepare(options, sink);
  if (!res.ok) throw new Error(`${driver.kind} rejected test fixture`);
  return res.state;
};

const treeData = {
  label: "Root",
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

interface Case {
  name: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- heterogeneous driver table in a test
  driver: ChartDriver<any, any, any>;
  options: unknown;
  /** Highest reading index the fixture defines (inclusive); hierarchies count the root, flow/network count links after nodes. */
  last: number;
  /** Highest index with a keyboard reading when it differs from `last` (graph edges are keyed for sync but not navigable). */
  readings?: number;
  marks: boolean;
}

const cases: Case[] = [
  {
    name: "donut",
    driver: donutDriver,
    options: {
      data: [
        { label: "A", value: 30 },
        { label: "B", value: 20 },
        { label: "C", value: 10 },
      ],
    },
    last: 2,
    marks: true,
  },
  {
    name: "pie",
    driver: pieDriver,
    options: {
      data: [
        { label: "A", value: 30 },
        { label: "B", value: 20 },
        { label: "C", value: 10 },
      ],
    },
    last: 2,
    marks: true,
  },
  {
    name: "radar",
    driver: radarDriver,
    options: {
      axes: ["Speed", "Power", "Range"],
      series: [
        { name: "Alpha", values: [80, 60, 70] },
        { name: "Beta", values: [50, 40, 90] },
      ],
    },
    last: 5,
    marks: true,
  },
  {
    name: "polar-bar",
    driver: polarBarDriver,
    options: {
      categories: ["N", "E", "S", "W"],
      series: [{ name: "S1", values: [10, 20, 30, 5] }],
    },
    last: 3,
    marks: true,
  },
  {
    name: "gauge",
    driver: gaugeDriver,
    options: {
      label: "CPU",
      value: 72,
      min: 0,
      max: 100,
      target: 85,
      zones: [
        { from: 0, to: 50, label: "Healthy" },
        { from: 50, to: 100, label: "Warning" },
      ],
    },
    last: 3,
    marks: true,
  },
  {
    name: "bullet",
    driver: bulletDriver,
    options: {
      items: [
        { label: "Revenue", value: 75, target: 90, max: 100, ranges: [50, 80, 100] },
        { label: "Profit", value: 40, target: 60, max: 100, ranges: [30, 70, 100] },
      ],
    },
    last: 1,
    marks: true,
  },
  {
    name: "funnel",
    driver: funnelDriver,
    options: {
      stages: [
        { name: "Visits", value: 1000 },
        { name: "Signups", value: 400 },
        { name: "Paid", value: 120 },
      ],
    },
    last: 2,
    marks: true,
  },
  { name: "treemap", driver: treemapDriver, options: { data: treeData }, last: 4, marks: true },
  { name: "sunburst", driver: sunburstDriver, options: { data: treeData }, last: 4, marks: true },
  {
    name: "tree",
    driver: treeDriver,
    options: { data: treeData, layout: "tree" },
    last: 4,
    marks: true,
  },
  {
    name: "dendrogram",
    driver: treeDriver,
    options: { data: treeData, layout: "dendrogram" },
    last: 4,
    marks: true,
  },
  {
    name: "icicle",
    driver: treeDriver,
    options: { data: treeData, layout: "icicle" },
    last: 4,
    marks: true,
  },
  {
    name: "sankey",
    driver: sankeyDriver,
    options: {
      nodes: [
        { id: "src", label: "Source" },
        { id: "mid", label: "Middle" },
        { id: "dst", label: "Target" },
      ],
      links: [
        { source: "src", target: "mid", value: 60 },
        { source: "mid", target: "dst", value: 60 },
      ],
    },
    last: 4,
    marks: true,
  },
  {
    name: "chord",
    driver: chordDriver,
    options: {
      labels: ["East", "West", "South"],
      matrix: [
        [0, 30, 10],
        [20, 0, 15],
        [5, 10, 0],
      ],
    },
    last: 2,
    marks: true,
  },
  {
    name: "graph",
    driver: graphDriver,
    options: {
      layout: "fixed",
      nodes: [
        { id: "a", label: "Alpha", x: 0, y: 0 },
        { id: "b", label: "Beta", x: 10, y: 10 },
        { id: "c", label: "Gamma", x: 20, y: 0 },
      ],
      edges: [
        { source: "a", target: "b" },
        { source: "b", target: "c" },
      ],
    },
    // Three nodes then two edges: readings 0..4.
    last: 4,
    readings: 2,
    marks: true,
  },
  {
    name: "parallel",
    driver: parallelDriver,
    options: {
      names: ["Alpha", "Beta", "Gamma"],
      dimensions: [
        { label: "D1", values: [10, 20, 30] },
        { label: "D2", values: [100, 200, 300] },
        { label: "D3", values: [1, 2, 3] },
      ],
      order: [2, 0, 1],
    },
    last: 8,
    marks: false,
  },
];

const render = (c: Case): { s: unknown; svg: FakeEl } => {
  const s = prep(c.driver, c.options as never);
  const svg = makeSvg();
  c.driver.measureAndRender(s, env, svg, 31);
  return { s, svg: svg as unknown as FakeEl };
};

const inViewport = (fc: FocusCoords | null): void => {
  expect(fc).not.toBeNull();
  const { x, y } = fc!;
  expect(Number.isFinite(x) && Number.isFinite(y)).toBe(true);
  expect(x).toBeGreaterThanOrEqual(0);
  expect(x).toBeLessThanOrEqual(env.width);
  expect(y).toBeGreaterThanOrEqual(0);
  expect(y).toBeLessThanOrEqual(env.height);
};

describe("C4-3b structural feel: polar, hierarchy, flow, network, parallel", () => {
  for (const c of cases) {
    it(`${c.name}: no inline style, data-index marks, finite in-viewport focusCoords and readouts`, () => {
      const { s, svg } = render(c);
      const all = svg.find(() => true);
      expect(all.length).toBeGreaterThan(1);
      // Inline style would defeat the CSS-only hover/active/dim layer and CSP style-src.
      for (const el of all) {
        expect(el.hasAttribute("style")).toBe(false);
        expect(Object.keys(el.style)).toEqual([]);
      }
      const marks = svg.find((el) => el.hasAttribute("data-index"));
      if (c.marks) expect(marks.length).toBeGreaterThan(0);
      for (const el of marks) {
        const raw = el.getAttribute("data-index")!;
        const i = Number(raw);
        expect(String(i >>> 0)).toBe(raw);
        inViewport(c.driver.focusCoords!(s, i));
        expect(c.driver.readPoint(s, i)).not.toBeNull();
      }
      for (let i = 0; i <= c.last; i++) {
        inViewport(c.driver.focusCoords!(s, i));
        if (i > (c.readings ?? c.last)) continue;
        const reading = c.driver.readPoint(s, i);
        expect(reading).not.toBeNull();
        expect(JSON.stringify(reading)).not.toMatch(/NaN|undefined|Infinity/);
      }
      expect(
        c.driver.focusCoords!(s, c.last + 1 + (c.name === "sankey" || c.name === "chord" ? 99 : 0)),
      ).toBeNull();
      expect(c.driver.focusCoords!(s, -1)).toBeNull();
      expect(c.driver.summary(s).length).toBeGreaterThan(0);
    });
  }

  it("radar points and parallel lines carry data-series", () => {
    const radarSvg = render(cases.find((c) => c.name === "radar")!).svg;
    const series = new Set(
      radarSvg
        .find((el) => el.hasAttribute("data-series"))
        .map((el) => el.getAttribute("data-series")),
    );
    expect([...series].sort()).toEqual(["0", "1"]);
    const lines = render(cases.find((c) => c.name === "parallel")!).svg.find(
      (el) => el.getAttribute("class") === "axylo-line",
    );
    expect(lines.length).toBeGreaterThan(0);
    for (const el of lines) expect(el.getAttribute("data-series")).toMatch(/^\d+$/);
  });

  it("sankey ribbons carry data-source / data-target node indices", () => {
    const { svg } = render(cases.find((c) => c.name === "sankey")!);
    const ribbons = svg.find((el) => (el.getAttribute("class") ?? "").includes("axylo-ribbon"));
    // src(0) -> mid(1), mid(1) -> dst(2) from the fixture.
    expect(
      ribbons.map((el) => [el.getAttribute("data-source"), el.getAttribute("data-target")]),
    ).toEqual([
      ["0", "1"],
      ["1", "2"],
    ]);
  });

  it("chord ribbons carry data-source / data-target group indices for every non-empty pair", () => {
    const { svg } = render(cases.find((c) => c.name === "chord")!);
    const pairs = svg
      .find((el) => (el.getAttribute("class") ?? "").includes("axylo-ribbon"))
      .map((el) =>
        [Number(el.getAttribute("data-source")), Number(el.getAttribute("data-target"))]
          .sort()
          .join("-"),
      )
      .sort();
    // Every off-diagonal pair of the 3x3 fixture has flow in at least one direction.
    expect(pairs).toEqual(["0-1", "0-2", "1-2"]);
  });

  it.todo(
    "graph edges carry data-source / data-target (edges are batched into one path per kind for graph-2k speed)",
  );
});
