import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Diagnostic, NavigationKey } from "../src/shell/contracts";
import { heatmapDriver } from "../src/charts/heatmap";
import { lollipopDriver } from "../src/charts/lollipop";

// Follow-up to w4-stale-cursor-navigate: the shell keeps its arrow-key cursor across `update()`, so after data
// shrinks a driver's `navigate` is handed an index past the new readings. Spec 6: every arrow key must land on a
// readable datum. Heatmap and lollipop only recovered from a negative cursor, so a stale one stayed out of range
// (silent live region) or got stuck at the edge checks of an old, larger grid.

const sink = () => {
  const list: Diagnostic[] = [];
  return { list, report: (d: Diagnostic) => void list.push(d) };
};
function prepared<O, S>(
  driver: { prepare(o: O, s: ReturnType<typeof sink>): { ok: true; state: S } | { ok: false } },
  options: O,
): S {
  const notes = sink(),
    result = driver.prepare(options, notes);
  if (!result.ok) throw new Error(`Fixture rejected: ${JSON.stringify(notes.list)}`);
  return result.state;
}

const ARROWS: readonly NavigationKey[] = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"];

// Each fixture is the "after" data of an update; `count` readings follow from the fixture by construction.
const cases = [
  {
    name: "heatmap (2 rows x 2 cols)",
    driver: heatmapDriver,
    state: prepared(heatmapDriver, { values: [1, 2, 3, 4], cols: 2, rows: 2 }),
    count: 4,
  },
  {
    name: "lollipop (2 series x 2 categories)",
    driver: lollipopDriver,
    state: prepared(lollipopDriver, {
      categories: ["a", "b"],
      series: [
        { name: "A", values: [1, 2] },
        { name: "B", values: [3, 4] },
      ],
    }),
    count: 4,
  },
  {
    name: "lollipop horizontal (2 series x 2 categories)",
    driver: lollipopDriver,
    state: prepared(lollipopDriver, {
      orientation: "horizontal",
      categories: ["a", "b"],
      series: [
        { name: "A", values: [1, 2] },
        { name: "B", values: [3, 4] },
      ],
    }),
    count: 4,
  },
] as const;

describe("grid keyboard navigation recovers from a cursor left past shorter data", () => {
  for (const c of cases) {
    const driver = c.driver as unknown as {
      navigate(s: unknown, i: number, k: NavigationKey): number;
      readPoint(s: unknown, i: number): { text: string } | null;
    };
    it(`${c.name}: every arrow from a stale index lands on a readable datum`, () => {
      fc.assert(
        fc.property(
          fc.integer({ min: c.count, max: c.count + 400 }),
          fc.constantFrom(...ARROWS),
          (stale, key) => {
            const to = driver.navigate(c.state, stale, key);
            expect(to).toBeGreaterThanOrEqual(0);
            expect(to).toBeLessThan(c.count);
            expect(driver.readPoint(c.state, to)?.text).toBeTruthy();
          },
        ),
        { numRuns: 200 },
      );
    });
  }

  it("heatmap: Up from cell 20 of an old 5x5 grid reaches the last cell, then moves", () => {
    const { state } = cases[0];
    // Count is 4, so the clamped walk starts from the last cell (index 3) and steps back one.
    expect(heatmapDriver.navigate(state, 20, "ArrowUp")).toBe(2);
    expect(heatmapDriver.navigate(state, 20, "ArrowRight")).toBe(3);
  });

  it("in-range navigation keeps each driver's own geometry", () => {
    // Heatmap rows are `cols` apart; Left/Right stop at the row edge.
    expect(heatmapDriver.navigate(cases[0].state, 0, "ArrowDown")).toBe(2);
    expect(heatmapDriver.navigate(cases[0].state, 1, "ArrowRight")).toBe(1);
    // Lollipop readings are series-major: Down moves to the next series at the same category.
    expect(lollipopDriver.navigate(cases[1].state, 0, "ArrowDown")).toBe(2);
    expect(lollipopDriver.navigate(cases[1].state, 0, "ArrowRight")).toBe(1);
  });
});
