import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { candlestickDriver } from "../src/charts/candlestick";
import { DARK, LIGHT } from "../src/theme/palette";
import type { RenderEnv } from "../src/shell/contracts";

// Hollow rising candles: direction must not depend on hue alone (WCAG 1.4.1 Use of Color).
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

// Spec-derived fixture: rows 0 and 2 rise (close >= open), row 1 falls; prices span 8..14.
const ohlc = {
  x: Float64Array.of(0, 1, 2),
  open: Float64Array.of(10, 12, 11),
  high: Float64Array.of(13, 14, 12),
  low: Float64Array.of(9, 11, 8),
  close: Float64Array.of(12, 11, 11.5),
};

const near = (a: number, b: number) => Math.abs(a - b) <= 0.02;
const rimmed = (inner: Box, outer: Box) =>
  near(inner.x, outer.x + 1) &&
  near(inner.y, outer.y + 1) &&
  near(inner.w, outer.w - 2) &&
  near(inner.h, outer.h - 2);

describe("C31 hollow rising candles", () => {
  it("the default up and down inks cannot be told apart by lightness alone", () => {
    // WCAG 2.x relative luminance; below 1.5:1 the pair reads as one grey in print and to dichromats.
    const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    const lum = (hex: string) => {
      const n = parseInt(hex.slice(1), 16);
      return (
        0.2126 * lin((n >> 16) / 255) +
        0.7152 * lin(((n >> 8) & 255) / 255) +
        0.0722 * lin((n & 255) / 255)
      );
    };
    const [a, b] = [lum("#2a9d58"), lum("#d1495b")];
    expect((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)).toBeLessThan(1.5);
    // Both inks stay readable marks on either scheme, so the cue is added, not substituted.
    for (const bg of [LIGHT.background, DARK.background])
      for (const ink of ["#2a9d58", "#d1495b"]) {
        const [x, y] = [lum(ink), lum(bg)];
        expect((Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)).toBeGreaterThanOrEqual(3);
      }
  });

  it("insets every wide rising body with a 1px rim and leaves falling bodies solid", () => {
    const svg = render(ohlc);
    const up = boxes(svg, "axylo-candle-up");
    const down = boxes(svg, "axylo-candle-down");
    const hollow = boxes(svg, "axylo-candle-hollow");
    expect(up).toHaveLength(2);
    expect(down).toHaveLength(1);
    expect(hollow).toHaveLength(2);
    hollow.forEach((h, i) => expect(rimmed(h, up[i]!)).toBe(true));
    // No hollow reaches into a falling body.
    for (const h of hollow)
      for (const d of down) expect(h.x + h.w <= d.x || h.x >= d.x + d.w).toBe(true);
    const [path] = byClass(svg, "axylo-candle-hollow");
    // The surface token, so the hollow is the page in dark mode and Canvas in forced colours.
    expect(path!.getAttribute("fill")).toMatch(/^var\(--axylo-background,/);
    expect(path!.getAttribute("stroke")).toBeNull();
    // Painted after the wick and bodies, so the wick does not cross the hollow.
    const order = svg.children.flatMap((g) => g.children).map((n) => n.getAttribute("class"));
    expect(order.indexOf("axylo-candle-hollow")).toBeGreaterThan(order.indexOf("axylo-wick"));
    expect(order.indexOf("axylo-candle-hollow")).toBeGreaterThan(order.indexOf("axylo-candle-up"));
    // Before the falling bodies, so a vanished falling body is trimmed, not recycled as a hollow.
    expect(order.indexOf("axylo-candle-hollow")).toBeLessThan(order.indexOf("axylo-candle-down"));
  });

  it("the hollow covers the wick inside the body", () => {
    const svg = render(ohlc);
    const wick = byClass(svg, "axylo-wick")[0]!.getAttribute("d")!;
    const xs = [...wick.matchAll(/M([-\d.e]+),/g)].map((m) => +m[1]!);
    const up = boxes(svg, "axylo-candle-up");
    const hollow = boxes(svg, "axylo-candle-hollow");
    // Rows 0 and 2 rise; their wicks run through their body centres.
    for (const [k, row] of [0, 2].entries()) {
      const h = hollow[k]!;
      expect(xs[row]!).toBeGreaterThan(h.x);
      expect(xs[row]!).toBeLessThan(h.x + h.w);
      expect(near(h.x + h.w / 2, up[k]!.x + up[k]!.w / 2)).toBe(true);
    }
  });

  it("keeps one-pixel dense columns solid", () => {
    const n = 4000;
    const x = new Float64Array(n),
      open = new Float64Array(n),
      close = new Float64Array(n),
      high = new Float64Array(n),
      low = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      x[i] = i;
      open[i] = 10 + (i % 7);
      close[i] = 10 + ((i * 3) % 11);
      high[i] = 30;
      low[i] = 0;
    }
    const svg = render({ x, open, close, high, low });
    expect(boxes(svg, "axylo-candle-up").length).toBeGreaterThan(0);
    expect(byClass(svg, "axylo-candle-hollow")).toHaveLength(0);
  });

  it("for any candles, each hollow sits 1px inside a distinct rising body of at least 4 x 3 px", () => {
    const row = fc
      .record({
        o: fc.integer({ min: 0, max: 100 }),
        c: fc.integer({ min: 0, max: 100 }),
        up: fc.integer({ min: 0, max: 20 }),
        dn: fc.integer({ min: 0, max: 20 }),
      })
      .map(({ o, c, up, dn }) => ({ o, c, h: Math.max(o, c) + up, l: Math.min(o, c) - dn }));
    fc.assert(
      fc.property(
        fc.array(row, { minLength: 1, maxLength: 60 }),
        fc.integer({ min: 120, max: 900 }),
        (rows, width) => {
          const svg = render(
            {
              x: Float64Array.from(rows, (_, i) => i),
              open: Float64Array.from(rows, (r) => r.o),
              close: Float64Array.from(rows, (r) => r.c),
              high: Float64Array.from(rows, (r) => r.h),
              low: Float64Array.from(rows, (r) => r.l),
            },
            width,
          );
          const up = boxes(svg, "axylo-candle-up");
          const hollow = boxes(svg, "axylo-candle-hollow");
          const wide = up.filter((b) => b.w >= 3.99 && b.h >= 2.99);
          // Rounding to hundredths can move a body across the 4 x 3 threshold by at most 0.01.
          expect(hollow.length).toBeGreaterThanOrEqual(
            up.filter((b) => b.w >= 4.01 && b.h >= 3.01).length,
          );
          expect(hollow.length).toBeLessThanOrEqual(wide.length);
          for (const h of hollow) {
            expect(h.w).toBeGreaterThan(0);
            expect(h.h).toBeGreaterThanOrEqual(0);
            expect(up.some((b) => rimmed(h, b))).toBe(true);
          }
        },
      ),
      { numRuns: 120 },
    );
  });
});
