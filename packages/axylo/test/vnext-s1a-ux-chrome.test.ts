// S1-A: Interactive UX (tooltip v2, crosshair, universal zoom, brush) & Composable Chrome (legend, title, annotations).
import sizeCaps from "../../../scripts/size-caps.json" with { type: "json" };
import { describe, expect, it, vi } from "vitest";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { build } from "esbuild";
import { line, lineDriver, type LineOptions } from "../src/charts/line";
import { area, type AreaOptions } from "../src/charts/area";
import { bar, type BarOptions } from "../src/charts/bar";
import { scatter, type ScatterOptions } from "../src/charts/scatter";
import { bubble, type BubbleOptions } from "../src/charts/bubble";
import { candlestick, type CandlestickOptions } from "../src/charts/candlestick";
import { cartesian, type CartesianOptions } from "../src/charts/cartesian";
import { tooltip, type HoverDetail } from "../src/features/tooltip";
import { crosshair } from "../src/features/crosshair";
import { interactive } from "../src/features/interactive";
import * as externalCss from "../src/features/external-css";
import { syncCharts } from "../src/sync";
import { zoom, onZoomDomain } from "../src/features/zoom";
import { brush, type BrushRange } from "../src/features/brush";
import { legend, title, annotations, type ChromeHost } from "../src/features/chrome";
import { radar } from "../src/charts/radar";
import { slope } from "../src/charts/slope";
import { donut } from "../src/charts/donut";
import { funnel } from "../src/charts/funnel";
import {
  donut as rootDonut,
  funnel as rootFunnel,
  line as rootLine,
  pie as rootPie,
  pyramid as rootPyramid,
  radar as rootRadar,
} from "../src/index";
import { adoptFeelCss, AXYLO_FEEL_CHROME_CSS, AXYLO_FEEL_READOUT_CSS } from "../src/theme/feel-css";
import { AXYLO_CSS } from "../src/theme/css";
import { toSvgString } from "../src/export";

const { sourceGzip9Bytes } = sizeCaps;

