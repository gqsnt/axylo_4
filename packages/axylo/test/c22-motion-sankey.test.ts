// Motion Policy v0, lab 5: sankey as volume flowing through a system. Columns appear left to right, each ribbon
// is uncovered (clip-path, never a scaleX squeeze) from its source column as that column appears, and an update
// morphs node boxes and ribbon outlines from the geometry on screen to the new layout. Expected geometry is
// read from the painted DOM (rect boxes, ribbon path numbers), never from animate() output.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { animate } from "../src/features/animate";
import { sankey } from "../src/charts/sankey";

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

type Box = [number, number, number, number]; // x0, y0, x1, y1
const boxOf = (r: DomNode): Box => {
  const [x, y, w, h] = ["x", "y", "width", "height"].map((k) => +r.getAttribute(k)!) as Box;
  return [x, y, x + w, y + h];
};
// The first keyframe maps the painted box onto where the node starts: translate(tx,ty) scale(sx,sy) about 0,0.
const startBox = (a: FakeAnimation): Box => {
  const k = a.keyframes[0]!;
  expect(k.transformOrigin).toBe("0px 0px");
  expect(k.transformBox).toBe("view-box");
  const [tx, ty, sx, sy] = nums(String(k.transform)) as Box;
  const [x0, y0, x1, y1] = boxOf(a.target);
  return [sx * x0 + tx, sy * y0 + ty, sx * x1 + tx, sy * y1 + ty];
};
const pathNums = (k: Keyframe) => nums(String(k.d).replace(/^path\("|"\)$/g, ""));
const nodesOf = (el: DomNode) =>
  all(el)
    .filter(
      (c) =>
        c.localName === "rect" && classOf({ target: c } as FakeAnimation).includes("axylo-node"),
    )
    .sort((a, b) => +a.getAttribute("data-index")! - +b.getAttribute("data-index")!);
const ribbonsOf = (el: DomNode) =>
  all(el)
    .filter((c) => (c.getAttribute("class") ?? "").split(" ").includes("axylo-ribbon"))
    .sort((a, b) => +a.getAttribute("data-index")! - +b.getAttribute("data-index")!);
const live = (doc: FakeDoc, role: string) => marks(doc, role).filter((a) => !a.cancelled);
const byIndex = (list: FakeAnimation[]) =>
  new Map(list.map((a) => [+a.target.getAttribute("data-index")!, a]));

// Three columns: A, B → C → D, E. The update shifts volume from A to B and from E to D.
const flow = (ac: number, bc: number, cd: number, ce: number) => ({
  label: "Energy",
  links: [
    { source: "A", target: "C", value: ac },
    { source: "B", target: "C", value: bc },
    { source: "C", target: "D", value: cd },
    { source: "C", target: "E", value: ce },
  ],
});
const first = flow(4, 2, 3, 3);
const second = flow(1, 5, 5, 1);
const third = flow(3, 3, 2, 4);
const mountSankey = (el: HTMLElement, f: ReturnType<typeof animate>) =>
  sankey(el, first as never, { features: [f] }) as unknown as Mounted;

