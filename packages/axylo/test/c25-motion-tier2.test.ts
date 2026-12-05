// Tier 2 motion: immediate bubble and hierarchy mounts, keyed updates, zero-baseline entrances and stage
// flow, plus density and reduced-motion skips. Expected geometry is read from the painted DOM
// (circle cx/cy/r, polygon points, rect boxes, stem zero line), never pasted from animate() output.
import { describe, expect, it } from "vitest";
import { animate } from "../src/features/animate";
import { bubble } from "../src/charts/bubble";
import { lollipop } from "../src/charts/lollipop";
import { funnel } from "../src/charts/funnel";
import { bullet } from "../src/charts/bullet";
import { treemap } from "../src/charts/treemap";
import { sunburst } from "../src/charts/sunburst";
import { tree } from "../src/charts/tree";
import { scatter } from "../src/charts/scatter";
import { heatmap } from "../src/charts/heatmap";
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
type Updatable = Mounted & { update(o: unknown): unknown };

async function run(mount: Mount, f = animate(), setup: (d: FakeDoc) => void = () => {}) {
  const doc = new FakeDoc();
  setup(doc);
  const el = doc.createElement("div");
  const chart = mount(el as unknown as HTMLElement, f);
  await chart.ready;
  return { doc, el, chart: chart as Updatable };
}
const settle = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};
const all = (n: DomNode): DomNode[] => n.children.flatMap((c) => [c, ...all(c)]);
const classOf = (a: FakeAnimation): string => a.target.getAttribute("class") ?? "";
const marks = (doc: FakeDoc, role: string) =>
  doc.animations.filter((a) =>
    classOf(a)
      .split(" ")
      .includes("axylo-" + role),
  );
const live = (doc: FakeDoc) => doc.animations.filter((a) => !a.cancelled);
const num = (n: DomNode, k: string) => +n.getAttribute(k)!;
// A circle's box [x0, y0, x1, y1] from its painted attributes.
const circleBox = (n: DomNode) => {
  const [cx, cy, r] = ["cx", "cy", "r"].map((k) => num(n, k)) as [number, number, number];
  return [cx - r, cy - r, cx + r, cy + r];
};
// The transform that maps box b onto box f with a view-box origin: translate(f0 - sx·b0, f1 - sy·b1) scale(sx, sy).
const parseMorph = (t: string) => (t.match(/-?[\d.]+(?:e[-+]?\d+)?/g) ?? []).map(Number);
const expectMorph = (a: FakeAnimation, f: number[], b: number[]) => {
  const [tx, ty, sx, sy] = parseMorph(String(a.keyframes[0]!.transform)) as [
    number,
    number,
    number,
    number,
  ];
  expect(sx).toBeCloseTo((f[2]! - f[0]!) / (b[2]! - b[0]!), 6);
  expect(sy).toBeCloseTo((f[3]! - f[1]!) / (b[3]! - b[1]!), 6);
  expect(tx).toBeCloseTo(f[0]! - sx * b[0]!, 6);
  expect(ty).toBeCloseTo(f[1]! - sy * b[1]!, 6);
  expect(a.keyframes[1]!.transform).toBe("none");
};
// Any scale component above 1 in any keyframe is an overshoot.
const overshoots = (a: FakeAnimation) =>
  a.keyframes.some((k) =>
    [...String(k.transform ?? "").matchAll(/scale[XY]?\(([^)]+)\)/g)].some((m) =>
      m[1]!.split(",").some((v) => +v > 1 + 1e-9),
    ),
  );

const gap = (labels: string[], x: number[], y: number[], size: number[]) => ({
  label: "Gapminder",
  xDomain: [0, 100] as [number, number],
  yDomain: [0, 100] as [number, number],
  series: [{ name: "World", x, y, size, labels }],
});
const first = gap(["Asia", "Europe", "Africa"], [10, 50, 80], [20, 60, 30], [9, 4, 1]);
// Same entities, new positions and sizes, listed in a different row order: keys must follow labels, not rows.
const second = gap(["Africa", "Asia", "Europe"], [30, 20, 60], [40, 30, 70], [4, 9, 1]);
const mountBubble: Mount = (el, f) => bubble(el, first, { features: [f] });
const byLabel = (el: DomNode, doc: FakeDoc, opts: typeof first, label: string): DomNode => {
  // The painted circle of one entity: projected from its own data through the plot the chart reports.
  void doc;
  const circles = all(el).filter(
    (n) => n.localName === "circle" && n.getAttribute("class") === "axylo-point",
  );
  const s = opts.series[0]!;
  const row = s.labels.indexOf(label);
  // Larger size means larger radius (r ∝ √size); x order is monotone in data x.
  const sorted = [...circles].sort((a, b) => num(a, "cx") - num(b, "cx"));
  const rank = [...s.x].sort((a, b) => a - b).indexOf(s.x[row]!);
  return sorted[rank]!;
};

