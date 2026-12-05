import fc from "fast-check";
import { expect, it } from "vitest";
import { bubbleDriver, type BubbleOptions } from "../src/charts/bubble";
import type { RenderEnv } from "../src/shell/contracts";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom";

// Bubbles default to opacity 1, so SVG paint order decides which marks stay visible. A small bubble
// painted before a larger neighbour that covers it disappears entirely; editorial bubble charts
// paint largest first so every value keeps a visible mark.

const svgNS = "http://www.w3.org/2000/svg";
const env: RenderEnv = {
  width: 400,
  height: 300,
  locale: "en-US",
  theme: { values: {}, forcedColors: false },
};

class ChartElement extends FakeElement {
  override get id(): string {
    return super.id;
  }
  override set id(value: string) {
    this.setAttribute("id", value);
  }
  get lastElementChild(): FakeElement | null {
    return this.children.at(-1) ?? null;
  }
  get localName(): string {
    return this.tagName;
  }
}

class ChartDocument extends FakeDocument {
  override createElementNS(ns: string, tag: string): ChartElement {
    return new ChartElement(this, tag, ns);
  }
}

interface Mark {
  readonly index: number;
  readonly x: number;
  readonly y: number;
  readonly r: number;
}

function render(options: BubbleOptions): Mark[] {
  const doc = new ChartDocument();
  const node = doc.createElementNS(svgNS, "svg");
  const result = bubbleDriver.prepare(options, { report() {} });
  if (!result.ok) throw new Error("Fixture was rejected");
  bubbleDriver.measureAndRender(result.state, env, node as unknown as SVGSVGElement, 31);
  return node
    .all((element) => element.tagName === "circle")
    .map((circle) => ({
      index: Number(circle.getAttribute("data-index")),
      x: Number(circle.getAttribute("cx")),
      y: Number(circle.getAttribute("cy")),
      r: Number(circle.getAttribute("r")),
    }));
}

/**
 * Marks whose whole disc lies inside a strictly larger one painted after them: invisible at
 * opacity 1. Exact duplicates cannot be separated by paint order; the reading text names them.
 */
function buried(marks: readonly Mark[]): number {
  let count = 0;
  for (let i = 0; i < marks.length; i++) {
    const a = marks[i]!;
    for (let j = i + 1; j < marks.length; j++) {
      const b = marks[j]!;
      if (a.r < b.r && Math.hypot(a.x - b.x, a.y - b.y) + a.r <= b.r) {
        count++;
        break;
      }
    }
  }
  return count;
}

const domains = { xDomain: [0, 10], yDomain: [0, 10] } as const;

it("keeps a small bubble visible when a larger one sits later on x", () => {
  // Spec fixture: a 1-unit bubble at (5, 5) and a 100-unit bubble at (5.2, 5). The large disc
  // (radius 24) covers the small one (radius 2.4) completely.
  const marks = render({
    ...domains,
    maxRadius: 24,
    series: [{ x: [5, 5.2], y: [5, 5], size: [1, 100] }],
  });
  expect(marks[0]!.r).toBe(24);
  expect(marks[1]!.r).toBeCloseTo(2.4, 9);
  // The reading rank is unchanged: x order still names the small bubble 0.
  expect(marks.map((m) => m.index)).toEqual([1, 0]);
  expect(buried(marks)).toBe(0);
});

it("paints across series largest first, so a later series cannot bury an earlier one", () => {
  const marks = render({
    ...domains,
    maxRadius: 20,
    series: [
      { name: "Small", x: [5], y: [5], size: [4] },
      { name: "Large", x: [5], y: [5], size: [100] },
    ],
  });
  expect(marks.map((m) => m.r)).toEqual([20, 4]);
  expect(buried(marks)).toBe(0);
});

it("for any retained bubble data, radii never grow in paint order and no mark is buried", () => {
  const point = fc.record({
    x: fc.double({ min: 0, max: 10, noNaN: true }),
    y: fc.double({ min: 0, max: 10, noNaN: true }),
    size: fc.double({ min: 0.01, max: 1000, noNaN: true }),
  });
  fc.assert(
    fc.property(
      fc.array(fc.array(point, { maxLength: 40 }), { minLength: 1, maxLength: 4 }),
      (groups) => {
        const marks = render({
          ...domains,
          series: groups.map((rows) => ({
            x: rows.map((p) => p.x),
            y: rows.map((p) => p.y),
            size: rows.map((p) => p.size),
          })),
        });
        // Reading rank is x order, then y, with source order (series, then row) kept on ties.
        const sizeByRank = groups
          .flat()
          .sort((a, b) => a.x - b.x || a.y - b.y)
          .map((p) => p.size);
        // Every reading rank is drawn exactly once.
        expect(marks.map((m) => m.index).sort((a, b) => a - b)).toEqual(
          Array.from(marks, (_, i) => i),
        );
        for (let i = 1; i < marks.length; i++) {
          const before = marks[i - 1]!,
            after = marks[i]!;
          expect(after.r).toBeLessThanOrEqual(before.r);
          const larger = sizeByRank[before.index]!,
            smaller = sizeByRank[after.index]!;
          expect(smaller).toBeLessThanOrEqual(larger);
          // Equal sizes keep the x reading order, so ties paint deterministically.
          if (smaller === larger) expect(after.index).toBeGreaterThan(before.index);
        }
        expect(buried(marks)).toBe(0);
      },
    ),
    { numRuns: 200 },
  );
});

it("audit: buried marks on a dense realistic cluster", () => {
  // Deterministic Gapminder-like cluster: sizes span three orders of magnitude.
  let seed = 7;
  const random = () => (seed = (seed * 1_103_515_245 + 12_345) >>> 0) / 2 ** 32;
  const series = Array.from({ length: 4 }, () => {
    const x: number[] = [],
      y: number[] = [],
      size: number[] = [];
    for (let i = 0; i < 45; i++) {
      x.push(3 + random() * 4);
      y.push(3 + random() * 4);
      size.push(10 ** (random() * 3));
    }
    return { x, y, size };
  });
  const marks = render({ ...domains, maxRadius: 30, series });
  expect(marks).toHaveLength(180);
  expect(buried(marks)).toBe(0);
});