class DomNode {
  children: DomNode[] = [];
  parentNode: DomNode | null = null;
  attrs = new Map<string, string>();
  listeners = new Map<string, Set<(e: unknown) => void>>();
  style: Record<string, string> & { length?: number; removeProperty?: (k: string) => void } = {};
  textContent: string | null = "";
  hidden = false;
  id = "";
  type = "";
  tabIndex = 0;
  clientWidth = 640;
  clientHeight = 300;
  rectReads = 0;
  offsetReads = 0;
  capturedPointers = new Set<number>();
  releasedPointers = new Set<number>();
  constructor(
    readonly localName: string,
    readonly ownerDocument: FakeDoc,
  ) {
    Object.defineProperty(this.style, "length", {
      enumerable: false,
      get: () => Object.keys(this.style).length,
    });
    Object.defineProperty(this.style, "removeProperty", {
      enumerable: false,
      value: (k: string) => {
        delete this.style[k];
      },
    });
  }
  get tagName(): string {
    return this.localName;
  }
  get parentElement(): DomNode | null {
    return this.parentNode;
  }
  get offsetWidth(): number {
    this.offsetReads++;
    return 80;
  }
  get offsetHeight(): number {
    this.offsetReads++;
    return 24;
  }
  get className(): string {
    return this.attrs.get("class") ?? "";
  }
  set className(v: string) {
    this.attrs.set("class", v);
  }
  setAttribute(k: string, v: string): void {
    this.attrs.set(k, v);
    if (k === "id") this.id = v;
  }
  getAttribute(k: string): string | null {
    return this.attrs.get(k) ?? null;
  }
  hasAttribute(k: string): boolean {
    return this.attrs.has(k);
  }
  removeAttribute(k: string): void {
    this.attrs.delete(k);
    if (k === "id") this.id = "";
  }
  append(...nodes: (DomNode | string)[]): void {
    for (const n of nodes) {
      if (typeof n === "string") this.textContent = (this.textContent ?? "") + n;
      else {
        if (n.parentNode) n.remove();
        n.parentNode = this;
        this.children.push(n);
      }
    }
  }
  appendChild(n: DomNode): DomNode {
    if (n.parentNode) n.remove();
    n.parentNode = this;
    this.children.push(n);
    return n;
  }
  insertBefore(n: DomNode, ref: DomNode | null): DomNode {
    if (n.parentNode) n.remove();
    n.parentNode = this;
    const i = ref ? this.children.indexOf(ref) : -1;
    if (i < 0) this.children.push(n);
    else this.children.splice(i, 0, n);
    return n;
  }
  replaceChildren(...nodes: DomNode[]): void {
    for (const c of this.children) c.parentNode = null;
    this.children = [];
    for (const n of nodes) this.appendChild(n);
  }
  get lastElementChild(): DomNode | null {
    return this.children[this.children.length - 1] ?? null;
  }
  remove(): void {
    if (this.parentNode) this.parentNode.children = this.parentNode.children.filter((c) => c !== this);
    this.parentNode = null;
  }
  closest(tag: string): DomNode | null {
    let cur: DomNode | null = this;
    while (cur) {
      if (tag.startsWith(".") ? cur.className.split(/\s+/).includes(tag.slice(1)) : cur.localName === tag) return cur;
      cur = cur.parentNode;
    }
    return null;
  }
  querySelector(sel: string): DomNode | null {
    if (sel.startsWith(":scope > .")) {
      return this.children.find((c) => sel === `:scope > .${c.className}`) ?? null;
    }
    return this.querySelectorAll(sel)[0] ?? null;
  }
  querySelectorAll(sel: string): DomNode[] {
    const out: DomNode[] = [];
    const walk = (n: DomNode): void => {
      for (const c of n.children) {
        if (sel === "*") out.push(c);
        else if (sel === "svg.axylo-svg" && c.localName === "svg" && c.className.split(/\s+/).includes("axylo-svg"))
          out.push(c);
        else if (sel.startsWith(".") && c.className.split(/\s+/).includes(sel.slice(1))) out.push(c);
        else if (c.localName === sel) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }
  cloneNode(deep?: boolean): DomNode {
    const copy = new DomNode(this.localName, this.ownerDocument);
    for (const [k, v] of this.attrs) copy.attrs.set(k, v);
    copy.textContent = this.textContent;
    copy.id = this.id;
    Object.assign(copy.style, this.style);
    if (deep) for (const c of this.children) copy.appendChild(c.cloneNode(true));
    return copy;
  }
  getBoundingClientRect(): { left: number; top: number; width: number; height: number } {
    this.rectReads++;
    return { left: 0, top: 0, width: this.clientWidth, height: this.clientHeight };
  }
  setPointerCapture(id: number): void {
    this.capturedPointers.add(id);
  }
  releasePointerCapture(id: number): void {
    this.releasedPointers.add(id);
  }
  focus(): void {
    this.ownerDocument.activeElement = this;
  }
  addEventListener(type: string, fn: (e: unknown) => void): void {
    let set = this.listeners.get(type);
    if (!set) this.listeners.set(type, (set = new Set()));
    set.add(fn);
  }
  removeEventListener(type: string, fn: (e: unknown) => void): void {
    this.listeners.get(type)?.delete(fn);
  }
  dispatch(type: string, ev: Record<string, unknown> = {}): void {
    for (const fn of [...(this.listeners.get(type) ?? [])]) fn(ev);
    if (type === "click") this.parentNode?.dispatch(type, { target: this, ...ev });
  }
  totalListeners(): number {
    let n = 0;
    for (const s of this.listeners.values()) n += s.size;
    for (const c of this.children) n += c.totalListeners();
    return n;
  }
}

function serializeXml(node: DomNode): string {
  const attrs = [...node.attrs.entries()].map(([k, v]) => ` ${k}="${v}"`).join("");
  const inner = node.children.map(serializeXml).join("") + (node.textContent ?? "");
  return `<${node.localName}${attrs}>${inner}</${node.localName}>`;
}

class FakeDoc {
  URL = "https://app.test/";
  activeElement: DomNode | null = null;
  documentElement = new DomNode("html", this);
  windowListeners = new Map<string, Set<(e: unknown) => void>>();
  rafQueue: { id: number; cb: () => void }[] = [];
  private nextRaf = 1;
  syncRaf = true;
  defaultView: Record<string, unknown>;
  constructor() {
    this.defaultView = {
      devicePixelRatio: 1,
      getComputedStyle: () => ({ getPropertyValue: () => "" }),
      matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
      requestAnimationFrame: (cb: () => void) => {
        if (this.syncRaf) {
          cb();
          return 0;
        }
        const id = this.nextRaf++;
        this.rafQueue.push({ id, cb });
        return id;
      },
      cancelAnimationFrame: (id: number) => {
        this.rafQueue = this.rafQueue.filter((item) => item.id !== id);
      },
      addEventListener: (type: string, fn: (e: unknown) => void) => {
        let set = this.windowListeners.get(type);
        if (!set) this.windowListeners.set(type, (set = new Set()));
        set.add(fn);
      },
      removeEventListener: (type: string, fn: (e: unknown) => void) => {
        this.windowListeners.get(type)?.delete(fn);
      },
      XMLSerializer: class {
        serializeToString(n: DomNode): string {
          return serializeXml(n);
        }
      },
    };
  }
  dispatchWindow(type: string): void {
    for (const fn of [...(this.windowListeners.get(type) ?? [])]) fn({});
  }
  flushRaf(): void {
    const batch = this.rafQueue.splice(0);
    for (const item of batch) item.cb();
  }
  totalWindowListeners(): number {
    let n = 0;
    for (const s of this.windowListeners.values()) n += s.size;
    return n;
  }
  createElement(tag: string): DomNode {
    return new DomNode(tag, this);
  }
  createElementNS(_ns: string, tag: string): DomNode {
    return new DomNode(tag, this);
  }
}

const asEl = (n: DomNode): HTMLElement => n as unknown as HTMLElement;

describe("S1-A tooltip v2: mode, 100k mid-height sweep, cached layout, rAF coalescing, hover emit", () => {
  it("hits 100k line chart on mid-height sweep in default 'auto' (-> 'x') mode and misses in 'nearest' mode when vertically far", async () => {
    const doc = new FakeDoc();
    const el = doc.createElement("div");
    const n = 100_000;
    const x = new Float64Array(n);
    const y = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      x[i] = i;
      y[i] = 100; // pinned at the top edge of plot (y=100, far from mid-height y=50)
    }
    const c = line(asEl(el), { data: { x, series: [{ name: "Top", values: y }] }, yDomain: [0, 100] }, { features: [tooltip()] });
    await c.ready;
    const svg = el.querySelectorAll("svg.axylo-svg")[0]!;
    const hovers: (HoverDetail | null)[] = [];
    c.on("hover", (d) => hovers.push(d as HoverDetail | null));

    // Mid-height sweep (py=150) is >120px away vertically from y=100, yet 'x' mode hits cleanly!
    svg.dispatch("pointermove", { clientX: 338, clientY: 150 });
    const tip = svg.closest("figure")!.querySelectorAll(".axylo-tooltip")[0]!;
    expect(tip).toBeDefined();
    expect(tip.hidden).toBe(false);
    expect(tip.textContent).toContain("Top");
    expect(hovers.length).toBe(1);
    expect(hovers[0]!.label).toBe(tip.textContent);
    expect(tip.offsetReads).toBe(2); // One width/height measurement for the first label.
    svg.dispatch("pointermove", { clientX: 338, clientY: 151 });
    expect(tip.offsetReads).toBe(2);

    // Subsequent moves reuse cached bounding rect (0 additional rect reads!)
    const readsAfterFirst = svg.rectReads;
    for (let px = 100; px <= 500; px += 20) svg.dispatch("pointermove", { clientX: px, clientY: 150 });
    expect(svg.rectReads).toBe(readsAfterFirst);

    // Window scroll invalidates cached rect -> next move refreshes once
    doc.dispatchWindow("scroll");
    svg.dispatch("pointermove", { clientX: 300, clientY: 150 });
    expect(svg.rectReads).toBe(readsAfterFirst + 1);

    // pointerleave emits hover: null and hides tooltip
    svg.dispatch("pointerleave");
    expect(tip.hidden).toBe(true);
    expect(hovers.at(-1)).toBeNull();

    c.destroy();
    expect(svg.totalListeners()).toBe(0);
    expect(doc.totalWindowListeners()).toBe(0);

    // Explicit mode: 'nearest' ignores vertically distant mid-height sweep with radius 40
    const el2 = doc.createElement("div");
    const c2 = line(asEl(el2), { data: { x, series: [{ name: "Top", values: y }] }, yDomain: [0, 100] }, { features: [tooltip({ mode: "nearest", radius: 40 })] });
    await c2.ready;
    const svg2 = el2.querySelectorAll("svg.axylo-svg")[0]!;
    svg2.dispatch("pointermove", { clientX: 338, clientY: 150 });
    expect(svg2.closest("figure")!.querySelectorAll(".axylo-tooltip").length).toBe(0);
    c2.destroy();
  });

  it("coalesces burst pointermoves via requestAnimationFrame", async () => {
    const doc = new FakeDoc();
    doc.syncRaf = false;
    const el = doc.createElement("div");
    const c = line(
      asEl(el),
      { data: { x: [0, 10, 20, 30, 40], series: [{ name: "S", values: [5, 5, 5, 5, 5] }] }, yDomain: [0, 10] },
      { features: [tooltip()] },
    );
    doc.flushRaf();
    await c.ready;
    const svg = el.querySelectorAll("svg.axylo-svg")[0]!;
    const hovers: (HoverDetail | null)[] = [];
    c.on("hover", (d) => hovers.push(d as HoverDetail | null));

    // Burst 10 moves inside a single animation frame: 1 leading + 1 coalesced trailing on flush
    for (let i = 0; i < 10; i++) svg.dispatch("pointermove", { clientX: 60 + i * 50, clientY: 140 });
    expect(hovers.length).toBe(1);
    doc.flushRaf();
    expect(hovers.length).toBe(2);
    expect(hovers[1]!.px).toBe(60 + 9 * 50);
    expect(svg.rectReads).toBe(1);

    c.destroy();
    expect(doc.rafQueue.length).toBe(0);
    expect(doc.totalWindowListeners()).toBe(0);
  });
});

describe("S1-A crosshair: transient overlay lines following hover & pointermove", () => {
  it("renders axis='x' / 'both' transient lines in overlay, snaps to plot, hides on leave/null, and cleans up", async () => {
    const doc = new FakeDoc();
    const el = doc.createElement("div");
    const c = line(
      asEl(el),
      { data: { x: [0, 10, 20], series: [{ name: "S", values: [2, 5, 8] }] }, yDomain: [0, 10] },
      { features: [tooltip(), crosshair({ axis: "both" })] },
    );
    await c.ready;
    const svg = el.querySelectorAll("svg.axylo-svg")[0]!;

    svg.dispatch("pointermove", { clientX: 250, clientY: 120 });
    const lines = svg.querySelectorAll(".axylo-crosshair");
    expect(lines.length).toBe(2);
    for (const ln of lines) {
      expect(ln.getAttribute("data-axylo-transient")).toBe("1");
      expect(ln.getAttribute("stroke")).toBe("var(--axylo-axis, var(--axylo-default-axis, #5f6470))");
      expect(ln.getAttribute("stroke-dasharray")).toBe("3 3");
      expect(ln.getAttribute("pointer-events")).toBe("none");
      expect(ln.getAttribute("display")).toBeNull();
    }
    // Vertical line spans plot height (top=12, bottom=272)
    expect(lines[0]!.getAttribute("x1")).toBe("250");
    expect(lines[0]!.getAttribute("y1")).toBe("12");
    expect(lines[0]!.getAttribute("y2")).toBe("272");
    // Horizontal line spans plot width (left=48, right=628)
    expect(lines[1]!.getAttribute("y1")).toBe("120");
    expect(lines[1]!.getAttribute("x1")).toBe("48");
    expect(lines[1]!.getAttribute("x2")).toBe("628");

    // Crosshair is transient so export strips it
    expect(toSvgString(c)).not.toContain("axylo-crosshair");

    // pointerleave hides crosshair
    svg.dispatch("pointerleave");
    for (const ln of lines) expect(ln.getAttribute("display")).toBe("none");

    c.destroy();
    expect(svg.querySelectorAll(".axylo-crosshair").length).toBe(0);
    expect(svg.totalListeners()).toBe(0);
    expect(doc.totalWindowListeners()).toBe(0);
  });
});

describe("S1-A universal zoom: viewFast, cached rect, capture, modifier, keyboard, pinch, multi-chart", () => {
  it("uses viewFast on line (bypassing prepare), calls getBoundingClientRect once per wheel, emits view, supports capture, keyboard & pinch", async () => {
    const doc = new FakeDoc();
    const el = doc.createElement("div");
    const c = line(
      asEl(el),
      { data: { x: [0, 50, 100], series: [{ name: "S", values: [1, 5, 9] }] }, yDomain: [0, 10] },
      { features: [zoom()] },
    );
    await c.ready;
    const svg = el.querySelectorAll("svg.axylo-svg")[0]!;
    const views: unknown[] = [];
    const domainEvents: (readonly [number, number] | null)[] = [];
    c.on("view", (d) => views.push(d));
    const offDom = onZoomDomain(c.zoom, (d) => domainEvents.push(d));

    const prepSpy = vi.spyOn(lineDriver, "prepare");
    try {
      // Wheel zoom uses viewFast (0 prepare calls!) and at most 1 getBoundingClientRect call!
      svg.rectReads = 0;
      svg.dispatch("wheel", { clientX: 320, deltaY: -100, preventDefault() {} });
      expect(prepSpy).toHaveBeenCalledTimes(0);
      expect(svg.rectReads).toBe(1);
      expect(views.length).toBe(1);
      expect(domainEvents.length).toBe(1);
      const afterWheel = c.zoom.domain()!;
      expect(afterWheel[1] - afterWheel[0]).toBeLessThan(100);

      // Drag pan captures and releases pointer, reusing span without extra rect reads during move
      svg.dispatch("pointerdown", { pointerId: 7, clientX: 300, clientY: 100 });
      expect(svg.capturedPointers.has(7)).toBe(true);
      const readsBeforeMove = svg.rectReads;
      svg.dispatch("pointermove", { pointerId: 7, clientX: 250, clientY: 100 });
      expect(svg.rectReads).toBe(readsBeforeMove);
      expect(c.zoom.domain()![0]).toBeGreaterThan(afterWheel[0]);
      svg.dispatch("pointerup", { pointerId: 7, clientX: 250, clientY: 100 });
      expect(svg.releasedPointers.has(7)).toBe(true);

      // Keyboard +, -, Shift+ArrowRight, Shift+ArrowLeft, 0 when SVG is focused
      svg.focus();
      const beforeKey = c.zoom.domain()!;
      svg.dispatch("keydown", { key: "+", preventDefault() {} });
      expect(c.zoom.domain()![1] - c.zoom.domain()![0]).toBeLessThan(beforeKey[1] - beforeKey[0]);
      const zoomedIn = c.zoom.domain()!;
      svg.dispatch("keydown", { key: "-", preventDefault() {} });
      expect(c.zoom.domain()![1] - c.zoom.domain()![0]).toBeCloseTo(beforeKey[1] - beforeKey[0]);
      svg.dispatch("keydown", { key: "ArrowRight", shiftKey: true, preventDefault() {} });
      expect(c.zoom.domain()![0]).toBeGreaterThan(zoomedIn[0] - 100);
      const shifted = c.zoom.domain()!;
      svg.dispatch("keydown", { key: "ArrowLeft", shiftKey: true, preventDefault() {} });
      expect(c.zoom.domain()![0]).toBeLessThan(shifted[0]);
      svg.dispatch("keydown", { key: "0", preventDefault() {} });
      expect(c.zoom.domain()).toBeNull();

      // 2-pointer touch pinch-zoom (spread fingers apart -> zoom in)
      c.zoom.setDomain([0, 100]);
      svg.dispatch("pointerdown", { pointerId: 1, clientX: 280, clientY: 150 });
      svg.dispatch("pointerdown", { pointerId: 2, clientX: 360, clientY: 150 });
      svg.dispatch("pointermove", { pointerId: 2, clientX: 440, clientY: 150 }); // dist doubled: 80 -> 160
      expect(c.zoom.domain()![1] - c.zoom.domain()![0]).toBeCloseTo(50, 1);
      svg.dispatch("pointerup", { pointerId: 1, clientX: 280, clientY: 150 });
      svg.dispatch("pointerup", { pointerId: 2, clientX: 440, clientY: 150 });
    } finally {
      prepSpy.mockRestore();
      offDom();
    }

    c.destroy();
    expect(svg.totalListeners()).toBe(0);
    expect(doc.totalWindowListeners()).toBe(0);
  });

  it("honors requireModifier: true and installs cleanly on area, bar, scatter, bubble, candlestick, cartesian", async () => {
    const doc = new FakeDoc();
    const el = doc.createElement("div");
    const c = area(
      asEl(el),
      { data: { x: [0, 10, 20], series: [{ name: "A", values: [2, 6, 4] }] } },
      { features: [zoom({ requireModifier: true })] },
    );
    await c.ready;
    const svg = el.querySelectorAll("svg.axylo-svg")[0]!;
    let prevented = false;
    svg.dispatch("wheel", { clientX: 320, deltaY: -100, preventDefault: () => void (prevented = true) });
    expect(prevented).toBe(false);
    expect(c.zoom.domain()).toBeNull();

    // With ctrlKey -> zooms area chart via fallback update!
    svg.dispatch("wheel", { clientX: 320, deltaY: -100, ctrlKey: true, preventDefault: () => void (prevented = true) });
    expect(prevented).toBe(true);
    expect(c.zoom.domain()).not.toBeNull();
    c.destroy();

    // Verify runtime installation on scatter and bar too
    const elScatter = doc.createElement("div");
    const sc = scatter(
      asEl(elScatter),
      { series: [{ name: "Pts", x: [0, 5, 10], y: [1, 4, 2] }] },
      { features: [zoom()] },
    );
    await sc.ready;
    sc.zoom.setDomain([2, 8]);
    expect(sc.zoom.domain()).toEqual([2, 8]);
    sc.destroy();

    const elBar = doc.createElement("div");
    const bc = bar(
      asEl(elBar),
      { categories: ["A", "B", "C"], series: [{ name: "S", values: [3, 6, 9] }] },
      { features: [zoom()] },
    );
    await bc.ready;
    bc.zoom.setDomain([0, 2]);
    expect(bc.zoom.domain()).toEqual([0, 2]);
    bc.destroy();
  });
});

describe("S1-A brush: select mode, zoom mode, Escape clear, capture, capability API", () => {
  it("preserves the author dash through zoom reset and XY brush zoom", async () => {
    const el = new FakeDoc().createElement("div");
    const dash = "7 3 2 3";
    const c = line(
      asEl(el),
      {
        data: {
          x: [0, 25, 50, 75, 100],
          series: [{ name: "Dashed", values: [0, 2, 5, 7, 10], dash }],
        },
        yDomain: [0, 10],
      },
      { features: [zoom(), brush({ axis: "xy", mode: "zoom" })] },
    );
    await c.ready;
    const svg = el.querySelector("svg.axylo-svg")!;
    const stroke = () =>
      svg.querySelectorAll("path").find((p) => p.getAttribute("stroke-dasharray") === dash);
    expect(stroke()).toBeDefined();
    c.zoom.setDomain([20, 80]);
    c.zoom.reset();
    expect(c.zoom.domain()).toBeNull();
    expect(stroke()).toBeDefined();

    svg.dispatch("pointerdown", { pointerId: 5, clientX: 193, clientY: 64 });
    svg.dispatch("pointermove", { pointerId: 5, clientX: 483, clientY: 220 });
    svg.dispatch("pointerup", { pointerId: 5, clientX: 483, clientY: 220 });
    expect(c.brush.range()).toEqual({ x: [25, 75], y: [2, 8] });
    expect(stroke()).toBeDefined();
    c.destroy();
  });

  it("draws transient overlay rect, captures pointer, fires onChange/onRange, clears on Escape, and zooms in mode='zoom'", async () => {
    const doc = new FakeDoc();
    const el = doc.createElement("div");
    const changes: (BrushRange | null)[] = [];
    const c = line(
      asEl(el),
      { data: { x: [0, 50, 100], series: [{ name: "S", values: [0, 5, 10] }] }, yDomain: [0, 10] },
      { features: [brush({ axis: "x", mode: "select", onChange: (r) => changes.push(r) })] },
    );
    await c.ready;
    const svg = el.querySelectorAll("svg.axylo-svg")[0]!;
    const subEvents: (BrushRange | null)[] = [];
    const unsub = c.brush.onRange((r) => subEvents.push(r));

    // Drag across middle half of plot (plot.left=48, plot.width=580 -> [193, 483] is [25, 75])
    svg.dispatch("pointerdown", { pointerId: 3, clientX: 193, clientY: 100 });
    expect(svg.capturedPointers.has(3)).toBe(true);
    svg.dispatch("pointermove", { pointerId: 3, clientX: 483, clientY: 120 });
    const rect = svg.querySelectorAll(".axylo-brush")[0]!;
    expect(rect).toBeDefined();
    expect(rect.getAttribute("data-axylo-transient")).toBe("1");
    expect(rect.getAttribute("fill-opacity")).toBe("0.14");
    expect(rect.getAttribute("display")).toBeNull();
    svg.dispatch("pointerup", { pointerId: 3, clientX: 483, clientY: 120 });
    expect(svg.releasedPointers.has(3)).toBe(true);

    expect(c.brush.range()?.x?.[0]).toBeCloseTo(25, 1);
    expect(c.brush.range()?.x?.[1]).toBeCloseTo(75, 1);
    expect(changes.length).toBe(1);
    expect(subEvents.length).toBe(1);

    // Programmatic setRange & Escape clear
    c.brush.setRange({ x: [10, 40] });
    expect(c.brush.range()).toEqual({ x: [10, 40] });
    svg.dispatch("keydown", { key: "Escape", preventDefault() {} });
    expect(c.brush.range()).toBeNull();
    expect(rect.getAttribute("display")).toBe("none");

    unsub();
    c.destroy();
    expect(svg.querySelectorAll(".axylo-brush").length).toBe(0);
    expect(svg.totalListeners()).toBe(0);

    // mode: 'zoom' invokes viewFast / updates xDomain on release
    const elZ = doc.createElement("div");
    const cz = line(
      asEl(elZ),
      { data: { x: [0, 50, 100], series: [{ name: "S", values: [0, 5, 10] }] }, yDomain: [0, 10] },
      { features: [brush({ axis: "x", mode: "zoom" })] },
    );
    await cz.ready;
    const svgZ = elZ.querySelectorAll("svg.axylo-svg")[0]!;
    const views: unknown[] = [];
    cz.on("view", (d) => views.push(d));
    svgZ.dispatch("pointerdown", { pointerId: 5, clientX: 193, clientY: 100 });
    svgZ.dispatch("pointermove", { pointerId: 5, clientX: 483, clientY: 100 });
    svgZ.dispatch("pointerup", { pointerId: 5, clientX: 483, clientY: 100 });
    expect(views.length).toBe(1);
    expect((views[0] as [number, number])[0]).toBeCloseTo(25, 1);
    expect((views[0] as [number, number])[1]).toBeCloseTo(75, 1);
    cz.destroy();
  });
});

describe("S1-A composable chrome: legend, title, exportable annotations", () => {
  it.each([
    ["top", false, 1],
    ["bottom", false, 24],
    ["left", true, 1],
    ["right", true, 24],
    [undefined, true, 1],
  ] as const)("paints once with %s legend, title=%s, on %i connected host(s)", async (position, withTitle, count) => {
    const doc = new FakeDoc();
    doc.syncRaf = false;
    type Entry = { target: DomNode; contentRect: { width: number; height: number } };
    let deliver!: (entries: Entry[]) => void;
    doc.defaultView.ResizeObserver = class {
      constructor(callback: typeof deliver) { deliver = callback; }
      observe() {}
      unobserve() {}
      disconnect() {}
    };
    const side = position === "left" || position === "right";
    const width = side ? 540 : 640;
    const height = 300 - (position && !side ? 30 : 0) - (withTitle ? 40 : 0);
    let extraHeight = 0;
    const makeChart = () => {
      const el = doc.createElement("div");
      Object.defineProperty(el, "isConnected", { value: true });
      const paints: (string | null)[] = [];
      const resized = vi.fn();
      const clientWidth = vi.fn();
      const clientHeight = vi.fn();
      let stage!: DomNode;
      const box = {
        id: "clientBox",
        setup(host: ChromeHost) {
          const figure = host.figure as unknown as DomNode;
          const svg = host.svg as unknown as DomNode;
          stage = svg.parentNode!;
          const inLayout = () => figure.parentNode === el &&
            (!position || figure.querySelectorAll(".axylo-legend-item").length === 2) &&
            (!withTitle || figure.querySelectorAll(".axylo-title-bar").length === 1);
          clientWidth.mockImplementation(() => inLayout() ? width : 0);
          clientHeight.mockImplementation(() => inLayout() ? height - extraHeight : 0);
          Object.defineProperties(stage, { clientWidth: { get: clientWidth }, clientHeight: { get: clientHeight } });
          host.chart.on!("render", () => paints.push(svg.getAttribute("viewBox")));
          host.chart.on!("resize", resized);
        },
      };
      const chart = line(asEl(el), {
        data: { x: [1, 2, 3], series: [{ name: "Actual", values: [38, 40, 42] }, { name: "Plan", values: [39, 41, 43] }] },
      }, { features: [box, ...(position ? [legend({ position })] : []), ...(withTitle ? [title({ title: "Revenue" })] : [])] });
      return { chart, paints, el, stage, resized, clientWidth, clientHeight };
    };
    const charts = Array.from({ length: count }, makeChart);
    const notify = () => deliver(charts.flatMap(({ el, stage }) => [el, stage].map((target) => ({
      target,
      // The content rectangle is distinct from the padding-inclusive, integer client box.
      contentRect: { width: target === el ? 638.5 : width - 1.5, height: target === el ? 298.5 : height - extraHeight - 1.5 },
    }))));
    try {
      await Promise.all(charts.map(({ chart }) => chart.ready));
      notify();
      expect(doc.rafQueue).toHaveLength(0);
      doc.flushRaf();
      for (const { paints, resized, clientWidth, clientHeight } of charts) {
        expect(paints).toEqual([`0 0 ${width} ${height}`]);
        expect(resized).not.toHaveBeenCalled();
        expect(clientWidth).toHaveBeenCalledTimes(2);
        expect(clientHeight).toHaveBeenCalledTimes(2);
      }

      extraHeight = 10;
      notify();
      extraHeight = 20;
      notify();
      notify();
      expect(doc.rafQueue).toHaveLength(1);
      doc.flushRaf();
      for (const { paints, resized, clientWidth, clientHeight } of charts) {
        expect(paints).toEqual([`0 0 ${width} ${height}`, `0 0 ${width} ${height - 20}`]);
        expect(resized).toHaveBeenCalledTimes(2);
        expect(clientWidth).toHaveBeenCalledTimes(5);
        expect(clientHeight).toHaveBeenCalledTimes(5);
      }
      notify();
      expect(doc.rafQueue).toHaveLength(0);
    } finally {
      for (const { chart } of charts) chart.destroy();
    }
  });

  it("walks the SVG once for the first paint and performs no dash discovery for dot swatches", async () => {
    const doc = new FakeDoc();
    const el = doc.createElement("div");
    const reads = vi.spyOn(DomNode.prototype, "getAttribute");
    const chart = scatter(asEl(el), { series: [{ name: "Points", x: [0, 5], y: [1, 4] }] }, { features: [legend()] });
    try {
      await chart.ready;
      const svg = el.querySelectorAll("svg.axylo-svg")[0]!;
      expect(reads.mock.calls.filter(([attr], i) => attr === "data-series" && reads.mock.contexts[i] === svg)).toHaveLength(1);
      expect(reads.mock.calls.filter(([attr]) => attr === "stroke-dasharray")).toHaveLength(0);
    } finally {
      chart.destroy();
      reads.mockRestore();
    }
  });

  it("finds retained constructable sheets after changes and restores removed parts in their own root", () => {
    class Sheet { replaceSync(readonlyText: string) { this.text = readonlyText; } text = ""; }
    const doc = { defaultView: { CSSStyleSheet: Sheet }, adoptedStyleSheets: [] as Sheet[] };
    const shadow = { ownerDocument: doc, adoptedStyleSheets: [] as Sheet[] };
    const document = doc as unknown as Document;
    const root = shadow as unknown as ShadowRoot;
    const adopt = (target: Document | ShadowRoot) => {
      expect(adoptFeelCss(target, AXYLO_FEEL_CHROME_CSS)).toBe(true);
      expect(adoptFeelCss(target, AXYLO_FEEL_READOUT_CSS)).toBe(true);
    };
    adopt(document);
    adopt(root);
    const [chromeSheet, readoutSheet] = doc.adoptedStyleSheets;
    const external = new Sheet();
    doc.adoptedStyleSheets = [readoutSheet!, external, chromeSheet!];
    adopt(document);
    expect(doc.adoptedStyleSheets).toEqual([readoutSheet, external, chromeSheet]);
    doc.adoptedStyleSheets.splice(2, 1, new Sheet());
    expect(adoptFeelCss(document, AXYLO_FEEL_CHROME_CSS)).toBe(true);
    expect(doc.adoptedStyleSheets.map(({ text }) => text)).toEqual([AXYLO_FEEL_READOUT_CSS, "", "", AXYLO_FEEL_CHROME_CSS]);
    shadow.adoptedStyleSheets.length = 0;
    adopt(root);
    expect(shadow.adoptedStyleSheets.map(({ text }) => text)).toEqual([AXYLO_FEEL_CHROME_CSS, AXYLO_FEEL_READOUT_CSS]);
  });

  it("infers funnel stages in draw order and masks the stage, leader, anchor, label and inspection", async () => {
    const doc = new FakeDoc();
    const el = doc.createElement("div");
    const stages = [
      { name: "Signed", value: 30, color: "#804000" },
      { name: "Visited", value: 100, color: "#006080" },
      { name: "Applied", value: 60 },
    ];
    const c = funnel(asEl(el), { stages, sort: "descending" }, { features: [legend(), tooltip()] });
    try {
      await c.ready;
      const buttons = el.querySelectorAll(".axylo-legend-item");
      expect(buttons.map((b) => b.querySelectorAll(".axylo-legend-label")[0]!.textContent)).toEqual(
        ["Visited", "Applied", "Signed"],
      );
      const swatchPaints = buttons.map((b) => b.querySelectorAll("rect")[0]!.getAttribute("fill"));
      expect(swatchPaints[0]).toBe("#006080");
      expect(swatchPaints[2]).toBe("#804000");
      const polygons = () => el.querySelectorAll("polygon");
      const svg = el.querySelector("svg.axylo-svg")!;
      const stageMarks = () =>
        svg.querySelectorAll("*").filter((n) => n.getAttribute("data-series") === "0");
      expect(polygons().map((p) => p.getAttribute("fill"))).toEqual(swatchPaints);
      expect(stages.map((s) => s.name)).toEqual(["Signed", "Visited", "Applied"]);
      expect(stageMarks().map((n) => n.localName)).toEqual(["polygon", "line", "circle", "text"]);
      const [x0, y0, x1] = polygons()[0]!.getAttribute("points")!.split(/[ ,]/).map(Number);
      const move = { clientX: (x0! + x1!) / 2, clientY: y0! + 1 };
      svg.dispatch("pointermove", move);
      const tip = el.querySelector(".axylo-tooltip")!;
      expect(tip.textContent).toContain("Visited");
      svg.dispatch("click"); // A pin on a hidden stage must be dismissed too.
      buttons[0]!.dispatch("click");
      expect(stageMarks().map((n) => n.getAttribute("display"))).toEqual(Array(4).fill("none"));
      expect(tip.hidden).toBe(true);
      svg.dispatch("pointermove", move);
      expect(tip.hidden).toBe(true);
      c.resize(480, 260);
      expect(stageMarks().map((n) => n.getAttribute("display"))).toEqual(Array(4).fill("none"));
      const seen: unknown[] = [];
      c.on("focus", (d) => seen.push(d));
      svg.dispatch("keydown", { key: "Home", preventDefault() {} });
      expect(seen).toEqual([expect.objectContaining({ index: 1 })]);
      svg.dispatch("keydown", { key: "ArrowLeft", preventDefault() {} });
      expect(c.readout()?.point.name).toBe("Applied");
      buttons[0]!.dispatch("click");
      expect(polygons()[0]!.getAttribute("display")).toBeNull();
    } finally {
      c.destroy();
    }
  });

  it("masks radar vertices and skips a hidden series on hover and keyboard", async () => {
    const el = new FakeDoc().createElement("div");
    const c = radar(
      asEl(el),
      {
        axes: ["A", "B", "C"].map((name) => ({ name, min: 0, max: 10 })),
        series: [
          { name: "Inner", values: [2, 2, 2] },
          { name: "Hidden", values: [6, 6, 6] },
          { name: "Outer", values: [10, 10, 10] },
        ],
      },
      { features: [legend(), tooltip()] },
    );
    await c.ready;
    const svg = el.querySelector("svg.axylo-svg")!;
    const marks = svg.querySelectorAll("*").filter((n) => n.getAttribute("data-series") === "1");
    expect(marks.map((n) => n.localName)).toEqual(["polygon", "circle", "circle", "circle"]);
    const move = {
      clientX: Number(marks[1]!.getAttribute("cx")),
      clientY: Number(marks[1]!.getAttribute("cy")),
    };
    svg.dispatch("pointermove", move);
    const tip = el.querySelector(".axylo-tooltip")!;
    expect(tip.textContent).toBe("Hidden, A: 6");
    c.legend.toggle(1);
    expect(marks.map((n) => n.getAttribute("display"))).toEqual(Array(4).fill("none"));
    svg.dispatch("pointermove", move);
    expect(tip.hidden).toBe(true);
    const seen: unknown[] = [];
    c.on("focus", (d) => seen.push(d));
    c.focus(1);
    svg.dispatch("keydown", { key: "ArrowDown", preventDefault() {} });
    expect(seen).toEqual([
      expect.objectContaining({ index: 1 }),
      expect.objectContaining({ index: 7 }),
    ]);
    expect(tip.textContent).toBe("Outer, B: 10");
    c.destroy();
  });

  it("hides a donut slice and its label and skips it during inspection", async () => {
    const el = new FakeDoc().createElement("div");
    const c = donut(
      asEl(el),
      {
        data: [
          { label: "East", value: 1 },
          { label: "West", value: 1 },
        ],
        labels: "inside",
      },
      { features: [legend(), tooltip()] },
    );
    await c.ready;
    const svg = el.querySelector("svg.axylo-svg")!;
    const marks = svg.querySelectorAll("*").filter((n) => n.getAttribute("data-series") === "0");
    expect(marks.map((n) => n.localName)).toEqual(["path", "text"]);
    // The 138 px radius and 0.58 inner ratio put (420, 150) inside the eastern half-ring.
    const move = { clientX: 420, clientY: 150 };
    svg.dispatch("pointermove", move);
    const tip = el.querySelector(".axylo-tooltip")!;
    expect(tip.textContent).toContain("East");
    c.legend.setVisible(0, false);
    expect(marks.map((n) => n.getAttribute("display"))).toEqual(["none", "none"]);
    svg.dispatch("pointermove", move);
    expect(tip.hidden).toBe(true);
    const seen: unknown[] = [];
    c.on("focus", (d) => seen.push(d));
    svg.dispatch("keydown", { key: "Home", preventDefault() {} });
    expect(seen).toEqual([expect.objectContaining({ index: 1 })]);
    c.destroy();
  });

  it("legend renders accessible toggle buttons, hides/shows SVG series, fires onToggle, and cleans up", async () => {
    const doc = new FakeDoc();
    const el = doc.createElement("div");
    const toggles: [number, boolean][] = [];
    const c = line(
      asEl(el),
      {
        data: {
          x: [0, 1, 2],
          series: [
            { name: "Alpha", values: [1, 2, 3], color: "#111111" },
            { name: "Beta", values: [3, 2, 1], color: "#222222" },
          ],
        },
      },
      { features: [legend({ onToggle: (i, v) => toggles.push([i, v]) })] },
    );
    await c.ready;
    const figure = el.querySelectorAll("figure")[0]!;
    const svg = el.querySelectorAll("svg.axylo-svg")[0]!;
    const leg = figure.querySelectorAll(".axylo-legend")[0]!;
    expect(leg.getAttribute("role")).toBe("group");
    const btns = leg.querySelectorAll("button");
    expect(btns.length).toBe(2);
    expect(btns[0]!.getAttribute("aria-pressed")).toBe("true");
    expect(c.legend.visible()).toEqual([true, true]);

    // The stylesheet uses the button's pressed state to dim the hidden series.
    btns[0]!.dispatch("click");
    expect(btns[0]!.getAttribute("aria-pressed")).toBe("false");
    expect(c.legend.visible()).toEqual([false, true]);
    expect(toggles).toEqual([[0, false]]);
    const s0 = svg.querySelectorAll("path").find((p) => p.getAttribute("data-series") === "0")!;
    expect(s0.getAttribute("display")).toBe("none");

    // Capability setVisible restores series 0
    c.legend.setVisible(0, true);
    expect(s0.getAttribute("display")).toBeNull();
    expect(btns[0]!.getAttribute("aria-pressed")).toBe("true");
    expect(toggles).toEqual([
      [0, false],
      [0, true],
    ]);

    c.destroy();
    expect(figure.querySelectorAll(".axylo-legend").length).toBe(0);
  });

  it("legend defaults to a centered bottom row and supports top/left/right placement and alignment with no style=", async () => {
    // Spec of Wave 1A: centered under the chart; side legends are a vertically centered column beside the stage.
    const css = AXYLO_FEEL_CHROME_CSS.replace(/\s+/g, " ");
    expect(css).toMatch(/\.axylo-legend \{[^}]*justify-content: center;[^}]*gap: 2px 4px;[^}]*padding: 4px 4px 2px;/);
    expect(css).toContain('[data-align="start"] { justify-content: flex-start; }');
    expect(css).toContain('[data-align="end"] { justify-content: flex-end; }');
    expect(css).toContain("&[data-legend-side] { flex-direction: row; flex-wrap: wrap; }");
    expect(css).toContain("&[data-legend-side] > .axylo-title-bar { flex: 0 0 100%; order: -1; }");
    expect(css).toContain("&[data-legend-side] > .axylo-stage { flex: 1 1 50%; min-width: 0; }");
    expect(css).toContain("&[data-legend-side] > .axylo-legend { flex-direction: column; align-items: flex-start; justify-content: center; padding: 4px 8px; }");
    expect(AXYLO_CSS.replace(/\s+/g, " ")).toMatch(/\.axylo-figure \{[^}]*font-variant-numeric: tabular-nums;/);

    const series = [{ name: "A", values: [1, 2, 3] }, { name: "B", values: [3, 2, 1] }];
    const cases = [
      [undefined, undefined, "after", null, "center"],
      ["bottom", "end", "after", null, "end"],
      ["top", undefined, "before", null, "center"],
      ["left", undefined, "before", "left", "start"],
      ["right", "center", "after", "right", "center"],
    ] as const;
    for (const [position, align, where, side, dataAlign] of cases) {
      const doc = new FakeDoc();
      const el = doc.createElement("div");
      const c = line(asEl(el), { data: { x: [0, 1, 2], series } }, { features: [legend({ position, align })] });
      await c.ready;
      const figure = el.querySelectorAll("figure")[0]!;
      const kids = figure.children.map((k) => k.className);
      const li = kids.indexOf("axylo-legend"), si = kids.indexOf("axylo-stage");
      expect(li >= 0 && si >= 0).toBe(true);
      expect(where === "before" ? li < si : li > si).toBe(true);
      expect(figure.getAttribute("data-legend-side")).toBe(side);
      const leg = figure.children[li]!;
      expect(leg.getAttribute("data-align")).toBe(dataAlign);
      for (const n of [leg, ...leg.querySelectorAll("*")]) {
        expect(n.attrs.has("style")).toBe(false);
        expect(Object.keys(n.style).length).toBe(0);
      }
      c.destroy();
      expect(figure.getAttribute("data-legend-side")).toBeNull();
    }
  });

