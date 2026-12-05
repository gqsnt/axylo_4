// C4-2: shared inspection. Expected values come from the stage brief and the fixtures, not from the output:
// a 640×300 host, x = [0, 10, 20], so datum 0 sits at the plot's left edge and datum 2 at its right edge.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { line } from "../src/charts/line";
import { legend, title } from "../src/features/chrome";
import { interactive } from "../src/features/interactive";
import { tooltip } from "../src/features/tooltip";
import { paint } from "../src/hierarchy/draw";
import { formatReadout, NO_DATA, READOUT_MAX_ROWS, stackTotals } from "../src/inspection/readout";
import {
  allSeriesHidden,
  hasHiddenSeries,
  isSeriesVisible,
  setSeriesVisible,
} from "../src/inspection/visibility";
import { showFatal } from "../src/shell/dom";
import { AXYLO_BASE_CSS as AXYLO_CSS } from "../src/theme/css";
import { AXYLO_TABLE_CSS } from "../src/theme/table-css";
import {
  adoptFeelCss,
  AXYLO_FEEL_CHROME_CSS,
  AXYLO_FEEL_READOUT_CSS,
  feelCss,
  feelRoot,
} from "../src/theme/feel-css";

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
    if (this.parentNode)
      this.parentNode.children = this.parentNode.children.filter((c) => c !== this);
    this.parentNode = null;
  }
  closest(tag: string): DomNode | null {
    let cur: DomNode | null = this;
    while (cur) {
      if (cur.localName === tag) return cur;
      cur = cur.parentNode;
    }
    return null;
  }
  querySelectorAll(sel: string): DomNode[] {
    const out: DomNode[] = [];
    const walk = (n: DomNode): void => {
      for (const c of n.children) {
        if (sel === "*") out.push(c);
        else if (
          sel === "svg.axylo-svg" &&
          c.localName === "svg" &&
          c.className.split(/\s+/).includes("axylo-svg")
        )
          out.push(c);
        else if (sel.startsWith(".") && c.className.split(/\s+/).includes(sel.slice(1)))
          out.push(c);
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

const walk = (n: DomNode, visit: (n: DomNode) => void): void => {
  visit(n);
  for (const c of n.children) walk(c, visit);
};
/** Every node under `root` that carries an inline style, by attribute or by a written style property. */
const styled = (root: DomNode): string[] => {
  const out: string[] = [];
  walk(root, (n) => {
    if (n.getAttribute("style") != null || Object.keys(n.style).length > 0)
      out.push(`${n.localName}.${n.className}`);
  });
  return out;
};
const classes = (n: DomNode): string[] => n.className.split(/\s+/).filter(Boolean);
const two = {
  x: [0, 10, 20],
  series: [
    { name: "A", values: [2, 5, 8] },
    { name: "B", values: [8, 5, 2] },
  ],
};
const one = { x: [0, 10, 20], series: [{ name: "S", values: [2, 5, 8] }] };
const svgOf = (e: DomNode): DomNode => e.querySelectorAll("svg.axylo-svg")[0]!;
const stageOf = (e: DomNode): DomNode => e.querySelectorAll(".axylo-stage")[0]!;
const tipOf = (e: DomNode): DomNode | undefined => e.querySelectorAll(".axylo-tooltip")[0];

describe("C4-2 stylesheet split", () => {
  it("keeps feature rules out of the base sheet and gives the table a minimum height", () => {
    expect(AXYLO_CSS).not.toMatch(/\.axylo-tooltip\s*\{/);
    expect(AXYLO_CSS).not.toContain(".axylo-hover");
    expect(AXYLO_CSS).not.toContain(".axylo-legend");
    expect(AXYLO_CSS).not.toContain(".axylo-table");
    expect(feelCss()).toMatch(/\.axylo-stage > \.axylo-table \{[^}]*min-height: 180px/);
  });

  it("the feel sheet carries the readout, hover styles, the four tokens and both media guards in @layer axylo", () => {
    for (const part of [AXYLO_FEEL_READOUT_CSS, AXYLO_FEEL_CHROME_CSS])
      expect(part.startsWith("@layer axylo {")).toBe(true);
    for (const needle of [
      ".axylo-tooltip",
      ".axylo-readout",
      ".axylo-hover",
      ".axylo-hover-dot",
      ".axylo-active",
      ".axylo-dim",
      ".axylo-tip-strip",
      "--axylo-active",
      "--axylo-dim",
      "--axylo-readout-bg",
      "--axylo-readout-fg",
      "forced-colors: active",
      "prefers-reduced-motion: reduce",
    ])
      expect(AXYLO_FEEL_READOUT_CSS).toContain(needle);
    expect(AXYLO_FEEL_READOUT_CSS).toMatch(
      /\.axylo-hover\s*\{\s*fill:\s*var\(--axylo-hover-fill[^}]*stroke-width:\s*1\.5/,
    );
    for (const needle of [".axylo-legend", ".axylo-title", ".axylo-subtitle"])
      expect(AXYLO_FEEL_CHROME_CSS).toContain(needle);
    expect(feelCss()).toBe(AXYLO_FEEL_READOUT_CSS + AXYLO_FEEL_CHROME_CSS + AXYLO_TABLE_CSS);
  });

  it("adoptFeelCss adopts each part once per document as a constructable sheet and creates no <style> element", () => {
    const created: string[] = [];
    const sheets: string[] = [];
    class Sheet {
      replaceSync(text: string): void {
        sheets.push(text);
      }
    }
    const doc = {
      defaultView: { CSSStyleSheet: Sheet },
      adoptedStyleSheets: [] as unknown[],
      createElement: (tag: string) => (created.push(tag), {}),
    };
    const d = doc as unknown as Document;
    expect(adoptFeelCss(d, AXYLO_FEEL_READOUT_CSS)).toBe(true);
    expect(adoptFeelCss(d, AXYLO_FEEL_READOUT_CSS)).toBe(true);
    expect(doc.adoptedStyleSheets.length).toBe(1);
    expect(adoptFeelCss(d, AXYLO_FEEL_CHROME_CSS)).toBe(true);
    expect(doc.adoptedStyleSheets.length).toBe(2);
    expect(sheets).toEqual([AXYLO_FEEL_READOUT_CSS, AXYLO_FEEL_CHROME_CSS]);
    expect(created).toEqual([]);
    // No constructable sheets: report it, never fall back to a <style> element.
    expect(
      adoptFeelCss(
        {
          defaultView: {},
          createElement: (tag: string) => (created.push(tag), {}),
        } as unknown as Document,
        AXYLO_FEEL_READOUT_CSS,
      ),
    ).toBe(false);
    expect(created).toEqual([]);
    expect(adoptFeelCss(null, AXYLO_FEEL_READOUT_CSS)).toBe(false);
  });

  it.each(["1", "2"])("adopts feel CSS for stylesheet sentinel %s", (sentinel) => {
    class Sheet {
      replaceSync(_text: string): void {}
    }
    const doc = {
      defaultView: {
        CSSStyleSheet: Sheet,
        getComputedStyle: () => ({ getPropertyValue: () => sentinel }),
      },
      documentElement: {},
      adoptedStyleSheets: [] as Sheet[],
    };
    const root = { nodeType: 11, host: {}, ownerDocument: doc, adoptedStyleSheets: [] as Sheet[] };
    const element = { ownerDocument: doc, getRootNode: () => root } as unknown as HTMLElement;
    expect(feelRoot(element)).toBe(root);
    expect(adoptFeelCss(doc as unknown as Document, AXYLO_FEEL_READOUT_CSS)).toBe(sentinel === "2");
    expect(adoptFeelCss(feelRoot(element), AXYLO_FEEL_READOUT_CSS)).toBe(true);
    expect(adoptFeelCss(feelRoot(element), AXYLO_FEEL_READOUT_CSS)).toBe(true);
    expect(adoptFeelCss(feelRoot(element), AXYLO_FEEL_CHROME_CSS)).toBe(true);
    expect(root.adoptedStyleSheets).toHaveLength(2);
    expect(doc.adoptedStyleSheets).toHaveLength(sentinel === "2" ? 1 : 0);
    const detached = { ownerDocument: doc, getRootNode: () => ({ nodeType: 11 }) };
    expect(feelRoot(detached as unknown as HTMLElement)).toBe(doc);
  });
});

describe("C4-2 CSP-safe styling", () => {
  it("only the live tooltip writes a CSSOM property when hovering and toggling the legend", async () => {
    const doc = new FakeDoc();
    const e = doc.createElement("div");
    const c = line(
      asEl(e),
      { data: two, yDomain: [0, 10] },
      { features: [...interactive(), legend(), title({ title: "T", subtitle: "sub" })] },
    );
    await c.ready;
    svgOf(e).dispatch("pointermove", { clientX: 338, clientY: 140 });
    expect(tipOf(e)?.hidden).toBe(false);
    const buttons = e.querySelectorAll(".axylo-legend-item");
    expect(buttons.length).toBe(2);
    buttons[0]!.dispatch("click");
    expect(buttons[0]!.getAttribute("aria-pressed")).toBe("false");
    expect(styled(e)).toEqual(["div.axylo-tooltip"]);
    expect(Object.keys(tipOf(e)!.style)).toEqual(["transform"]);
    expect(serializeXml(e)).not.toContain("style=");
    // The swatch colour is an SVG fill attribute.
    const swatch = e.querySelectorAll(".axylo-legend-swatch")[0]!;
    expect(swatch.localName).toBe("svg");
    expect(swatch.children[0]!.getAttribute("fill") || swatch.children[0]!.getAttribute("stroke")).toBeTruthy();
    c.destroy();
  });

  it("hierarchy paint writes a presentation attribute, not a style property", () => {
    const doc = new FakeDoc();
    const node = doc.createElementNS("", "path");
    paint(node as unknown as Element, "fill", "var(--axylo-series-1, #000)");
    paint(node as unknown as Element, "fill-opacity", "0.5");
    expect(node.getAttribute("fill")).toBe("var(--axylo-series-1, #000)");
    expect(node.getAttribute("fill-opacity")).toBe("0.5");
    expect(styled(node)).toEqual([]);
  });
});

describe("C4-2 pointer readout and click-to-pin", () => {
  it("opens 12px from the pointer and flips before crossing the right or bottom edge", async () => {
    const doc = new FakeDoc();
    const e = doc.createElement("div");
    const c = line(asEl(e), { data: one, yDomain: [0, 10] }, { features: interactive() });
    await c.ready;
    const svg = svgOf(e),
      stage = stageOf(e);
    svg.dispatch("pointermove", { clientX: 50, clientY: 60 });
    doc.flushRaf();
    expect(tipOf(e)!.style.transform).toBe("translate(62px,72px)");
    svg.dispatch("pointermove", { clientX: 626, clientY: 290 });
    doc.flushRaf();
    // The test tip measures 80×24, so its right/bottom edges are 12px before the pointer.
    expect(tipOf(e)!.style.transform).toBe("translate(534px,254px)");
    expect(classes(stage)).not.toContain("axylo-tip-strip");
    expect(classes(stage)).toContain("axylo-stage");
    expect(tipOf(e)!.className).toBe("axylo-tooltip");
    c.destroy();
    expect(classes(stage).filter((k) => k.startsWith("axylo-tip-"))).toEqual([]);
  });

  it("uses the strip when a host dimension is below 200×120", async () => {
    const doc = new FakeDoc();
    const e = doc.createElement("div");
    e.clientWidth = 199;
    e.clientHeight = 120;
    const c = line(asEl(e), { data: one, yDomain: [0, 10] }, { features: interactive() });
    await c.ready;
    const svg = svgOf(e);
    svg.clientWidth = 199;
    svg.clientHeight = 120;
    svg.dispatch("pointermove", { clientX: 100, clientY: 60 });
    expect(tipOf(e)?.hidden).toBe(false);
    expect(classes(stageOf(e))).toContain("axylo-tip-strip");
    c.destroy();
  });

  it("click pins the datum, a second click releases it, and Escape unpins and returns focus", async () => {
    const doc = new FakeDoc();
    const e = doc.createElement("div");
    const c = line(asEl(e), { data: one, yDomain: [0, 10] }, { features: interactive() });
    await c.ready;
    const svg = svgOf(e),
      stage = stageOf(e);
    svg.dispatch("pointermove", { clientX: 50, clientY: 240 });
    doc.flushRaf();
    const tip = tipOf(e)!;
    const first = tip.textContent;
    svg.dispatch("click");
    expect(classes(stage)).toContain("axylo-pinned");
    svg.dispatch("pointermove", { clientX: 626, clientY: 60 });
    doc.flushRaf();
    svg.dispatch("pointerleave");
    expect(tip.hidden).toBe(false);
    expect(tip.textContent).toBe(first);
    svg.dispatch("click");
    expect(classes(stage)).not.toContain("axylo-pinned");
    svg.dispatch("pointermove", { clientX: 626, clientY: 60 });
    doc.flushRaf();
    expect(tip.textContent).not.toBe(first);
    svg.dispatch("click");
    expect(classes(stage)).toContain("axylo-pinned");
    let focused = 0;
    svg.focus = () => void focused++;
    svg.dispatch("keydown", { key: "Escape", preventDefault() {} });
    expect(classes(stage)).not.toContain("axylo-pinned");
    expect(tip.hidden).toBe(true);
    expect(focused).toBe(1);
    c.destroy();
  });

  it("the hover payload carries the datum's own coordinates next to the pointer's", async () => {
    const doc = new FakeDoc();
    const e = doc.createElement("div");
    const c = line(asEl(e), { data: one, yDomain: [0, 10] }, { features: interactive() });
    await c.ready;
    const seen: { px: number; fx?: number }[] = [];
    c.on("hover", (d) => {
      if (d) seen.push(d as { px: number; fx?: number });
    });
    // 20 px right of x = 10, whose datum sits at the plot centre, 48 + 580 / 2 = 338.
    svgOf(e).dispatch("pointermove", { clientX: 358, clientY: 140 });
    expect(seen[0]!.px).toBe(358);
    expect(seen[0]!.fx).toBeCloseTo(338);
    // interactive() anchors the guide to that datum, not to the pointer 20 px away.
    const guide = svgOf(e).querySelectorAll(".axylo-crosshair")[0]!;
    expect(Number(guide.getAttribute("x1"))).toBeCloseTo(338);
    c.destroy();
  });
});

describe("C4-2 series visibility mask", () => {
  it("is per target, defaults to visible and reports all-hidden", () => {
    const a = {},
      b = {};
    expect(isSeriesVisible(a, 3)).toBe(true);
    setSeriesVisible(a, 0, false);
    expect(isSeriesVisible(a, 0)).toBe(false);
    expect(isSeriesVisible(b, 0)).toBe(true);
    expect(hasHiddenSeries(a)).toBe(true);
    expect(allSeriesHidden(a, 2)).toBe(false);
    setSeriesVisible(a, 1, false);
    expect(allSeriesHidden(a, 2)).toBe(true);
    setSeriesVisible(a, 0, true);
    setSeriesVisible(a, 1, true);
    expect(hasHiddenSeries(a)).toBe(false);
  });

  it("a legend toggle hides the series from pointer lookup and offers recovery when all are hidden", async () => {
    const doc = new FakeDoc();
    const e = doc.createElement("div");
    const c = line(
      asEl(e),
      { data: two, yDomain: [0, 10] },
      { features: [tooltip({ mode: "nearest", radius: 1e6 }), legend()] },
    );
    await c.ready;
    const svg = svgOf(e);
    const seen: { point?: { seriesIndex?: number } }[] = [];
    c.on("hover", (d) => {
      if (d) seen.push(d as { point?: { seriesIndex?: number } });
    });
    // Datum 0 of series A (value 2) is low on the left edge; series B's (value 8) is high. Aim at A's.
    svg.dispatch("pointermove", { clientX: 48, clientY: 240 });
    doc.flushRaf();
    expect(seen.at(-1)!.point!.seriesIndex).toBe(0);
    c.legend.setVisible(0, false);
    expect(isSeriesVisible(c, 0)).toBe(false);
    expect(isSeriesVisible(c, 1)).toBe(true);
    const before = seen.length;
    svg.dispatch("pointermove", { clientX: 49, clientY: 240 });
    doc.flushRaf();
    expect(seen.slice(before).some((d) => d.point?.seriesIndex === 0)).toBe(false);
    expect(tipOf(e)!.hidden).toBe(true);
    expect(e.querySelectorAll(".axylo-legend-reset").length).toBe(0);
    c.legend.setVisible(1, false);
    const reset = e.querySelectorAll(".axylo-legend-reset");
    expect(reset.length).toBe(1);
    reset[0]!.dispatch("click");
    expect(c.legend.visible()).toEqual([true, true]);
    expect(hasHiddenSeries(c)).toBe(false);
    expect(e.querySelectorAll(".axylo-legend-reset").length).toBe(0);
    c.destroy();
  });

  it("keyboard focus that lands on a hidden series moves to the same datum on a visible one", async () => {
    const doc = new FakeDoc();
    const e = doc.createElement("div");
    const c = line(asEl(e), { data: two, yDomain: [0, 10] }, { features: [legend()] });
    await c.ready;
    const seen: { point?: { seriesIndex?: number } }[] = [];
    c.on("focus", (d) => {
      if (d) seen.push(d as { point?: { seriesIndex?: number } });
    });
    c.focus(0);
    expect(seen.at(-1)!.point!.seriesIndex).toBe(0);
    c.legend.setVisible(0, false);
    c.focus(0);
    await Promise.resolve();
    expect(seen.at(-1)!.point!.seriesIndex).toBe(1);
    c.destroy();
  });
});

describe("C4-2 grid paint and fatal note", () => {
  it("the grid path reads --axylo-grid and no longer draws currentColor at 0.15", async () => {
    const doc = new FakeDoc();
    const e = doc.createElement("div");
    const c = line(asEl(e), { data: one, yDomain: [0, 10] });
    await c.ready;
    const grid = e.querySelectorAll(".axylo-grid")[0]!.children[0]!;
    expect(grid.getAttribute("stroke")).toMatch(/^var\(--axylo-grid, var\(--axylo-default-grid, /);
    expect(grid.getAttribute("stroke")).not.toContain("currentColor");
    expect(grid.getAttribute("stroke-opacity")).toBeNull();
    c.destroy();
  });

  it("showFatal leaves one visible alert note in the host, clears it, and never throws", () => {
    const doc = new FakeDoc();
    const e = doc.createElement("div");
    showFatal(asEl(e), true);
    showFatal(asEl(e), true);
    const notes = e.querySelectorAll(".axylo-message");
    expect(notes.length).toBe(1);
    expect(classes(notes[0]!)).toContain("axylo-note");
    expect(notes[0]!.getAttribute("role")).toBe("alert");
    expect(notes[0]!.textContent).toBeTruthy();
    showFatal(asEl(e), false);
    expect(e.querySelectorAll(".axylo-message").length).toBe(0);
    expect(() => showFatal({} as HTMLElement, true)).not.toThrow();
  });
});

describe("C4-2 multi-series readout", () => {
  it("shows eight rows then +N more, and reads gaps as no data", () => {
    const rows = Array.from({ length: 11 }, (_, i) => ({
      name: `S${i}`,
      value: i === 1 ? NaN : i === 2 ? null : i,
    }));
    const r = formatReadout(rows, { header: "x = 4" });
    expect(READOUT_MAX_ROWS).toBe(8);
    expect(r.rows.length).toBe(8);
    expect(r.more).toBe(3);
    expect(r.rows[0]).toBe("S0: 0");
    expect(r.rows[1]).toBe("S1: no data");
    expect(r.rows[2]).toBe("S2: no data");
    expect(r.text.split("\n")[0]).toBe("x = 4");
    expect(r.text.split("\n").at(-1)).toBe("+3 more");
    expect(formatReadout(rows.slice(0, 8)).text).not.toContain("more");
  });

  it("skips masked series and totals positive and negative stacks apart", () => {
    const r = formatReadout(
      [
        { name: "A", value: 1 },
        { name: "B", value: 2 },
      ],
      { visible: (i) => i !== 0, format: (v) => v.toFixed(1) },
    );
    expect(r.rows).toEqual(["B: 2.0"]);
    expect(stackTotals([3, -2, NaN, null, 4, -1])).toEqual({ positive: 7, negative: -3 });
    expect(stackTotals([3, -2, 4], (i) => i !== 0)).toEqual({ positive: 4, negative: -2 });
  });

  it("for any series list: min(n, 8) rows, max(0, n - 8) more, and every gap reads no data", () => {
    fc.assert(
      fc.property(
        fc.array(fc.oneof(fc.double(), fc.constant(null), fc.constant(undefined)), {
          maxLength: 40,
        }),
        (values) => {
          const r = formatReadout(values.map((value, i) => ({ name: `s${i}`, value })));
          expect(r.rows.length).toBe(Math.min(values.length, 8));
          expect(r.more).toBe(Math.max(0, values.length - 8));
          r.rows.forEach((row, i) => {
            const v = values[i];
            expect(row.endsWith(`: ${NO_DATA}`)).toBe(v == null || !Number.isFinite(v));
          });
        },
      ),
    );
  });
});

describe("C5-1A layout hygiene and document-level Escape", () => {
  const reads = (root: DomNode): number => {
    let n = 0;
    walk(root, (node) => (n += node.rectReads + node.offsetReads));
    return n;
  };

  it("streaming renders while hovering read no geometry: only resize and scroll expire the cached rect", async () => {
    const doc = new FakeDoc();
    const e = doc.createElement("div");
    const c = line(asEl(e), { data: two, yDomain: [0, 10] }, { features: interactive() });
    await c.ready;
    let renders = 0;
    const on = (c as unknown as { on: (ev: string, fn: () => void) => () => void }).on;
    const off = on("render", () => renders++);
    const svg = svgOf(e);
    svg.dispatch("pointermove", { clientX: 338, clientY: 140 });
    doc.flushRaf();
    expect(tipOf(e)?.hidden).toBe(false);
    const before = reads(e);
    expect(before).toBeGreaterThan(0);
    // The hovered column keeps its values, so the readout text (and with it the tip size) stays the same.
    for (let k = 1; k <= 5; k++) {
      c.update({
        data: {
          x: [0, 10, 20],
          series: two.series.map((s) => ({
            ...s,
            values: s.values.map((v, i) => (i === 1 ? v : v + k / 10)),
          })),
        },
        yDomain: [0, 10],
      });
      doc.flushRaf();
      // The pointer keeps moving over the same box between frames.
      svg.dispatch("pointermove", { clientX: 340 + k, clientY: 140 });
      doc.flushRaf();
    }
    expect(renders).toBeGreaterThan(0);
    expect(reads(e)).toBe(before);
    // A window scroll is a layout change: the next move reads the rect again.
    doc.dispatchWindow("scroll");
    svg.dispatch("pointermove", { clientX: 345, clientY: 140 });
    doc.flushRaf();
    expect(reads(e)).toBeGreaterThan(before);
    off();
    c.destroy();
  });

  it("Escape on the document dismisses a hover-only tip until the datum changes, and the listener lives only while open", async () => {
    const doc = new FakeDoc();
    const keyListeners = new Set<(e: unknown) => void>();
    Object.assign(doc, {
      addEventListener: (type: string, fn: (e: unknown) => void) => {
        if (type === "keydown") keyListeners.add(fn);
      },
      removeEventListener: (type: string, fn: (e: unknown) => void) => {
        if (type === "keydown") keyListeners.delete(fn);
      },
    });
    const press = (): void => {
      for (const fn of [...keyListeners]) fn({ key: "Escape", preventDefault() {} });
    };
    const e = doc.createElement("div");
    const c = line(asEl(e), { data: one, yDomain: [0, 10] }, { features: interactive() });
    await c.ready;
    const svg = svgOf(e);
    expect(keyListeners.size).toBe(0);
    svg.dispatch("pointermove", { clientX: 50, clientY: 60 });
    doc.flushRaf();
    expect(tipOf(e)?.hidden).toBe(false);
    expect(keyListeners.size).toBe(1);
    // The svg never had focus: the keydown reaches only the document.
    press();
    expect(tipOf(e)?.hidden).toBe(true);
    expect(keyListeners.size).toBe(0);
    svg.dispatch("pointermove", { clientX: 52, clientY: 60 });
    doc.flushRaf();
    expect(tipOf(e)?.hidden).toBe(true);
    svg.dispatch("pointermove", { clientX: 626, clientY: 290 });
    doc.flushRaf();
    expect(tipOf(e)?.hidden).toBe(false);
    expect(keyListeners.size).toBe(1);
    svg.dispatch("pointerleave", { relatedTarget: null });
    expect(keyListeners.size).toBe(0);
    svg.dispatch("pointermove", { clientX: 50, clientY: 60 });
    doc.flushRaf();
    expect(keyListeners.size).toBe(1);
    c.destroy();
    expect(keyListeners.size).toBe(0);
  });
});