describe("sankey entrance: columns left to right, ribbons flowing out of their source column", () => {
  it("nodes fade in column by column, ordered by x, within the 180 ms cap", async () => {
    const { doc, el, chart } = await run(mountSankey);
    const nodes = marks(doc, "node");
    expect(nodes.length).toBe(nodesOf(el).length);
    expect(nodes.length).toBe(5);
    for (const a of nodes) {
      expect(a.keyframes).toEqual([{ opacity: 0 }, { opacity: 1 }]);
      expect(a.options.fill).toBe("backwards");
    }
    const sorted = [...nodes].sort(
      (a, b) => +a.target.getAttribute("x")! - +b.target.getAttribute("x")!,
    );
    const xs = [...new Set(sorted.map((a) => +a.target.getAttribute("x")!))];
    expect(xs.length).toBe(3);
    for (let i = 1; i < sorted.length; i++) {
      const [p, q] = [sorted[i - 1]!, sorted[i]!];
      const same = p.target.getAttribute("x") === q.target.getAttribute("x");
      if (same) expect(q.options.delay).toBe(p.options.delay);
      else expect(q.options.delay!).toBeGreaterThan(p.options.delay!);
    }
    expect(sorted[0]!.options.delay).toBe(0);
    expect(sorted.at(-1)!.options.delay!).toBeLessThanOrEqual(180);
    chart.destroy();
  });

  it("ribbons reveal left to right by clip-path, never scaleX, starting with their source column", async () => {
    const { doc, el, chart } = await run(mountSankey);
    const ribbons = marks(doc, "ribbon");
    expect(ribbons.length).toBe(ribbonsOf(el).length);
    expect(ribbons.length).toBe(4);
    const nodes = byIndex(marks(doc, "node"));
    for (const a of ribbons) {
      expect(a.keyframes).toEqual([
        { clipPath: "inset(0 100% 0 0)" },
        { clipPath: "inset(0 0% 0 0)" },
      ]);
      const source = nodes.get(+a.target.getAttribute("data-source")!)!;
      const target = nodes.get(+a.target.getAttribute("data-target")!)!;
      // Left to right: the uncovered edge travels from the source column towards the target column.
      expect(+source.target.getAttribute("x")!).toBeLessThan(+target.target.getAttribute("x")!);
      expect(a.options.delay).toBe(source.options.delay);
      expect(a.options.delay!).toBeLessThan(target.options.delay!);
    }
    // No sankey mark is ever squeezed or scaled on entrance.
    for (const a of doc.animations)
      for (const k of a.keyframes) expect(String(k.transform ?? "")).not.toMatch(/scale/);
    chart.destroy();
  });

  it("stagger: false starts every column together", async () => {
    const { doc, chart } = await run(mountSankey, animate({ stagger: false, delay: 30 }));
    expect(doc.animations.length).toBe(9);
    expect(doc.animations.every((a) => a.options.delay === 30)).toBe(true);
    chart.destroy();
  });
});

describe("sankey data update: volume redistribution", () => {
  it("node boxes and ribbon outlines morph from the old layout to the new one", async () => {
    const { doc, el, chart } = await run(mountSankey);
    const oldNodes = nodesOf(el).map(boxOf);
    const oldRibbons = ribbonsOf(el).map((r) => nums(r.getAttribute("d")!));
    (chart as Updatable).update(second);
    await settle();
    expect(
      doc.animations.filter(
        (a) =>
          !a.cancelled &&
          a.keyframes.some((k) => k.opacity !== undefined || k.clipPath !== undefined),
      ),
    ).toEqual([]);
    const newNodes = nodesOf(el).map(boxOf);
    const newRibbons = ribbonsOf(el).map((r) => nums(r.getAttribute("d")!));
    // The volume really moved: heights changed.
    expect(
      newNodes.some((b, i) => Math.abs(b[3] - b[1] - (oldNodes[i]![3] - oldNodes[i]![1])) > 1),
    ).toBe(true);
    const nodes = byIndex(live(doc, "node"));
    expect(nodes.size).toBe(5);
    nodesOf(el).forEach((r, i) => {
      const a = nodes.get(+r.getAttribute("data-index")!)!;
      expect(a.target).toBe(r);
      startBox(a).forEach((v, j) => near(v, oldNodes[i]![j]!, 1e-6));
      expect(a.keyframes[1]!.transform).toBe("none");
      expect(a.options.delay).toBe(0);
    });
    const ribbons = byIndex(live(doc, "ribbon"));
    expect(ribbons.size).toBe(4);
    ribbonsOf(el).forEach((r, i) => {
      const a = ribbons.get(+r.getAttribute("data-index")!)!;
      expect(a.keyframes.length).toBe(2);
      expect(pathNums(a.keyframes[0]!)).toEqual(oldRibbons[i]);
      expect(pathNums(a.keyframes[1]!)).toEqual(newRibbons[i]);
      for (const k of a.keyframes) expect(k.transform).toBeUndefined();
    });
    chart.destroy();
  });

  it("an interrupted update continues from the geometry on screen", async () => {
    const { doc, el, chart } = await run(mountSankey);
    const n0 = nodesOf(el).map(boxOf);
    const r0 = ribbonsOf(el).map((r) => nums(r.getAttribute("d")!));
    (chart as Updatable).update(second);
    await settle();
    const n1 = nodesOf(el).map(boxOf);
    const r1 = ribbonsOf(el).map((r) => nums(r.getAttribute("d")!));
    const p = 0.4;
    for (const a of doc.animations) a.progress = p;
    (chart as Updatable).update(third);
    await settle();
    const nodes = byIndex(live(doc, "node"));
    nodesOf(el).forEach((r, i) => {
      const a = nodes.get(+r.getAttribute("data-index")!)!;
      startBox(a).forEach((v, j) => near(v, n0[i]![j]! + (n1[i]![j]! - n0[i]![j]!) * p, 1e-6));
    });
    const ribbons = byIndex(live(doc, "ribbon"));
    ribbonsOf(el).forEach((r, i) => {
      const a = ribbons.get(+r.getAttribute("data-index")!)!;
      pathNums(a.keyframes[0]!).forEach((v, j) =>
        near(v, r0[i]![j]! + (r1[i]![j]! - r0[i]![j]!) * p, 1e-6),
      );
      expect(pathNums(a.keyframes[1]!)).toEqual(nums(r.getAttribute("d")!));
    });
    chart.destroy();
  });

  it("a link that appears on update is uncovered left to right; others keep their identity", async () => {
    const { doc, el, chart } = await run(mountSankey);
    const before = new Map(
      ribbonsOf(el).map((r) => [
        r.getAttribute("data-source") + ">" + r.getAttribute("data-target"),
        nums(r.getAttribute("d")!),
      ]),
    );
    (chart as Updatable).update({
      ...first,
      links: [...first.links, { source: "B", target: "D", value: 1 }],
    });
    await settle();
    const fresh = live(doc, "ribbon").filter((a) => a.keyframes[0]!.clipPath !== undefined);
    expect(fresh.length).toBe(1);
    expect(fresh[0]!.keyframes).toEqual([
      { clipPath: "inset(0 100% 0 0)" },
      { clipPath: "inset(0 0% 0 0)" },
    ]);
    const morphs = live(doc, "ribbon").filter((a) => a.keyframes[0]!.d !== undefined);
    expect(morphs.length).toBe(4);
    for (const a of morphs) {
      const key = a.target.getAttribute("data-source") + ">" + a.target.getAttribute("data-target");
      expect(pathNums(a.keyframes[0]!)).toEqual(before.get(key));
    }
    chart.destroy();
  });
});