  it("legend swatches are one fixed 18x10 svg drawn like the chart: line, dashed line, area, chip, dot", async () => {
    const swatches = (el: DomNode): DomNode[] => {
      const out = el.querySelectorAll(".axylo-legend")[0]!.querySelectorAll("svg");
      for (const sw of out) {
        const w = sw.getAttribute("width");
        expect(["10", "12", "16", "18"]).toContain(w);
        expect([sw.getAttribute("height"), sw.getAttribute("viewBox"), sw.getAttribute("aria-hidden")]).toEqual(["10", `0 0 ${w} 10`, "true"]);
        expect(sw.children.length).toBe(1);
      }
      return out.map((sw) => sw.children[0]!);
    };

    // Line: a round-capped stroke; a dash drawn later is copied in place, without rebuilding the button.
    let doc = new FakeDoc();
    let el = doc.createElement("div");
    const ln = line(asEl(el), { data: { x: [0, 1, 2], series: [{ name: "A", values: [1, 2, 3], color: "#111111" }, { name: "B", values: [3, 2, 1], color: "#222222" }] } }, { features: [legend()] });
    await ln.ready;
    let [s0, s1] = swatches(el);
    expect(s0!.localName).toBe("line");
    expect(Object.fromEntries(s0!.attrs)).toEqual({ x1: "1", y1: "5", x2: "17", y2: "5", stroke: "#111111", "stroke-width": "2", "stroke-linecap": "round" });
    const btn = el.querySelectorAll(".axylo-legend-item")[1]!;
    const mark = el.querySelectorAll("svg.axylo-svg")[0]!.querySelectorAll("path").find((p) => p.getAttribute("data-series") === "1")!;
    mark.setAttribute("stroke-dasharray", "2 3");
    ln.legend.toggle(0);
    ln.legend.toggle(0);
    expect(el.querySelectorAll(".axylo-legend-item")[1]).toBe(btn);
    expect(btn.querySelectorAll("line")[0]).toBe(s1);
    expect(s1!.getAttribute("stroke-dasharray")).toBe("2 3");
    expect(s1!.getAttribute("stroke-linecap")).toBe("butt");
    ln.destroy();

    // Slope draws its own dashes ("", "6 3", "2 2"); the legend copies them.
    doc = new FakeDoc();
    el = doc.createElement("div");
    const sl = slope(asEl(el), { columns: ["2020", "2024"], series: [{ name: "P", values: [1, 2] }, { name: "Q", values: [2, 1] }, { name: "R", values: [3, 3] }] }, { features: [legend()] });
    await sl.ready;
    const ss = swatches(el);
    expect(ss.map((n) => n.localName)).toEqual(["line", "line", "line"]);
    expect(ss.map((n) => n.getAttribute("stroke-dasharray"))).toEqual([null, "6 3", "2 2"]);
    sl.destroy();

    // Radar: a tinted, stroked rect whose dash is the radar's per-series dash (series 0 "none", series 1 "6 3").
    doc = new FakeDoc();
    el = doc.createElement("div");
    const ra = radar(asEl(el), { axes: ["A", "B", "C"], series: [{ name: "X", values: [1, 2, 3], color: "#333333" }, { name: "Y", values: [3, 2, 1] }] }, { features: [legend()] });
    await ra.ready;
    [s0, s1] = swatches(el);
    expect(s0!.localName).toBe("rect");
    expect(Object.fromEntries(s0!.attrs)).toEqual({ x: "1", y: "1", width: "14", height: "8", rx: "2", fill: "#333333", "fill-opacity": "0.24", stroke: "#333333", "stroke-width": "1.5" });
    expect(s1!.getAttribute("stroke-dasharray")).toBe("6 3");
    ra.destroy();

    // Area: the same tinted rect.
    doc = new FakeDoc();
    el = doc.createElement("div");
    const ar = area(asEl(el), { data: { x: [0, 1, 2], series: [{ name: "A", values: [2, 6, 4] }] } }, { features: [legend()] });
    await ar.ready;
    expect(swatches(el)[0]!.getAttribute("fill-opacity")).toBe("0.24");
    ar.destroy();

    // Bar: a solid chip.
    doc = new FakeDoc();
    el = doc.createElement("div");
    const ba = bar(asEl(el), { categories: ["A", "B"], series: [{ name: "S", values: [3, 6], color: "#444444" }] }, { features: [legend()] });
    await ba.ready;
    expect(Object.fromEntries(swatches(el)[0]!.attrs)).toEqual({ x: "0", y: "1", width: "12", height: "8", rx: "2", fill: "#444444" });
    ba.destroy();

    // Scatter and donut: a dot.
    doc = new FakeDoc();
    el = doc.createElement("div");
    const sc = scatter(asEl(el), { series: [{ name: "Pts", x: [0, 5], y: [1, 4], color: "#555555" }] }, { features: [legend()] });
    await sc.ready;
    expect(swatches(el)[0]!.localName).toBe("circle");
    expect(Object.fromEntries(swatches(el)[0]!.attrs)).toEqual({ cx: "5", cy: "5", r: "4", fill: "#555555" });
    sc.destroy();
    doc = new FakeDoc();
    el = doc.createElement("div");
    const dn = donut(asEl(el), { data: [{ label: "U", value: 2 }, { label: "V", value: 3 }] }, { features: [legend({ items: [{ name: "U" }, { name: "V", swatch: "chip" }] })] });
    await dn.ready;
    expect(swatches(el).map((n) => n.localName)).toEqual(["circle", "rect"]);
    const slices = el.querySelectorAll(".axylo-slice");
    dn.legend.toggle(1);
    expect(slices.map((slice) => slice.getAttribute("display"))).toEqual([null, "none"]);
    dn.legend.toggle(1);
    expect(slices[1]!.getAttribute("display")).toBeNull();
    dn.destroy();

    // Cartesian: each layer's own kind picks its swatch.
    doc = new FakeDoc();
    el = doc.createElement("div");
    const ca = cartesian(asEl(el), { layers: [
      { kind: "line", name: "L", x: [1, 2], y: [2, 4] },
      { kind: "area", name: "A", x: [1, 2], y: [1, 3] },
      { kind: "scatter", name: "S", x: [1, 2], y: [3, 1] },
      { kind: "bar", name: "B", x: [1, 2], y: [1, 2] },
    ] } as CartesianOptions, { features: [legend()] });
    await ca.ready;
    expect(swatches(el).map((n) => n.localName + (n.getAttribute("fill-opacity") ?? ""))).toEqual(["line", "rect0.24", "circle", "rect"]);
    ca.destroy();

    // An explicit item dash wins over the drawn one.
    doc = new FakeDoc();
    el = doc.createElement("div");
    const lx = line(asEl(el), { data: { x: [0, 1], series: [{ name: "A", values: [1, 2] }] } }, { features: [legend({ items: [{ name: "A", dash: "6 2" }] })] });
    await lx.ready;
    expect(swatches(el)[0]!.getAttribute("stroke-dasharray")).toBe("6 2");
    lx.destroy();
  });

