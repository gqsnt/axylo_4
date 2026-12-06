import { describe, expect, it } from "vitest";
import { line } from "../src/charts/line.js";
import { brush, type BrushRange } from "../src/features/brush.js";
import { internalsOf } from "../src/shell/runtime.js";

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
  get className(): string {
    return this.attrs.get("class") ?? "";
  }
  set className(v: string) {
    this.attrs.set("class", v);
  }
  get parentElement(): FakeEl | null {
    return this.parentNode;
  }
  get lastElementChild(): FakeEl | null {
    return this.children[this.children.length - 1] ?? null;
  }
  setAttribute(k: string, v: string): void {
    this.attrs.set(k, String(v));
    if (k === "id") this.id = String(v);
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
    for (const n of nodes) {
      if (n.parentNode) n.remove();
      n.parentNode = this;
      this.children.push(n);
    }
  }
  appendChild(n: FakeEl): FakeEl {
    this.append(n);
    return n;
  }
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
    return {
      left: 0,
      top: 0,
      width: this.clientWidth,
      height: this.clientHeight,
      right: this.clientWidth,
      bottom: this.clientHeight,
    };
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
  focus(): void {
    this.ownerDocument.activeElement = this;
  }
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
      getComputedStyle: () => ({
        getPropertyValue: (n: string) => (n === "--axylo-stylesheet" ? "1" : ""),
      }),
      matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
      ResizeObserver: class {
        constructor(_cb: unknown) {
          doc.roCount++;
        }
        observe(t: FakeEl) {
          doc.observed.add(t);
        }
        unobserve(t: FakeEl) {
          doc.observed.delete(t);
        }
        disconnect() {
          doc.roCount--;
        }
      },
      MutationObserver: class {
        observe() {}
        disconnect() {}
      },
    };
  }
  createElement(tag: string, w = 640, h = 320): FakeEl {
    return new FakeEl(tag, this, w, h);
  }
  createElementNS(_ns: string, tag: string): FakeEl {
    return new FakeEl(tag, this);
  }
}

const el = (doc: FakeDoc, w = 640, h = 320) =>
  doc.createElement("div", w, h) as unknown as HTMLElement;

const data = {
  x: [0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100],
  series: [{ values: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] }],
};

const rectOf = (svg: FakeEl) => svg.queryAll((n) => n.getAttribute("class") === "axylo-brush")[0];
const settle = () => new Promise((res) => setTimeout(res, 20));

describe("W8: a resize during a brush drag", () => {
  it("drops the stale-geometry preview, commits nothing, and keeps the earlier selection", async () => {
    const doc = new FakeDoc();
    const seen: (BrushRange | null)[] = [];
    const c = line(
      el(doc),
      { data, xDomain: [0, 100] },
      {
        size: { width: 320, height: 200 },
        features: [brush({ onChange: (r) => seen.push(r) })],
      },
    );
    await c.ready;
    const svg = internalsOf(c)!.svg as unknown as FakeEl;
    const b = (
      c as unknown as { brush: { setRange(r: BrushRange): void; range(): BrushRange | null } }
    ).brush;
    b.setRange({ x: [20, 60] });
    seen.length = 0;
    svg.dispatch("pointerdown", { pointerId: 1, clientX: 100, clientY: 50 });
    svg.dispatch("pointermove", { pointerId: 1, clientX: 250, clientY: 50 });
    // Rotation or a collapsing sidebar: the plot under the finger changes mid-gesture.
    c.resize(640, 320);
    await settle();
    const plot = internalsOf(c)!.host.geometry!()!.plot;
    svg.dispatch("pointermove", { pointerId: 1, clientX: 500, clientY: 50 });
    svg.dispatch("pointerup", { pointerId: 1, clientX: 500, clientY: 50 });
    // Pixels captured under the old plot cannot be inverted through the new scale, so nothing is committed.
    expect(seen).toEqual([]);
    expect(b.range()).toEqual({ x: [20, 60] });
    // The shown rect is the earlier selection on the new plot, spanning its full height.
    const r = rectOf(svg)!;
    expect(r.getAttribute("display")).not.toBe("none");
    expect(Number(r.getAttribute("x"))).toBeCloseTo(plot.left + 0.2 * plot.width, 6);
    expect(Number(r.getAttribute("width"))).toBeCloseTo(0.4 * plot.width, 6);
    expect(Number(r.getAttribute("height"))).toBe(plot.height);
    // The next gesture starts on the new geometry.
    svg.dispatch("pointerdown", { pointerId: 2, clientX: plot.left, clientY: 50 });
    svg.dispatch("pointermove", { pointerId: 2, clientX: plot.left + plot.width / 2, clientY: 50 });
    svg.dispatch("pointerup", { pointerId: 2, clientX: plot.left + plot.width / 2, clientY: 50 });
    const x = b.range()!.x!;
    expect(x[0]).toBeCloseTo(0, 6);
    expect(x[1]).toBeCloseTo(50, 6);
    c.destroy();
  });
});