describe("bubble (Tier 2): instant mount and keyed Gapminder tween", () => {
  // Motion policy v0: bubble has no entrance; it is update-only (Gapminder position/radius tween).
  it("paints every bubble at once with no entrance", async () => {
    const { doc, el, chart } = await run(mountBubble);
    expect(all(el).filter((n) => n.localName === "circle")).toHaveLength(3);
    expect(doc.animations).toHaveLength(0);
    chart.destroy();
  });

  it("an update moves each entity, keyed by label, from its old (cx, cy, r) to its new one", async () => {
    const { doc, el, chart } = await run(mountBubble);
    for (const a of doc.animations) a.progress = null;
    const before = Object.fromEntries(
      ["Asia", "Europe", "Africa"].map((k) => [k, circleBox(byLabel(el, doc, first, k))]),
    );
    doc.animations.length = 0;
    chart.update(second);
    await settle();
    const moves = live(doc).filter((a) => a.target.localName === "circle");
    expect(moves).toHaveLength(3);
    for (const k of ["Asia", "Europe", "Africa"]) {
      const node = byLabel(el, doc, second, k);
      const a = moves.find((m) => m.target === node)!;
      expect(a).toBeDefined();
      expectMorph(a, before[k]!, circleBox(node));
      // Uniform scale keeps a circle a circle at every frame.
      const [, , sx, sy] = parseMorph(String(a.keyframes[0]!.transform));
      expect(sx).toBeCloseTo(sy!, 9);
    }
    chart.destroy();
  });

  it("an interrupted tween continues from the on-screen geometry, not from either end", async () => {
    const { doc, el, chart } = await run(mountBubble);
    for (const a of doc.animations) a.progress = null;
    const a0 = Object.fromEntries(
      ["Asia", "Europe", "Africa"].map((k) => [k, circleBox(byLabel(el, doc, first, k))]),
    );
    chart.update(second);
    await settle();
    const b0 = Object.fromEntries(
      ["Asia", "Europe", "Africa"].map((k) => [k, circleBox(byLabel(el, doc, second, k))]),
    );
    for (const a of live(doc)) a.progress = 0.5;
    doc.animations.length = 0;
    chart.update(first);
    await settle();
    for (const k of ["Asia", "Europe", "Africa"]) {
      const mid = a0[k]!.map((v, j) => v + (b0[k]![j]! - v) * 0.5);
      const node = byLabel(el, doc, first, k);
      const a = live(doc).find((m) => m.target === node)!;
      expectMorph(a, mid, circleBox(node));
    }
    chart.destroy();
  });

  it("a resize or same-options repaint does not replay the tween", async () => {
    const { doc, chart } = await run(mountBubble);
    for (const a of doc.animations) a.progress = null;
    doc.animations.length = 0;
    chart.resize(500, 260);
    await settle();
    expect(live(doc)).toHaveLength(0);
    chart.destroy();
  });

  it("above 200 marks the update is instant", async () => {
    const n = 230;
    const many = (shift: number) =>
      gap(
        Array.from({ length: n }, (_, i) => "c" + i),
        Array.from({ length: n }, (_, i) => (i * 37 + shift) % 100),
        Array.from({ length: n }, (_, i) => (i * 53 + shift) % 100),
        Array.from({ length: n }, (_, i) => 1 + (i % 7)),
      );
    const { doc, chart } = await run((el, f) => bubble(el, many(0), { features: [f] }));
    expect(doc.animations).toHaveLength(0);
    chart.update(many(11));
    await settle();
    expect(doc.animations).toHaveLength(0);
    chart.destroy();
  });

  it("prefers-reduced-motion paints entrance and update instantly", async () => {
    const { doc, chart } = await run(mountBubble, animate(), (d) =>
      d.media.add("(prefers-reduced-motion: reduce)"),
    );
    expect(doc.animations).toHaveLength(0);
    chart.update(second);
    await settle();
    expect(doc.animations).toHaveLength(0);
    chart.destroy();
  });
});

