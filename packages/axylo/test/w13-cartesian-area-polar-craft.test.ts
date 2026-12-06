// W13: dual-axis right ticks and legend isolation on polarBar and cartesian.
// Expected values come from the geometry rules (7px a character) and the fixture data,
// not from running the implementation.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { cartesian, cartesianDriver, type CartesianOptions } from "../src/charts/cartesian";
import { polarBar, polarBarDriver } from "../src/charts/polar-bar";
import { legend } from "../src/features/chrome";
import type { RenderEnv } from "../src/shell/contracts";
import { FakeDocument, fakeTarget, type FakeElement } from "./hierarchy/fake-dom";

const envOf = (width: number, height: number): RenderEnv => ({
  width,
  height,
  locale: "en-US",
  theme: { values: {}, forcedColors: false },
});
const cls = (el: FakeElement, name: string): FakeElement[] =>
  el.all((e) => e.getAttribute("class")?.split(" ").includes(name) ?? false);

function drawCartesian(options: CartesianOptions, width: number, height: number) {
  const result = cartesianDriver.prepare(options, { report() {} });
  if (!result.ok) throw new Error("fixture rejected");
  const svg = new FakeDocument().createElementNS("http://www.w3.org/2000/svg", "svg");
  cartesianDriver.measureAndRender(
    result.state,
    envOf(width, height),
    svg as unknown as SVGSVGElement,
    31,
  );
  return svg;
}

const dual = (right: readonly number[]): CartesianOptions => ({
  xDomain: [0, 3],
  layers: [
    { kind: "line", name: "Revenue", x: [0, 1, 2, 3], y: [1, 4, 2, 5] },
    { kind: "line", name: "Margin", x: [0, 1, 2, 3], y: right, yAxis: "right" },
  ],
  yRightAxis: { label: "Operating Margin" },
});

describe("dual-axis right ticks", () => {
  for (const [width, height] of [
    [320, 240],
    [640, 360],
  ] as const) {
    it(`keeps every right tick between the plot edge and the rotated title at ${width}×${height}`, () => {
      const svg = drawCartesian(dual([0, 1_000_000, 2_500_000, 4_000_000]), width, height);
      const group = cls(svg, "axylo-y-right")[0]!;
      const texts = group.all((e) => e.tagName === "text");
      const title = texts.find((t) => t.getAttribute("class") === "axylo-axis-title")!;
      expect(title.textContent).toBe("Operating Margin");
      // The rotated title is centred at w - 12 and is about 14px thick, so it starts at w - 19.
      const titleLeft = width - 19;
      const ticks = texts.filter((t) => t !== title);
      expect(ticks.length).toBeGreaterThan(1);
      for (const t of ticks) {
        const x0 = Number(t.getAttribute("x"));
        const x1 = x0 + t.textContent.length * 7;
        expect(x1).toBeLessThanOrEqual(titleLeft + 1);
        expect(x1).toBeLessThanOrEqual(width);
      }
    });
  }

  it("leaves a short right axis at its default margin", () => {
    const svg = drawCartesian(dual([0, 1, 2, 3]), 640, 360);
    const ticks = cls(svg, "axylo-y-right")[0]!
      .all((e) => e.tagName === "text")
      .filter((t) => t.getAttribute("class") !== "axylo-axis-title");
    // A labelled axis reserves 82px; the plot's right edge (tick x - 6) stays at 640 - 82.
    expect(Number(ticks[0]!.getAttribute("x")) - 6).toBe(640 - 82);
  });

  it("property: any right magnitude keeps ticks clear of the title and the edge", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 320, max: 900 }),
        fc.double({ min: 1, max: 1e12, noNaN: true }),
        (width, top) => {
          const svg = drawCartesian(dual([0, top / 3, top / 2, top]), width, 300);
          const texts = cls(svg, "axylo-y-right")[0]!.all((e) => e.tagName === "text");
          for (const t of texts) {
            if (t.getAttribute("class") === "axylo-axis-title") continue;
            const x1 = Number(t.getAttribute("x")) + t.textContent.length * 7;
            if (x1 > width - 19 + 1) return false;
          }
          return true;
        },
      ),
      { numRuns: 60 },
    );
  });
});

