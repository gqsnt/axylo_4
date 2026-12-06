import { expect, it } from "vitest";
import { bubbleDriver, type BubbleOptions, type BubbleSeries } from "../src/charts/bubble";
import type { RenderEnv } from "../src/shell/contracts";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom";

const svgNS = "http://www.w3.org/2000/svg";
const env: RenderEnv = {
  width: 400,
  height: 300,
  locale: "en-US",
  theme: { values: {}, forcedColors: false },
};

class ChartElement extends FakeElement {
  get localName(): string {
    return this.tagName;
  }
  get lastElementChild(): FakeElement | null {
    return this.children.at(-1) ?? null;
  }
}
class ChartDocument extends FakeDocument {
  constructor(vars: Record<string, string> | null = null) {
    super();
    if (vars)
      Object.defineProperty(this, "defaultView", {
        value: {
          getComputedStyle: () => ({ getPropertyValue: (name: string) => vars[name] ?? "" }),
        },
      });
  }
  override createElementNS(ns: string, tag: string): ChartElement {
    return new ChartElement(this, tag, ns);
  }
}

function paths(
  series: BubbleSeries[],
  vars: Record<string, string> | null = null,
  extra: Partial<BubbleOptions> = {},
) {
  const svg = new ChartDocument(vars).createElementNS(svgNS, "svg");
  const result = bubbleDriver.prepare(
    { series, xDomain: [-10, 10], yDomain: [-10, 10], ...extra },
    { report() {} },
  );
  if (!result.ok) throw new Error("Fixture was rejected");
  bubbleDriver.measureAndRender(result.state, env, svg as unknown as SVGSVGElement, 31);
  return svg.all((e) => e.tagName === "path" && e.getAttribute("class") === "axylo-point");
}
// Every subpath is `M{left},{y}a{r},...`, so one `M` per disk.
const diskCount = (d: string | null) => (d ?? "").split("M").length - 1;

function coincident(count: number, extra: Partial<BubbleSeries> = {}): BubbleSeries {
  return {
    x: new Float64Array(count),
    y: new Float64Array(count),
    size: new Float64Array(count).fill(1),
    ...extra,
  };
}

// The stock sheet sets each default slot to a light/dark pair of opaque hexes.
const stock = { "--axylo-default-series-1": "light-dark(#2b97ee,#5d9afd)" };

it("draws coincident default-palette bubbles as one opaque path once the stock sheet is read", () => {
  const marks = paths([coincident(5_000)], stock);
  expect(marks).toHaveLength(1);
  expect(diskCount(marks[0]!.getAttribute("d"))).toBe(1);
  expect(marks[0]!.getAttribute("fill")).toContain("var(--axylo-series-1");
});

it("keeps an unread palette unknown and bounds its coincident layers at 8-bit depth", () => {
  for (const vars of [null, {}]) {
    const marks = paths([coincident(5_000)], vars);
    expect(marks.length).toBe(1_589);
  }
});

it("keeps source-over layers when the stock variable is translucent or not a hex", () => {
  for (const value of ["#1f77b480", "rgb(1, 2, 3)", "light-dark(#000, #fff8)"]) {
    const marks = paths([coincident(300)], { "--axylo-series-1": value });
    expect(marks.length).toBeGreaterThan(1);
  }
  // An opaque hex override or light-dark() hex pair takes the fast path; rgb() stays unknown.
  for (const value of ["#123456", "light-dark(#000, #fff)"])
    expect(paths([coincident(300)], { "--axylo-series-1": value })).toHaveLength(1);
});

it("keeps translucent default bubbles stacked: two coincident copies paint two layers", () => {
  const x = Float64Array.from({ length: 300 }, (_, i) => (i % 150) / 20 - 4);
  const marks = paths([{ x, y: x, size: new Float64Array(300).fill(1), opacity: 0.5 }]);
  expect(marks).toHaveLength(2);
  expect(marks.every((m) => m.getAttribute("fill-opacity") === "0.5")).toBe(true);
});

it("keeps custom live paint stacked for two copies and bounds the layers for thousands", () => {
  const two = coincident(2, { color: "var(--paint)", opacity: 0.4 });
  const spread = Float64Array.from({ length: 300 }, (_, i) => i / 40 - 4);
  const others = {
    x: spread,
    y: spread,
    size: new Float64Array(300).fill(1),
    color: "var(--paint)",
    opacity: 0.4,
  };
  expect(paths([two, others]).filter((m) => m.getAttribute("data-series") === "0")).toHaveLength(2);
  for (const opacity of [1, 0.4]) {
    const marks = paths([coincident(5_000, { color: "var(--paint)", opacity })]);
    expect(marks.length).toBeGreaterThan(1);
    // Copies stay layered up to the depth where even a 1/255 paint alpha is within half a step.
    expect(marks.length).toBeGreaterThan(1_001);
    expect(marks.length).toBeLessThan(5_000);
  }
});

it.each([
  [[1, 1.25, 1.5625, 1.953125, 2.44140625, 3.0517578125, 3.814697265625, 4.76837158203125]],
  [[1, 1.25, 2, 3, 5, 8, 13, 1e100]],
])(
  "dedups opaque bubbles with more distinct radii than pixel planes, keeping every radius (%#)",
  (sizes) => {
    const count = 20_000;
    const x = new Float64Array(count),
      y = new Float64Array(count),
      size = Float64Array.from({ length: count }, (_, i) => sizes[i % sizes.length]!);
    for (let i = 0; i < count; i++) x[i] = y[i] = (Math.floor(i / sizes.length) % 40) / 4 - 5;
    const marks = paths([{ x, y, size, color: "#336699" }]);
    expect(marks).toHaveLength(1);
    const d = marks[0]!.getAttribute("d")!;
    const unique = new Set(d.split("M").slice(1));
    expect(unique.size).toBe(diskCount(d));
    // 40 centres, each keeping one disk per distinct drawn radius.
    const radii = new Set(Array.from(d.matchAll(/a([\d.]+),/g), (m) => m[1]));
    expect(diskCount(d)).toBe(40 * radii.size);
    expect(radii.size).toBe(sizes[7]! > 1e10 ? 2 : 8);
  },
);