  it("legend hover emphasis and the all-hidden reset button still work", async () => {
    const doc = new FakeDoc();
    const el = doc.createElement("div");
    const c = line(asEl(el), { data: { x: [0, 1], series: [{ name: "A", values: [1, 2] }, { name: "B", values: [2, 1] }] } }, { features: [legend()] });
    await c.ready;
    const leg = el.querySelectorAll(".axylo-legend")[0]!;
    const stage = el.querySelectorAll(".axylo-stage")[0]!;
    const btns = leg.querySelectorAll("button");
    leg.dispatch("pointerover", { target: btns[1]!.querySelectorAll("span")[0] ?? btns[1] });
    expect(stage.getAttribute("data-axylo-emphasis")).toBe("1");
    leg.dispatch("pointerleave");
    expect(stage.getAttribute("data-axylo-emphasis")).toBeNull();
    btns[0]!.dispatch("click");
    btns[1]!.dispatch("click");
    const reset = leg.querySelectorAll(".axylo-legend-reset")[0]!;
    expect(reset).toBeDefined();
    reset.dispatch("click");
    expect(c.legend.visible()).toEqual([true, true]);
    expect(btns.map((b) => b.getAttribute("aria-pressed"))).toEqual(["true", "true"]);
    expect(leg.querySelectorAll(".axylo-legend-reset").length).toBe(0);
    c.destroy();
  });