describe("lollipop, funnel, bullet (Tier 2): zero baseline and stage flow", () => {
  it.each([undefined, "horizontal"] as const)(
    "lollipop heads fade in on the stem's clock with no overshoot (%s)",
    async (orientation) => {
      const { doc, chart } = await run((e, f) =>
        lollipop(
          e,
          { categories: ["A", "B", "C"], values: [-2, 3, 5], orientation },
          { features: [f] },
        ),
      );
      const grow = marks(doc, "stem")[0]!;
      const heads = marks(doc, "point");
      expect(heads).toHaveLength(3);
      for (const a of heads) {
        // Motion policy v0: the dot fades in (no pop overshoot).
        expect(a.keyframes).toEqual([{ opacity: 0 }, { opacity: 1 }]);
        expect(a.options.delay).toBe(grow.options.delay);
        expect(a.options.duration).toBe(grow.options.duration);
        expect(a.options.easing).toBe(grow.options.easing);
      }
      chart.destroy();
    },
  );

  it("lollipop update morphs the stems and moves each head from where it was", async () => {
    const opts = { categories: ["A", "B", "C"], values: [1, 3, 5] };
    const { doc, el, chart } = await run((e, f) => lollipop(e, opts, { features: [f] }));
    for (const a of doc.animations) a.progress = null;
    const heads0 = all(el)
      .filter((n) => n.localName === "circle")
      .map(circleBox);
    doc.animations.length = 0;
    chart.update({ ...opts, values: [4, 2, 6] });
    await settle();
    const heads1 = all(el).filter((n) => n.localName === "circle");
    const moves = live(doc).filter((a) => a.target.localName === "circle");
    expect(moves).toHaveLength(3);
    heads1.forEach((n, i) =>
      expectMorph(
        moves.find((a) => a.target === n)!,
        heads0[i]!,
        circleBox(n),
      ),
    );
    const stem = live(doc).find((a) => classOf(a) === "axylo-stem")!;
    expect(String(stem.keyframes[1]!.d)).toBe(`path("${stem.target.getAttribute("d")}")`);
    chart.destroy();
  });

  const polyBox = (n: DomNode) => {
    const p = n.getAttribute("points")!.split(/[ ,]/).map(Number);
    const xs = p.filter((_, i) => i % 2 === 0),
      ys = p.filter((_, i) => i % 2 === 1);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  };

  it("funnel stages widen from the centre line top to bottom, then morph keyed on update", async () => {
    const opts = { categories: ["Visit", "Cart", "Buy"], values: [10, 5, 2] };
    const { doc, chart } = await run((e, f) => funnel(e, opts, { features: [f] }));
    const stages = marks(doc, "slice");
    expect(stages).toHaveLength(3);
    stages.forEach((a, i) => {
      expect(a.keyframes[0]).toMatchObject({
        transform: "scaleX(0)",
        transformOrigin: "center",
        transformBox: "fill-box",
      });
      expect(overshoots(a)).toBe(false);
      if (i) expect(a.options.delay!).toBeGreaterThan(stages[i - 1]!.options.delay!);
      // Reading order: a lower stage starts lower on screen.
      if (i) expect(polyBox(a.target)[1]).toBeGreaterThan(polyBox(stages[i - 1]!.target)[1]!);
    });
    for (const a of doc.animations) a.progress = null;
    const boxes0 = stages.map((a) => polyBox(a.target));
    doc.animations.length = 0;
    chart.update({ ...opts, values: [10, 8, 1] });
    await settle();
    const moves = live(doc).filter((a) => a.target.localName === "polygon");
    expect(moves).toHaveLength(3);
    for (const a of moves)
      expectMorph(a, boxes0[+a.target.getAttribute("data-index")!]!, polyBox(a.target));
    chart.destroy();
  });

  it("bullet grows only the measure; ranges and target are there at once and do not bounce", async () => {
    const items = ["A", "B"].map((label) => ({ label, ranges: [4, 8], value: 5, target: 7 }));
    const { doc, el, chart } = await run((e, f) => bullet(e, { items }, { features: [f] }));
    expect(marks(doc, "range")).toHaveLength(0);
    expect(marks(doc, "target")).toHaveLength(0);
    const bars = marks(doc, "bar");
    expect(bars).toHaveLength(2);
    for (const a of bars) {
      expect(a.keyframes[0]).toMatchObject({
        transform: "scaleX(0)",
        transformOrigin: "left center",
      });
      expect(overshoots(a)).toBe(false);
    }
    for (const a of doc.animations) a.progress = null;
    const rect = (n: DomNode) => [
      num(n, "x"),
      num(n, "y"),
      num(n, "x") + num(n, "width"),
      num(n, "y") + num(n, "height"),
    ];
    const before = all(el)
      .filter((n) => n.getAttribute("class") === "axylo-bar")
      .map(rect);
    doc.animations.length = 0;
    chart.update({ items: items.map((it, i) => ({ ...it, value: i ? 2 : 7 })) });
    await settle();
    const moves = live(doc);
    expect(moves.every((a) => classOf(a) === "axylo-bar")).toBe(true);
    expect(moves).toHaveLength(2);
    for (const a of moves)
      expectMorph(a, before[+a.target.getAttribute("data-index")!]!, rect(a.target));
    chart.destroy();
  });
});

