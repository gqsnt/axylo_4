import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { chordDriver, prepareChord } from "../src/charts/chord";
import type { RenderEnv } from "../src/shell/contracts";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom";

// Group labels are 12 px text (the slice-label size floor), so two names on the same side of the ring
// overprint when their baselines are closer than 12 px and their horizontal extents meet.
const LINE = 12;

function draw(sizes: readonly number[], width: number, height: number) {
  const labels = sizes.map((_, i) => `Group ${String.fromCharCode(65 + i)}`),
    // Flow between two groups in proportion to both sizes, so each arc spans its group's share of the ring.
    matrix = sizes.map((a, i) => sizes.map((b, j) => (i === j ? 0 : (a * b) / 100))),
    s = prepareChord({ labels, matrix }, { report() {} })!,
    svg = new FakeDocument().createElementNS(
      "http://www.w3.org/2000/svg",
      "svg",
    ) as unknown as FakeElement;
  const env = { width, height, locale: "en-US", theme: { values: {}, forcedColors: false } };
  chordDriver.measureAndRender(s, env as unknown as RenderEnv, svg as unknown as SVGSVGElement, 3);
  const texts = svg
    .all((el) => el.tagName === "text")
    .map((el) => ({
      x: Number(el.getAttribute("x")),
      y: Number(el.getAttribute("y")),
      start: el.getAttribute("text-anchor") === "start",
    }));
  return { texts, geometry: s.geometry! };
}

/** Pairs of same-side labels whose 12 px lines overlap (1e-6 px allows for float noise at exactly 12 px apart). */
function overprints(texts: ReturnType<typeof draw>["texts"]): number {
  let count = 0;
  for (let i = 0; i < texts.length; i++)
    for (let j = i + 1; j < texts.length; j++)
      if (texts[i]!.start === texts[j]!.start && Math.abs(texts[i]!.y - texts[j]!.y) < LINE - 1e-6)
        count++;
  return count;
}

describe("chord group labels of thin neighbouring groups", () => {
  it("names every group without overprinting when three thin groups sit side by side", () => {
    // Groups E–G each hold 2 of 256 units of the ring, so their midpoints fall about 3° apart on the left side:
    // at a ~100 px radius that is ~5 px of height for 12 px text.
    for (const [width, height] of [
      [320, 320],
      [640, 300],
    ] as const) {
      const { texts } = draw([50, 50, 50, 50, 2, 2, 2, 50], width, height);
      expect(texts).toHaveLength(8);
      expect(overprints(texts)).toBe(0);
    }
  });

  it("for any small chord, every name is drawn, none overprint, and each sits on or outside the label ring", () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 1, max: 60 }), { minLength: 2, maxLength: 8 }),
        fc.integer({ min: 480, max: 1400 }),
        fc.integer({ min: 300, max: 900 }),
        (sizes, width, height) => {
          const { texts, geometry: c } = draw(sizes, width, height);
          expect(texts).toHaveLength(sizes.length);
          expect(overprints(texts)).toBe(0);
          for (const t of texts)
            expect(Math.hypot(t.x - c.x, t.y - c.y)).toBeGreaterThanOrEqual(c.outer + 8 - 1e-6);
        },
      ),
      { numRuns: 200 },
    );
  });
});