type Focus = { index: number } | null;
// The host paints on a later task; give it a few turns before reading the DOM.
const paint = () => new Promise<void>((resolve) => setTimeout(resolve, 40));

describe("legend isolation", () => {
  it("polarBar tags each slice with its series and maps every index to one", () => {
    const result = polarBarDriver.prepare(
      { categories: ["A", "B", "C"], series: [{ values: [1, 2, 3] }, { values: [3, 2, 1] }] },
      { report() {} },
    );
    if (!result.ok) throw new Error("fixture rejected");
    for (let i = 0; i < 6; i++) expect(polarBarDriver.seriesIndex!(result.state, i)).toBe(i % 2);
    const svg = new FakeDocument().createElementNS("http://www.w3.org/2000/svg", "svg");
    polarBarDriver.measureAndRender(
      result.state,
      envOf(400, 400),
      svg as unknown as SVGSVGElement,
      31,
    );
    const slices = cls(svg, "axylo-slice");
    expect(slices.length).toBe(6);
    for (const s of slices)
      expect(s.getAttribute("data-series")).toBe(String(Number(s.getAttribute("data-index")) % 2));
  });

  it("polarBar legend.setVisible(0, false) hides series 0 and focus skips it", async () => {
    const { target, host: root } = fakeTarget();
    const chart = polarBar(
      target,
      {
        categories: ["A", "B", "C"],
        series: [
          { name: "One", values: [1, 2, 3] },
          { name: "Two", values: [3, 2, 1] },
        ],
      },
      { features: [legend()] },
    );
    try {
      chart.resize(400, 300);
      await chart.ready;
      const seen: Focus[] = [];
      chart.on("focus", (d) => {
        seen.push(d as Focus);
      });
      chart.legend.setVisible(0, false);
      await paint();
      const slices = root.all(
        (e) => e.getAttribute("data-series") !== null && e.tagName === "path",
      );
      const hidden = slices.filter((s) => s.getAttribute("data-series") === "0");
      expect(hidden.length).toBe(3);
      for (const s of hidden)
        expect(s.getAttribute("display") ?? s.style.getPropertyValue?.("display")).toBe("none");
      chart.focus(0);
      await Promise.resolve();
      const last = seen.filter(Boolean).at(-1);
      expect(last).toBeDefined();
      expect(last!.index % 2).toBe(1);
    } finally {
      chart.destroy();
    }
  });

  it("cartesian maps indices to layers and focus skips a hidden layer", async () => {
    const options: CartesianOptions = {
      xDomain: [0, 2],
      layers: [
        { kind: "line", name: "A", x: [0, 1, 2], y: [1, 2, 3] },
        { kind: "line", name: "B", x: [0, 1, 2], y: [3, 2, 1] },
      ],
    };
    const prepared = cartesianDriver.prepare(options, { report() {} });
    if (!prepared.ok) throw new Error("fixture rejected");
    expect([0, 1, 2, 3, 4, 5].map((i) => cartesianDriver.seriesIndex!(prepared.state, i))).toEqual([
      0, 0, 0, 1, 1, 1,
    ]);
    expect(cartesianDriver.seriesIndex!(prepared.state, -1)).toBe(-1);
    const { target } = fakeTarget();
    const chart = cartesian(target, options, { features: [legend()] });
    try {
      chart.resize(400, 300);
      await chart.ready;
      const seen: Focus[] = [];
      chart.on("focus", (d) => {
        seen.push(d as Focus);
      });
      chart.legend.setVisible(0, false);
      await Promise.resolve();
      chart.focus(0);
      await Promise.resolve();
      const last = seen.filter(Boolean).at(-1);
      expect(last).toBeDefined();
      expect(last!.index).toBeGreaterThanOrEqual(3);
    } finally {
      chart.destroy();
    }
  });
});
