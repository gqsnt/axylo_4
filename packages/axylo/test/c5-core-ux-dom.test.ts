// Campaign 5 core UX on a live mount: the structured column readout, scrub marks, emphasis, bar caps and fades.
// The fake DOM is the C4 inspection fixture: a 640×300 host whose line plot spans x 48..628 and y 12..272
// (lineDriver: left 48, top 12, width w - 60, height h - 40).
import { describe, expect, it, vi } from "vitest";
import { line } from "../src/charts/line";
import { area } from "../src/charts/area";
import { bar } from "../src/charts/bar";
import { interactive } from "../src/features/interactive";
import { tooltip } from "../src/features/tooltip";
import { setSeriesVisible } from "../src/inspection/visibility";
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
const many = (count: number) => ({
  x: [0, 10, 20],
  series: Array.from({ length: count }, (_, i) => ({ name: `S${i}`, values: [i, i, i] })),
});

describe("C5 structured column readout", () => {
  it("x-scrubs a multi-series line: bold header, one swatch/name/value row per series, payload unchanged", async () => {
    const doc = new FakeDoc();
    const e = doc.createElement("div");
    const c = line(asEl(e), { data: two, yDomain: [0, 10] }, { features: interactive() });
    await c.ready;
    const seen: { index: number; label: string }[] = [];
    c.on("hover", (d) => {
      if (d) seen.push(d as { index: number; label: string });
    });
    // x = 10 sits at the plot centre, 48 + 580 / 2 = 338; both series read 5 there.
    svgOf(e).dispatch("pointermove", { clientX: 338, clientY: 140 });
    const tip = tipOf(e)!;
    expect(tip.hidden).toBe(false);
    const [head, ...rows] = tip.children;
    expect(head!.className).toBe("axylo-tip-head");
    expect(head!.textContent).toBe("10");
    expect(rows.map((r) => r.className)).toEqual(["axylo-tip-row", "axylo-tip-row"]);
    expect(rows.map((r) => [r.children[1]!.textContent, r.children[2]!.textContent])).toEqual([
      ["A", "5"],
      ["B", "5"],
    ]);
    const swatch = rows[0]!.children[0]!;
    expect(swatch.localName).toBe("svg");
    expect(swatch.children[0]!.getAttribute("fill")).toBeTruthy();
    // The hover event still carries the driver's reading of the hit datum.
    expect(seen.at(-1)!.label).toMatch(/^(A|B), 10: 5$/);
    expect(styled(e)).toEqual(["div.axylo-tooltip"]);
    expect(serializeXml(e)).not.toContain("style=");
    c.destroy();
  });

  it("draws a guide plus a halo and dot per visible series on the transient overlay, and no emphasis", async () => {
    const doc = new FakeDoc();
    const e = doc.createElement("div");
    const c = line(asEl(e), { data: two, yDomain: [0, 10] }, { features: [tooltip()] });
    await c.ready;
    svgOf(e).dispatch("pointermove", { clientX: 338, clientY: 140 });
    const marks = transient(svgOf(e));
    const guide = marks.find((n) => n.className === "axylo-scrub-guide")!;
    expect(Number(guide.getAttribute("x1"))).toBeCloseTo(338);
    expect(guide.getAttribute("y1")).toBe("12");
    expect(guide.getAttribute("y2")).toBe("272");
    expect(guide.getAttribute("stroke-opacity")).toBe("0.5");
    const halos = marks.filter((n) => n.className === "axylo-halo");
    expect(halos).toHaveLength(2);
    expect(halos[0]!.getAttribute("stroke-width")).toBe("3");
    expect(halos[0]!.getAttribute("stroke-opacity")).toBe("0.22");
    expect(marks.filter((n) => n.className === "axylo-scrub-dot")).toHaveLength(2);
    expect(stageOf(e).getAttribute("data-axylo-emphasis") ?? "").toBe("");
    svgOf(e).dispatch("pointerleave");
    expect(marks.find((n) => n.className === "axylo-scrub")!.getAttribute("display")).toBe("none");
    c.destroy();
  });

  it("respects the legend mask, folds past 8 rows into '+N more', and keeps text overrides plain", async () => {
    const doc = new FakeDoc();
    const e = doc.createElement("div");
    const c = line(asEl(e), { data: many(10), yDomain: [0, 10] }, { features: [tooltip()] });
    await c.ready;
    setSeriesVisible(c, 3, false);
    svgOf(e).dispatch("pointermove", { clientX: 338, clientY: 140 });
    const tip = tipOf(e)!;
    // 9 visible series: 8 rows and a footer for the ninth.
    expect(tip.children.filter((n) => n.className === "axylo-tip-row")).toHaveLength(8);
    expect(tip.children.at(-1)!.className).toBe("axylo-tip-more");
    expect(tip.children.at(-1)!.textContent).toBe("+1 more");
    const names = tip.children
      .filter((n) => n.className === "axylo-tip-row")
      .map((r) => r.children[1]!.textContent);
    expect(names).not.toContain("S3");
    c.destroy();

    const f = doc.createElement("div");
    const d = line(
      asEl(f),
      { data: two, yDomain: [0, 10] },
      { features: [tooltip({ text: (i) => (i ? `T${i}` : null) })] },
    );
    await d.ready;
    svgOf(f).dispatch("pointermove", { clientX: 338, clientY: 60 });
    expect(tipOf(f)!.textContent).toMatch(/^T\d$/);
    expect(tipOf(f)!.children).toHaveLength(0);
    d.destroy();
  });

  it("a nearest-mode hover sets the stage emphasis to the hovered series and clears it on leave", async () => {
    const doc = new FakeDoc();
    const e = doc.createElement("div");
    const c = line(
      asEl(e),
      { data: two, yDomain: [0, 10] },
      { features: [tooltip({ mode: "nearest", radius: 1e6 })] },
    );
    await c.ready;
    // Datum 0 of series B (value 8) is high on the left edge.
    svgOf(e).dispatch("pointermove", { clientX: 48, clientY: 60 });
    expect(stageOf(e).getAttribute("data-axylo-emphasis")).toBe("1");
    svgOf(e).dispatch("pointerleave");
    expect(stageOf(e).getAttribute("data-axylo-emphasis")).toBe("");
    c.destroy();
  });

  it("a short same-side move glides after a pause", async () => {
    const doc = new FakeDoc();
    const e = doc.createElement("div");
    const c = line(asEl(e), { data: one, yDomain: [0, 10] }, { features: interactive() });
    await c.ready;
    const now = vi.spyOn(performance, "now").mockReturnValue(0);
    try {
      svgOf(e).dispatch("pointermove", { clientX: 330, clientY: 140 });
      doc.flushRaf();
      expect(tipOf(e)!.className).toBe("axylo-tooltip");
      now.mockReturnValue(100);
      svgOf(e).dispatch("pointermove", { clientX: 350, clientY: 140 });
      doc.flushRaf();
      expect(tipOf(e)!.className).toBe("axylo-tooltip axylo-tip-glide");
    } finally {
      now.mockRestore();
      c.destroy();
    }
  });
});

