// animate(): the cartesian composite paints no `.axylo-zero` rule, yet its bar layers must still grow out of the
// zero baseline (Motion Policy v0, as bar() does). With mixed signs the bbox bottom is the most negative bar's end,
// so growing from "center bottom" makes positive bars rise from below zero. Expected pixels come from the painted
// boxes: the baseline is the edge that every bar shares.
import { describe, expect, it } from "vitest";
import { animate } from "../src/features/animate";
import { cartesian } from "../src/charts/cartesian";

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

async function run(mount: Mount) {
  const doc = new FakeDoc();
  const el = doc.createElement("div");
  const chart = mount(el as unknown as HTMLElement, animate());
  await chart.ready;
  return { doc, chart };
}

const barGrowth = async (y: number[]) => {
  const { doc, chart } = await run(
    (el, f) =>
      cartesian(
        el,
        { layers: [{ kind: "bar", x: [1, 2, 3, 4], y }] },
        { size: { width: 480, height: 280 }, features: [f] },
      ) as unknown as Mounted,
  );
  const grown = doc.animations.filter((a) =>
    (a.target.getAttribute("class") ?? "").split(" ").includes("axylo-bar"),
  );
  expect(grown.length).toBe(1);
  const d = grown[0]!.target.getAttribute("d")!;
  // [top, bottom] of every painted box ("M x,y h w v h h -w Z").
  const spans = d
    .split(/(?=M)/)
    .map((part) => part.match(/-?[\d.]+/g)!.map(Number))
    .map(([, top, , h]) => [top!, top! + h!]);
  chart.destroy();
  return { frame: grown[0]!.keyframes[0]!, spans };
};

describe("animate() cartesian bar layer entrance", () => {
  it("mixed-sign bars grow from the shared zero edge, not the bbox bottom", async () => {
    const { frame, spans } = await barGrowth([3, -2, 4, -1]);
    // Positive bars end on zero at the bottom, negative ones start on it at the top: one shared pixel row.
    const zero = spans[0]![1]!;
    expect(spans[1]![0]).toBeCloseTo(zero, 0);
    expect(spans[2]![1]).toBeCloseTo(zero, 0);
    expect(spans[3]![0]).toBeCloseTo(zero, 0);
    expect(frame).toMatchObject({
      transform: "scaleY(0)",
      transformBox: "view-box",
      transformOrigin: `0px ${zero}px`,
    });
  });

  it("all-negative bars hang from zero at their top edge", async () => {
    const { frame, spans } = await barGrowth([-3, -2, -4, -1]);
    const zero = spans[0]![0]!;
    for (const [top] of spans) expect(top).toBeCloseTo(zero, 0);
    expect(frame).toMatchObject({ transformOrigin: `0px ${zero}px` });
  });

  it("all-positive bars keep growing from the bottom edge", async () => {
    const { frame, spans } = await barGrowth([3, 2, 4, 1]);
    const zero = spans[0]![1]!;
    expect(frame).toMatchObject({ transformOrigin: `0px ${zero}px` });
  });
});
