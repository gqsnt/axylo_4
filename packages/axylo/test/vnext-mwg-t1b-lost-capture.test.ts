import { describe, expect, it } from "vitest";
import { line } from "../src/charts/line.js";
import { zoom } from "../src/features/zoom.js";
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

const data = { x: [0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100], series: [{ values: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] }] };
type Domainish = { domain(): readonly [number, number] | null };

describe("MWG T1-b: lostpointercapture ends gestures cleanly", () => {
  it("zoom: capture lost mid-pinch leaves no stale pointer and the next pinch works", async () => {
    const doc = new FakeDoc();
    const c = line(el(doc), { data, xDomain: [0, 100] }, { size: { width: 640, height: 320 }, features: [zoom()] });
    await c.ready;
    const svg = internalsOf(c)!.svg as unknown as FakeEl;
    const z = (c as unknown as { zoom: Domainish }).zoom;
    svg.dispatch("pointerdown", { pointerId: 1, clientX: 200, clientY: 100 });
    svg.dispatch("pointerdown", { pointerId: 2, clientX: 400, clientY: 100 });
    svg.dispatch("pointermove", { pointerId: 2, clientX: 500, clientY: 100 });
    const pinched = z.domain()!;
    expect(pinched[1] - pinched[0]).toBeLessThan(100);
    svg.dispatch("lostpointercapture", { pointerId: 2 });
    svg.dispatch("lostpointercapture", { pointerId: 1 });
    // Idempotent: a later pointerup / repeated loss for the same pointers is a no-op.
    svg.dispatch("pointerup", { pointerId: 1, clientX: 200, clientY: 100 });
    svg.dispatch("lostpointercapture", { pointerId: 2 });
    // The dead pointers must not move the view any more.
    svg.dispatch("pointermove", { pointerId: 1, clientX: 50, clientY: 100 });
    expect(z.domain()).toEqual(pinched);
    // Fresh pinch: exactly two live pointers, so it starts a pinch rather than being swallowed by stale entries.
    svg.dispatch("pointerdown", { pointerId: 3, clientX: 200, clientY: 100 });
    svg.dispatch("pointerdown", { pointerId: 4, clientX: 400, clientY: 100 });
    svg.dispatch("pointermove", { pointerId: 4, clientX: 600, clientY: 100 });
    const again = z.domain()!;
    expect(again[1] - again[0]).toBeLessThan(pinched[1] - pinched[0]);
    svg.dispatch("pointerup", { pointerId: 3 });
    svg.dispatch("pointerup", { pointerId: 4 });
    c.destroy();
  });

  it("brush: capture lost before pointerup clears the preview and commits no range", async () => {
    const doc = new FakeDoc();
    const seen: (BrushRange | null)[] = [];
    const c = line(el(doc), { data, xDomain: [0, 100] }, {
      size: { width: 640, height: 320 },
      features: [brush({ onChange: (r) => seen.push(r) })],
    });
    await c.ready;
    const svg = internalsOf(c)!.svg as unknown as FakeEl;
    const box = () => svg.queryAll((n) => n.getAttribute("class") === "axylo-brush")[0];
    svg.dispatch("pointerdown", { pointerId: 7, clientX: 150, clientY: 100 });
    svg.dispatch("pointermove", { pointerId: 7, clientX: 400, clientY: 100 });
    const preview = box();
    expect(preview, "drag paints a preview").toBeTruthy();
    expect(preview!.style.display === "none" || preview!.getAttribute("display") === "none").toBe(false);
    svg.dispatch("lostpointercapture", { pointerId: 7 });
    svg.dispatch("pointerup", { pointerId: 7, clientX: 400, clientY: 100 });
    svg.dispatch("lostpointercapture", { pointerId: 7 });
    expect(seen.some((r) => r !== null), "no range committed").toBe(false);
    const after = box();
    expect(!after || after.style.display === "none" || after.getAttribute("display") === "none" || after.parentNode === null).toBe(true);
    c.destroy();
  });
});