describe("treemap, sunburst, tree (Tier 2): calm structural motion", () => {
  const hierarchy = {
    data: {
      label: "R",
      children: [
        { label: "A", children: [{ label: "leaf", value: 2 }] },
        { label: "B", value: 4 },
      ],
    },
  };
  const cases = [
    [
      "treemap",
      (e: HTMLElement, f: ReturnType<typeof animate>) => treemap(e, hierarchy, { features: [f] }),
    ],
    [
      "sunburst",
      (e: HTMLElement, f: ReturnType<typeof animate>) => sunburst(e, hierarchy, { features: [f] }),
    ],
    [
      "tree",
      (e: HTMLElement, f: ReturnType<typeof animate>) => tree(e, hierarchy, { features: [f] }),
    ],
  ] as const;

  it.each(cases)("%s paints at once with no entrance", async (_, mount) => {
    const { doc, chart } = await run(mount);
    // Motion policy v0: hierarchies have no entrance; only drill and keyed structural updates move.
    expect(doc.animations).toHaveLength(0);
    chart.destroy();
  });

  it("treemap tiles morph keyed by node id when values change", async () => {
    const { doc, el, chart } = await run(cases[0][1]);
    for (const a of doc.animations) a.progress = null;
    const rect = (n: DomNode) => [
      num(n, "x"),
      num(n, "y"),
      num(n, "x") + num(n, "width"),
      num(n, "y") + num(n, "height"),
    ];
    const tiles = () =>
      all(el).filter((n) => n.localName === "rect" && n.getAttribute("class") === "axylo-tile");
    const before = new Map(tiles().map((n) => [n.getAttribute("data-index"), rect(n)]));
    doc.animations.length = 0;
    chart.update({
      data: {
        label: "R",
        children: [
          { label: "A", children: [{ label: "leaf", value: 5 }] },
          { label: "B", value: 1 },
        ],
      },
    });
    await settle();
    const moves = live(doc).filter((a) => a.target.localName === "rect");
    expect(moves.length).toBeGreaterThan(0);
    for (const a of moves)
      expectMorph(a, before.get(a.target.getAttribute("data-index"))!, rect(a.target));
    chart.destroy();
  });

  it("prefers-reduced-motion keeps hierarchies instant", async () => {
    for (const [, mount] of cases) {
      const { doc, chart } = await run(mount, animate(), (d) =>
        d.media.add("(prefers-reduced-motion: reduce)"),
      );
      expect(doc.animations).toHaveLength(0);
      chart.destroy();
    }
  });
});

describe("Tier 3 stays instant", () => {
  it("scatter and heatmap paint with zero animations", async () => {
    const s = await run((e, f) =>
      scatter(
        e,
        { label: "P", series: [{ name: "A", x: [1, 2, 3], y: [3, 1, 2] }] },
        { features: [f] },
      ),
    );
    expect(s.doc.animations).toHaveLength(0);
    s.chart.destroy();
    const h = await run((e, f) =>
      heatmap(
        e,
        { values: [1, 2, 3, 4, 5, 6], cols: 3, rows: 2 },
        {
          features: [f],
        },
      ),
    );
    expect(h.doc.animations).toHaveLength(0);
    h.chart.destroy();
  });
});
