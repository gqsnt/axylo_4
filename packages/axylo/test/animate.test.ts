// animate(): opt-in WAAPI entrance. Expectations follow the feature brief: one entrance per mount, family-specific
// keyframes, and a silent no-op wherever motion is unwanted or unsafe. Runs in Node over a minimal fake DOM.
import { describe, expect, it } from "vitest";
import { animate } from "../src/features/animate";
import { bar } from "../src/charts/bar";
import { line } from "../src/charts/line";
import { donut } from "../src/charts/donut";
import { scatter } from "../src/charts/scatter";

import { polarBar } from "../src/charts/polar-bar";
import { pie } from "../src/charts/pie";
import { radar } from "../src/charts/radar";
import { gauge } from "../src/charts/gauge";
import { sunburst } from "../src/charts/sunburst";
import { treemap } from "../src/charts/treemap";
import { tree } from "../src/charts/tree";
import { funnel } from "../src/charts/funnel";
import { sankey } from "../src/charts/sankey";
import { chord } from "../src/charts/chord";
import { bullet } from "../src/charts/bullet";
import { dumbbell } from "../src/charts/dumbbell";
import { lollipop } from "../src/charts/lollipop";
import { slope } from "../src/charts/slope";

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
  get firstChild(): DomNode | null {
    return this.children[0] ?? null;
  }
  insertBefore(n: DomNode, ref: DomNode | null): DomNode {
    if (n === ref) return n;
    n.remove();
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

const marks = (doc: FakeDoc, role: string) =>
  doc.animations.filter((a) =>
    classOf(a)
      .split(" ")
      .includes("axylo-" + role),
  );
const ascending = (animations: FakeAnimation[]) => {
  expect(animations.length).toBeGreaterThan(1);
  for (let i = 1; i < animations.length; i++)
    expect(animations[i]!.options.delay).toBeGreaterThan(animations[i - 1]!.options.delay!);
};
describe("animate() entrance", () => {
  it("bar: every series grows from the baseline with a stagger", async () => {
    const { doc, el, chart } = await run(mountBar);
    const bars = doc.animations.filter((a) => /\baxylo-bar\b/.test(classOf(a)));
    expect(bars.length).toBe(3);
    // Motion Policy v0: grow from the painted zero line, not the bottom of each bar's box.
    const zero = all(el)
      .find((c) => c.getAttribute("class") === "axylo-zero")!
      .getAttribute("d")!;
    const zeroY = zero.slice(1).split(/[,h]/)[1];
    for (const a of bars) {
      expect(a.keyframes[0]).toMatchObject({
        transform: "scaleY(0)",
        opacity: 0,
        transformBox: "view-box",
        transformOrigin: `0px ${zeroY}px`,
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

  it("bar: horizontal bars grow along x from the zero line", async () => {
    const { doc, el, chart } = await run((el, f) =>
      bar(el, { ...barOpts, orientation: "horizontal" }, { features: [f] }),
    );
    const bars = doc.animations.filter((a) => /\baxylo-bar\b/.test(classOf(a)));
    expect(bars.length).toBe(3);
    const zero = all(el)
      .find((c) => c.getAttribute("class") === "axylo-zero")!
      .getAttribute("d")!;
    expect(bars[0]!.keyframes[0]).toMatchObject({
      transform: "scaleX(0)",
      transformOrigin: `${zero.slice(1).split(",")[0]}px 0px`,
    });
    chart.destroy();
  });

  it("stagger is capped at 180 ms and can be disabled; delay offsets every mark", async () => {
    // Scatter is Tier 3 now; 40 bar series exercise the same per-mark stagger cap.
    const a = await run(
      (el, f) =>
        bar(
          el,
          {
            label: "P",
            categories: ["A"],
            series: Array.from({ length: 40 }, (_, i) => ({ name: "S" + i, values: [i + 1] })),
          },
          { features: [f] },
        ),
      animate({ delay: 50 }),
    );
    const delays = a.doc.animations
      .filter((x) => /\baxylo-bar\b/.test(classOf(x)))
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

  it("slope: dashed series keep their dash pattern while every line draws in", async () => {
    const { doc, chart } = await run((el, f) =>
      slope(
        el,
        {
          label: "Share",
          columns: ["2020", "2024"],
          series: [
            { name: "A", values: [1, 3] },
            { name: "B", values: [2, 1] },
            { name: "C", values: [3, 2] },
          ],
        },
        { features: [f] },
      ),
    );
    const lines = marks(doc, "line");
    expect(lines).toHaveLength(3);
    for (const a of lines) {
      const dash = a.target.getAttribute("stroke-dasharray");
      // A dash-offset draw replaces the pattern with one dash as long as the line, so a dashed series would
      // read solid for the whole entrance and snap to dashes at the end; the clip reveal leaves the stroke alone.
      if (dash) for (const k of a.keyframes) expect(k.strokeDasharray).toBeUndefined();
    }
    expect(lines.filter((a) => a.target.getAttribute("stroke-dasharray"))).toHaveLength(2);
    chart.destroy();
  });

  it.each([donut, pie])(
    "slices sweep clockwise around the side-legend layout pivot before labels appear",
    async (mount) => {
      const { doc, chart } = await run((el, f) =>
        mount(
          el,
          {
            data: ["a", "b", "c"].map((label) => ({ label, value: 1 })),
          },
          { size: { width: 640, height: 300 }, features: [f] },
        ),
      );
      const slices = marks(doc, "slice");
      expect(slices.map((a) => a.target.getAttribute("data-index"))).toEqual(["0", "1", "2"]);
      // Motion Policy v0 lab 3: one clock hand, so no per-slice rotation and one shared start; every
      // frame's outer edge starts on the 320,150 pivot's ring rather than spinning about it.
      for (const a of slices) {
        expect(a.options.delay).toBe(slices[0]!.options.delay);
        for (const k of a.keyframes) expect(k.transform).toBeUndefined();
        const start = String(a.keyframes[0]!.d).match(/^path\("M(-?[\d.e-]+),(-?[\d.e-]+)/)!;
        expect(Math.hypot(+start[1]! - 320, +start[2]! - 150)).toBeCloseTo(138, 1);
      }
      const labels = marks(doc, "slice-label");
      expect(labels).toHaveLength(3);
      expect(labels[0]!.options.delay).toBeGreaterThanOrEqual(
        slices[2]!.options.delay! + (slices[2]!.options.duration as number),
      );
      expect(labels[0]!.keyframes).toEqual([{ opacity: 0 }, { opacity: 1 }]);
      chart.destroy();
    },
  );

  it("scatter: renders instantly (Motion Policy v0, Tier 3)", async () => {
    const { doc, chart } = await run(mountScatter);
    expect(doc.animations.length).toBe(0);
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

  // The first paint is the entrance whether or not it moved: a reader who leaves reduced motion or forced colors
  // and then resizes must not see every chart on the page replay its entrance.
  for (const q of ["(prefers-reduced-motion: reduce)", "(forced-colors: active)"]) {
    it(`a resize after a quiet first paint under ${q} never replays the entrance`, async () => {
      for (const m of [mountBar, mountLine, mountDonut]) {
        const { doc, chart } = await run(m, animate(), (d) => d.media.add(q));
        expect(doc.animations.length).toBe(0);
        doc.media.delete(q);
        chart.resize(500, 260);
        await Promise.resolve();
        expect(doc.animations.length).toBe(0);
        chart.destroy();
      }
    });
  }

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
    for (const m of [mountBar, mountLine, mountDonut]) {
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

describe("specialized entrances on rendered marks", () => {
  const hierarchy = {
    data: {
      label: "R",
      children: [
        { label: "A", children: [{ label: "leaf", value: 2 }] },
        { label: "B", value: 4 },
      ],
    },
  };

  it("radar moves each series and its vertices together, including incomplete series", async () => {
    const { doc, chart } = await run((el, f) =>
      radar(
        el,
        { axes: ["A", "B", "C"], series: [{ values: [1, 3, 2] }, { values: [2, NaN, 3] }] },
        { features: [f] },
      ),
    );
    const areas = marks(doc, "area");
    expect(areas.map((a) => a.target.localName)).toEqual(["polygon", "path"]);
    ascending(areas);
    for (const a of [...areas, ...marks(doc, "point")]) {
      expect(a.keyframes[0]).toMatchObject({
        transform: "scale(0.9)",
        opacity: 0,
        transformBox: "view-box",
        transformOrigin: "center",
      });
      if (a.target.localName === "circle")
        expect(a.options.delay).toBe(
          areas[Math.floor(Number(a.target.getAttribute("data-index")) / 3)]!.options.delay,
        );
    }
    chart.destroy();
  });

  it("polar bars grow in category order about the polar center", async () => {
    const { doc, chart } = await run((el, f) =>
      polarBar(
        el,
        { categories: ["A", "B", "C"], values: [2, 1, 3], mode: "rose", startAngle: 1 },
        { features: [f] },
      ),
    );
    const arcs = marks(doc, "arc");
    ascending(arcs);
    expect(arcs.map((a) => a.target.getAttribute("data-index"))).toEqual(["0", "1", "2"]);
    expect(arcs[0]!.keyframes[0]).toMatchObject({
      transform: "scale(0.9)",
      transformBox: "view-box",
      transformOrigin: "center",
    });
    chart.destroy();
  });

  it.each([
    [-5, 0],
    [5, -Math.PI],
    [20, -2 * Math.PI],
  ])("gauge sweeps from the configured start for value %s", async (value, angle) => {
    const { doc, chart } = await run((el, f) =>
      gauge(
        el,
        { value, min: 0, max: 10, startAngle: 1, endAngle: 1 + 2 * Math.PI, target: 8 },
        { features: [f] },
      ),
    );
    // Motion Policy v0 (lab 4): the track appears at once; a reading clamped to the minimum has no travel.
    expect(marks(doc, "track")).toEqual([]);
    const needle = marks(doc, "needle")[0];
    if (angle === 0) expect(needle).toBeUndefined();
    else {
      expect(needle!.keyframes[0]).toMatchObject({
        transform: `rotate(${angle}rad)`,
        transformBox: "view-box",
      });
      expect(needle!.keyframes[1]!.transform).toBe("rotate(0rad)");
      // The arc travels with the needle: same duration, easing and delay.
      const arc = marks(doc, "arc")[0]!;
      expect(arc.options).toEqual(needle!.options);
    }
    chart.destroy();
  });

  it.each(["vertical", "horizontal"] as const)(
    "lollipop keeps signed stems on the %s zero baseline while the tip fades in with them",
    async (orientation) => {
      const { doc, chart } = await run((el, f) =>
        lollipop(el, { categories: ["A", "B"], values: [-2, 2], orientation }, { features: [f] }),
      );
      const stem = marks(doc, "stem")[0]!,
        dots = marks(doc, "point");
      const horizontal = orientation === "horizontal";
      const [a, b] = dots.map((d) => Number(d.target.getAttribute(horizontal ? "cx" : "cy")));
      const offset = Math.abs(a! - b!) / 2;
      const frame = stem.keyframes[0]!;
      expect(frame).toMatchObject({
        transform: horizontal ? "scaleX(0)" : "scaleY(0)",
        transformBox: "fill-box",
      });
      const origin = String(frame.transformOrigin).split(" ");
      expect(parseFloat(origin[horizontal ? 0 : 1]!)).toBeCloseTo(offset, 1);
      // Motion policy v0: the dot fades in with its stem, never a pop overshoot.
      expect(dots[0]!.options.delay).toBe(stem.options.delay);
      expect(dots[0]!.keyframes).toEqual([{ opacity: 0 }, { opacity: 1 }]);
      chart.destroy();
    },
  );

  it.each(["horizontal", "vertical"] as const)(
    "dumbbell draws each %s connector from its own start, including reversed spans",
    async (orientation) => {
      const { doc, chart } = await run((el, f) =>
        dumbbell(
          el,
          { categories: ["A", "B"], start: [3, 7], end: [6, 2], orientation },
          { features: [f] },
        ),
      );
      const span = marks(doc, "stem")[0]!,
        dots = marks(doc, "point");
      const xy = (i: number) =>
        [dots[i]!.target.getAttribute("cx"), dots[i]!.target.getAttribute("cy")].join(",");
      const path = (end0: number, end1: number) =>
        `path("M${xy(0)}L${xy(end0)}M${xy(1)}L${xy(end1)}")`;
      expect(span.keyframes.map((f) => f.d)).toEqual([path(0, 1), path(2, 1), path(2, 3)]);
      ascending(dots.slice(0, 2));
      ascending(dots.slice(2));
      expect(dots[2]!.options.delay).toBeGreaterThan(dots[0]!.options.delay!);
      expect(
        dots.every((a) => a.keyframes[1]!.transform === "scale(1)" && a.keyframes.length === 2),
      ).toBe(true);
      chart.destroy();
    },
  );

  it.each([undefined, "vertical"] as const)(
    "bullet grows only the measure; ranges and target are instant (%s)",
    async (orientation) => {
      const items = ["A", "B"].map((label) => ({ label, ranges: [4, 8], value: 5, target: 7 }));
      const { doc, chart } = await run((el, f) =>
        bullet(el, { items, orientation }, { features: [f] }),
      );
      const ranges = marks(doc, "range"),
        bars = marks(doc, "bar"),
        targets = marks(doc, "target");
      ascending(bars);
      // Motion policy v0: the value bar grows from zero; target tick and ranges are instant.
      expect(ranges).toHaveLength(0);
      expect(targets).toHaveLength(0);
      expect(bars).toHaveLength(2);
      for (const bar of bars)
        expect(bar.keyframes[0]).toMatchObject({
          transform: orientation ? "scaleY(0)" : "scaleX(0)",
          transformOrigin: orientation ? "center bottom" : "left center",
        });
      chart.destroy();
    },
  );

  it("funnel stages cascade top to bottom around their own boxes", async () => {
    const { doc, chart } = await run((el, f) =>
      funnel(el, { categories: ["A", "B", "C"], values: [10, 5, 2] }, { features: [f] }),
    );
    const stages = marks(doc, "slice");
    ascending(stages);
    expect(stages.every((a) => a.target.localName === "polygon")).toBe(true);
    // Motion policy v0: stages widen from their centre line.
    expect(stages[0]!.keyframes[0]).toMatchObject({
      transform: "scaleX(0)",
      transformBox: "fill-box",
      transformOrigin: "center",
    });
    chart.destroy();
  });

  it("Sankey follows columns even when links are supplied downstream first", async () => {
    const { doc, chart } = await run((el, f) =>
      sankey(
        el,
        {
          links: [
            { source: "B", target: "C", value: 2 },
            { source: "A", target: "B", value: 2 },
          ],
        },
        { features: [f] },
      ),
    );
    const nodes = marks(doc, "node").sort(
      (a, b) => Number(a.target.getAttribute("x")) - Number(b.target.getAttribute("x")),
    );
    const [down, up] = marks(doc, "ribbon");
    ascending([nodes[0]!, nodes[1]!, nodes[2]!]);
    // Motion Policy v0: a ribbon is uncovered (never squeezed) as soon as its source column appears.
    expect(up!.options.delay).toBe(nodes[0]!.options.delay);
    expect(down!.options.delay).toBe(nodes[1]!.options.delay);
    expect(up!.keyframes[0]).toEqual({ clipPath: "inset(0 100% 0 0)" });
    chart.destroy();
  });

  it("chord schedules group arcs before the ribbons painted beneath them", async () => {
    const { doc, chart } = await run((el, f) =>
      chord(
        el,
        {
          labels: ["A", "B", "C"],
          matrix: [
            [0, 2, 1],
            [3, 0, 2],
            [1, 1, 0],
          ],
        },
        { features: [f] },
      ),
    );
    const arcs = marks(doc, "arc"),
      ribbons = marks(doc, "ribbon");
    ascending([...arcs, ...ribbons]);
    expect(arcs[0]!.keyframes[0]!.transform).toContain("rotate(");
    expect(ribbons[0]!.keyframes[0]).toMatchObject({
      transform: "scale(0.85)",
      transformBox: "view-box",
      transformOrigin: "center",
    });
    chart.destroy();
  });

  // Motion policy v0: hierarchies have no entrance; only drill and keyed update transitions move them.
  it("treemap paints at once with no entrance", async () => {
    const { doc, el, chart } = await run((el, f) => treemap(el, hierarchy, { features: [f] }));
    expect(el.querySelectorAll(".axylo-tile").length).toBeGreaterThan(1);
    expect(marks(doc, "tile")).toHaveLength(0);
    chart.destroy();
  });

  it.each(["sunburst", "tree", "dendrogram", "icicle"] as const)(
    "%s paints at once with no entrance",
    async (layout) => {
      const { doc, el, chart } = await run((el, f) =>
        layout === "sunburst"
          ? sunburst(el, hierarchy, { features: [f] })
          : tree(el, { ...hierarchy, layout }, { features: [f] }),
      );
      const role = layout === "sunburst" ? "arc" : layout === "icicle" ? "tile" : "node";
      expect(el.querySelectorAll(".axylo-" + role).length).toBe(4);
      expect(marks(doc, role)).toHaveLength(0);
      expect(marks(doc, "edge")).toHaveLength(0);
      chart.destroy();
    },
  );
});

describe("tier 2 settles", () => {
  // Motion policy v0: slope lines draw left to right together (no stagger); their endpoint dots arrive with them,
  // so no series reads as "first" in a before/after comparison.
  it("slope draws every line and endpoint at the same moment", async () => {
    const { doc, chart } = await run((el, f) =>
      slope(
        el,
        {
          label: "Share",
          columns: ["2020", "2024"],
          series: [
            { name: "A", values: [1, 3] },
            { name: "B", values: [2, 1] },
            { name: "C", values: [3, 4] },
            { name: "D", values: [2, 2] },
          ],
        },
        { features: [f] },
      ),
    );
    const lines = marks(doc, "line"),
      points = marks(doc, "point");
    expect(lines).toHaveLength(4);
    expect(points).toHaveLength(8);
    // Solid lines draw by dash offset; dashed ones take the clip reveal so their pattern holds (C58). Both are
    // left-to-right draws, so the zero-stagger contract below covers every line either way.
    for (const a of lines)
      expect(a.keyframes[0]).toMatchObject(
        a.target.getAttribute("stroke-dasharray")
          ? { clipPath: "inset(0 100% 0 0)" }
          : { strokeDashoffset: "300" },
      );
    expect(new Set([...lines, ...points].map((a) => a.options.delay))).toEqual(new Set([0]));
    chart.destroy();
  });
});