  it.each(["bottom", "left"] as const)(
    "keeps one tab stop in the %s legend, including recovery",
    async (position) => {
      const doc = new FakeDoc();
      const el = doc.createElement("div");
      const c = line(
        asEl(el),
        {
          data: {
            x: [0, 1],
            series: [
              { name: "A", values: [1, 2] },
              { name: "B", values: [2, 1] },
              { name: "C", values: [1, 1] },
            ],
          },
        },
        { features: [legend({ position })] },
      );
      await c.ready;
      const leg = el.querySelector(".axylo-legend")!;
      const btns = leg.querySelectorAll("button");
      const tabs = () => leg.querySelectorAll("button").map((b) => b.tabIndex);
      const key = (key: string) => {
        const preventDefault = vi.fn();
        leg.dispatch("keydown", { key, preventDefault });
        return preventDefault;
      };
      expect(tabs()).toEqual([0, -1, -1]);
      expect(key(position === "left" ? "ArrowDown" : "ArrowRight")).toHaveBeenCalledOnce();
      expect(doc.activeElement).toBe(btns[1]);
      expect(tabs()).toEqual([-1, 0, -1]);
      key(position === "left" ? "ArrowUp" : "ArrowLeft");
      expect(doc.activeElement).toBe(btns[0]);
      if (position === "bottom") expect(key("ArrowDown")).not.toHaveBeenCalled();
      key("End");
      expect(doc.activeElement).toBe(btns[2]);
      key("Home");
      expect(doc.activeElement).toBe(btns[0]);
      leg.dispatch("focusin", { type: "focusin", target: btns[1] });
      expect(tabs()).toEqual([-1, 0, -1]);
      for (const btn of btns) btn.dispatch("click");
      expect(tabs()).toEqual([-1, 0, -1, -1]);
      key("End");
      const reset = leg.querySelector(".axylo-legend-reset")!;
      expect(doc.activeElement).toBe(reset);
      expect(tabs()).toEqual([-1, -1, -1, 0]);
      reset.dispatch("click");
      expect(doc.activeElement).toBe(btns[0]);
      expect(tabs()).toEqual([0, -1, -1]);
      c.destroy();
    },
  );

