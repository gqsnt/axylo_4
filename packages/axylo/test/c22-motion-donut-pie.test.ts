// Motion Policy v0, lab 3: donut/pie entrance is one clockwise sweep from 12 o'clock (spec F8), labels after it;
// updates trade slice boundaries by angle with mid-flight continuity. Expected angles come from the slice values.
import { describe, expect, it } from "vitest";
import { animate } from "../src/features/animate";
import { donut } from "../src/charts/donut";
import { pie } from "../src/charts/pie";
import { radar } from "../src/charts/radar";
import { polarBar } from "../src/charts/polar-bar";
import { readFileSync } from "node:fs";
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

async function run(mount: Mount, f = animate(), setup: (d: FakeDoc) => void = () => {}) {
  const doc = new FakeDoc();
  setup(doc);
  const el = doc.createElement("div");
  const chart = mount(el as unknown as HTMLElement, f);
  await chart.ready;
  return { doc, el, chart };
}

type Updatable = Mounted & { update(o: unknown): unknown };
const settle = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};
const classOf = (a: FakeAnimation): string => a.target.getAttribute("class") ?? "";
const all = (n: DomNode): DomNode[] => n.children.flatMap((c) => [c, ...all(c)]);
const marks = (doc: FakeDoc, role: string) =>
  doc.animations.filter((a) =>
    classOf(a)
      .split(" ")
      .includes("axylo-" + role),
  );
const nodes = (el: DomNode, role: string) =>
  all(el).filter((c) => c.className.split(" ").includes("axylo-" + role));

const unwrap = (d: unknown) => String(d).replace(/^path\("|"\)$/g, "");
const TURN = 2 * Math.PI;
// 640 x 300 with no side list: the pivot is the viewBox centre and the outer radius is min(320, 150) - 12.
const C = { x: 320, y: 150 },
  R = 138;
// Clockwise angle from 12 o'clock of a path point, in [0, TURN).
const angleOf = (x: number, y: number) => {
  const a = Math.atan2(x - C.x, C.y - y);
  return a < -1e-9 ? a + TURN : a;
};
// [start angle, end angle, outer radius] of a frame's ring sector: M is the outer start, the second A ends the outer edge.
function sectorOf(frame: Keyframe): [number, number, number] {
  const d = unwrap(frame.d);
  const m = d.match(/^M(-?[\d.e-]+),(-?[\d.e-]+)/)!;
  const arcs = [...d.matchAll(/A[^A-Z]*? (-?[\d.e-]+),(-?[\d.e-]+)(?=[A-Z])/g)];
  const end = arcs[1]!;
  const x0 = +m[1]!,
    y0 = +m[2]!;
  const from = angleOf(x0, y0);
  let to = angleOf(+end[1]!, +end[2]!);
  // A completed slice ending at 12 o'clock reads as 0; it is a full turn from its start.
  if (to < from - 1e-6 || (to < 1e-6 && frame.offset !== 0 && from > 1e-6)) to += TURN;
  return [from, to, Math.hypot(x0 - C.x, y0 - C.y)];
}
type Polar = typeof donut;
const mountWith =
  (chart: Polar, values: number[], labels = ["a", "b", "c", "d"]) =>
  (e: DomNode, f: ReturnType<typeof animate>) =>
    chart(e as unknown as HTMLElement, data(values, labels), {
      size: { width: 640, height: 300 },
      features: [f],
    }) as unknown as Updatable;
const data = (values: number[], labels = ["a", "b", "c", "d"]) => ({
  data: values.map((value, i) => ({ label: labels[i]!, value })),
});
const ends = (values: number[]) => {
  const total = values.reduce((a, b) => a + b, 0);
  let acc = 0;
  return values.map((v) => [acc, (acc += v) / total].map((x, i) => (i ? x : x / total) * TURN));
};
const updates = (doc: FakeDoc, from = 0) =>
  marks(doc, "slice")
    .slice(from)
    .filter((a) => a.keyframes[0]!.offset === 0 && !a.cancelled);