describe("C5 mark geometry", () => {
  it("line paths join round; sparse bars round only their value end; stacked interior edges stay square", async () => {
    const doc = new FakeDoc();
    const e = doc.createElement("div");
    const c = line(asEl(e), { data: two, yDomain: [0, 10] });
    await c.ready;
    const paths = svgOf(e).querySelectorAll(".axylo-line");
    expect(paths.every((p) => p.getAttribute("stroke-linejoin") === "round")).toBe(true);
    c.destroy();
    const f = doc.createElement("div");
    const b = bar(asEl(f), {
      categories: ["A"],
      series: [
        { name: "Low", values: [2] },
        { name: "High", values: [3] },
      ],
      mode: "stacked",
      yDomain: [0, 10],
    });
    await b.ready;
    const [low, high] = svgOf(f).querySelectorAll(".axylo-bar");
    expect(low!.getAttribute("d")).not.toContain("Q");
    expect(high!.getAttribute("d")!.match(/Q/g)).toHaveLength(2);
    b.destroy();
  });

  it("sparse unstacked areas fade 24% → 12% → 3% under a 2px round-join top line; stacked areas stay solid", async () => {
    const doc = new FakeDoc();
    const e = doc.createElement("div");
    const c = area(asEl(e), { data: { x: [0, 1, 2], series: [{ values: [1, 3, 2] }] } });
    await c.ready;
    const stops = svgOf(e).querySelectorAll(".axylo-area-fade")[0]!.children;
    expect(stops.map((s) => [s.getAttribute("offset"), s.getAttribute("stop-opacity")])).toEqual([
      ["0", "0.24"],
      ["0.55", "0.12"],
      ["1", "0.03"],
    ]);
    const top = svgOf(e).querySelectorAll(".axylo-area-line")[0]!;
    expect(top.getAttribute("stroke-width")).toBe("2");
    expect(top.getAttribute("stroke-linejoin")).toBe("round");
    expect(svgOf(e).querySelectorAll(".axylo-area")[0]!.getAttribute("fill")).toMatch(
      /^url\(#axylo-area-fade-\d+\)$/,
    );
    c.destroy();
    const f = doc.createElement("div");
    const s = area(asEl(f), {
      data: { x: [0, 1, 2], series: [{ values: [1, 3, 2] }, { values: [1, 1, 1] }] },
      stacked: true,
    });
    await s.ready;
    expect(svgOf(f).querySelectorAll(".axylo-area-fade")).toHaveLength(0);
    expect(svgOf(f).querySelectorAll(".axylo-area")[0]!.getAttribute("fill-opacity")).toBe("0.65");
    s.destroy();
  });
});