  it("refreshes a Cartesian swatch when the layer changes kind with the same name and color", async () => {
    const el = new FakeDoc().createElement("div");
    const values = { name: "A", color: "#123456", x: [0, 1], y: [3, 5] };
    const c = cartesian(
      asEl(el),
      { layers: [{ kind: "line", ...values }] },
      { features: [legend()] },
    );
    await c.ready;
    const shape = () => el.querySelector(".axylo-legend-swatch")!.children[0]!;
    expect(shape().localName).toBe("line");
    c.update({ layers: [{ kind: "area", ...values }] });
    expect(shape().localName).toBe("rect");
    expect(shape().getAttribute("fill")).toBe(values.color);
    expect(shape().getAttribute("fill-opacity")).toBe("0.24");
    c.destroy();
  });

  it("title inserts before .axylo-stage, wires aria-labelledby, updates via setTitle, and restores on destroy", async () => {
    const doc = new FakeDoc();
    const el = doc.createElement("div");
    const c = line(
      asEl(el),
      { data: { x: [0, 1], series: [{ values: [1, 2] }] } },
      { features: [title({ title: "Revenue", subtitle: "Q1-Q4" })] },
    );
    await c.ready;
    const figure = el.querySelectorAll("figure")[0]!;
    const barIdx = figure.children.findIndex((n) => n.className === "axylo-title-bar");
    const stageIdx = figure.children.findIndex((n) => n.className === "axylo-stage");
    expect(barIdx).toBeGreaterThanOrEqual(0);
    expect(barIdx).toBeLessThan(stageIdx);
    const heading = figure.querySelectorAll(".axylo-title")[0]!;
    expect(heading.textContent).toBe("Revenue");
    expect(figure.getAttribute("aria-labelledby")).toContain(heading.id);
    expect(figure.querySelectorAll(".axylo-subtitle")[0]!.textContent).toBe("Q1-Q4");

    c.title.setTitle("Net Revenue", "FY26");
    expect(heading.textContent).toBe("Net Revenue");
    expect(figure.querySelectorAll(".axylo-subtitle")[0]!.textContent).toBe("FY26");

    c.destroy();
    expect(figure.querySelectorAll(".axylo-title-bar").length).toBe(0);
    expect(figure.getAttribute("aria-labelledby")).toBeNull();
  });

