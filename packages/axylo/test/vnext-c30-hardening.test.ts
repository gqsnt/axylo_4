import { describe, expect, it, vi } from "vitest";
import { line } from "../src/charts/line.js";
import { area } from "../src/charts/area.js";
import { bar } from "../src/charts/bar.js";
import { donut } from "../src/charts/donut.js";
import { compact } from "../src/charts/compact.js";
import { zoom } from "../src/features/zoom.js";
import { brush } from "../src/features/brush.js";
import { annotations, legend } from "../src/features/chrome.js";
import { syncCharts } from "../src/sync.js";
import { internalsOf } from "../src/shell/runtime.js";
import { feelCss } from "../src/theme/feel-css.js";

class FakeEl {
  children: FakeEl[] = [];
  parentNode: FakeEl | null = null;
  attrs = new Map<string, string>();
  listeners = new Map<string, Set<(e: unknown) => void>>();
  textContent: string | null = "";
  style: Record<string, string> = {};
  id = "";
  type = "";
  hidden = false;
  disabled = false;
  tabIndex = -1;
  isConnected = true;
  localName: string;
  removedCount = 0;
  clientWidth: number;
  clientHeight: number;
  constructor(
    readonly tagName: string,
    readonly ownerDocument: FakeDoc,
    w = 640,
    h = 320,
  ) {
    this.localName = tagName.toLowerCase();
    this.clientWidth = w;
    this.clientHeight = h;
  }
  get className(): string { return this.attrs.get("class") ?? ""; }
  set className(v: string) { this.attrs.set("class", v); }
  get parentElement(): FakeEl | null { return this.parentNode; }
  get lastElementChild(): FakeEl | null { return this.children[this.children.length - 1] ?? null; }
  setAttribute(k: string, v: string): void {
    this.attrs.set(k, String(v));
    if (k === "id") this.id = String(v);
  }
  getAttribute(k: string): string | null { return this.attrs.get(k) ?? null; }
  hasAttribute(k: string): boolean { return this.attrs.has(k); }
  removeAttribute(k: string): void { this.attrs.delete(k); }
  append(...nodes: FakeEl[]): void {
    for (const n of nodes) {
      if (n.parentNode) n.remove();
      n.parentNode = this;
      this.children.push(n);
    }
  }
  appendChild(n: FakeEl): FakeEl { this.append(n); return n; }
  insertBefore(n: FakeEl, ref: FakeEl | null): FakeEl {
    if (n.parentNode) n.remove();
    n.parentNode = this;
    const i = ref ? this.children.indexOf(ref) : -1;
    if (i < 0) this.children.push(n);
    else this.children.splice(i, 0, n);
    return n;
  }
  replaceChildren(...nodes: FakeEl[]): void {
    for (const c of this.children) c.parentNode = null;
    this.children = [];
    this.append(...nodes);
  }
  remove(): void {
    if (this.parentNode) {
      this.removedCount++;
      this.parentNode.children = this.parentNode.children.filter((c) => c !== this);
      this.parentNode = null;
    }
  }
  getBoundingClientRect() {
    return { left: 0, top: 0, width: this.clientWidth, height: this.clientHeight, right: this.clientWidth, bottom: this.clientHeight };
  }
  addEventListener(t: string, l: (e: unknown) => void): void {
    let s = this.listeners.get(t);
    if (!s) this.listeners.set(t, (s = new Set()));
    s.add(l);
  }
  removeEventListener(t: string, l: (e: unknown) => void): void {
    this.listeners.get(t)?.delete(l);
  }
  dispatch(t: string, ev: Record<string, unknown> = {}): void {
    const e = { type: t, preventDefault() {}, ...ev };
    for (const l of [...(this.listeners.get(t) ?? [])]) {
      if (typeof l === "function") l(e);
      else (l as { handleEvent(x: unknown): void }).handleEvent(e);
    }
  }
  focus(): void { this.ownerDocument.activeElement = this; }
  queryAll(pred: (el: FakeEl) => boolean, out: FakeEl[] = []): FakeEl[] {
    for (const c of this.children) {
      if (pred(c)) out.push(c);
      c.queryAll(pred, out);
    }
    return out;
  }
}

