// Motion Policy v0, lab 2: line/area clip reveal and stroke draw (never scaleX), area fill ~60 ms behind its line,
// vertical d tween with mid-flight continuity, live-append slide without replay. Expected paths come from the painted DOM.
import { describe, expect, it } from "vitest";
import { animate } from "../src/features/animate";
import { line } from "../src/charts/line";
import { area } from "../src/charts/area";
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
const nums = (d: string) => (d.match(/-?[\d.]+(?:e[-+]?\d+)?/g) ?? []).map(Number);
const unwrap = (d: unknown) => String(d).replace(/^path\("|"\)$/g, "");
const tweens = (doc: FakeDoc) => doc.animations.filter((a) => a.keyframes[0]!.d);

const lineData = (values: number[], x = [0, 1, 2, 3]) => ({
  label: "Temp",
  data: { x, series: [{ name: "Oslo", values }] },
  yDomain: [0, 10] as [number, number],
});
const areaData = (values: number[], x = [0, 1, 2, 3]) => ({
  label: "Rain",
  data: { x, series: [{ name: "Oslo", values }] },
  yDomain: [0, 10] as [number, number],
});
const mountLine = (e: DomNode, f: ReturnType<typeof animate>) =>
  line(e as unknown as HTMLElement, lineData([2, 5, 8, 4]), {
    features: [f],
  }) as unknown as Updatable;
const mountArea = (e: DomNode, f: ReturnType<typeof animate>) =>
  area(e as unknown as HTMLElement, areaData([2, 5, 8, 4]), {
    features: [f],
  }) as unknown as Updatable;
const noSqueeze = (doc: FakeDoc) => {
  for (const a of doc.animations)
    for (const k of a.keyframes) expect(String(k.transform ?? "")).not.toMatch(/scale/);
};
const revealFrames = [{ clipPath: "inset(0 100% 0 0)" }, { clipPath: "inset(0 0% 0 0)" }];

describe("line/area entrance reveals left to right, never squeezes x", () => {
  it("line: thin strokes draw via dash offset; nothing uses scaleX", async () => {
    const { doc, chart } = await run(mountLine as unknown as Mount);
    const lines = marks(doc, "line");
    expect(lines).toHaveLength(1);
    expect(lines[0]!.keyframes).toEqual([
      { strokeDasharray: "300", strokeDashoffset: "300" },
      { strokeDasharray: "300", strokeDashoffset: "0" },
    ]);
    noSqueeze(doc);
    chart.destroy();
  });

  it("line: past the stroke-draw limit each path clip-reveals instead of scaling", async () => {
    const many = {
      label: "Many",
      data: {
        x: [0, 1, 2],
        series: Array.from({ length: 13 }, (_, i) => ({ name: "S" + i, values: [i, i + 1, i] })),
      },
    };
    const { doc, chart } = await run(((e: DomNode, f: ReturnType<typeof animate>) =>
      line(e as unknown as HTMLElement, many, { features: [f] })) as unknown as Mount);
    const lines = marks(doc, "line");
    expect(lines).toHaveLength(13);
    for (const a of lines) expect(a.keyframes).toEqual(revealFrames);
    noSqueeze(doc);
    chart.destroy();
  });

  it("area: fill clip-reveals ~60 ms behind its stroke-drawn line", async () => {
    const { doc, chart } = await run(mountArea as unknown as Mount);
    const fill = marks(doc, "area"),
      edge = marks(doc, "area-line");
    expect(fill).toHaveLength(1);
    expect(edge).toHaveLength(1);
    expect(fill[0]!.keyframes).toEqual(revealFrames);
    expect(edge[0]!.keyframes[0]).toMatchObject({ strokeDashoffset: "300" });
    expect(fill[0]!.options.delay! - edge[0]!.options.delay!).toBe(60);
    noSqueeze(doc);
    chart.destroy();
  });

  it("area without stroke support still reveals both fill and line with a clip", async () => {
    const { doc, chart } = await run(mountArea as unknown as Mount, animate(), (d) => {
      const make = d.createElementNS.bind(d);
      d.createElementNS = (ns: string, tag: string) => {
        const n = make(ns, tag);
        Object.defineProperty(n, "getTotalLength", { value: undefined });
        return n;
      };
    });
    expect(marks(doc, "area")[0]!.keyframes).toEqual(revealFrames);
    expect(marks(doc, "area-line")[0]!.keyframes).toEqual(revealFrames);
    noSqueeze(doc);
    chart.destroy();
  });
});

