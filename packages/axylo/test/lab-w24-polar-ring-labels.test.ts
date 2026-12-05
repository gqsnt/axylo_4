import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { RenderEnv } from "../src/shell/contracts";
import { polarBarDriver, type PolarBarOptions, type PolarBarState } from "../src/charts/polar-bar";
import { FakeDocument, type FakeElement } from "./hierarchy/fake-dom";

// Label boxes are priced the way fitTick prices them: 7px a character, 14px tall (dominant-baseline middle).
function draw(options: PolarBarOptions, width: number, height: number) {
  const result = polarBarDriver.prepare(options, { report() {} });
  if (!result.ok) throw new Error("fixture rejected");
  const svg = new FakeDocument().createElementNS(
    "http://www.w3.org/2000/svg",
    "svg",
  ) as unknown as FakeElement;
  const env: RenderEnv = {
    width,
    height,
    locale: "en-US",
    theme: { values: {}, forcedColors: false },
  };
  polarBarDriver.measureAndRender(result.state, env, svg as unknown as SVGSVGElement, 31);
  const geometry = (result.state as PolarBarState).geometry!;
  const labels = svg
    .all((e) => e.tagName === "text")
    .map((t) => {
      const text = t.textContent,
        w = text.length * 7,
        x = Number(t.getAttribute("x")),
        y = Number(t.getAttribute("y"));
      const anchor = t.getAttribute("text-anchor");
      const x0 = anchor === "start" ? x : anchor === "end" ? x - w : x - w / 2;
      return { text, anchor, x0, x1: x0 + w, y0: y - 7, y1: y + 7 };
    });
  return { geometry, labels };
}
// Distance from the dial centre to the nearest point of a label box.
const gap = (g: { x: number; y: number }, b: { x0: number; x1: number; y0: number; y1: number }) =>
  Math.hypot(Math.max(b.x0, Math.min(g.x, b.x1)) - g.x, Math.max(b.y0, Math.min(g.y, b.y1)) - g.y);

const compass = [
  "North",
  "Northeast",
  "East",
  "Southeast",
  "South",
  "Southwest",
  "West",
  "Northwest",
];

describe("polar bar ring labels", () => {
  it("prints every compass label in full on a square rose, growing away from the dial", () => {
    const { geometry, labels } = draw(
      { categories: compass, values: compass.map((_, i) => i + 1), mode: "rose" },
      400,
      400,
    );
    expect(labels.map((l) => l.text)).toEqual(compass);
    // Slots are centred at 22.5° + k·45° clockwise from 12 o'clock: four on the right, four on the left.
    expect(labels.map((l) => l.anchor)).toEqual([
      "start",
      "start",
      "start",
      "start",
      "end",
      "end",
      "end",
      "end",
    ]);
    for (const l of labels) {
      expect(gap(geometry, l)).toBeGreaterThanOrEqual(geometry.radius);
      expect(l.x0).toBeGreaterThanOrEqual(0);
      expect(l.x1).toBeLessThanOrEqual(400);
    }
  });

  it("keeps the dial size on a wide chart whose labels already fit", () => {
    // R = min(150 − 24, 320 − max(24, 5·7 + 12 + 5)) = min(126, 268) = 126.
    const { geometry } = draw(
      { categories: ["North", "East", "South", "West"], values: [4, 3, 2, 1], mode: "rose" },
      640,
      300,
    );
    expect(geometry.radius).toBe(126);
  });

  it("centres a label only on the vertical axis, R + 12 from the centre", () => {
    const { geometry, labels } = draw(
      { categories: ["Alpha", "Beta"], values: [1, 2], mode: "rose", startAngle: -Math.PI / 2 },
      400,
      400,
    );
    // Slots centre at 0 and π: straight up and straight down.
    expect(labels.map((l) => l.anchor)).toEqual(["middle", "middle"]);
    expect(labels[0]!.y1).toBeCloseTo(geometry.y - geometry.radius - 5, 9);
    expect(labels[1]!.y0).toBeCloseTo(geometry.y + geometry.radius + 5, 9);
  });

  it("for any names, sizes and start angle: no ring label overlaps the dial or leaves the canvas; names within the reserve print in full", () => {
    const name = fc.stringMatching(/^[A-Za-z][A-Za-z ]{0,13}$/);
    fc.assert(
      fc.property(
        fc.array(name, { minLength: 1, maxLength: 16 }),
        fc.integer({ min: 200, max: 1000 }),
        fc.integer({ min: 200, max: 1000 }),
        fc.double({ min: -7, max: 7, noNaN: true }),
        fc.constantFrom<"rose" | "stacked">("rose", "stacked"),
        (categories, width, height, startAngle, mode) => {
          const { geometry, labels } = draw(
            { categories, values: categories.map((_, i) => i + 1), mode, startAngle },
            width,
            height,
          );
          labels.forEach((l, i) => {
            expect(gap(geometry, l)).toBeGreaterThanOrEqual(geometry.radius - 1e-9);
            expect(l.x0).toBeGreaterThanOrEqual(0);
            expect(l.x1).toBeLessThanOrEqual(width);
            expect(l.y0).toBeGreaterThanOrEqual(0);
            expect(l.y1).toBeLessThanOrEqual(height);
            if (categories[i]!.length * 7 + 17 <= (width / 2) * 0.4)
              expect(l.text).toBe(categories[i]);
          });
        },
      ),
      { numRuns: 300 },
    );
  });
});
