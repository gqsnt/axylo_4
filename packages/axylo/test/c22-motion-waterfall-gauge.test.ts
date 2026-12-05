// Motion Policy v0, lab 4: waterfall accumulation (each step grows out of the running total it continues,
// totals out of zero, connectors extend step by step) and gauge as an instrument with mass (arc and needle in
// lock-step, old reading → new reading). Expected geometry comes from the painted DOM: rect boxes, the
// connector path (which sits on each running total) and the needle pivot, never from animate() output.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { animate } from "../src/features/animate";
import { waterfall } from "../src/charts/waterfall";
import { gauge } from "../src/charts/gauge";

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

const classOf = (a: FakeAnimation): string => a.target.getAttribute("class") ?? "";
const all = (n: DomNode): DomNode[] => n.children.flatMap((c) => [c, ...all(c)]);

const marks = (doc: FakeDoc, role: string) =>
  doc.animations.filter((a) =>
    classOf(a)
      .split(" ")
      .includes("axylo-" + role),
  );
type Updatable = Mounted & { update(o: unknown): unknown };
const settle = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};
const NUM = /-?[\d.]+(?:e[-+]?\d+)?/g;
const nums = (s: string): number[] => (s.match(NUM) ?? []).map(Number);
const near = (a: number, b: number, eps = 1e-6) => expect(Math.abs(a - b)).toBeLessThan(eps);

// ---------- waterfall ----------
type Box = [number, number, number, number]; // x0, y0, x1, y1
const boxOf = (r: DomNode): Box => {
  const [x, y, w, h] = ["x", "y", "width", "height"].map((k) => +r.getAttribute(k)!) as Box;
  return [x, y, x + w, y + h];
};
// The first keyframe maps the painted box onto where the step starts: translate(tx,ty) scale(sx,sy) about 0,0.
const startBox = (a: FakeAnimation): Box => {
  const k = a.keyframes[0]!;
  expect(k.transformOrigin).toBe("0px 0px");
  expect(k.transformBox).toBe("view-box");
  const [tx, ty, sx, sy] = nums(String(k.transform)) as Box;
  const [x0, y0, x1, y1] = boxOf(a.target);
  return [sx * x0 + tx, sy * y0 + ty, sx * x1 + tx, sy * y1 + ty];
};
const rects = (el: DomNode) =>
  all(el)
    .filter((c) => c.localName === "rect" && c.getAttribute("class") === "axylo-bar")
    .sort((a, b) => +a.getAttribute("data-index")! - +b.getAttribute("data-index")!);
const barMotions = (doc: FakeDoc) =>
  doc.animations.filter((a) => a.target.localName === "rect" && !a.cancelled);
const linkOf = (el: DomNode) => all(el).find((c) => c.getAttribute("class") === "axylo-connector")!;
// Connector segments as [startX, y, endX] (vertical) or [x, startY, endY] (horizontal).
const segs = (d: string): number[][] =>
  d
    .replace(/^path\("|"\)$/g, "")
    .split(/(?=M)/)
    .map(nums);

const steps = {
  label: "Profit bridge",
  categories: ["Start", "Sales", "Refunds", "Costs", "Subtotal", "Bonus", "End"],
  values: [10, 6, -3, -4, 9, 5, 14],
  kinds: ["delta", "delta", "delta", "delta", "subtotal", "delta", "total"],
};
const mountWaterfall =
  (orientation?: "horizontal") => (el: HTMLElement, f: ReturnType<typeof animate>) =>
    waterfall(el, { ...steps, orientation } as never, { features: [f] }) as unknown as Mounted;

