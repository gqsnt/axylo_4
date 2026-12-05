// Spec F4: instants are shown in `timeZone` (default: the viewer's). A tick is labelled in that zone, so it
// has to stand where that zone's day, month or year begins. Ticks aligned to UTC instead stand on the evening
// before in every zone west of Greenwich, and a month or year tick is then labelled with the period that is
// ending: an axis over 2026 read "Dec 2025, Feb 2026, Apr 2026" in Los Angeles.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createTimeAxis, timeTicks } from "../src/features/time";

const H = 36e5,
  D = 864e5;

/** The wall clock of `zone` at `t`, read by a formatter the implementation does not share. */
function wall(
  zone: string,
  t: number,
): { y: number; mo: number; d: number; h: number; mi: number } {
  const p: Record<string, number> = {};
  for (const part of new Intl.DateTimeFormat("en-GB", {
    timeZone: zone,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
  }).formatToParts(t))
    p[part.type] = Number(part.value);
  return { y: p.year!, mo: p.month!, d: p.day!, h: p.hour!, mi: p.minute! };
}

const axis = (timeZone: string | undefined) => createTimeAxis({ timeZone, locale: "en-US" });

describe("time axis ticks stand on the wall clock of the axis zone", () => {
  it("labels month ticks with the month that starts there (Los Angeles, UTC-8/-7)", () => {
    // Half a year of UTC instants, six ticks asked: 181 days / 6 is over 30 days, so the step is two months.
    const min = Date.UTC(2026, 0, 1),
      max = Date.UTC(2026, 6, 1);
    const a = axis("America/Los_Angeles");
    const ticks = a.ticks(min, max, 6);
    // Local midnight on 1 Jan is 08:00 UTC (PST), on 1 Mar 08:00 UTC, on 1 May 07:00 UTC (PDT). Local 1 Jul
    // is 07:00 UTC on 1 Jul, past the end of the data.
    expect(ticks).toEqual([
      Date.UTC(2026, 0, 1, 8),
      Date.UTC(2026, 2, 1, 8),
      Date.UTC(2026, 4, 1, 7),
    ]);
    expect(ticks.map((t) => a.format(t))).toEqual(["Jan 2026", "Mar 2026", "May 2026"]);
  });

  it("labels year ticks with the year that starts there (New York)", () => {
    const min = Date.UTC(2010, 5, 15),
      max = Date.UTC(2026, 5, 15);
    const a = axis("America/New_York");
    const ticks = a.ticks(min, max, 6);
    expect(ticks.length).toBeGreaterThan(2);
    for (const t of ticks) {
      expect(wall("America/New_York", t)).toMatchObject({ mo: 1, d: 1, h: 0, mi: 0 });
      // The label names the year the tick opens, never the December before it.
      expect(a.format(t)).toBe(`Jan ${wall("America/New_York", t).y}`);
    }
  });

  it("puts day ticks on local midnight, 23 hours apart over the spring clock change", () => {
    // New York moves its clocks forward on 8 March 2026 at 02:00 EST.
    // Five whole days from local midnight on the 6th (05:00 UTC), five ticks asked: one day each, which is
    // also where labels turn from times to dates. The range ends at 01:00 EDT on the 11th.
    const min = Date.UTC(2026, 2, 6, 5),
      max = Date.UTC(2026, 2, 11, 5);
    const a = axis("America/New_York");
    const ticks = a.ticks(min, max, 5);
    expect(ticks.map((t) => a.format(t))).toEqual([
      "Mar 6",
      "Mar 7",
      "Mar 8",
      "Mar 9",
      "Mar 10",
      "Mar 11",
    ]);
    expect(ticks.slice(1).map((t, i) => (t - ticks[i]!) / H)).toEqual([24, 24, 23, 24, 24]);
    for (const t of ticks) expect(wall("America/New_York", t)).toMatchObject({ h: 0, mi: 0 });
  });

  it("puts six-hour ticks on the zone's own 00, 06, 12, 18 where the offset is not whole hours (Kolkata, +05:30)", () => {
    const min = Date.UTC(2026, 1, 24),
      max = Date.UTC(2026, 1, 25);
    const a = axis("Asia/Kolkata");
    const ticks = a.ticks(min, max, 4);
    // 00:00 UTC is 05:30 in Kolkata: the first six-hour mark after it is 06:00, which is 00:30 UTC.
    expect(ticks).toEqual([0.5, 6.5, 12.5, 18.5].map((h) => min + h * H));
    expect(ticks.map((t) => wall("Asia/Kolkata", t).h)).toEqual([6, 12, 18, 0]);
  });

  it("leaves a UTC axis exactly as timeTicks gives it", () => {
    for (const [min, max, count] of [
      [Date.UTC(2026, 0, 1), Date.UTC(2026, 6, 1), 6],
      [Date.UTC(2020, 0, 1), Date.UTC(2026, 0, 1), 6],
      [0.5 * H, 6.5 * H, 6],
    ] as const)
      expect(axis("UTC").ticks(min, max, count)).toEqual(timeTicks(min, max, count));
  });

  it("keeps fine steps evenly spaced through the hour a clock change repeats", () => {
    // New York repeats 01:00-02:00 on 1 November 2026; five-minute ticks must not skip the second pass.
    const min = Date.UTC(2026, 10, 1, 5),
      max = Date.UTC(2026, 10, 1, 7);
    expect(axis("America/New_York").ticks(min, max, 24)).toEqual(timeTicks(min, max, 24));
  });

  it("does not throw or loop on extrema outside the Date range, NaN, or an empty range", () => {
    const a = axis("America/Los_Angeles");
    for (const [min, max, count] of [
      [-1e300, 1e300, 5],
      [Number.NaN, Number.NaN, 5],
      [5, 5, 5],
      [10, 0, 5],
      [0, 365 * D, Number.NaN],
      [-Infinity, Infinity, 5],
    ] as const) {
      const ticks = a.ticks(min, max, count);
      expect(ticks.length).toBeLessThanOrEqual(1000);
      for (const t of ticks) expect(Number.isFinite(t)).toBe(true);
    }
  });

  it("for any zone and range: ticks are inside the range, ascending, and day-or-coarser ticks are local midnights", () => {
    // Zones whose clock changes never fall on midnight, so every local day has a 00:00.
    const zones = [
      "America/Los_Angeles",
      "America/New_York",
      "Europe/Berlin",
      "Asia/Kolkata",
      "Asia/Kathmandu",
      "Australia/Sydney",
      "Pacific/Auckland",
      "UTC",
    ];
    fc.assert(
      fc.property(
        fc.constantFrom(...zones),
        fc.integer({ min: Date.UTC(1995, 0, 1), max: Date.UTC(2035, 0, 1) }),
        fc.integer({ min: 2 * D, max: 9000 * D }),
        fc.integer({ min: 1, max: 12 }),
        (zone, min, length, count) => {
          const max = min + length;
          const ticks = axis(zone).ticks(min, max, count);
          for (let i = 0; i < ticks.length; i++) {
            const t = ticks[i]!;
            expect(t).toBeGreaterThanOrEqual(min);
            expect(t).toBeLessThanOrEqual(max);
            if (i) expect(t).toBeGreaterThan(ticks[i - 1]!);
            // length / count is at least 4 hours here; only whole-day and calendar steps are held to midnight.
            if (length / count > 12 * H) expect(wall(zone, t)).toMatchObject({ h: 0, mi: 0 });
            if (length / count > 7 * D) expect(wall(zone, t).d).toBe(1);
          }
        },
      ),
      { numRuns: 300 },
    );
  });
});
