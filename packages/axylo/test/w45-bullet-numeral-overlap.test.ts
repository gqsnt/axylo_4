import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Diagnostic, RenderEnv } from "../src/shell/contracts";
import { bulletDriver, type BulletOptions } from "../src/charts/bullet";
import { FakeDocument, type FakeElement } from "./hierarchy/fake-dom";

// Scale numerals are 12 px text; the library budgets 7 px per character for 12 px labels (fitTick). The first
// numeral hangs right of its tick, the last hangs left of its tick and the inner three are centred, so the
// last two meet first: at 320 px a 1,500,000 maximum used to print "1,125,000" across "1,500,000".
const CHAR = 7,
  GAP = 4;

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

const ticks = (svg: FakeElement) => svg.all((e) => e.getAttribute("class") === "axylo-tick");

/** Pairs of numerals on one row whose horizontal ink (plus a 4 px gap) overlaps. */
function overlaps(svg: FakeElement): number {
  const boxes = ticks(svg).map((t) => {
    const x = Number(t.getAttribute("x")),
      w = (t.textContent ?? "").length * CHAR,
      a = t.getAttribute("text-anchor"),
      left = a === "start" ? x : a === "end" ? x - w : x - w / 2;
    return { y: Number(t.getAttribute("y")), left, right: left + w };
  });
  let hits = 0;
  for (let i = 0; i < boxes.length; i++)
    for (let k = i + 1; k < boxes.length; k++) {
      const p = boxes[i]!,
        q = boxes[k]!;
      if (p.y === q.y && p.left < q.right + GAP && q.left < p.right + GAP) hits++;
    }
  return hits;
}

const one = (max: number): BulletOptions => ({
  label: "Revenue",
  value: max * 0.6,
  target: max * 0.8,
  ranges: [max / 2, max * 0.75, max],
});

describe("bullet scale numerals never overprint each other", () => {
  it("a 1,500,000 scale at 320 px keeps its numerals apart and still prints both ends", () => {
    const svg = draw(one(1_500_000), 320, 120);
    expect(overlaps(svg)).toBe(0);
    const shown = ticks(svg).map((t) => t.textContent);
    expect(shown[0]).toBe("0");
    expect(shown.at(-1)).toBe("1,500,000");
  });

  it("a short scale with room keeps all five numerals", () => {
    expect(ticks(draw(one(100), 640, 120)).map((t) => t.textContent)).toEqual([
      "0",
      "25",
      "50",
      "75",
      "100",
    ]);
  });

  it("for any maximum and width from 320 to 1400 px, horizontal and vertical numerals never collide", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 9 }),
        fc.integer({ min: 0, max: 7 }),
        fc.integer({ min: 320, max: 1400 }),
        fc.boolean(),
        (lead, exp, width, vertical) => {
          const svg = draw(
            { ...one(lead * 10 ** exp), orientation: vertical ? "vertical" : "horizontal" },
            width,
            vertical ? 70 : 120,
          );
          if (vertical) {
            // Vertical numerals stack 12 px lines; centres closer than 12 px overprint.
            const ys = ticks(svg).map((t) => Number(t.getAttribute("y")));
            return ys.every((y, i) => !i || Math.abs(y - ys[i - 1]!) >= 12);
          }
          return overlaps(svg) === 0;
        },
      ),
      { numRuns: 300 },
    );
  });
});