describe("waterfall entrance: accumulation story", () => {
  it.each([undefined, "horizontal"] as const)(
    "each step starts collapsed on the previous running total (%s)",
    async (orientation) => {
      const { doc, el, chart } = await run(mountWaterfall(orientation));
      const horizontal = orientation === "horizontal";
      const list = rects(el);
      expect(list.length).toBe(7);
      const motions = barMotions(doc);
      expect(motions.map((a) => a.target)).toEqual(list);
      const links = segs(linkOf(el).getAttribute("d")!);
      // Connector k sits on the running total after step k; its value-axis coordinate is index 1 (vertical) or 0.
      const totalAt = (k: number) => links[k]![horizontal ? 0 : 1]!;
      const zero = (() => {
        const [x0, y0, x1, y1] = boxOf(list[0]!); // Start: +10 from zero
        return horizontal ? x0 : y1;
      })();
      const kinds = steps.kinds;
      motions.forEach((a, i) => {
        const [x0, y0, x1, y1] = startBox(a);
        const box = boxOf(list[i]!);
        // Collapsed along the value axis, untouched along the category axis.
        if (horizontal) {
          near(x0, x1);
          near(y0, box[1]);
          near(y1, box[3]);
        } else {
          near(y0, y1);
          near(x0, box[0]);
          near(x1, box[2]);
        }
        const base = horizontal ? x0 : y0;
        const expected = kinds[i] === "delta" && i > 0 ? totalAt(i - 1) : zero;
        near(base, expected, 0.51); // rect attrs and connector coords are rounded independently
        // A rise keeps its far edge beyond the base, a drop starts at the top (vertical) / right (horizontal) edge.
        const value = steps.values[i]!;
        const far = horizontal
          ? value >= 0 || kinds[i] !== "delta"
            ? box[2]
            : box[0]
          : value >= 0 || kinds[i] !== "delta"
            ? box[1]
            : box[3];
        const own = horizontal
          ? base === box[0]
            ? box[2]
            : box[0]
          : base === box[3]
            ? box[1]
            : box[3];
        expect(own).toBe(far);
        if (kinds[i] === "delta" && value < 0) expect(base).toBe(horizontal ? box[2] : box[1]);
        expect(a.keyframes[1]!.transform).toBe("none");
        expect(a.options.fill).toBe("backwards");
      });
      // Left → right, strictly sequential starts.
      for (let i = 1; i < motions.length; i++)
        expect(motions[i]!.options.delay!).toBeGreaterThan(motions[i - 1]!.options.delay!);
      // Zero overshoot: no scale factor beyond 1 on entrance.
      for (const a of motions)
        for (const v of nums(String(a.keyframes[0]!.transform)).slice(2))
          expect(Math.abs(v)).toBeLessThanOrEqual(1);
      chart.destroy();
    },
  );

  it("connectors extend one at a time, each from a finished step to the next finished step", async () => {
    const { doc, el, chart } = await run(mountWaterfall());
    const link = linkOf(el);
    const painted = segs(link.getAttribute("d")!);
    const a = doc.animations.find((x) => x.target === link)!;
    expect(a.options.easing).toBe("linear");
    const frames = a.keyframes.map((k) => segs(String(k.d)));
    expect(frames.length).toBe(painted.length + 1);
    frames.forEach((frame, k) =>
      frame.forEach((s, j) => {
        expect(s.slice(0, 2)).toEqual(painted[j]!.slice(0, 2));
        // Segment j is fully drawn from frame j + 1 on and collapsed onto its start before.
        expect(s[2]).toBe(j < k ? painted[j]![2] : painted[j]![0]);
      }),
    );
    // Timing: frame k lands when step k finishes.
    const bars = barMotions(doc);
    const start = a.options.delay!,
      per = (a.options.duration as number) / painted.length;
    expect(start).toBe(bars[0]!.options.delay! + (bars[0]!.options.duration as number));
    for (let k = 1; k < bars.length; k++)
      near(start + k * per, bars[k]!.options.delay! + (bars[k]!.options.duration as number));
    chart.destroy();
  });
});

describe("waterfall data update: keyed morph with mid-flight continuity", () => {
  const next = { ...steps, values: [12, 3, -6, -2, 7, 8, 15] };

  it("each bar morphs from its old box to its new box", async () => {
    const { doc, el, chart } = await run(mountWaterfall());
    const before = rects(el).map(boxOf);
    for (const a of doc.animations) a.progress = 1;
    doc.animations.length = 0;
    (chart as Updatable).update(next);
    await settle();
    const motions = barMotions(doc);
    expect(motions.length).toBe(7);
    motions.forEach((a, i) => {
      const from = startBox(a);
      before[i]!.forEach((v, j) => near(from[j]!, v, 1e-6));
      expect(a.options.delay).toBe(0);
    });
    // The new painted boxes differ, so this is a real morph, not a replay.
    expect(rects(el).map(boxOf)).not.toEqual(before);
    const link = doc.animations.find((x) => x.target === linkOf(el))!;
    expect(link.keyframes.length).toBe(2);
    chart.destroy();
  });

  it("an update during the entrance continues from where each bar is on screen", async () => {
    const { doc, el, chart } = await run(mountWaterfall());
    const full = rects(el).map(boxOf);
    const entrance = barMotions(doc);
    const collapsed = entrance.map(startBox);
    entrance.forEach((a) => (a.progress = 0.5));
    doc.animations.length = 0;
    (chart as Updatable).update(next);
    await settle();
    expect(entrance.every((a) => a.cancelled)).toBe(true);
    barMotions(doc).forEach((a, i) => {
      const from = startBox(a);
      from.forEach((v, j) => near(v, (collapsed[i]![j]! + full[i]![j]!) / 2, 1e-6));
    });
    // And again, mid-way through the update tween.
    const firstUpdate = barMotions(doc);
    const fromA = firstUpdate.map(startBox);
    const toA = rects(el).map(boxOf);
    firstUpdate.forEach((a) => (a.progress = 0.25));
    doc.animations.length = 0;
    (chart as Updatable).update(steps);
    await settle();
    barMotions(doc).forEach((a, i) => {
      const from = startBox(a);
      from.forEach((v, j) => near(v, fromA[i]![j]! + (toA[i]![j]! - fromA[i]![j]!) * 0.25, 1e-6));
    });
    chart.destroy();
  });
});

