// animate(): opt-in WAAPI entrance. Expectations follow the feature brief: one entrance per mount, family-specific
// keyframes, and a silent no-op wherever motion is unwanted or unsafe. Runs in Node over a minimal fake DOM.
import { describe, expect, it } from "vitest";
import { animate } from "../src/features/animate";
import { bar } from "../src/charts/bar";
import { line } from "../src/charts/line";
import { donut } from "../src/charts/donut";
import { scatter } from "../src/charts/scatter";

class FakeAnimation {
  cancelled = false;
  constructor(
    readonly target: DomNode,
    readonly keyframes: Keyframe[],
    readonly options: KeyframeAnimationOptions,
  ) {}
  cancel(): void {
    this.cancelled = true;
  }
}

class DomNode {
  children: DomNode[] = [];
  parentNode: DomNode | null = null;
  attrs = new Map<string, string>();
  listeners = new Map<string, Set<(e: unknown) => void>>();
  style: Record<string, string> = {};
  textContent: string | null = "";
  hidden = false;
  id = "";
  tabIndex = 0;
  clientWidth = 640;
  clientHeight = 300;
  offsetWidth = 80;
  offsetHeight = 24;
  constructor(
    readonly localName: string,
    readonly ownerDocument: FakeDoc,
  ) {}
  // Simulates SSR and old stubs: no Element.animate at all.
  hideAnimate(): void {
    Object.defineProperty(this, "animate", { value: undefined });
  }
  get className(): string {
    return this.attrs.get("class") ?? "";
  }
  set className(v: string) {
    this.attrs.set("class", v);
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
  append(...nodes: (DomNode | string)[]): void {
    for (const n of nodes) {
      if (typeof n === "string") this.textContent = (this.textContent ?? "") + n;
      else {
        n.parentNode = this;
        this.children.push(n);
      }
    }
  }
  appendChild(n: DomNode): DomNode {
    n.parentNode = this;
    this.children.push(n);
    return n;
  }
  insertBefore(n: DomNode, ref: DomNode | null): DomNode {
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
  // Supports what the code under test asks for: `tag.class` and comma lists of `.class` / `tag`.
  querySelectorAll(sel: string): DomNode[] {
    const parts = sel.split(",").map((p) => p.trim().split("."));
    const out: DomNode[] = [];
    const walk = (n: DomNode): void => {
      for (const c of n.children) {
        const cls = c.className.split(/\s+/);
        if (
          parts.some(
            ([tag, k]) => (!tag || tag === c.localName) && (k === undefined || cls.includes(k)),
          )
        )
          out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }
  animate(keyframes: Keyframe[], options: KeyframeAnimationOptions): FakeAnimation {
    if (!this.ownerDocument.waapi) throw new Error("animate called without WAAPI");
    const a = new FakeAnimation(this, keyframes, options);
    this.ownerDocument.animations.push(a);
    return a;
  }
  getTotalLength(): number {
    return 300;
  }
  getBoundingClientRect(): { left: number; top: number; width: number; height: number } {
    return { left: 0, top: 0, width: this.clientWidth, height: this.clientHeight };
  }
  addEventListener(type: string, fn: (e: unknown) => void): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(fn);
  }
  removeEventListener(type: string, fn: (e: unknown) => void): void {
    this.listeners.get(type)?.delete(fn);
  }
  dispatch(type: string, ev: Record<string, unknown> = {}): void {
    for (const fn of this.listeners.get(type) ?? []) fn(ev);
  }
}
class FakeDoc {
  waapi = true;
  media = new Set<string>();
  animations: FakeAnimation[] = [];
  documentElement = new DomNode("html", this);
  defaultView = {
    getComputedStyle: () => ({ getPropertyValue: () => "" }),
    matchMedia: (q: string) => ({
      matches: this.media.has(q),
      addEventListener() {},
      removeEventListener() {},
    }),
    requestAnimationFrame: (cb: () => void) => {
      cb();
      return 1;
    },
    cancelAnimationFrame() {},
  };
  createElement(tag: string): DomNode {
    const n = new DomNode(tag, this);
    if (!this.waapi) n.hideAnimate();
    return n;
  }
  createElementNS(_ns: string, tag: string): DomNode {
    const n = new DomNode(tag, this);
    if (!this.waapi) n.hideAnimate();
    return n;
  }
}

type Mounted = { ready: Promise<void>; destroy(): void; resize(w?: number, h?: number): void };
type Mount = (el: HTMLElement, f: ReturnType<typeof animate>) => Mounted;

// Bar charts paint one path per series, so a series is the unit that grows and staggers.
const barOpts = {
  label: "Sales",
  categories: ["North", "South"],
  series: [
    { name: "Q1", values: [4, 6] },
    { name: "Q2", values: [5, 2] },
    { name: "Q3", values: [3, 7] },
  ],
};
const mountBar: Mount = (el, f) => bar(el, barOpts, { features: [f] });
const mountLine: Mount = (el, f) =>
  line(
    el,
    {
      label: "Temp",
      data: { x: [0, 1, 2], series: [{ name: "Oslo", values: [2, 5, 8] }] },
      yDomain: [0, 10],
    },
    { features: [f] },
  );
const mountDonut: Mount = (el, f) =>
  donut(
    el,
    {
      label: "Fruit",
      data: [
        { label: "Apples", value: 3 },
        { label: "Pears", value: 1 },
        { label: "Plums", value: 2 },
      ],
    },
    { features: [f] },
  );
const mountScatter: Mount = (el, f) =>
  scatter(
    el,
    { label: "Pairs", series: [{ name: "A", x: [1, 2, 3, 4], y: [4, 1, 3, 2] }] },
    { features: [f] },
  );

async function run(mount: Mount, f = animate(), setup: (d: FakeDoc) => void = () => {}) {
  const doc = new FakeDoc();
  setup(doc);
  const el = doc.createElement("div");
  const chart = mount(el as unknown as HTMLElement, f);
  await chart.ready;
  return { doc, el, chart };
}

const classOf = (a: FakeAnimation): string => a.target.getAttribute("class") ?? "";
const all = (n: DomNode): DomNode[] => n.children.flatMap((c) => [c, ...all(c)]);

describe("animate() entrance", () => {
  it("bar: every series grows from the baseline with a stagger", async () => {
    const { doc, chart } = await run(mountBar);
    const bars = doc.animations.filter((a) => /\baxylo-bar\b/.test(classOf(a)));
    expect(bars.length).toBe(3);
    for (const a of bars) {
      expect(a.keyframes[0]).toMatchObject({
        transform: "scaleY(0)",
        opacity: 0,
        transformBox: "fill-box",
        transformOrigin: "center bottom",
      });
      expect(a.keyframes[1]).toMatchObject({ transform: "scaleY(1)", opacity: 1 });
      expect(a.options).toMatchObject({
        duration: 420,
        easing: "cubic-bezier(0.16, 1, 0.3, 1)",
        fill: "backwards",
      });
    }
    expect(bars.map((a) => a.options.delay)).toEqual([0, 16, 32]);
    chart.destroy();
  });

  it("bar: horizontal bars grow along x from the left", async () => {
    const { doc, chart } = await run((el, f) =>
      bar(el, { ...barOpts, orientation: "horizontal" }, { features: [f] }),
    );
    const bars = doc.animations.filter((a) => /\baxylo-bar\b/.test(classOf(a)));
    expect(bars.length).toBe(3);
    expect(bars[0]!.keyframes[0]).toMatchObject({
      transform: "scaleX(0)",
      transformOrigin: "left center",
    });
    chart.destroy();
  });

  it("stagger is capped at 180 ms and can be disabled; delay offsets every mark", async () => {
    const pts = (n: number) => Array.from({ length: n }, (_, i) => i);
    const a = await run(
      (el, f) =>
        scatter(
          el,
          { label: "P", series: [{ name: "A", x: pts(40), y: pts(40) }] },
          { features: [f] },
        ),
      animate({ delay: 50 }),
    );
    const delays = a.doc.animations
      .filter((x) => /\baxylo-point\b/.test(classOf(x)))
      .map((x) => x.options.delay as number);
    expect(delays.length).toBeGreaterThan(12);
    expect(Math.max(...delays)).toBe(50 + 180);
    expect(Math.min(...delays)).toBe(50);
    a.chart.destroy();
    const b = await run(mountBar, animate({ stagger: false }));
    expect(b.doc.animations.length).toBe(3);
    expect(b.doc.animations.every((x) => x.options.delay === 0)).toBe(true);
    b.chart.destroy();
  });

  it("line: the stroke draws in via dash offset", async () => {
    const { doc, chart } = await run(mountLine);
    const lines = doc.animations.filter((a) => /\baxylo-line\b/.test(classOf(a)));
    expect(lines.length).toBeGreaterThan(0);
    expect(lines[0]!.keyframes[0]).toMatchObject({
      strokeDasharray: "300",
      strokeDashoffset: "300",
    });
    expect(lines[0]!.keyframes[1]).toMatchObject({ strokeDasharray: "300", strokeDashoffset: "0" });
    chart.destroy();
  });

  it("donut: slices scale in radially from their centre", async () => {
    const { doc, chart } = await run(mountDonut);
    const slices = doc.animations.filter((a) => /\baxylo-(slice|arc)\b/.test(classOf(a)));
    expect(slices.length).toBeGreaterThanOrEqual(3);
    expect(slices[0]!.keyframes[0]).toMatchObject({
      transform: "scale(0.9)",
      opacity: 0,
      transformOrigin: "center",
      transformBox: "fill-box",
    });
    expect(slices[0]!.keyframes[1]).toMatchObject({ transform: "scale(1)", opacity: 1 });
    chart.destroy();
  });

  it("scatter: points fade and settle", async () => {
    const { doc, chart } = await run(mountScatter);
    expect(doc.animations.length).toBeGreaterThan(0);
    const pts = doc.animations.filter((a) => /\baxylo-point\b/.test(classOf(a)));
    expect(pts.length).toBeGreaterThan(0);
    expect(pts[0]!.keyframes[0]).toMatchObject({ transform: "scale(0.96)", opacity: 0 });
    expect(pts[0]!.keyframes[1]).toMatchObject({ transform: "scale(1)", opacity: 1 });
    chart.destroy();
  });

  it("plays once: a later render cancels in-flight motion and does not replay", async () => {
    const { doc, chart } = await run(mountBar);
    const first = doc.animations.slice();
    expect(first.length).toBeGreaterThan(0);
    chart.resize(500, 260);
    await Promise.resolve();
    expect(doc.animations.length).toBe(first.length);
    expect(first.every((a) => a.cancelled)).toBe(true);
    chart.destroy();
  });

  it("destroy cancels every active animation", async () => {
    const { doc, chart } = await run(mountDonut);
    expect(doc.animations.length).toBeGreaterThan(0);
    chart.destroy();
    expect(doc.animations.every((a) => a.cancelled)).toBe(true);
  });

  for (const q of ["(prefers-reduced-motion: reduce)", "(forced-colors: active)"]) {
    it(`no-op under ${q}`, async () => {
      for (const m of [mountBar, mountLine, mountDonut, mountScatter]) {
        const { doc, chart } = await run(m, animate(), (d) => d.media.add(q));
        expect(doc.animations.length).toBe(0);
        chart.destroy();
      }
    });
  }

  it("no-op when duration <= 0", async () => {
    for (const duration of [0, -5]) {
      const { doc, chart } = await run(mountBar, animate({ duration }));
      expect(doc.animations.length).toBe(0);
      chart.destroy();
    }
  });

  it("no-op without Element.animate (SSR / stubs)", async () => {
    const { doc, chart } = await run(mountBar, animate(), (d) => (d.waapi = false));
    expect(doc.animations.length).toBe(0);
    chart.destroy();
  });

  it("no-op past 200 marks", async () => {
    const n = 220;
    const pts = Array.from({ length: n }, (_, i) => i);
    const { doc, el, chart } = await run((e, f) =>
      scatter(e, { label: "Dense", series: [{ name: "A", x: pts, y: pts }] }, { features: [f] }),
    );
    expect(
      all(el).filter((c) => /\baxylo-point\b/.test(c.getAttribute("class") ?? "")).length,
    ).toBeGreaterThan(200);
    expect(doc.animations.length).toBe(0);
    chart.destroy();
  });

  it("writes no style attribute and no <style> element", async () => {
    for (const m of [mountBar, mountLine, mountDonut, mountScatter]) {
      const { doc, el, chart } = await run(m);
      expect(doc.animations.length).toBeGreaterThan(0);
      const nodes = all(el);
      expect(nodes.some((c) => c.localName === "style")).toBe(false);
      for (const a of doc.animations) {
        expect(a.target.hasAttribute("style")).toBe(false);
        expect(Object.keys(a.target.style)).toEqual([]);
      }
      chart.destroy();
    }
  });
});
