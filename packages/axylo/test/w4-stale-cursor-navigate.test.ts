import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Diagnostic, NavigationKey } from "../src/shell/contracts";
import { calendarDriver } from "../src/charts/calendar";
import { radarDriver } from "../src/charts/radar";
import { slopeDriver } from "../src/charts/slope";

// The shell keeps its arrow-key cursor across `update()` (runtime.ts: only focus and hover move it), so after
// data shrinks a driver's `navigate` is handed an index past the new readings. Spec 6: every arrow key must land
// on a readable datum; an out-of-range answer silences the live region and can trap the reader.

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
    name: "calendar (3 days)",
    driver: calendarDriver,
    state: prepared(calendarDriver, {
      dates: ["2024-01-01", "2024-01-02", "2024-01-03"],
      values: [1, 2, 3],
    }),
    count: 3,
  },
  {
    name: "slope (1 series x 2 columns)",
    driver: slopeDriver,
    state: prepared(slopeDriver, {
      columns: ["2023", "2024"],
      series: [{ name: "A", values: [1, 2] }],
    }),
    count: 2,
  },
  {
    name: "radar (1 series x 3 axes)",
    driver: radarDriver,
    state: prepared(radarDriver, {
      axes: ["a", "b", "c"],
      series: [{ name: "A", values: [1, 2, 3] }],
    }),
    count: 3,
  },
] as const;

describe("keyboard navigation recovers from a cursor left past shorter data", () => {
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

  it("calendar: Left/Up from day 20 of an old 30-day range no longer stick on day 20", () => {
    const { driver, state } = cases[0];
    // Count is 3, so the clamped walk starts from the last day (index 2) and steps back one.
    expect(driver.navigate(state, 20, "ArrowLeft")).toBe(1);
    expect(driver.navigate(state, 20, "ArrowUp")).toBe(1);
    expect(driver.navigate(state, 20, "ArrowRight")).toBe(2);
  });

  it("in-range navigation keeps each driver's own geometry", () => {
    // Calendar columns are weeks: Left/Right move by 7 days, staying put at the edge.
    expect(calendarDriver.navigate(cases[0].state, 1, "ArrowDown")).toBe(2);
    expect(calendarDriver.navigate(cases[0].state, 1, "ArrowRight")).toBe(1);
    // Radar axes form a ring.
    expect(radarDriver.navigate(cases[2].state, 2, "ArrowRight")).toBe(0);
    // Slope Left/Right stay in the series row.
    expect(slopeDriver.navigate(cases[1].state, 0, "ArrowRight")).toBe(1);
  });
});