describe("waterfall resize, reduced motion, destroy", () => {
  it("resize settles instantly and a later update starts from the resized geometry", async () => {
    const { doc, el, chart } = await run(mountWaterfall());
    doc.animations.length = 0;
    chart.resize(500, 260);
    await settle();
    expect(doc.animations.length).toBe(0);
    const resized = rects(el).map(boxOf);
    (chart as Updatable).update({ ...steps, values: [11, 6, -3, -4, 10, 5, 15] });
    await settle();
    barMotions(doc).forEach((a, i) =>
      startBox(a).forEach((v, j) => near(v, resized[i]![j]!, 1e-6)),
    );
    chart.destroy();
  });
  it("reduced motion paints instantly, entrance and update", async () => {
    const { doc, chart } = await run(mountWaterfall(), animate(), (d) =>
      d.media.add("(prefers-reduced-motion: reduce)"),
    );
    (chart as Updatable).update({ ...steps, values: [1, 1, 1, 1, 4, 1, 5] });
    await settle();
    expect(doc.animations.length).toBe(0);
    chart.destroy();
  });
  it("destroy cancels every running motion", async () => {
    const { doc, chart } = await run(mountWaterfall());
    expect(doc.animations.length).toBeGreaterThan(0);
    chart.destroy();
    expect(doc.animations.every((a) => a.cancelled)).toBe(true);
  });
});

// ---------- gauge ----------
const D = 0.75 * Math.PI; // default sweep: -0.75π → 0.75π over 0..100
const angleOf = (v: number) => (v / 100) * 2 * D;
const mountGauge = (value: number) => (el: HTMLElement, f: ReturnType<typeof animate>) =>
  gauge(
    el,
    { label: "Speed", value, zones: [{ from: 80, to: 100 }] },
    { features: [f] },
  ) as unknown as Mounted;
const role = (doc: FakeDoc, r: string) =>
  doc.animations.filter(
    (a) =>
      classOf(a)
        .split(" ")
        .includes("axylo-" + r) && !a.cancelled,
  );
// Angle from 12 o'clock, clockwise, of the last point of a sampled arc frame, relative to the gauge start.
const pivotOf = (needle: FakeAnimation) =>
  nums(String(needle.keyframes[0]!.transformOrigin)) as [number, number];
const arcEnd = (frame: Keyframe, [cx, cy]: [number, number]) => {
  const n = nums(String(frame.d));
  const x = n[n.length - 2]!,
    y = n[n.length - 1]!;
  let a = Math.atan2(x - cx, -(y - cy)) + D;
  if (a < -1e-9) a += 2 * Math.PI;
  return a;
};
const rotation = (k: Keyframe) => +nums(String(k.transform))[0]!;

function lockStep(arc: FakeAnimation, needle: FakeAnimation, from: number, to: number) {
  expect(arc.options).toEqual(needle.options);
  const pivot = pivotOf(needle);
  expect(rotation(needle.keyframes[0]!)).toBeCloseTo(from - to, 9);
  expect(rotation(needle.keyframes[1]!)).toBe(0);
  const n = arc.keyframes.length - 1;
  arc.keyframes.forEach((f, k) => {
    const p = k / n;
    // Needle at eased progress p points at to + (from - to)(1 - p): the arc's leading end is on it.
    const needleAt = to + rotation(needle.keyframes[0]!) * (1 - p);
    expect(arcEnd(f, pivot)).toBeCloseTo(needleAt, 6);
  });
  // Ease-out without overshoot: every bezier y control point stays inside [0, 1].
  const ys = String(arc.options.easing)
    .match(/[-\d.]+/g)!
    .map(Number);
  expect(Math.max(ys[1]!, ys[3]!)).toBeLessThanOrEqual(1);
  expect(Math.min(ys[1]!, ys[3]!)).toBeGreaterThanOrEqual(0);
}