class FakeDoc {
  documentElement: FakeEl;
  activeElement: FakeEl | null = null;
  roCount = 0;
  observed = new Set<FakeEl>();
  defaultView: Record<string, unknown>;
  constructor() {
    this.documentElement = new FakeEl("html", this);
    const doc = this;
    this.defaultView = {
      devicePixelRatio: 1,
      getComputedStyle: () => ({ getPropertyValue: (n: string) => (n === "--axylo-stylesheet" ? "1" : "") }),
      matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
      ResizeObserver: class {
        constructor(_cb: unknown) { doc.roCount++; }
        observe(t: FakeEl) { doc.observed.add(t); }
        unobserve(t: FakeEl) { doc.observed.delete(t); }
        disconnect() { doc.roCount--; }
      },
      MutationObserver: class { observe() {} disconnect() {} },
    };
  }
  createElement(tag: string, w = 640, h = 320): FakeEl { return new FakeEl(tag, this, w, h); }
  createElementNS(_ns: string, tag: string): FakeEl { return new FakeEl(tag, this); }
}

const el = (doc: FakeDoc, w = 640, h = 320) => doc.createElement("div", w, h) as unknown as HTMLElement;

describe("C3-0 hardening regressions", () => {
  it("sync zoom propagates once per gesture (no double-redraw) and keeps peer zoom.domain() synced", async () => {
    const doc = new FakeDoc();
    const data = { x: [0, 10, 20, 30, 40], series: [{ values: [1, 3, 2, 5, 4] }] };
    const a = line(el(doc), { data }, { size: { width: 640, height: 320 }, features: [zoom()] });
    const b = line(el(doc), { data }, { size: { width: 640, height: 320 }, features: [zoom()] });
    await Promise.all([a.ready, b.ready]);

    const rendersB = vi.fn();
    b.on("render", rendersB);

    const group = syncCharts([a, b]);
    a.zoom.setDomain([10, 30]);
    expect(rendersB).toHaveBeenCalledTimes(1);
    expect(b.zoom.domain()).toEqual([10, 30]);

    group.destroy();
    a.destroy();
    b.destroy();
  });

  it("Shift+ArrowLeft/Right pans zoom without moving point focus, and viewFast updates summary without detaching overlay", async () => {
    const doc = new FakeDoc();
    const host = doc.createElement("div");
    const c = line(
      host as unknown as HTMLElement,
      { data: { x: [0, 10, 20, 30, 40], series: [{ values: [1, 2, 3, 4, 5] }] }, xDomain: [10, 30] },
      { size: { width: 640, height: 320 }, features: [zoom(), annotations({ items: [{ kind: "line", axis: "x", value: 20 }] })] },
    );
    await c.ready;
    c.focus(2);
    expect(c.readout()?.index).toBe(2);

    const inner = internalsOf(c)!;
    const svg = inner.svg as unknown as FakeEl;
    const overlay = svg.children.find((ch) => ch.getAttribute("class") === "axylo-overlay")!;
    const removalsBefore = overlay.removedCount;
    const summaryEl = host.queryAll((n) => n.localName === "p")[0]!;
    const summaryBefore = summaryEl.textContent;

    svg.focus();
    svg.dispatch("keydown", { key: "ArrowRight", shiftKey: true });
    expect(c.readout()?.index).toBe(2); // Point focus untouched by Shift+Arrow pan!
    expect(c.zoom.domain()![0]).toBeGreaterThan(10);
    expect(overlay.removedCount).toBe(removalsBefore); // Overlay stayed attached during viewFast!
    expect(summaryEl.textContent).not.toBe(summaryBefore); // Summary refreshed with new domain!

    c.destroy();
  });

  it("atomically removes [data-axylo-ssr] placeholder on first paint", async () => {
    const doc = new FakeDoc();
    const host = doc.createElement("div");
    const ssrFig = doc.createElement("figure");
    ssrFig.setAttribute("data-axylo-ssr", "1");
    host.append(ssrFig);
    expect(host.children.length).toBe(1);

    const c = line(host as unknown as HTMLElement, { data: { x: [0, 1], series: [{ values: [1, 2] }] } }, { size: { width: 400, height: 200 } });
    await c.ready;
    expect(host.children.length).toBe(1);
    expect(host.children[0]!.getAttribute("data-axylo-ssr")).toBeNull();
    expect(host.children[0]!.localName).toBe("figure");
    c.destroy();
  });

  it("brush mode='zoom' reports AX199 and declines cleanly on non-cartesian charts", async () => {
    const doc = new FakeDoc();
    const host = doc.createElement("div");
    const c = donut(
      host as unknown as HTMLElement,
      { data: [{ label: "A", value: 10 }, { label: "B", value: 20 }] },
      { size: { width: 400, height: 300 }, features: [brush({ mode: "zoom" })] },
    );
    await c.ready;
    const svg = internalsOf(c)!.svg as unknown as FakeEl;
    svg.dispatch("pointerdown", { pointerId: 1, clientX: 50, clientY: 50 });
    svg.dispatch("pointermove", { pointerId: 1, clientX: 200, clientY: 50 });
    svg.dispatch("pointerup", { pointerId: 1, clientX: 200, clientY: 50 });
    expect(c.diagnostics().some((d) => d.code === "AX199")).toBe(true);
    c.destroy();
  });

  it("annotations clip out-of-range items, legend refreshes dynamically with minHeight 24px, and area/bar set data-series", async () => {
    const doc = new FakeDoc();
    const host = doc.createElement("div");
    const c = line(
      host as unknown as HTMLElement,
      { data: { x: [10, 20, 30], series: [{ name: "Alpha", values: [1, 2, 3] }] }, xDomain: [10, 30], yDomain: [0, 10] },
      {
        size: { width: 640, height: 320 },
        features: [
          legend(),
          annotations({
            items: [
              { kind: "line", axis: "x", value: 5, label: "OffLeft" },
              { kind: "line", axis: "x", value: 20, label: "Visible" },
              { kind: "band", axis: "x", from: 0, to: 15, label: "Clamped" },
              { kind: "point", x: 100, y: 5, label: "OffRight" },
            ],
          }),
        ],
      },
    );
    await c.ready;

    const svg = internalsOf(c)!.svg as unknown as FakeEl;
    const lines = svg.queryAll((n) => n.getAttribute("class") === "axylo-annotation-line");
    expect(lines.length).toBe(1); // OffLeft clipped!
    const pts = svg.queryAll((n) => n.getAttribute("class") === "axylo-annotation-point");
    expect(pts.length).toBe(0); // OffRight clipped!
    const bands = svg.queryAll((n) => n.getAttribute("class") === "axylo-annotation-band");
    expect(bands.length).toBe(1);
    expect(Number(bands[0]!.getAttribute("x"))).toBeGreaterThanOrEqual(48); // Clamped to plot.left!

    const buttonsBefore = host.queryAll((n) => n.getAttribute("class") === "axylo-legend-item");
    expect(buttonsBefore.length).toBe(1);
    expect(feelCss()).toMatch(/\.axylo-legend button\s*\{[^}]*min-height:\s*24px/);

    // Update with a second series: legend refreshes dynamically!
    c.update({ data: { x: [10, 20, 30], series: [{ name: "Alpha", values: [1, 2, 3] }, { name: "Beta", values: [3, 2, 1] }] } });
    await new Promise((r) => setTimeout(r, 30));
    const buttonsAfter = host.queryAll((n) => n.getAttribute("class") === "axylo-legend-item");
    expect(buttonsAfter.length).toBe(2);
    c.destroy();

    // area and bar tag paths with data-series
    const ah = doc.createElement("div");
    const ac = area(ah as unknown as HTMLElement, { data: { x: [0, 1], series: [{ values: [1, 2] }, { values: [2, 3] }] } }, { size: { width: 400, height: 200 } });
    const bh = doc.createElement("div");
    const bc = bar(bh as unknown as HTMLElement, { categories: ["A", "B"], series: [{ values: [1, 2] }, { values: [2, 3] }] }, { size: { width: 400, height: 200 } });
    await Promise.all([ac.ready, bc.ready]);
    expect((internalsOf(ac)!.svg as unknown as FakeEl).queryAll((n) => n.getAttribute("data-series") === "1").length).toBe(1);
    expect((internalsOf(bc)!.svg as unknown as FakeEl).queryAll((n) => n.getAttribute("data-series") === "1").length).toBe(1);
    ac.destroy();
    bc.destroy();
  });

  it("compact shares one ResizeObserver per document across multiple auto-sized sparklines and disconnects cleanly", () => {
    const doc = new FakeDoc();
    const h1 = compact(el(doc, 100, 24), { values: [1, 2, 3] });
    const h2 = compact(el(doc, 100, 24), { values: [3, 2, 1] });
    expect(doc.roCount).toBe(1); // Shared ResizeObserver!
    expect(doc.observed.size).toBe(2);
    h1.destroy();
    expect(doc.roCount).toBe(1);
    expect(doc.observed.size).toBe(1);
    h2.destroy();
    expect(doc.roCount).toBe(0);
    expect(doc.observed.size).toBe(0);
  });
});
