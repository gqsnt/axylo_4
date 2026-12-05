import { describe, expect, it } from "vitest";
import { candlestickDriver } from "../src/charts/candlestick";
import type { RenderEnv } from "../src/shell/contracts";

// Zooming (xDomain) into a long series must widen the candles: body width and the dense
// one-pixel-column mode follow the candles in view, not the length of the data.
const env: RenderEnv = {
  width: 400,
  height: 300,
  locale: "en-US",
  theme: { values: {}, forcedColors: false },
};

class Node {
  children: Node[] = [];
  parentNode: Node | null = null;
  attrs = new Map<string, string>();
  textContent: string | null = "";
  style = { willChange: "" };
  constructor(
    readonly tagName: string,
    readonly ownerDocument: Doc,
  ) {}
  get localName(): string {
    return this.tagName;
  }
  get lastElementChild(): Node | null {
    return this.children.at(-1) ?? null;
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
  append(...nodes: Node[]): void {
    for (const n of nodes) {
      n.remove();
      n.parentNode = this;
      this.children.push(n);
    }
  }
  appendChild(n: Node): Node {
    this.append(n);
    return n;
  }
  insertBefore(n: Node, ref: Node | null): Node {
    n.remove();
    n.parentNode = this;
    const at = ref ? this.children.indexOf(ref) : -1;
    if (at < 0) this.children.push(n);
    else this.children.splice(at, 0, n);
    return n;
  }
  replaceChildren(...nodes: Node[]): void {
    for (const c of this.children) c.parentNode = null;
    this.children = [];
    this.append(...nodes);
  }
  remove(): void {
    if (this.parentNode)
      this.parentNode.children = this.parentNode.children.filter((c) => c !== this);
    this.parentNode = null;
  }
}
class Doc {
  createElementNS(_ns: string, tag: string): Node {
    return new Node(tag, this);
  }
  createElement(tag: string): Node {
    return new Node(tag, this);
  }
}

const all = (n: Node): Node[] => [n, ...n.children.flatMap(all)];
const byClass = (root: Node, name: string) =>
  all(root).filter((n) => n.getAttribute("class")?.split(" ").includes(name));

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
const boxes = (root: Node, name: string): Box[] =>
  byClass(root, name).flatMap((p) =>
    [
      ...(p.getAttribute("d") ?? "").matchAll(
        /M([-\d.e]+),([-\d.e]+)h([-\d.e]+)v([-\d.e]+)h[-\d.e]+Z/g,
      ),
    ].map((m) => ({ x: +m[1]!, y: +m[2]!, w: +m[3]!, h: +m[4]! })),
  );

function render(options: Parameters<typeof candlestickDriver.prepare>[0], width = 400) {
  const result = candlestickDriver.prepare(options, { report() {} });
  if (!result.ok) throw new Error("rejected fixture");
  const svg = new Doc().createElementNS("", "svg");
  candlestickDriver.measureAndRender(
    result.state,
    { ...env, width },
    svg as unknown as SVGSVGElement,
    1,
  );
  return svg;
}
const series = (n: number) => {
  const x = new Float64Array(n),
    open = new Float64Array(n),
    close = new Float64Array(n),
    high = new Float64Array(n),
    low = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    x[i] = i;
    open[i] = 10 + (i % 7);
    close[i] = 10 + ((i * 3) % 7);
    high[i] = 18;
    low[i] = 9;
  }
  return { x, open, close, high, low };
};
describe("C44 candle width follows the visible span", () => {
  it("a zoomed window of 1000 daily candles draws real bodies, not one-pixel columns", () => {
    // 50 of 1000 candles in view: far fewer than plot pixels at every width, so each body is
    // 0.7 of the pitch between centres and wide rising bodies get their hollow.
    for (const width of [400, 800, 1400]) {
      const svg = render({ ...series(1000), xDomain: [100, 149] }, width);
      const bodies = [...boxes(svg, "axylo-candle-up"), ...boxes(svg, "axylo-candle-down")];
      const centres = bodies.map((b) => b.x + b.w / 2).sort((a, b) => a - b);
      const pitch = (centres.at(-1)! - centres[0]!) / (centres.length - 1);
      expect(bodies.length).toBeGreaterThanOrEqual(50);
      expect(bodies.length).toBeLessThanOrEqual(52);
      for (const b of bodies) expect(b.w).toBeGreaterThanOrEqual(0.6 * pitch);
      // Neighbours never touch: the gap is the remaining 0.3 of the pitch.
      const sorted = bodies.sort((a, b) => a.x - b.x);
      for (let i = 1; i < sorted.length; i++)
        expect(sorted[i]!.x).toBeGreaterThan(sorted[i - 1]!.x + sorted[i - 1]!.w);
      expect(boxes(svg, "axylo-candle-hollow").length).toBeGreaterThan(0);
    }
  });
});
