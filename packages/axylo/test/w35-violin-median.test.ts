import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { SERIES_PAINT } from "../src/charts/basic-core.js";
import { BG_INK } from "../src/charts/polar-core.js";
import { violin, type ViolinOptions } from "../src/charts/violin.js";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom.js";

const size = { width: 640, height: 320 };

class ChartElement extends FakeElement {
  override get id() {
    return super.id;
  }
  override set id(value: string) {
    this.setAttribute("id", value);
  }
  get localName() {
    return this.namespaceURI ? this.tagName : this.tagName.toLowerCase();
  }
  get className() {
    return this.getAttribute("class") ?? "";
  }
  set className(value: string) {
    this.setAttribute("class", value);
  }
  get parentElement() {
    return this.parentNode;
  }
  get lastElementChild() {
    return this.children.at(-1) ?? null;
  }
  override getBoundingClientRect() {
    const [, , width = 0, height = 0] = this.getAttribute("viewBox")?.split(" ").map(Number) ?? [];
    return { left: 0, top: 0, width, height };
  }
}

class ChartDocument extends FakeDocument {
  private readonly callbacks: FrameRequestCallback[] = [];
  constructor() {
    super();
    Object.defineProperty(this, "defaultView", {
      value: {
        getComputedStyle: () => ({ getPropertyValue: () => "2" }),
        requestAnimationFrame: (cb: FrameRequestCallback) => this.callbacks.push(cb),
        cancelAnimationFrame() {},
      },
    });
  }
  override createElement(name: string) {
    return new ChartElement(this, name);
  }
  override createElementNS(ns: string, name: string) {
    return new ChartElement(this, name, ns);
  }
  frame() {
    for (const cb of this.callbacks.splice(0)) cb(0);
  }
}

const marks = (node: FakeElement, cls: string) =>
  node.all((child) => child.getAttribute("class")?.split(" ").includes(cls) ?? false);

async function render(options: ViolinOptions) {
  const doc = new ChartDocument(),
    host = doc.createElement("div");
  doc.body.append(host);
  const chart = violin(host as unknown as HTMLElement, options, { size });
  doc.frame();
  await chart.ready;
  const medians = marks(host, "axylo-violin-median"),
    bars = marks(host, "axylo-violin-iqr");
  chart.destroy();
  return { medians, bars };
}

// WCAG 2.x relative luminance and contrast ratio, written from the definition.
const lum = (hex: string) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const l = c.map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * l[0]! + 0.7152 * l[1]! + 0.0722 * l[2]!;
};
const contrast = (a: string, b: string) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x! + 0.05) / (y! + 0.05);
};
const fallbackHex = (paint: string) => paint.match(/#[0-9a-f]{6}/i)?.[0] ?? paint;

describe("violin median against its IQR bar", () => {
  it("knocks the median out of the bar in surface ink for every default series paint", async () => {
    const series = SERIES_PAINT.map((_, i) => ({ name: `S${i}`, values: [0, 1, 2, 3, 4, 5 + i] }));
    const { medians, bars } = await render({ series });
    expect(medians).toHaveLength(SERIES_PAINT.length);
    for (const [i, median] of medians.entries()) {
      const bar = bars[i]!.getAttribute("stroke")!;
      expect(bar).toBe(SERIES_PAINT[i]);
      // Same paint on the same paint is 1:1: the median was not readable at all.
      expect(median.getAttribute("stroke")).not.toBe(bar);
      expect(median.getAttribute("stroke")).toBe(BG_INK);
      // The literal fallbacks (#fff surface vs. series hex) must clear WCAG 1.4.11's 3:1 for graphics.
      expect(contrast("#ffffff", fallbackHex(bar))).toBeGreaterThanOrEqual(3);
    }
  });

  it("for any custom series colour, the median never shares its bar's paint", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(
          fc
            .tuple(
              fc.integer({ min: 0, max: 0xffffff }),
              fc.array(fc.double({ min: -1e3, max: 1e3, noNaN: true }), {
                minLength: 1,
                maxLength: 12,
              }),
            )
            .map(([rgb, values]) => ({ color: `#${rgb.toString(16).padStart(6, "0")}`, values })),
          { minLength: 1, maxLength: 4 },
        ),
        async (series) => {
          const { medians, bars } = await render({ series });
          expect(medians).toHaveLength(series.length);
          for (const [i, median] of medians.entries()) {
            expect(bars[i]!.getAttribute("stroke")).toBe(series[i]!.color);
            expect(median.getAttribute("stroke")).not.toBe(series[i]!.color);
          }
        },
      ),
      { numRuns: 40 },
    );
  });
});