describe("gauge entrance: instrument with mass", () => {
  it("track, zones and ticks appear at once; arc and needle travel min → value together", async () => {
    const { doc, chart } = await run(mountGauge(60));
    for (const r of ["track", "zone", "gauge-ticks-major", "gauge-ticks-minor", "tick"])
      expect(role(doc, r)).toEqual([]);
    const [arc] = role(doc, "arc"),
      [needle] = role(doc, "needle");
    lockStep(arc!, needle!, 0, angleOf(60));
    expect(arcEnd(arc!.keyframes[0]!, pivotOf(needle!))).toBeCloseTo(0, 6);
    chart.destroy();
  });
});

describe("gauge data update: old reading → new reading", () => {
  it.each([
    [30, 70],
    [70, 20],
  ])("%s → %s moves arc and needle from the old reading", async (a, b) => {
    const { doc, chart } = await run(mountGauge(a));
    for (const x of doc.animations) x.progress = 1;
    doc.animations.length = 0;
    (chart as Updatable).update({ label: "Speed", value: b, zones: [{ from: 80, to: 100 }] });
    await settle();
    lockStep(role(doc, "arc")[0]!, role(doc, "needle")[0]!, angleOf(a), angleOf(b));
    chart.destroy();
  });
  it("an interrupted sweep continues from the reading on screen, never from min", async () => {
    const { doc, chart } = await run(mountGauge(40));
    doc.animations.forEach((x) => (x.progress = 0.5));
    doc.animations.length = 0;
    (chart as Updatable).update({ label: "Speed", value: 90, zones: [{ from: 80, to: 100 }] });
    await settle();
    const mid = angleOf(40) / 2;
    lockStep(role(doc, "arc")[0]!, role(doc, "needle")[0]!, mid, angleOf(90));
    // Interrupt the update a quarter of the way.
    const at = mid + (angleOf(90) - mid) * 0.25;
    doc.animations.forEach((x) => (x.progress = 0.25));
    doc.animations.length = 0;
    (chart as Updatable).update({ label: "Speed", value: 10, zones: [{ from: 80, to: 100 }] });
    await settle();
    lockStep(role(doc, "arc")[0]!, role(doc, "needle")[0]!, at, angleOf(10));
    chart.destroy();
  });
});

describe("gauge resize, reduced motion, destroy", () => {
  it("resize does not replay; the next update starts from the last reading", async () => {
    const { doc, chart } = await run(mountGauge(50));
    doc.animations.forEach((x) => (x.progress = 1));
    doc.animations.length = 0;
    chart.resize(500, 260);
    await settle();
    expect(doc.animations.length).toBe(0);
    (chart as Updatable).update({ label: "Speed", value: 75, zones: [{ from: 80, to: 100 }] });
    await settle();
    lockStep(role(doc, "arc")[0]!, role(doc, "needle")[0]!, angleOf(50), angleOf(75));
    chart.destroy();
  });
  it("reduced motion paints instantly", async () => {
    const { doc, chart } = await run(mountGauge(50), animate(), (d) =>
      d.media.add("(prefers-reduced-motion: reduce)"),
    );
    (chart as Updatable).update({ label: "Speed", value: 75 });
    await settle();
    expect(doc.animations.length).toBe(0);
    chart.destroy();
  });
  it("destroy cancels the sweep", async () => {
    const { doc, chart } = await run(mountGauge(50));
    expect(doc.animations.length).toBe(2);
    chart.destroy();
    expect(doc.animations.every((a) => a.cancelled)).toBe(true);
  });
});

describe("pay only for what you use", () => {
  it.each(["waterfall", "gauge"])(
    "charts/%s never references animate and a bare import is 0 B",
    async (name) => {
      const url = new URL(`../src/charts/${name}.ts`, import.meta.url);
      expect(readFileSync(url, "utf8")).not.toMatch(/features\/animate/);
      const r = await build({
        entryPoints: [fileURLToPath(url)],
        bundle: true,
        write: false,
        format: "esm",
        minify: true,
        treeShaking: true,
        logLevel: "silent",
        define: { __DEV__: "false", __BENCH__: "false" },
      });
      expect(r.outputFiles[0]!.contents.byteLength).toBeGreaterThan(0); // the module itself bundles
      const bare = await build({
        stdin: {
          contents: `import ${JSON.stringify(fileURLToPath(url))};`,
          resolveDir: process.cwd(),
        },
        bundle: true,
        write: false,
        format: "esm",
        minify: true,
        treeShaking: true,
        ignoreAnnotations: true,
        logLevel: "silent",
        define: { __DEV__: "false", __BENCH__: "false" },
      });
      expect(bare.outputFiles[0]!.contents.byteLength).toBe(0);
    },
  );
});