describe.each([
  ["donut", donut],
  ["pie", pie],
] as const)("%s entrance: one continuous clockwise sweep", (_name, chart) => {
  it("every slice shares one clock: same timing, offsets are its own angles, no spin", async () => {
    const values = [1, 1, 2];
    const { doc, chart: c } = await run(mountWith(chart, values) as unknown as Mount);
    const slices = marks(doc, "slice");
    expect(slices.map((a) => a.target.getAttribute("data-index"))).toEqual(["0", "1", "2"]);
    const expected = ends(values);
    const { delay, duration, easing } = slices[0]!.options;
    slices.forEach((a, i) => {
      expect(a.options).toMatchObject({ delay, duration, easing, fill: "backwards" });
      const [from, to] = expected[i]!;
      let last = -1;
      for (const k of a.keyframes) {
        // No transform at all: the slice never rotates, scales or fades on its own.
        expect(k.transform).toBeUndefined();
        expect(k.opacity).toBeUndefined();
        expect(k.offset!).toBeGreaterThanOrEqual(last);
        last = k.offset!;
        const [a0, a1, r] = sectorOf(k);
        expect(r).toBeCloseTo(R, 1);
        expect(a0).toBeCloseTo(from!, 2);
        // The visible end is wherever the single clock hand is, clamped to the slice's own span.
        const hand = Math.min(to!, Math.max(from!, k.offset! * TURN));
        expect(a1).toBeCloseTo(hand, 2);
      }
      expect(a.keyframes[0]!.offset).toBe(0);
      expect(last).toBe(1);
    });
    c.destroy();
  });

  it("labels fade in only after the sweep has finished, without moving", async () => {
    const { doc, chart: c } = await run(mountWith(chart, [1, 1, 2]) as unknown as Mount);
    const slice = marks(doc, "slice")[0]!.options;
    const labels = marks(doc, "slice-label");
    expect(labels.length).toBeGreaterThan(0);
    for (const l of labels) {
      expect(l.keyframes).toEqual([{ opacity: 0 }, { opacity: 1 }]);
      expect(l.options.delay!).toBeGreaterThanOrEqual(slice.delay! + (slice.duration as number));
    }
    c.destroy();
  });
});

describe.each([
  ["donut", donut],
  ["pie", pie],
] as const)("%s update: slice boundaries trade angles", (_name, chart) => {
  it("each slice morphs from its old angles to its new angles and neighbours stay joined", async () => {
    const { doc, el, chart: c } = await run(mountWith(chart, [1, 1, 2]) as unknown as Mount);
    for (const a of doc.animations) a.progress = null;
    const n = doc.animations.length;
    (c as Updatable).update(data([2, 1, 1]));
    await settle();
    const t = updates(doc, marks(doc, "slice").length - 3).filter(
      (a) => doc.animations.indexOf(a) >= n,
    );
    expect(t).toHaveLength(3);
    const before = ends([1, 1, 2]),
      after = ends([2, 1, 1]);
    t.forEach((a, i) => {
      expect(a.target.getAttribute("data-index")).toBe(String(i));
      expect(a.target.parentNode).not.toBeNull();
      const first = sectorOf(a.keyframes[0]!),
        lastFrame = sectorOf(a.keyframes[a.keyframes.length - 1]!);
      expect(first[0]).toBeCloseTo(before[i]![0]!, 2);
      expect(first[1]).toBeCloseTo(before[i]![1]!, 2);
      expect(lastFrame[0]).toBeCloseTo(after[i]![0]!, 2);
      expect(lastFrame[1]).toBeCloseTo(after[i]![1]!, 2);
      // Halfway in eased progress both boundaries sit halfway between old and new.
      const mid = a.keyframes.find((k) => k.offset === 0.5)!;
      const [m0, m1] = sectorOf(mid);
      expect(m0).toBeCloseTo((before[i]![0]! + after[i]![0]!) / 2, 2);
      expect(m1).toBeCloseTo((before[i]![1]! + after[i]![1]!) / 2, 2);
    });
    // Neighbours share each boundary in every frame: no gap or overlap while they trade space.
    for (let i = 0; i + 1 < t.length; i++)
      t[i]!.keyframes.forEach((k, j) =>
        expect(sectorOf(k)[1]).toBeCloseTo(sectorOf(t[i + 1]!.keyframes[j]!)[0], 2),
      );
    expect(nodes(el, "slice")).toHaveLength(3);
    c.destroy();
  });

  it("an update mid-tween resumes from the angles on screen", async () => {
    const { doc, chart: c } = await run(mountWith(chart, [1, 1, 2]) as unknown as Mount);
    for (const a of doc.animations) a.progress = null;
    (c as Updatable).update(data([2, 1, 1]));
    await settle();
    const first = doc.animations.slice(-3);
    for (const a of first) a.progress = 0.5;
    (c as Updatable).update(data([1, 2, 1]));
    await settle();
    expect(first.every((a) => a.cancelled)).toBe(true);
    const second = doc.animations.slice(-3);
    const before = ends([1, 1, 2]),
      mid = ends([2, 1, 1]),
      after = ends([1, 2, 1]);
    second.forEach((a, i) => {
      const [f0, f1] = sectorOf(a.keyframes[0]!);
      expect(f0).toBeCloseTo((before[i]![0]! + mid[i]![0]!) / 2, 2);
      expect(f1).toBeCloseTo((before[i]![1]! + mid[i]![1]!) / 2, 2);
      const [l0, l1] = sectorOf(a.keyframes[a.keyframes.length - 1]!);
      expect(l0).toBeCloseTo(after[i]![0]!, 2);
      expect(l1).toBeCloseTo(after[i]![1]!, 2);
    });
    c.destroy();
  });

  it("an update during the entrance sweep continues from where the clock hand reached", async () => {
    const { doc, chart: c } = await run(mountWith(chart, [1, 1, 2]) as unknown as Mount);
    const sweep = marks(doc, "slice");
    for (const a of doc.animations) a.progress = 0.4;
    (c as Updatable).update(data([2, 1, 1]));
    await settle();
    expect(sweep.every((a) => a.cancelled)).toBe(true);
    const hand = 0.4 * TURN;
    const before = ends([1, 1, 2]);
    doc.animations.slice(-3).forEach((a, i) => {
      const [f0, f1] = sectorOf(a.keyframes[0]!);
      expect(f0).toBeCloseTo(before[i]![0]!, 2);
      expect(f1).toBeCloseTo(Math.min(before[i]![1]!, Math.max(before[i]![0]!, hand)), 2);
    });
    c.destroy();
  });

  it("a new slice opens from the boundary its predecessor ends on", async () => {
    const { doc, chart: c } = await run(mountWith(chart, [1, 1]) as unknown as Mount);
    for (const a of doc.animations) a.progress = null;
    (c as Updatable).update(data([1, 1, 2]));
    await settle();
    const t = doc.animations.slice(-3);
    expect(t.map((a) => a.target.getAttribute("data-index"))).toEqual(["0", "1", "2"]);
    const [f0, f1] = sectorOf(t[2]!.keyframes[0]!);
    // Old ring: b ended at a full turn, so c starts as an empty sector there.
    expect(f0 % TURN).toBeCloseTo(0, 2);
    expect(f1 - f0).toBeCloseTo(0, 2);
    c.destroy();
  });

  it("resize settles instantly, reduced motion never moves, destroy cancels", async () => {
    const a = await run(mountWith(chart, [1, 1, 2]) as unknown as Mount);
    const n = a.doc.animations.length;
    a.chart.resize(500, 260);
    await settle();
    expect(a.doc.animations.length).toBe(n);
    expect(a.doc.animations.every((x) => x.cancelled)).toBe(true);
    (a.chart as Updatable).update(data([1, 2, 1]));
    await settle();
    expect(a.doc.animations.length).toBe(n + 3);
    a.chart.destroy();
    expect(a.doc.animations.every((x) => x.cancelled)).toBe(true);

    const b = await run(mountWith(chart, [1, 1, 2]) as unknown as Mount, animate(), (d) =>
      d.media.add("(prefers-reduced-motion: reduce)"),
    );
    (b.chart as Updatable).update(data([2, 1, 1]));
    await settle();
    expect(b.doc.animations.length).toBe(0);
    b.chart.destroy();
  });
});

