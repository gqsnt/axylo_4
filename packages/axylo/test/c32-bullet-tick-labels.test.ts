import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Diagnostic, RenderEnv } from "../src/shell/contracts";
import { bulletDriver, type BulletOptions } from "../src/charts/bullet";
import { FakeDocument, type FakeElement } from "./hierarchy/fake-dom";

// A stacked horizontal bullet prints its scale numerals under each measure. They must never overprint the next
// measure's band: a numeral painted on a qualitative range reads as part of that measure.
// Tick numerals are 12 px text (the axis font floor) on a baseline; their ink spans roughly 0.75 em above it and
// 0.25 em below it, so the box tested here is [baseline − 9, baseline + 3].
const ASCENT = 9,
  DESCENT = 3;

const env = (width: number, height: number): RenderEnv => ({
  width,
  height,
  locale: "en-US",
  theme: { values: {}, forcedColors: false },
});

function draw(options: BulletOptions, width: number, height: number): FakeElement {
  const notes: Diagnostic[] = [];
  const result = bulletDriver.prepare(options, { report: (d) => void notes.push(d) });
  if (!result.ok) throw new Error(JSON.stringify(notes));
  const svg = new FakeDocument().createElementNS("http://www.w3.org/2000/svg", "svg");
  bulletDriver.measureAndRender(
    result.state,
    env(width, height),
    svg as unknown as SVGSVGElement,
    31,
  );
  return svg;
}

const byClass = (svg: FakeElement, name: string) =>
  svg.all((e) => (e.getAttribute("class") ?? "").split(" ").includes(name));

/** Vertical extent of every painted band (the outermost range rect of each measure, or its bar when it has none). */
function bands(svg: FakeElement): [number, number][] {
  return byClass(svg, "axylo-range")
    .concat(byClass(svg, "axylo-bar"))
    .map((r) => {
      const y = Number(r.getAttribute("y")),
        h = Number(r.getAttribute("height"));
      return [y, y + h] as [number, number];
    });
}

function collisions(svg: FakeElement, height: number): number {
  const painted = bands(svg);
  let hits = 0;
  for (const t of byClass(svg, "axylo-tick")) {
    const base = Number(t.getAttribute("y")),
      top = base - ASCENT,
      bottom = base + DESCENT;
    if (bottom > height || top < 0) hits++;
    else if (painted.some(([a, b]) => top < b && bottom > a)) hits++;
  }
  return hits;
}

const items = (n: number, sameMax: boolean): BulletOptions => ({
  items: Array.from({ length: n }, (_, i) => ({
    label: `KPI ${i + 1}`,
    value: 40 + i,
    target: 60,
    ranges: [50, 75, 100],
    max: sameMax ? 100 : 100 + 50 * i,
  })),
});

describe("bullet scale numerals keep clear of neighbouring measures", () => {
  it("ten measures with their own scales in a 640 × 300 chart: no numeral touches another band", () => {
    // 300 / 10 = 30 px slots. Before: a 18 px band centred left 12 px to the next band, and the numerals'
    // baseline sat 14 px under the band, so every row of numerals landed on the next measure.
    const svg = draw(items(10, false), 640, 300);
    expect(collisions(svg, 300)).toBe(0);
    // Each measure has its own maximum, so each still carries its own five numerals.
    expect(byClass(svg, "axylo-tick")).toHaveLength(50);
  });

  it("measures that share one scale print its numerals once, under the last measure", () => {
    const svg = draw(items(5, true), 640, 300);
    const ticks = byClass(svg, "axylo-tick");
    expect(ticks.map((t) => t.textContent)).toEqual(["0", "25", "50", "75", "100"]);
    const lastBand = Math.max(...bands(svg).map(([, b]) => b));
    for (const t of ticks) expect(Number(t.getAttribute("y"))).toBeGreaterThan(lastBand);
    expect(collisions(svg, 300)).toBe(0);
    // Tick marks stay on every measure: they are the scale, the numerals are only its legend.
    expect(byClass(svg, "axylo-axis")[0]!.getAttribute("d")!.match(/M/g)).toHaveLength(25);
  });

  it("for any count and size, numerals never overlap a band or leave the chart", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 14 }),
        fc.integer({ min: 160, max: 900 }),
        fc.integer({ min: 72, max: 600 }),
        fc.boolean(),
        (n, width, height, same) => collisions(draw(items(n, same), width, height), height) === 0,
      ),
      { numRuns: 200 },
    );
  });

  it("keeps the band centred on its slot when there is ample room (two measures in 300 px)", () => {
    const svg = draw(items(2, false), 640, 300);
    const [first] = bands(svg).sort((a, b) => a[0] - b[0]);
    // 150 px slot: the 40 px band and its 18 px numeral row are centred together, (150 − 58) / 2 = 46.
    expect(first).toEqual([46, 86]);
  });
});
