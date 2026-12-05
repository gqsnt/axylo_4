import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { gaugeDriver, type GaugeOptions } from "../src/charts/gauge";
import type { RenderEnv } from "../src/shell/contracts";
import { DIRTY_ALL } from "../src/shell/runtime";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom";

// A gauge dial used to be fitted as a whole circle centred in its box, although a 270° sweep inks
// only down to 0.707R below the hub and a semicircle not at all. These tests pin the sweep-aware
// fit: the inked height is R above the hub plus the larger of the sweep's lowest point and the
// readout's reserve −cos(2.42) ≈ 0.7508R below it, inside the same 14 px margin as before.

const SVG_NS = "http://www.w3.org/2000/svg";
class Element extends FakeElement {
  get lastElementChild() {
    return this.children.at(-1) ?? null;
  }
  get parentElement() {
    return this.parentNode;
  }
}
class Document extends FakeDocument {
  override createElement(name: string) {
    return new Element(this, name);
  }
  override createElementNS(ns: string, name: string) {
    return new Element(this, name, ns);
  }
}

const viewport = (width: number, height: number): RenderEnv => ({
  width,
  height,
  locale: "en",
  theme: { values: {}, forcedColors: false },
});

function draw(options: GaugeOptions, width: number, height: number) {
  const result = gaugeDriver.prepare(options, { report() {} });
  if (!result.ok) throw new Error("Rejected test fixture");
  const svg = new Document().createElementNS(SVG_NS, "svg");
  gaugeDriver.measureAndRender(
    result.state,
    viewport(width, height),
    svg as unknown as SVGSVGElement,
    DIRTY_ALL,
  );
  return { svg, g: result.state.geometry! };
}

const RESERVE = -Math.cos(2.42);
const fullCircle = (w: number, h: number) => Math.max(16, Math.min(w, h) / 2 - 14);

describe("gauge sweep-aware fit", () => {
  it("grows a default 270° dial in a 400×200 tile from 86 px to 98.2 px and centres its ink", () => {
    const { g } = draw({ value: 40 }, 400, 200);
    // Old fit: min(200, 400)/2 − 14 = 86. New: (200 − 28) / (1 + 0.7508).
    expect(fullCircle(400, 200)).toBe(86);
    expect(g.radius).toBeCloseTo(172 / (1 + RESERVE), 9);
    expect(g.radius / 86).toBeGreaterThan(1.14);
    expect(g.x).toBe(200);
    // Ink spans hub − R … hub + 0.7508R, so equal 14 px margins put the hub below the box centre.
    expect(g.y - g.radius).toBeCloseTo(14, 9);
    expect(g.y + RESERVE * g.radius).toBeCloseTo(186, 9);
  });

  it("grows a top semicircle the same way instead of leaving the lower half of the box empty", () => {
    const { g } = draw({ value: 40, startAngle: -Math.PI / 2, endAngle: Math.PI / 2 }, 400, 200);
    expect(g.radius).toBeCloseTo(172 / (1 + RESERVE), 9);
    expect(g.y - g.radius).toBeCloseTo(14, 9);
  });

  it("lays a full turn, and any sweep through 6 o'clock, out exactly as the full-circle fit", () => {
    for (const [w, h] of [
      [400, 200],
      [200, 400],
      [240, 240],
      [90, 70],
    ] as const)
      for (const [startAngle, endAngle] of [
        [-Math.PI, Math.PI],
        [Math.PI / 2, (3 * Math.PI) / 2],
        [-0.9 * Math.PI, 1.1 * Math.PI],
      ] as const) {
        const { g } = draw({ value: 30, startAngle, endAngle }, w, h);
        expect(g.radius).toBe(fullCircle(w, h));
        expect([g.x, g.y]).toEqual([w / 2, h / 2]);
      }
  });

  it("for any sweep and box, never shrinks the dial and keeps the zone band and readout inside the box", () => {
    fc.assert(
      fc.property(
        fc.double({ min: -Math.PI, max: Math.PI, noNaN: true }),
        fc.double({ min: 0.05, max: 2 * Math.PI, noNaN: true }),
        fc.integer({ min: 64, max: 900 }),
        fc.integer({ min: 64, max: 900 }),
        fc.constantFrom<string | undefined>(undefined, "%", "Requests per second"),
        (startAngle, sweep, width, height, unit) => {
          const { svg, g } = draw(
            {
              value: 50,
              unit,
              startAngle,
              endAngle: startAngle + sweep,
              zones: [{ from: 0, to: 100 }],
            },
            width,
            height,
          );
          expect(g.radius).toBeGreaterThanOrEqual(fullCircle(width, height) - 1e-9);
          // The zone band is the outermost ink: a 4 px stroke centred on R + 4.
          for (let k = 0; k <= 64; k++) {
            const a = startAngle + (sweep * k) / 64,
              x = g.x + Math.sin(a) * (g.radius + 6),
              y = g.y - Math.cos(a) * (g.radius + 6);
            expect(x).toBeGreaterThanOrEqual(8 - 1e-6);
            expect(x).toBeLessThanOrEqual(width - 8 + 1e-6);
            expect(y).toBeGreaterThanOrEqual(8 - 1e-6);
            expect(y).toBeLessThanOrEqual(height - 8 + 1e-6);
          }
          // Readout boxes (central baseline): the value line, then the unit line in 11 px type.
          const texts = svg.all((el) => el.tagName === "text");
          const value = texts.find((el) => el.getAttribute("class") === "axylo-value")!;
          let bottom =
            Number(value.getAttribute("y")) + Number(value.getAttribute("font-size")) / 2;
          const sub = texts.find(
            (el) => el.getAttribute("class") === "" && el.textContent === unit,
          );
          if (sub) bottom = Number(sub.getAttribute("y")) + 5.5;
          expect(bottom).toBeLessThanOrEqual(height - 6.5);
        },
      ),
      { numRuns: 400 },
    );
  });
});