describe("radar and polar bars stay restrained", () => {
  it.each([
    [
      "radar",
      (e: DomNode, f: ReturnType<typeof animate>) =>
        radar(
          e as unknown as HTMLElement,
          { axes: ["A", "B", "C"], series: [{ values: [1, 3, 2] }] },
          {
            features: [f],
          },
        ),
    ],
    [
      "polarBar",
      (e: DomNode, f: ReturnType<typeof animate>) =>
        polarBar(
          e as unknown as HTMLElement,
          { categories: ["A", "B", "C"], values: [2, 1, 3] },
          {
            features: [f],
          },
        ),
    ],
  ])("%s grows 0.9 → 1 within 300 ms and never past 1", async (_n, mount) => {
    const { doc, chart } = await run(mount as unknown as Mount);
    expect(doc.animations.length).toBeGreaterThan(0);
    for (const a of doc.animations) {
      expect(a.keyframes[0]!.transform).toBe("scale(0.9)");
      expect(a.keyframes[a.keyframes.length - 1]!.transform).toBe("scale(1)");
      expect(a.options.duration as number).toBeLessThanOrEqual(300);
      // The default easing's control points stay within [0, 1]: no overshoot.
      const pts = (a.options.easing ?? "").match(/[\d.]+/g)!.map(Number);
      expect(Math.max(pts[1]!, pts[3]!)).toBeLessThanOrEqual(1);
    }
    chart.destroy();
  });
});

describe("pay only for what you use", () => {
  it("charts/donut and charts/pie never reference the animate feature (0 B added)", () => {
    for (const f of ["donut", "pie"]) {
      const src = readFileSync(new URL(`../src/charts/${f}.ts`, import.meta.url), "utf8");
      expect(src).not.toMatch(/features\/animate/);
    }
  });
});