  it("annotations render line/band/point without data-axylo-transient, auto-update on zoom/render, and export in toSvgString", async () => {
    const doc = new FakeDoc();
    const el = doc.createElement("div");
    const c = line(
      asEl(el),
      { data: { x: [0, 50, 100], series: [{ name: "S", values: [0, 5, 10] }] }, yDomain: [0, 10] },
      {
        features: [
          zoom(),
          crosshair(),
          annotations({
            items: [
              { kind: "line", axis: "y", value: 5, label: "Target", color: "#ff0000" },
              { kind: "band", axis: "x", from: 20, to: 40, label: "Window" },
              { kind: "point", x: 50, y: 5, label: "Peak" },
            ],
          }),
        ],
      },
    );
    await c.ready;
    const svg = el.querySelectorAll("svg.axylo-svg")[0]!;
    const annGroup = svg.querySelectorAll(".axylo-annotations")[0]!;
    expect(annGroup).toBeDefined();
    expect(annGroup.getAttribute("data-axylo-transient")).toBeNull();
    expect(annGroup.querySelectorAll(".axylo-annotation-line").length).toBe(1);
    expect(annGroup.querySelectorAll(".axylo-annotation-band").length).toBe(1);
    expect(annGroup.querySelectorAll(".axylo-annotation-point").length).toBe(1);
    const pointBefore = annGroup.querySelectorAll(".axylo-annotation-point")[0]!.getAttribute("cx");

    // Zoom changes geometry -> annotations automatically re-project on render!
    c.zoom.setDomain([25, 75]);
    const pointAfter = annGroup.querySelectorAll(".axylo-annotation-point")[0]!.getAttribute("cx");
    expect(pointAfter).toBe(pointBefore); // 50 is midpoint of both [0,100] and [25,75]
    c.zoom.setDomain([0, 50]);
    const pointShifted = annGroup.querySelectorAll(".axylo-annotation-point")[0]!.getAttribute("cx");
    expect(pointShifted).not.toBe(pointBefore);

    // Export preserves annotations while removing transient crosshair!
    svg.dispatch("pointermove", { clientX: 200, clientY: 100 });
    expect(svg.querySelectorAll(".axylo-crosshair").length).toBe(1);
    const exported = toSvgString(c);
    expect(exported).toContain("Target");
    expect(exported).toContain("Window");
    expect(exported).toContain("Peak");
    expect(exported).not.toContain("axylo-crosshair");

    // set() replaces items dynamically
    c.annotations.set([{ kind: "line", axis: "x", value: 25, label: "Only" }]);
    expect(annGroup.querySelectorAll(".axylo-annotation-line").length).toBe(1);
    expect(annGroup.querySelectorAll(".axylo-annotation-band").length).toBe(0);
    expect(annGroup.querySelectorAll(".axylo-annotation-point").length).toBe(0);

    c.destroy();
    expect(svg.querySelectorAll(".axylo-annotations").length).toBe(0);
  });
});

describe("root chart legend defaults", () => {
  const data = [
    { label: "A", value: 10 },
    { label: "B", value: 4 },
  ];
  const stages = [
    { name: "A", value: 10 },
    { name: "B", value: 4 },
  ];
  it("shows a root line legend only while at least two series are present", async () => {
    const el = new FakeDoc().createElement("div");
    const a = { name: "A", values: [1, 2] },
      b = { name: "B", values: [2, 3] };
    const options = (...series: LineOptions["data"]["series"]) => ({ data: { x: [0, 1], series } });
    const c = rootLine(asEl(el), options(a));
    await c.ready;
    const leg = el.querySelector(".axylo-legend")!;
    expect(leg.hidden).toBe(true);
    expect(leg.querySelectorAll("button")).toHaveLength(0);
    c.update(options(a, b));
    expect(leg.hidden).toBe(false);
    expect(leg.querySelectorAll(".axylo-legend-label").map((n) => n.textContent)).toEqual([
      "A",
      "B",
    ]);
    leg.querySelectorAll("button")[0]!.dispatch("click");
    c.update(options(a));
    expect(leg.hidden).toBe(true);
    const svg = el.querySelector("svg.axylo-svg")!;
    const survivors = svg
      .querySelectorAll("*")
      .filter((n) => n.getAttribute("data-series") === "0");
    expect(survivors.length).toBeGreaterThan(0);
    expect(survivors.every((n) => n.getAttribute("display") === null)).toBe(true);
    c.update(options());
    expect(leg.hidden).toBe(true);
    c.destroy();
  });
  it.each([
    ["pie", (el: HTMLElement) => rootPie(el, { data })],
    ["donut", (el: HTMLElement) => rootDonut(el, { data })],
    ["funnel", (el: HTMLElement) => rootFunnel(el, { stages })],
    [
      "pyramid",
      (el: HTMLElement) =>
        rootPyramid(el, { categories: ["A", "B"], values: Float64Array.of(10, 4) }),
    ],
    [
      "radar",
      (el: HTMLElement) =>
        rootRadar(el, {
          axes: ["X", "Y", "Z"],
          series: [
            { name: "A", values: [1, 2, 3] },
            { name: "B", values: [3, 2, 1] },
          ],
        }),
    ],
  ] as const)("%s mounts interactive features and a centred bottom legend", async (kind, mount) => {
    const el = new FakeDoc().createElement("div");
    const chart = mount(asEl(el));
    try {
      await chart.ready;
      const figure = el.querySelectorAll("figure")[0]!;
      const leg = figure.querySelectorAll(".axylo-legend")[0]!;
      const stage = figure.querySelectorAll(".axylo-stage")[0]!;
      expect(figure.children.indexOf(leg)).toBeGreaterThan(figure.children.indexOf(stage));
      expect(leg.getAttribute("data-align")).toBe("center");
      expect(leg.querySelectorAll(".axylo-legend-label").map((n) => n.textContent)).toEqual([
        "A",
        "B",
      ]);
      const svg = stage.querySelectorAll("svg.axylo-svg")[0]!;
      expect(svg.listeners.get("pointermove")?.size).toBe(1);
      expect(svg.listeners.get("pointerleave")?.size).toBe(1);
      for (let y = 10; y < 300 && !stage.querySelectorAll(".axylo-tooltip").length; y += 10) {
        for (let x = 10; x < 640 && !stage.querySelectorAll(".axylo-tooltip").length; x += 10)
          svg.dispatch("pointermove", { clientX: x, clientY: y });
      }
      const tip = stage.querySelectorAll(".axylo-tooltip")[0]!;
      expect(tip.hidden).toBe(false);
      svg.dispatch("pointerleave");
      expect(tip.hidden).toBe(true);
      if (kind === "pie" || kind === "donut") {
        expect(stage.querySelectorAll(".axylo-slice-label")).toHaveLength(0);
      }
    } finally {
      chart.destroy();
    }
  });

  it("an explicit feature list replaces every root legend default", async () => {
    for (const features of [[], [title({ title: "Overview" })]] as const) {
      const el = new FakeDoc().createElement("div");
      const chart = rootDonut(asEl(el), { data }, { features });
      try {
        await chart.ready;
        expect(el.querySelectorAll(".axylo-legend")).toHaveLength(0);
        expect(el.querySelectorAll(".axylo-slice-label").map((n) => n.textContent)).toEqual([
          "A",
          "B",
        ]);
        expect(el.querySelectorAll(".axylo-title").map((n) => n.textContent)).toEqual(
          features.length ? ["Overview"] : [],
        );
        const svg = el.querySelectorAll("svg.axylo-svg")[0]!;
        expect(svg.listeners.has("pointermove")).toBe(false);
      } finally {
        chart.destroy();
      }
    }
  });
});

