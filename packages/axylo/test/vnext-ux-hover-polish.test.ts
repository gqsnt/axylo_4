// UX polish: pointer hover paints point markers on the source and synced peers, peers clear on a missing key,
// Escape dismisses the tip, 'x' mode reads across sparse gaps, zoom leaves Ctrl+wheel to the browser, and
// interactive() installs tooltip + crosshair. Expected values come from the fixture geometry (plot 48..628 x 12..272).
import { describe, expect, it } from "vitest";
import { line } from "../src/charts/line";
import { bar } from "../src/charts/bar";
import { tooltip } from "../src/features/tooltip";
import { zoom } from "../src/features/zoom";
import { interactive } from "../src/features/interactive";
import { syncCharts } from "../src/sync";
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

const ring = (svg: DomNode): DomNode | undefined => svg.querySelectorAll("path").find((n) => n.getAttribute("data-axylo-transient") === "1");

describe("UX hover polish", () => {
  it("hover paints point markers on the source and synced peer, Escape dismisses, leave clears", async () => {
    const doc = new FakeDoc();
    const ea = doc.createElement("div"), eb = doc.createElement("div");
    const data = { x: [0, 10, 20], series: [{ name: "S", values: [2, 5, 8], color: "#087e8b" }] };
    const a = line(asEl(ea), { data, yDomain: [0, 10] }, { features: interactive() });
    const b = line(asEl(eb), { data, yDomain: [0, 10] }, { features: interactive() });
    await Promise.all([a.ready, b.ready]);
    const group = syncCharts([a, b]);
    const sa = ea.querySelectorAll("svg.axylo-svg")[0]!, sb = eb.querySelectorAll("svg.axylo-svg")[0]!;
    const peer: unknown[] = [];
    b.on("hover", (d) => peer.push(d));
    // x = 10 sits at the plot centre, 48 + 580 / 2 = 338.
    sa.dispatch("pointermove", { clientX: 338, clientY: 140 });
    expect(ring(sa)?.getAttribute("class")).toBe("axylo-hover-dot");
    expect(ring(sb)?.getAttribute("class")).toBe("axylo-hover-dot");
    expect(ring(sa)?.getAttribute("fill")).toBe("var(--axylo-active, #087e8b)");
    expect(ring(sb)?.getAttribute("fill")).toBe("var(--axylo-active, #087e8b)");
    const d = peer[0] as { index: number; px: number; label: string; reading: unknown };
    expect(d.index).toBe(1);
    // The peer's payload is snapped to its datum, not to a cursor it never saw.
    expect(d.px).toBeCloseTo(338);
    expect(typeof d.label).toBe("string");
    expect(d.reading).toBeTruthy();
    const tip = ea.querySelectorAll(".axylo-tooltip")[0]!;
    expect(tip.hidden).toBe(false);
    sa.dispatch("keydown", { key: "Escape", preventDefault() {} });
    expect(tip.hidden).toBe(true);
    expect(ring(sb)?.getAttribute("class")).toBe("");
    // The same datum stays dismissed until the pointer reaches another one.
    sa.dispatch("pointermove", { clientX: 339, clientY: 140 });
    expect(tip.hidden).toBe(true);
    group.destroy();
    a.destroy();
    b.destroy();
  });

  it("uses one grouped datum for the outline and tooltip, and clears both in the gap above it", async () => {
    const doc = new FakeDoc();
    const el = doc.createElement("div");
    const chart = bar(asEl(el), {
      categories: ["A"],
      series: [{ name: "Tall", values: [10] }, { name: "Short", values: [2] }],
      yDomain: [0, 10],
    }, { features: [tooltip()] });
    await chart.ready;
    const svg = el.querySelectorAll("svg.axylo-svg")[0]!;
    const readings: unknown[] = [];
    chart.on("hover", (reading) => readings.push(reading));
    const short = svg.querySelectorAll(".axylo-bar")[1]!;
    // Both series meet at the category centre, x = 338. The short bar reaches y = 220.
    svg.dispatch("pointermove", { clientX: 345, clientY: 240 });
    const tip = el.querySelectorAll(".axylo-tooltip")[0]!;
    expect(tip.querySelectorAll(".axylo-tip-head")[0]?.textContent).toBe("A");
    const rows = tip.querySelectorAll(".axylo-tip-row");
    expect(rows.map((r) => [r.children[1]?.textContent, r.children[2]?.textContent])).toEqual([
      ["Tall", "10"],
      ["Short", "2"],
    ]);
    expect(readings.at(-1)).toMatchObject({ index: 1, point: { seriesIndex: 1, y: 2 } });
    expect(ring(svg)?.getAttribute("d")).toBe(short.getAttribute("d"));
    expect(ring(svg)?.getAttribute("class")).toBe("axylo-hover");
    expect(ring(svg)?.getAttribute("fill")).toBe("none");
    svg.dispatch("pointermove", { clientX: 345, clientY: 200 });
    expect(tip.hidden).toBe(true);
    expect(ring(svg)?.getAttribute("d")).toBe("");
    expect(readings.at(-1)).toBeNull();
    chart.destroy();
  });

  it("'x' mode reads a sparse line across gaps wider than the default 40 px radius", async () => {
    const doc = new FakeDoc();
    const e = doc.createElement("div");
    const c = line(asEl(e), { data: { x: [0, 100], series: [{ name: "S", values: [1, 9] }] }, yDomain: [0, 10] }, { features: interactive() });
    await c.ready;
    const svg = e.querySelectorAll("svg.axylo-svg")[0]!;
    // 48 + 580 * 0.3 = 222: 174 px from the nearest point, far beyond 40.
    svg.dispatch("pointermove", { clientX: 222, clientY: 140 });
    expect(e.querySelectorAll(".axylo-tooltip")[0]?.hidden).toBe(false);
    c.destroy();
  });

  it("zoom leaves Ctrl/Meta+wheel to the browser's page zoom by default", async () => {
    const doc = new FakeDoc();
    const e = doc.createElement("div");
    const c = line(asEl(e), { data: { x: [0, 10, 20], series: [{ name: "S", values: [2, 5, 8] }] }, yDomain: [0, 10] }, { features: [zoom()] });
    await c.ready;
    const svg = e.querySelectorAll("svg.axylo-svg")[0]!;
    let prevented = false;
    svg.dispatch("wheel", { clientX: 338, deltaY: -1, ctrlKey: true, preventDefault: () => void (prevented = true) });
    expect(prevented).toBe(false);
    expect(c.zoom.domain()).toBeNull();
    c.destroy();
  });
});
