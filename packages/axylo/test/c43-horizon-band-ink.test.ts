import fc from "fast-check";
import { expect, it } from "vitest";
import { horizonDriver } from "../src/charts/horizon.js";
import type { RenderEnv } from "../src/shell/contracts.js";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom.js";

class SvgElement extends FakeElement {
  override get id(): string {
    return super.id;
  }
  override set id(value: string) {
    this.setAttribute("id", value);
  }
}
class SvgDocument extends FakeDocument {
  override createElementNS(ns: string, name: string) {
    return new SvgElement(this, name, ns);
  }
}

const env: RenderEnv = {
  width: 640,
  height: 240,
  locale: "en",
  theme: { values: {}, forcedColors: false },
};

/** Band k paints only where bands 0..k-1 are full, so the ink seen at level k is the source-over stack of 0..k. */
function stackedInk(bands: number): number[] {
  // A ramp that climbs through every band, so each band draws one path per sign.
  const x = Float64Array.from({ length: 64 }, (_, i) => i);
  const values = Float64Array.from(x, (i) => ((i - 31.5) / 31.5) * bands);
  const prepared = horizonDriver.prepare({ x, series: [{ values }], bands }, { report() {} });
  if (!prepared.ok) throw new Error("horizon rejected");
  const svg = new SvgDocument().createElementNS("http://www.w3.org/2000/svg", "svg");
  horizonDriver.measureAndRender(prepared.state, env, svg as unknown as SVGSVGElement, 31);
  const alpha = svg
    .all(
      (e) =>
        e.getAttribute("class") === "axylo-horizon-band" &&
        e.getAttribute("data-polarity") === "positive",
    )
    .sort((a, b) => Number(a.getAttribute("data-band")) - Number(b.getAttribute("data-band")))
    .map((e) => Number(e.getAttribute("fill-opacity")));
  expect(alpha).toHaveLength(bands);
  let clear = 1;
  return alpha.map((a) => 1 - (clear *= 1 - a));
}

it("gives a single-band horizon a full-strength fill instead of a 24% wash", () => {
  expect(stackedInk(1)[0]).toBeGreaterThanOrEqual(0.75);
});

it("keeps the default three bands close to the previous ramp and peaking at 0.8", () => {
  const ink = stackedInk(3);
  expect(ink[2]).toBeCloseTo(0.8, 9);
  expect(ink[0]).toBeGreaterThan(0.2);
});

it("for any band count, stacks to 0.8 at the top in equal steps so every band stays distinguishable", () => {
  fc.assert(
    fc.property(fc.integer({ min: 1, max: 32 }), (bands) => {
      const ink = stackedInk(bands);
      const step = 0.8 / bands;
      for (let k = 0; k < bands; k++) {
        expect(ink[k]).toBeCloseTo(step * (k + 1), 9);
        const a = Number(ink[k]);
        expect(a).toBeGreaterThan(0);
        expect(a).toBeLessThanOrEqual(0.8 + 1e-12);
      }
    }),
    { numRuns: 32 },
  );
});