describe("line/area data updates tween d vertically", () => {
  it.each([
    ["line", mountLine, lineData, "line"],
    ["area", mountArea, areaData, "area"],
  ] as const)(
    "%s: d morphs from the painted old geometry to the new one",
    async (_n, mount, data, role) => {
      const { doc, el, chart } = await run(mount as unknown as Mount);
      for (const a of doc.animations) a.progress = null; // entrance finished
      const path = nodes(el, role)[0]!;
      const before = path.getAttribute("d")!;
      (chart as Updatable).update(data([7, 1, 3, 9]));
      await settle();
      const after = path.getAttribute("d")!;
      expect(after).not.toBe(before);
      const t = tweens(doc).filter((a) => a.target === path);
      expect(t).toHaveLength(1);
      expect(unwrap(t[0]!.keyframes[0]!.d)).toBe(before);
      expect(unwrap(t[0]!.keyframes[1]!.d)).toBe(after);
      expect(t[0]!.options).toMatchObject({ duration: 420, fill: "backwards" });
      // Same x in, same x out: every point moves vertically only.
      const a = nums(before),
        b = nums(after);
      expect(a.length).toBe(b.length);
      expect(before.replace(/[\d.e-]+/g, "#")).toBe(after.replace(/[\d.e-]+/g, "#"));
      const xs = (v: number[]) => v.filter((_, i) => i % 2 === 0);
      expect(xs(a)).toEqual(xs(b));
      chart.destroy();
    },
  );

  it("a mid-flight interruption picks up from the current animated d", async () => {
    const { doc, el, chart } = await run(mountLine as unknown as Mount);
    for (const a of doc.animations) a.progress = null;
    (chart as Updatable).update(lineData([7, 1, 3, 9]));
    await settle();
    const first = tweens(doc)[0]!;
    first.progress = 0.5;
    const a0 = nums(unwrap(first.keyframes[0]!.d)),
      a1 = nums(unwrap(first.keyframes[1]!.d));
    const midway = a0.map((v, i) => v + (a1[i]! - v) * 0.5);
    (chart as Updatable).update(lineData([4, 4, 4, 4]));
    await settle();
    expect(first.cancelled).toBe(true);
    const second = tweens(doc)[1]!;
    const from = nums(unwrap(second.keyframes[0]!.d));
    expect(from).toHaveLength(midway.length);
    from.forEach((v, i) => expect(v).toBeCloseTo(midway[i]!, 6));
    expect(unwrap(second.keyframes[1]!.d)).toBe(nodes(el, "line")[0]!.getAttribute("d"));
    chart.destroy();
  });

  it("live append that slides the x window repaints in place without replaying the entrance", async () => {
    const { doc, chart } = await run(mountLine as unknown as Mount);
    const n = doc.animations.length;
    (chart as Updatable).update(lineData([5, 8, 4, 6], [1, 2, 3, 4]));
    await settle();
    expect(doc.animations.length).toBe(n);
    (chart as Updatable).update(lineData([5, 8, 4, 6, 3], [1, 2, 3, 4, 5]));
    await settle();
    expect(doc.animations.length).toBe(n);
    chart.destroy();
  });

  it("resize settles instantly; reduced motion skips entrance and updates; destroy cancels", async () => {
    const a = await run(mountArea as unknown as Mount);
    const n = a.doc.animations.length;
    a.chart.resize(500, 260);
    await settle();
    expect(a.doc.animations.length).toBe(n);
    (a.chart as Updatable).update(areaData([1, 1, 1, 1]));
    await settle();
    expect(a.doc.animations.length).toBe(n + 2); // fill and its line
    a.chart.destroy();
    expect(a.doc.animations.every((x) => x.cancelled)).toBe(true);

    const b = await run(mountLine as unknown as Mount, animate(), (d) =>
      d.media.add("(prefers-reduced-motion: reduce)"),
    );
    (b.chart as Updatable).update(lineData([1, 1, 1, 1]));
    await settle();
    expect(b.doc.animations.length).toBe(0);
    b.chart.destroy();
  });
});

describe("pay only for what you use", () => {
  it("charts/line and charts/area never reference the animate feature (0 B added)", () => {
    for (const f of ["line", "line-base", "area"]) {
      const src = readFileSync(new URL(`../src/charts/${f}.ts`, import.meta.url), "utf8");
      expect(src).not.toMatch(/features\/animate/);
    }
  });
});
