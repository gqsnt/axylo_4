import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createTimeAxis } from "../src/features/time.js";

const D = 864e5;
const H = 36e5;
const labels = (zone: string | undefined, min: number, max: number, count: number) => {
  const a = createTimeAxis({ timeZone: zone, locale: "en-US" });
  const ticks = a.ticks(min, max, count);
  return { ticks, text: ticks.map(a.format) };
};
const distinct = (text: readonly string[]) => expect(new Set(text).size).toBe(text.length);

describe("createTimeAxis labels follow the snapped step", () => {
  it("prints dates, not repeated midnights, for 4-6 days at 640 px (count 7)", () => {
    for (let days = 4; days <= 6; days++) {
      const min = Date.UTC(2026, 5, 1);
      const { ticks, text } = labels("UTC", min, min + days * D, 7);
      expect(ticks.length).toBe(days + 1);
      expect(text[0]).toBe("Jun 1");
      expect(text).not.toContain("12:00 AM");
      distinct(text);
    }
  });

  it("prints distinct labels for every 2-13 day range at 1200 px (count 14)", () => {
    for (let days = 2; days <= 13; days++) {
      const min = Date.UTC(2026, 0, 1);
      const { ticks, text } = labels("UTC", min, min + days * D, 14);
      expect(ticks.length).toBeGreaterThan(1);
      distinct(text);
    }
  });

  it("prints distinct dates across a spring-forward (119 h) and fall-back (121 h) week in New York", () => {
    const spring = [Date.UTC(2026, 2, 6, 5), Date.UTC(2026, 2, 11, 4)] as const;
    const fall = [Date.UTC(2026, 9, 30, 4), Date.UTC(2026, 10, 4, 5)] as const;
    expect(spring[1] - spring[0]).toBe(119 * H);
    expect(fall[1] - fall[0]).toBe(121 * H);
    const s = labels("America/New_York", spring[0], spring[1], 5);
    expect(s.text).toEqual(["Mar 6", "Mar 7", "Mar 8", "Mar 9", "Mar 10", "Mar 11"]);
    const f = labels("America/New_York", fall[0], fall[1], 5);
    // 121 h / 5 is just over a day, so the step table snaps to 2 days.
    expect(f.text).toEqual(["Oct 30", "Nov 1", "Nov 3"]);
  });

  it("prints month and year for a 2-6 month range across Dec to Jan", () => {
    const { text } = labels("UTC", Date.UTC(2025, 10, 1), Date.UTC(2026, 2, 1), 7);
    expect(text).toEqual(["Nov 2025", "Dec 2025", "Jan 2026", "Feb 2026", "Mar 2026"]);
  });

  it("adds the date to clock-time ticks once the range spans days", () => {
    const min = Date.UTC(2026, 5, 1);
    const { ticks, text } = labels("UTC", min, min + 3 * D, 7);
    expect(ticks[1]! - ticks[0]!).toBe(12 * H);
    for (const t of text) expect(t).toMatch(/^Jun \d+, \d\d:\d\d (AM|PM)$/);
    distinct(text);
  });

  it("keeps clock time alone within a single day", () => {
    const min = Date.UTC(2026, 5, 1);
    const { text } = labels("UTC", min, min + 12 * H, 7);
    expect(text[0]).toBe("12:00 AM");
    for (const t of text) expect(t).not.toMatch(/Jun/);
    distinct(text);
  });

  it("never repeats a label for any range of 2-365 days, count 2-16, and zone", () => {
    const zones = [
      "UTC",
      "America/New_York",
      "Europe/London",
      "Australia/Sydney",
      "Asia/Kolkata",
      "America/Los_Angeles",
    ];
    fc.assert(
      fc.property(
        fc.integer({ min: Date.UTC(1990, 0, 1), max: Date.UTC(2060, 0, 1) }),
        fc.integer({ min: 2 * D, max: 365 * D }),
        fc.integer({ min: 2, max: 16 }),
        fc.constantFrom(...zones),
        (min, length, count, zone) => {
          const { text } = labels(zone, min, min + length, count);
          return new Set(text).size === text.length;
        },
      ),
      { numRuns: 300 },
    );
  });
});
