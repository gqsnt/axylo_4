import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { gaugeDriver, type GaugeOptions } from "../src/charts/gauge";
import type { RenderEnv } from "../src/shell/contracts";
import { DIRTY_ALL } from "../src/shell/runtime";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom";

// On a small dial (dashboard tile, R below ≈ 80) the 270° sweep puts the range-end labels at
// 0.707(R − T − 18) below the hub, the same row as the readout at 0.46R, which carries its unit inline
// there and is wide enough to reach them: "0" and "100" used to print across "72 km/h". The ends are
// kept (they are the scale's range) but must ink clear of the readout row and of the hub.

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
  override createElementNS(ns: string, name: string) {
    return new Element(this, name, ns);
  }
}

const env = (width: number, height: number): RenderEnv => ({
  width,
  height,
  locale: "en",
  theme: { values: {}, forcedColors: false },
});

interface Label {
  readonly text: string;
  readonly cls: string | null;
  readonly x: number;
  readonly y: number;
  readonly size: number;
}

function draw(options: GaugeOptions, width: number, height: number) {
  const result = gaugeDriver.prepare(options, { report() {} });
  if (!result.ok) throw new Error("Rejected test fixture");
  const svg = new Document().createElementNS(SVG_NS, "svg");
  gaugeDriver.measureAndRender(
    result.state,
    env(width, height),
    svg as unknown as SVGSVGElement,
    DIRTY_ALL,
  );
  const labels: Label[] = [];
  const walk = (el: FakeElement): void => {
    if (el.tagName === "text")
      labels.push({
        text: el.textContent ?? "",
        cls: el.getAttribute("class"),
        x: Number(el.getAttribute("x")),
        y: Number(el.getAttribute("y")),
        size: Number(el.getAttribute("font-size")),
      });
    for (const child of el.children) walk(child as FakeElement);
  };
  walk(svg);
  return { labels, g: result.state.geometry! };
}

// Digits and Latin capitals ink about ±0.36em around a "central" baseline.
const INK = 0.36;

function check(options: GaugeOptions, width: number, height: number, ends: readonly string[]) {
  const { labels, g } = draw(options, width, height);
  const readout = labels.find((l) => l.cls === "axylo-value")!;
  const ticks = labels.filter((l) => l.cls === "axylo-tick");
  const hub = Math.max(5, g.radius * 0.055);
  for (const end of ends) {
    const label = ticks.find((l) => l.text === end);
    expect(label, `range end ${end} is labelled`).toBeDefined();
    // Row clearance is width-free: whatever the readout's text, the end's ink ends above its ink.
    expect(label!.y + label!.size * INK).toBeLessThan(readout.y - readout.size * INK);
    // And it does not sit on the hub: the nearest point of its ink row is outside the hub circle.
    expect(label!.y - label!.size * INK - g.y).toBeGreaterThan(hub);
  }
}

describe("gauge range-end labels on a small dial", () => {
  it("lifts 0 and 100 off the inline '72 km/h' readout in a 120×120 tile", () => {
    // R = 46 (120/2 − 14), T = 6.44: ends at 0.707 · 21.56 = 15.2 px below the hub, readout at 21.2 px.
    check({ value: 72, unit: "km/h" }, 120, 120, ["0", "100"]);
  });

  it("does the same for four-digit ranges on a 200×150 tile", () => {
    check({ value: 640, max: 1000, unit: "rpm" }, 200, 150, ["0", "1,000"]);
  });

  it("for any small default-sweep dial with a scale, keeps both ends and clears the readout and hub", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 104, max: 186 }),
        fc.integer({ min: 0, max: 100 }),
        fc.constantFrom(undefined, "%", "km/h", "rpm"),
        (side, value, unit) => {
          // Square tiles from R 38 (the scale's first size) up to R 79, under the ≈ 80 crossover.
          const { g } = draw({ value }, side, side);
          if (g.radius - g.thickness < 38) return;
          check(unit ? { value, unit } : { value }, side, side, ["0", "100"]);
        },
      ),
      { numRuns: 120 },
    );
  });

  it("leaves a large dial's range ends on their spokes", () => {
    // On a 400×400 dial the ends lie at |x| ≥ 0.45R, outside the readout band, so they stay on their
    // spokes at R − T − 18 along the end angles.
    const { labels, g } = draw({ value: 40 }, 400, 400);
    const zero = labels.find((l) => l.cls === "axylo-tick" && l.text === "0")!;
    const r = g.radius - g.thickness - 18;
    expect(zero.x).toBeCloseTo(g.x + Math.sin(-0.75 * Math.PI) * r, 6);
    expect(zero.y).toBeCloseTo(g.y - Math.cos(-0.75 * Math.PI) * r, 6);
  });
});