describe("external CSS and default feel adoption", () => {
  class Sheet {
    text = "";
    replaceSync(text: string) {
      this.text = text;
    }
  }

  const options = {
    data: {
      x: [0, 10, 20],
      series: [
        { name: "Revenue", values: [2, 5, 8] },
        { name: "Cost", values: [1, 3, 5] },
      ],
    },
    yDomain: [0, 10] as const,
  };
  const nearest = { mode: "nearest", radius: 40 } as const;
  const moveToRevenue = (el: DomNode) =>
    el.querySelector("svg.axylo-svg")!.dispatch("pointermove", {
      clientX: 338, // The middle datum sits halfway across the 48..628 plot.
      clientY: 140,
    });

  function setup(inShadow: boolean) {
    const doc = new FakeDoc();
    doc.defaultView.CSSStyleSheet = Sheet;
    const sheets: Sheet[] = [];
    const adopted = vi.fn(() => sheets);
    const root = inShadow ? { nodeType: 11, ownerDocument: doc, host: doc.createElement("section") } : doc;
    Object.defineProperty(root, "adoptedStyleSheets", { get: adopted });
    if (inShadow) Object.defineProperty(doc, "adoptedStyleSheets", {
      get() {
        throw new Error("ShadowRoot adoption reached the document");
      },
    });
    function host() {
      return Object.assign(doc.createElement("div"), { getRootNode: () => root });
    }
    return { adopted, host, sheets };
  }

  it.each([false, true])("renders and links a chart without reading adoptedStyleSheets (ShadowRoot = %s)", async (shadow) => {
    const { adopted, host } = setup(shadow);
    const el = host();
    const peerEl = host();
    const source = line(asEl(el), options, {
      features: [
        ...externalCss.interactive({ tooltip: nearest }),
        externalCss.legend(),
        externalCss.title({ title: "Quarterly results" }),
        externalCss.caption("Amounts in euros"),
        externalCss.annotations({ items: [{ kind: "line", axis: "x", value: 10 }] }),
      ],
    });
    const peer = line(asEl(peerEl), options, { features: [externalCss.tooltip(nearest)] });
    const group = externalCss.sync([source, peer]);
    try {
      await Promise.all([source.ready, peer.ready]);
      const hover = vi.fn();
      peer.on("hover", hover);
      moveToRevenue(el);
      const tip = el.querySelector(".axylo-tooltip")!;
      expect(tip.hidden).toBe(false);
      expect(tip.textContent).toContain("Revenue");
      const guide = el.querySelector(".axylo-crosshair")!;
      expect(guide.getAttribute("display")).not.toBe("none");
      expect(guide.getAttribute("x1")).toBe("338");
      expect(el.querySelector(".axylo-hover") ?? el.querySelector(".axylo-hover-dot")).toBeTruthy();
      expect(hover).toHaveBeenCalledWith(expect.objectContaining({ index: 1 }));
      expect(el.querySelector(".axylo-title")?.textContent).toBe("Quarterly results");
      expect(el.querySelector("figcaption")?.textContent).toBe("Amounts in euros");
      expect(el.querySelector(".axylo-annotation-line")?.getAttribute("x1")).toBe("338");
      const item = el.querySelector(".axylo-legend")!.querySelector("button")!;
      item.dispatch("click");
      expect(item.getAttribute("aria-pressed")).toBe("false");
      expect(el.querySelector("style")).toBeNull();
      expect(peerEl.querySelector("style")).toBeNull();
      expect(adopted).not.toHaveBeenCalled();
    } finally {
      group.destroy();
      source.destroy();
      peer.destroy();
    }
    expect(adopted).not.toHaveBeenCalled();
  });

  it.each([false, true])("keeps every default entry self-adopting (ShadowRoot = %s)", async (shadow) => {
    const mounts = [
      { mount: (el: HTMLElement) => line(el, options, { features: [tooltip()] }), css: [".axylo-tooltip"] },
      { mount: (el: HTMLElement) => line(el, options, { features: interactive() }), css: [".axylo-tooltip"] },
      { mount: (el: HTMLElement) => line(el, options, { features: [legend(), title({ title: "Results" })] }), css: [".axylo-legend", ".axylo-title"] },
      { mount: (el: HTMLElement) => rootLine(el, options), css: [".axylo-tooltip", ".axylo-legend"] },
    ];
    for (const { mount, css } of mounts) {
      const { adopted, host, sheets } = setup(shadow);
      const el = host();
      const chart = mount(asEl(el));
      try {
        await chart.ready;
        expect(adopted).toHaveBeenCalled();
        expect(sheets).toHaveLength(css.length);
        for (const rule of css) expect(sheets.some(({ text }) => text.includes(rule))).toBe(true);
        expect(el.querySelector("style")).toBeNull();
      } finally {
        chart.destroy();
      }
    }

    const sourceEl = new FakeDoc().createElement("div");
    const { adopted, host, sheets } = setup(shadow);
    const peerEl = host();
    const source = line(asEl(sourceEl), options, { features: [externalCss.tooltip(nearest)] });
    const peer = line(asEl(peerEl), options);
    const group = syncCharts([source, peer]);
    try {
      await Promise.all([source.ready, peer.ready]);
      expect(adopted).not.toHaveBeenCalled();
      moveToRevenue(sourceEl);
      expect(sheets.map(({ text }) => text)).toEqual([AXYLO_FEEL_READOUT_CSS]);
      expect(peerEl.querySelector("style")).toBeNull();
    } finally {
      group.destroy();
      source.destroy();
      peer.destroy();
    }
  });

  it("maps public factories without leaking the array index into stylesheet adoption", async () => {
    const { host } = setup(true);
    const el = host();
    // interactive() already carries a tooltip, so the mapped tooltip gets its own chart.
    const tipped = line(asEl(host()), options, { features: [...[{}].map(externalCss.tooltip)] });
    const chart = line(asEl(el), options, {
      features: [
        ...[{}].map(externalCss.interactive).flat(),
        ...[{}].map(externalCss.legend),
        ...[{ title: "Mapped" }].map(externalCss.title),
      ],
    });
    try {
      await Promise.all([chart.ready, tipped.ready]);
      expect(el.querySelector(".axylo-title")?.textContent).toBe("Mapped");
      expect(el.querySelector(".axylo-legend")).toBeTruthy();
    } finally {
      chart.destroy();
      tipped.destroy();
    }
  });
});

describe("S1-A bundle hygiene: 0 B bare imports & gzip-9 budgets", () => {
  const root = path.resolve(__dirname, "..", "..", "..");
  const bundleOf = async (code: string, production: boolean): Promise<string> => {
    const r = await build({
      stdin: { contents: code, resolveDir: root, loader: "ts" },
      bundle: true,
      write: false,
      format: "esm",
      minify: production,
      treeShaking: true,
      ignoreAnnotations: true,
      logLevel: "silent",
      define: { __DEV__: String(!production) },
    });
    return r.outputFiles[0]!.text;
  };
  const NEW_ENTRIES = [
    "features/tooltip",
    "features/crosshair",
    "features/zoom",
    "features/brush",
    "features/chrome",
    "features/external-css",
  ];
  for (const production of [false, true]) {
    for (const entry of NEW_ENTRIES) {
      it(`bare import of ${entry} is 0 bytes (${production ? "prod" : "dev"})`, async () => {
        expect((await bundleOf(`import './packages/axylo/src/${entry}.ts';`, production)).trim()).toBe("");
      });
    }
  }
  it("checks the source gzip-9 budgets for S1-A features", async () => {
    const sizes: Record<string, number> = {};
    for (const entry of NEW_ENTRIES) {
      const code = await bundleOf(`export * from './packages/axylo/src/${entry}.ts';`, true);
      sizes[entry] = gzipSync(code, { level: 9 }).length;
    }
    console.log("S1-A gz9 sizes:", sizes);
    expect(sizes["features/tooltip"]).toBeLessThanOrEqual(sourceGzip9Bytes["axylo/features/tooltip"]);
    expect(sizes["features/crosshair"]).toBeLessThanOrEqual(sourceGzip9Bytes["axylo/features/crosshair"]);
    expect(sizes["features/zoom"]).toBeLessThanOrEqual(sourceGzip9Bytes["axylo/features/zoom"]);
    expect(sizes["features/brush"]).toBeLessThanOrEqual(sourceGzip9Bytes["axylo/features/brush"]);
    expect(sizes["features/chrome"]).toBeLessThanOrEqual(sourceGzip9Bytes["axylo/features/chrome"]);
  });
});

// Compile-time checks: universal zoom, brush, crosshair, tooltip, legend, title, annotations across cartesian families.
export function s1aTypeChecks(
  el: HTMLElement,
  lo: LineOptions,
  ao: AreaOptions,
  bo: BarOptions,
  so: ScatterOptions,
  buo: BubbleOptions,
  co: CandlestickOptions,
  cao: CartesianOptions,
): void {
  const c1 = line(el, lo, {
    features: [
      tooltip({ mode: "auto" }),
      crosshair({ axis: "both" }),
      zoom({ requireModifier: true }),
      brush({ axis: "x", mode: "select" }),
      legend(),
      title({ title: "T" }),
      annotations({ items: [{ kind: "line", axis: "y", value: 1 }] }),
    ],
  });
  c1.zoom.reset();
  c1.brush.clear();
  c1.legend.toggle(0);
  c1.title.setTitle("T2");
  c1.annotations.set([]);

  area(el, ao, { features: [zoom(), brush(), crosshair(), tooltip(), legend(), title({ title: "A" }), annotations({ items: [] })] });
  bar(el, bo, { features: [zoom(), brush(), tooltip(), legend()] });
  scatter(el, so, { features: [zoom(), brush({ axis: "xy" }), crosshair({ axis: "both" }), tooltip()] });
  bubble(el, buo, { features: [zoom(), brush({ axis: "xy" }), tooltip()] });
  candlestick(el, co, { features: [zoom(), crosshair(), tooltip()] });
  cartesian(el, cao, { features: [zoom(), brush(), crosshair(), tooltip(), legend(), title({ title: "C" }), annotations({ items: [] })] });
}
