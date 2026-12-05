import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { RenderEnv } from "../src/shell/contracts";
import { parallelDriver, type ParallelOptions } from "../src/charts/parallel";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom";

// Headers are 12 px text; like the tick fitter, about 7 px per character is the width budget.
const CHAR = 7;
const envOf = (width: number, height = 300): RenderEnv => ({
  width,
  height,
  locale: "en-US",
  theme: { values: {}, forcedColors: false },
});

function headers(labels: readonly string[], width: number) {
  const options: ParallelOptions = {
    dimensions: labels.map((label, i) => ({ label, values: Float64Array.from([i, i + 3, i + 7]) })),
  };
  const result = parallelDriver.prepare(options, { report: () => {} });
  if (!result.ok) throw new Error("fixture rejected");
  const doc = new FakeDocument(),
    svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
  parallelDriver.measureAndRender(result.state, envOf(width), svg as unknown as SVGSVGElement, 31);
  return svg
    .all((e: FakeElement) => (e.getAttribute("class") ?? "").split(" ").includes("axylo-header"))
    .map((e: FakeElement) => {
      const text = e.textContent ?? "",
        x = Number(e.getAttribute("x")),
        squeezed = e.getAttribute("textLength"),
        w = squeezed == null ? [...text].length * CHAR : Number(squeezed),
        anchor = e.getAttribute("text-anchor");
      const from = anchor === "start" ? x : anchor === "end" ? x - w : x - w / 2;
      return { text, from, to: from + w, squeezed: squeezed != null };
    });
}

function expectSeparated(list: ReturnType<typeof headers>, width: number): void {
  for (const h of list) {
    expect(h.from).toBeGreaterThanOrEqual(0);
    expect(h.to).toBeLessThanOrEqual(width);
  }
  for (let i = 1; i < list.length; i++)
    expect(list[i]!.from).toBeGreaterThanOrEqual(list[i - 1]!.to);
}

const CARS = [
  "Miles per gallon",
  "Cylinders",
  "Displacement",
  "Horsepower",
  "Weight (lb)",
  "Acceleration",
  "Model year",
  "Origin",
];

describe("parallel coordinates: axis headers keep to their own slot", () => {
  it("a 480 px dashboard tile with eight car dimensions draws no header over its neighbour", () => {
    const list = headers(CARS, 480);
    expectSeparated(list, 480);
    // Short names that fit stay whole and undistorted; slightly long ones condense; the rest are cut at the end.
    expect(list[7]).toMatchObject({ text: "Origin", squeezed: false });
    expect(list[1]).toMatchObject({ text: "Cylinders", squeezed: true });
    expect(list[0]!.text).toMatch(/^Mil.*\u2026$/);
  });

  it("a wide chart keeps every header verbatim", () => {
    const list = headers(CARS, 1400);
    expect(list.map((h) => h.text)).toEqual(CARS);
    expect(list.every((h) => !h.squeezed)).toBe(true);
    expectSeparated(list, 1400);
    // Outer headers centre on their axis unless the viewBox edge pushes them inward.
    const axis0 = 32,
      w0 = CARS[0]!.length * CHAR;
    expect(list[0]!.from).toBe(Math.max(2, axis0 - w0 / 2));
    expect(list[7]!.to).toBeCloseTo(1400 - 32 + (CARS[7]!.length * CHAR) / 2, 6);
  });

  it("for any labels, axis count and width, headers stay apart, inside the view, and are the label or its prefix", () => {
    fc.assert(
      fc.property(
        fc.array(fc.string({ minLength: 1, maxLength: 28 }), { minLength: 2, maxLength: 10 }),
        fc.integer({ min: 160, max: 1600 }),
        (labels, width) => {
          const list = headers(labels, width);
          expectSeparated(list, width);
          list.forEach((h, i) => {
            const full = labels[i]!;
            if (h.text !== full) {
              expect(h.text.endsWith("…")).toBe(true);
              expect(full.startsWith(h.text.slice(0, -1))).toBe(true);
            }
          });
        },
      ),
      { numRuns: 300 },
    );
  });
});
