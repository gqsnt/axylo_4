// Motion Policy v0, lab 1: zero-line bar growth, keyed update tweens with interruption continuity, and Tier-3
// instant render. Expected geometry comes from the painted DOM (zero line, bar boxes), not from animate() output.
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

class FakeAnimation {
  cancelled = false;
  // Eased progress the fake reports through effect.getComputedTiming(); tests move it to simulate time.
  progress: number | null = 0;
  readonly effect = {
    getComputedTiming: () => ({ progress: this.cancelled ? null : this.progress }),
  };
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
import { heatmap } from "../src/charts/heatmap";
import { calendar } from "../src/charts/calendar";
import { candlestick } from "../src/charts/candlestick";
import { boxplot } from "../src/charts/boxplot";
import { violin } from "../src/charts/violin";
import { ridgeline } from "../src/charts/ridgeline";
import { horizon } from "../src/charts/horizon";
import { parallel } from "../src/charts/parallel";
import { histogram } from "../src/charts/histogram";
import { readFileSync } from "node:fs";

type Updatable = Mounted & { update(o: unknown): unknown };
const settle = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};
const zeroOf = (el: DomNode, horizontal = false): number => {
  const d = all(el)
    .find((c) => c.getAttribute("class") === "axylo-zero")!
    .getAttribute("d")!;
  return +d.slice(1).split(/[,hv]/)[horizontal ? 0 : 1]!;
};
// Bounding box [x0, x1, y0, y1] of each subpath, reading boxPath (relative h/v) or absolute rounded paths.
function bboxes(d: string): number[][] {
  return d
    .replace(/^path\("|"\)$/g, "")
    .split(/(?=M)/)
    .map((part) => {
      const n = (part.match(/-?[\d.]+(?:e[-+]?\d+)?/g) ?? []).map(Number);
      if (/h/.test(part)) {
        const [x, y, w, h] = n as [number, number, number, number];
        return [Math.min(x, x + w), Math.max(x, x + w), Math.min(y, y + h), Math.max(y, y + h)];
      }
      // Absolute commands: H/V carry one coordinate, so rebuild points by walking the commands.
      const xs: number[] = [],
        ys: number[] = [];
      let x = 0,
        y = 0;
      for (const [, c, args] of part.matchAll(/([MVHQZ])([^MVHQZ]*)/g)) {
        const v = (args!.match(/-?[\d.]+(?:e[-+]?\d+)?/g) ?? []).map(Number);
        if (c === "V") y = v[0]!;
        else if (c === "H") x = v[0]!;
        else if (c === "M" || c === "Q") {
          x = v[v.length - 2]!;
          y = v[v.length - 1]!;
        }
        if (c !== "Z") (xs.push(x), ys.push(y));
      }
      return [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    });
}
const close = (a: number[][], b: number[][]) => {
  expect(a.length).toBe(b.length);
  a.forEach((box, i) => box.forEach((v, j) => expect(v).toBeCloseTo(b[i]![j]!, 1)));
};
const barPath = (el: DomNode, series = 0) =>
  all(el).find(
    (c) =>
      c.getAttribute("class") === "axylo-bar" && c.getAttribute("data-series") === String(series),
  )!;

const signed = {
  label: "Profit",
  categories: ["A", "B", "C", "D"],
  series: [{ name: "P", values: [5, -3, 8, -6] }],
};

describe("bar entrance grows from the zero line", () => {
  it.each([undefined, "horizontal"] as const)(
    "positive and negative bars share the zero-line origin (%s)",
    async (orientation) => {
      const horizontal = orientation === "horizontal";
      const { doc, el, chart } = await run((e, f) =>
        bar(e, { ...signed, orientation }, { features: [f] }),
      );
      const zero = zeroOf(el, horizontal);
      // The painted geometry really straddles zero: positive bars end at it on one side, negative on the other.
      const boxes = bboxes(barPath(el).getAttribute("d")!);
      const [lo, hi] = horizontal ? [0, 1] : [2, 3];
      const positive = horizontal ? [0, 2] : [0, 2],
        negative = [1, 3];
      for (const i of positive) expect(boxes[i]![horizontal ? lo : hi]).toBeCloseTo(zero, 1);
      for (const i of negative) expect(boxes[i]![horizontal ? hi : lo]).toBeCloseTo(zero, 1);
      const [a] = marks(doc, "bar");
      expect(a!.keyframes).toHaveLength(2);
      expect(a!.keyframes[0]).toMatchObject({
        transform: horizontal ? "scaleX(0)" : "scaleY(0)",
        transformBox: "view-box",
        transformOrigin: horizontal ? `${zero}px 0px` : `0px ${zero}px`,
      });
      expect(String(a!.keyframes[0]!.transformOrigin)).not.toMatch(/bottom|left|center/);
      chart.destroy();
    },
  );

  it("stagger stays within 180 ms and the ease never overshoots", async () => {
    const { doc, chart } = await run(mountBar);
    for (const a of doc.animations) {
      expect(a.options.duration).toBeLessThanOrEqual(420);
      expect(a.options.delay).toBeLessThanOrEqual(180);
      expect(a.options.easing).toBe("cubic-bezier(0.16, 1, 0.3, 1)");
    }
    chart.destroy();
  });

  it("histogram bins grow from the zero line too", async () => {
    const { doc, el, chart } = await run((e, f) =>
      histogram(e, { values: [10, 12, 20, 22, 30], bins: 3 }, { features: [f] }),
    );
    const bins = marks(doc, "bin");
    expect(bins.length).toBeGreaterThan(0);
    const zero = all(el).find((c) => c.getAttribute("class") === "axylo-zero");
    expect(bins[0]!.keyframes[0]!.transform).toBe("scaleY(0)");
    if (zero) expect(bins[0]!.keyframes[0]!.transformOrigin).toBe(`0px ${zeroOf(el)}px`);
    chart.destroy();
  });
});

describe("bar data updates tween from the previous geometry", () => {
  const start = { ...signed };
  const mount = (e: DomNode, f: ReturnType<typeof animate>) =>
    bar(e as unknown as HTMLElement, start, { features: [f] }) as unknown as Updatable;

  it("heights tween old → new, keyed by category", async () => {
    const { doc, el, chart } = await run(mount as unknown as Mount);
    const before = bboxes(barPath(el).getAttribute("d")!);
    // Unstarted entrance (progress 0): every bar is collapsed onto the zero line painted *before* the update.
    const zero = zeroOf(el);
    const entrance = doc.animations.length;
    (chart as Updatable).update({ ...signed, series: [{ name: "P", values: [2, -7, 4, 1] }] });
    await settle();
    expect(doc.animations.slice(0, entrance).every((a) => a.cancelled)).toBe(true);
    const tween = doc.animations.slice(entrance).filter((a) => a.keyframes[0]!.d);
    expect(tween).toHaveLength(1);
    const after = bboxes(barPath(el).getAttribute("d")!);
    const from = bboxes(String(tween[0]!.keyframes[0]!.d));
    from.forEach((b, i) => {
      expect(b[0]).toBeCloseTo(after[i]![0]!, 1);
      expect(b[2]).toBeCloseTo(zero, 1);
      expect(b[3]).toBeCloseTo(zero, 1);
    });
    close(bboxes(String(tween[0]!.keyframes[1]!.d)), after);
    expect(before.length).toBe(after.length);
    chart.destroy();
  });

  it("a finished entrance tweens each bar from its painted old box to its new box", async () => {
    const { doc, el, chart } = await run(mount as unknown as Mount);
    for (const a of doc.animations) a.progress = null; // after phase: entrance done
    const before = bboxes(barPath(el).getAttribute("d")!);
    (chart as Updatable).update({ ...signed, series: [{ name: "P", values: [2, -7, 4, 1] }] });
    await settle();
    const tween = doc.animations.filter((a) => a.keyframes[0]!.d);
    expect(tween).toHaveLength(1);
    close(bboxes(String(tween[0]!.keyframes[0]!.d)), before);
    close(bboxes(String(tween[0]!.keyframes[1]!.d)), bboxes(barPath(el).getAttribute("d")!));
    expect(tween[0]!.options).toMatchObject({ duration: 420, fill: "backwards" });
    chart.destroy();
  });

  it("a mid-flight interruption continues from the current animated position", async () => {
    const { doc, el, chart } = await run(mount as unknown as Mount);
    for (const a of doc.animations) a.progress = null;
    // No sign flips in this first step, so each box edge moves linearly and the bbox midpoint is exact.
    (chart as Updatable).update({ ...signed, series: [{ name: "P", values: [2, -7, 4, -1] }] });
    await settle();
    const first = doc.animations.filter((a) => a.keyframes[0]!.d)[0]!;
    first.progress = 0.5;
    const a0 = bboxes(String(first.keyframes[0]!.d)),
      a1 = bboxes(String(first.keyframes[1]!.d));
    const midway = a0.map((b, i) => b.map((v, j) => v + (a1[i]![j]! - v) * 0.5));
    (chart as Updatable).update({ ...signed, series: [{ name: "P", values: [9, 3, -2, 5] }] });
    await settle();
    expect(first.cancelled).toBe(true);
    const second = doc.animations.filter((a) => a.keyframes[0]!.d)[1]!;
    // Never jumps back to the old start (a0) nor ahead to the old target (a1): it picks up halfway.
    close(bboxes(String(second.keyframes[0]!.d)), midway);
    close(bboxes(String(second.keyframes[1]!.d)), bboxes(barPath(el).getAttribute("d")!));
    chart.destroy();
  });

  it("a bar that changes rank slides from its old slot; new bars grow from zero; removed bars collapse", async () => {
    const { doc, el, chart } = await run(mount as unknown as Mount);
    for (const a of doc.animations) a.progress = null;
    const before = bboxes(barPath(el).getAttribute("d")!);
    // D moves to the front, B is removed, E is new.
    (chart as Updatable).update({
      ...signed,
      categories: ["D", "A", "C", "E"],
      series: [{ name: "P", values: [-6, 5, 8, 4] }],
    });
    await settle();
    const tween = doc.animations.filter((a) => a.keyframes[0]!.d)[0]!;
    const from = bboxes(String(tween.keyframes[0]!.d)),
      to = bboxes(String(tween.keyframes[1]!.d));
    const now = bboxes(barPath(el).getAttribute("d")!);
    const zero = zeroOf(el);
    expect(from).toHaveLength(5);
    close(to.slice(0, 4), now);
    close([from[0]!], [before[3]!]); // D starts where D was painted (last slot) and slides to the first
    close([from[1]!], [before[0]!]);
    close([from[2]!], [before[2]!]);
    expect(from[3]![2]).toBeCloseTo(zero, 1); // E grows from zero at its new slot
    expect(from[3]![3]).toBeCloseTo(zero, 1);
    expect(from[3]![0]).toBeCloseTo(now[3]![0]!, 1);
    close([from[4]!], [before[1]!]); // B leaves from its old box…
    expect(to[4]![2]).toBeCloseTo(zero, 1); // …and collapses onto zero
    expect(to[4]![3]).toBeCloseTo(zero, 1);
    chart.destroy();
  });

  it("resize settles instantly; reduced motion skips updates; destroy cancels tweens", async () => {
    const a = await run(mount as unknown as Mount);
    const n = a.doc.animations.length;
    a.chart.resize(500, 260);
    await settle();
    expect(a.doc.animations.length).toBe(n);
    (a.chart as Updatable).update({ ...signed, series: [{ name: "P", values: [1, 1, 1, 1] }] });
    await settle();
    expect(a.doc.animations.length).toBe(n + 1);
    a.chart.destroy();
    expect(a.doc.animations.every((x) => x.cancelled)).toBe(true);

    const b = await run(mount as unknown as Mount, animate(), (d) =>
      d.media.add("(prefers-reduced-motion: reduce)"),
    );
    (b.chart as Updatable).update({ ...signed, series: [{ name: "P", values: [1, 1, 1, 1] }] });
    await settle();
    expect(b.doc.animations.length).toBe(0);
    b.chart.destroy();
  });
});

describe("Tier 3 renders instantly", () => {
  const cases: [string, Mount][] = [
    [
      "heatmap",
      (e, f) => heatmap(e, { values: [1, 2, 3, 4, 5, 6], cols: 3, rows: 2 }, { features: [f] }),
    ],
    [
      "calendar",
      (e, f) =>
        calendar(
          e,
          { dates: ["2025-03-01", "2025-03-02", "2025-03-03"], values: [5, 10, 7] },
          { features: [f] },
        ),
    ],
    [
      "candlestick",
      (e, f) =>
        candlestick(
          e,
          {
            x: [10, 20, 30],
            open: [1, 2, 3],
            high: [3, 4, 5],
            low: [0.5, 1.5, 2.5],
            close: [2, 3, 4],
          },
          { features: [f] },
        ),
    ],
    ["scatter", mountScatter],
    [
      "boxplot",
      (e, f) =>
        boxplot(
          e,
          {
            series: [
              { name: "N", values: [0, 1, 2, 3, 4, 5, 6, 40] },
              { name: "S", values: [2, 2, 3] },
            ],
          },
          { features: [f] },
        ),
    ],
    [
      "violin",
      (e, f) =>
        violin(e, { series: [{ name: "N", values: [0, 1, 2, 3, 4, 5, 6, 9] }] }, { features: [f] }),
    ],
    [
      "ridgeline",
      (e, f) =>
        ridgeline(
          e,
          {
            series: [
              { name: "N", values: [0, 1, 2, 3, 4, 5, 6, 9] },
              { name: "S", values: [2, 3, 3, 4, 7] },
            ],
          },
          { features: [f] },
        ),
    ],
    [
      "horizon",
      (e, f) =>
        horizon(
          e,
          { x: [0, 1, 2, 3], series: [{ name: "A", values: [1, -2, 3, -1] }] },
          { features: [f] },
        ),
    ],
    [
      "parallel",
      (e, f) =>
        parallel(
          e,
          {
            names: ["G", "A", "B"],
            dimensions: [
              { label: "A", values: [1, 2, 3] },
              { label: "B", values: [10, 20, 30] },
            ],
          },
          { features: [f] },
        ),
    ],
  ];
  it.each(cases)("%s schedules 0 animations on mount and update", async (_, mount) => {
    const { doc, el, chart } = await run(mount);
    // Not vacuous: the chart painted marks.
    expect(
      all(el).filter((c) => /\baxylo-/.test(c.getAttribute("class") ?? "")).length,
    ).toBeGreaterThan(0);
    expect(doc.animations.length).toBe(0);
    chart.resize(500, 260);
    await settle();
    expect(doc.animations.length).toBe(0);
    chart.destroy();
  });
});

describe("zero overshoot", () => {
  it("no keyframe anywhere scales past 1, and the source has no 1.12 peak", async () => {
    for (const m of [mountBar, mountLine, mountDonut]) {
      const { doc, chart } = await run(m);
      for (const a of doc.animations)
        for (const k of a.keyframes) {
          const s = /scale[XY]?\(([\d.]+)\)/.exec(String(k.transform ?? ""));
          if (s) expect(+s[1]!).toBeLessThanOrEqual(1);
        }
      chart.destroy();
    }
    const source = readFileSync(new URL("../src/features/animate.ts", import.meta.url), "utf8");
    expect(source).not.toMatch(/1\.12/);
  });
});
