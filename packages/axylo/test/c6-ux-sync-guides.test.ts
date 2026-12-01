// Crosshair only on Cartesian charts and never doubled over the column scrub, a donut side legend that fits its
// viewBox, arrow keys that continue from the clicked datum with the same readout, and a tooltip surface that
// follows the chart's own background token. Geometry comes from the fake 640 x 300 stage (line plot 48..628).
import { describe, expect, it } from "vitest";
import { line } from "../src/charts/line";
import { bar } from "../src/charts/bar";
import { donut } from "../src/charts/donut";
import { interactive } from "../src/features/interactive";
import { AXYLO_FEEL_READOUT_CSS } from "../src/theme/feel-css";
import { xValueText } from "../src/charts/cartesian-core";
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
  querySelector(sel: string): DomNode | null {
    return this.querySelectorAll(sel)[0] ?? null;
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

const transient = (svg: DomNode): DomNode[] => {
  const out: DomNode[] = [];
  walk(svg, (n) => {
    if (n.getAttribute("data-axylo-transient") === "1") out.push(n);
  });
  return out;
};

const shown = (n: DomNode): boolean => n.getAttribute("display") !== "none";
const energy = {
  slices: [
    { label: "Nucléaire", value: 41864 },
    { label: "Hydraulique", value: 11234 },
    { label: "Éolien renouvelable terrestre", value: 7012 },
    { label: "Solaire photovoltaïque", value: 1842 },
  ],
};

describe("C6 guides, legend fit, keyboard sync and tooltip surface", () => {
  it("(a) draws no crosshair on a donut, even while a slice is hovered", async () => {
    const doc = new FakeDoc();
    const e = doc.createElement("div");
    const c = donut(asEl(e), { data: energy.slices }, { features: interactive() });
    await c.ready;
    // Side layout (640 >= 550): ring centred at x = 460 / 2 = 230, y = 150, outer radius 146; (230, 40) is on it.
    svgOf(e).dispatch("pointermove", { clientX: 230, clientY: 40 });
    const lines = transient(svgOf(e)).filter((n) => n.className === "axylo-crosshair");
    expect(lines.filter(shown)).toEqual([]);
    c.destroy();
  });

  it("(a) keeps a single vertical guide while a multi-series line is x-scrubbed", async () => {
    const doc = new FakeDoc();
    const e = doc.createElement("div");
    const c = line(asEl(e), { data: two, yDomain: [0, 10] }, { features: interactive() });
    await c.ready;
    svgOf(e).dispatch("pointermove", { clientX: 338, clientY: 140 });
    const marks = transient(svgOf(e));
    expect(marks.filter((n) => n.className === "axylo-scrub-guide")).toHaveLength(1);
    expect(marks.filter((n) => n.className === "axylo-crosshair").filter(shown)).toEqual([]);
    c.destroy();
  });

  it("(b) fits every donut side-legend row inside the viewBox", async () => {
    const doc = new FakeDoc();
    const e = doc.createElement("div");
    const c = donut(asEl(e), { data: energy.slices, labels: "side" });
    await c.ready;
    const rows = svgOf(e)
      .querySelectorAll("text")
      .filter((t) => t.className === "axylo-slice-label" && t.getAttribute("x"));
    expect(rows.length).toBe(4);
    for (const t of rows) {
      expect(t.getAttribute("font-size")).toBe("12");
      // 12 px text at 7 px per character, with a 6 px right margin.
      expect(
        Number(t.getAttribute("x")) + Array.from(t.textContent ?? "").length * 7,
      ).toBeLessThanOrEqual(640 - 6);
    }
    // The longest row is shortened in the middle, so its share survives.
    expect(rows.some((t) => t.textContent!.includes("…") && /%\)$/.test(t.textContent!))).toBe(
      true,
    );
    c.destroy();
  });

  it("(c) ArrowRight after a click continues from the clicked datum and opens the structured readout", async () => {
    const doc = new FakeDoc();
    const e = doc.createElement("div");
    const c = line(asEl(e), { data: two, yDomain: [0, 10] }, { features: interactive() });
    await c.ready;
    const svg = svgOf(e);
    svg.dispatch("pointermove", { clientX: 338, clientY: 140 }); // the x = 10 column
    svg.dispatch("click");
    svg.dispatch("pointerleave", { relatedTarget: null });
    svg.focus();
    svg.dispatch("keydown", { key: "ArrowRight", preventDefault() {} });
    expect(c.readout()?.text).toMatch(/^(A|B), 20: /);
    const tip = tipOf(e)!;
    expect(tip.hidden).toBe(false);
    expect(tip.children[0]!.textContent).toBe("20");
    // The same scrub guide and series dots as the pointer, and the keyboard ring is the hover dot, not a bare ring.
    const marks = transient(svg);
    expect(marks.filter((n) => n.className === "axylo-scrub-dot")).toHaveLength(2);
    expect(
      Number(marks.find((n) => n.className === "axylo-scrub-guide")!.getAttribute("x1")),
    ).toBeCloseTo(628);
    c.destroy();
  });

  it("(c) ArrowUp/ArrowDown move across series and ArrowLeft/ArrowRight along x", async () => {
    const doc = new FakeDoc();
    const e = doc.createElement("div");
    // Distinct values per column: the readout re-hits the focused datum, and coincident points would tie.
    const apart = {
      x: [0, 10, 20],
      series: [
        { name: "A", values: [2, 5, 8] },
        { name: "B", values: [8, 6, 2] },
      ],
    };
    const c = line(asEl(e), { data: apart, yDomain: [0, 10] }, { features: interactive() });
    await c.ready;
    const svg = svgOf(e);
    svg.focus();
    const key = (k: string): string => {
      svg.dispatch("keydown", { key: k, preventDefault() {} });
      return c.readout()!.text;
    };
    expect(key("ArrowRight")).toBe("A, 0: 2");
    expect(key("ArrowRight")).toBe("A, 10: 5");
    expect(key("ArrowDown")).toBe("B, 10: 6");
    expect(key("ArrowLeft")).toBe("B, 0: 8");
    c.destroy();
  });

  it("(c) repeated ArrowLeft/ArrowRight on a bar chart always outlines the bar and keeps the readout", async () => {
    const doc = new FakeDoc();
    const e = doc.createElement("div");
    const data = { x: [0, 10, 20, 30], series: [{ name: "S", values: [3, 7, 1, 9] }] };
    const c = bar(asEl(e), { data, yDomain: [0, 10] }, { features: interactive() });
    await c.ready;
    const svg = svgOf(e);
    // A fractional CSS zoom and offset: the keyboard probe at a bar's top edge round-trips through client pixels.
    svg.getBoundingClientRect = () => ({ left: 0.37, top: 0.71, width: 704.3, height: 330.7 });
    svg.focus();
    const ring = (): DomNode[] =>
      transient(svg).filter((n) => n.localName === "path" && (n.getAttribute("d") ?? "") !== "");
    const step = (k: string, x: number, value: number): void => {
      svg.dispatch("keydown", { key: k, preventDefault() {} });
      expect(c.readout()?.text).toBe(`${x}: S: ${value}`);
      const tip = tipOf(e)!;
      expect(tip.hidden).toBe(false);
      // A bar is outlined in its own rectangle; the point ring's arc command would be the orphaned circle.
      const paths = ring();
      expect(paths.length).toBeGreaterThan(0);
      for (const p of paths) expect(p.getAttribute("d")).not.toMatch(/a/i);
    };
    step("ArrowRight", 0, 3);
    step("ArrowRight", 10, 7);
    step("ArrowRight", 20, 1);
    step("ArrowRight", 30, 9);
    step("ArrowLeft", 20, 1);
    step("ArrowLeft", 10, 7);
    step("ArrowLeft", 0, 3);
    step("ArrowRight", 10, 7);
    step("ArrowLeft", 0, 3);
    step("ArrowRight", 10, 7);
    step("ArrowLeft", 0, 3);
    c.destroy();
  });

  it("(c) keyboard focus on a bar outlines the bar itself even when no hover readout follows", async () => {
    const doc = new FakeDoc();
    const e = doc.createElement("div");
    const data = { x: [0, 10, 20, 30], series: [{ name: "S", values: [3, 7, 1, 9] }] };
    const c = bar(asEl(e), { data, yDomain: [0, 10] });
    await c.ready;
    const svg = svgOf(e);
    svg.focus();
    for (const k of [
      "ArrowRight",
      "ArrowLeft",
      "ArrowLeft",
      "ArrowLeft",
      "ArrowRight",
      "ArrowLeft",
    ]) {
      svg.dispatch("keydown", { key: k, preventDefault() {} });
      await new Promise((r) => setTimeout(r, 0));
      const paths = transient(svg).filter(
        (n) => n.localName === "path" && (n.getAttribute("d") ?? "") !== "",
      );
      expect(paths.length).toBeGreaterThan(0);
      for (const p of paths) expect(p.getAttribute("d")).not.toMatch(/a/i);
    }
    c.destroy();
  });

  it("(d) gives the tooltip the chart's background token chain before the scheme fallback", () => {
    expect(AXYLO_FEEL_READOUT_CSS).toContain(
      "--axylo-tip-bg:var(--axylo-readout-bg,var(--axylo-background,var(--axylo-backdrop,var(--axylo-default-background,",
    );
    expect(AXYLO_FEEL_READOUT_CSS).toContain("background:var(--axylo-tip-bg)");
    // The washed-out white fill over a hovered bar is gone; the box keeps a subtle 1 px edge.
    expect(AXYLO_FEEL_READOUT_CSS).not.toContain("fill:#fff;fill-opacity:.16");
  });

  it("reads 13-digit epoch-ms x values as dates, never as raw grouped digits", () => {
    const text = xValueText(1764828000000, (v) => v.toLocaleString("en-US"));
    expect(text).not.toMatch(/\d{1,3}(,\d{3}){4}/);
    expect(text).toMatch(/2025/);
    expect(xValueText(42, String)).toBe("42");
  });
});