describe("sankey resize, reduced motion, destroy", () => {
  it("resize settles instantly and a later update starts from the resized geometry", async () => {
    const { doc, el, chart } = await run(mountSankey);
    doc.animations.length = 0;
    chart.resize(500, 260);
    await settle();
    expect(doc.animations.length).toBe(0);
    const nodes = nodesOf(el).map(boxOf);
    const ribbons = ribbonsOf(el).map((r) => nums(r.getAttribute("d")!));
    (chart as Updatable).update(second);
    await settle();
    const moved = byIndex(live(doc, "node"));
    nodesOf(el).forEach((r, i) =>
      startBox(moved.get(+r.getAttribute("data-index")!)!).forEach((v, j) =>
        near(v, nodes[i]![j]!, 1e-6),
      ),
    );
    const flows = byIndex(live(doc, "ribbon"));
    ribbonsOf(el).forEach((r, i) =>
      expect(pathNums(flows.get(+r.getAttribute("data-index")!)!.keyframes[0]!)).toEqual(
        ribbons[i],
      ),
    );
    chart.destroy();
  });
  it("reduced motion paints instantly, entrance and update", async () => {
    const { doc, chart } = await run(mountSankey, animate(), (d) =>
      d.media.add("(prefers-reduced-motion: reduce)"),
    );
    (chart as Updatable).update(second);
    await settle();
    expect(doc.animations.length).toBe(0);
    chart.destroy();
  });
  it("without WAAPI it paints the final layout and never throws", async () => {
    const { doc, el, chart } = await run(mountSankey, animate(), (d) => (d.waapi = false));
    (chart as Updatable).update(second);
    await settle();
    expect(doc.animations.length).toBe(0);
    expect(nodesOf(el).length).toBe(5);
    chart.destroy();
  });
  it("destroy cancels every running motion, entrance and update", async () => {
    const { doc, chart } = await run(mountSankey);
    (chart as Updatable).update(second);
    await settle();
    expect(doc.animations.length).toBeGreaterThan(9);
    chart.destroy();
    expect(doc.animations.every((a) => a.cancelled)).toBe(true);
  });
});

describe("pay only for what you use", () => {
  it("charts/sankey never references animate and a bare import is 0 B", async () => {
    const url = new URL("../src/charts/sankey.ts", import.meta.url);
    expect(readFileSync(url, "utf8")).not.toMatch(/features\/animate/);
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
  });
});
