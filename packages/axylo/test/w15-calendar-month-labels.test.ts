import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { calendarDriver, civilFromDays, civilText, daysFromCivil } from "../src/charts/calendar";
import type { RenderEnv } from "../src/shell/contracts";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const all = (el: FakeElement): FakeElement[] => [el, ...el.children.flatMap(all)];

/** Month labels in x order: the ticks that are not right-anchored weekday names. */
function monthLabels(
  startDate: string,
  endDate: string,
  width: number,
  height: number,
  weekStart: 0 | 1 = 0,
) {
  const r = calendarDriver.prepare(
    { startDate, endDate, dates: [startDate], values: [1], weekStart },
    { report() {} },
  );
  if (!r.ok) throw new Error("prepare failed");
  const svg = new FakeDocument().createElementNS(
    "http://www.w3.org/2000/svg",
    "svg",
  ) as unknown as FakeElement;
  calendarDriver.measureAndRender(
    r.state,
    { width, height, dpr: 1 } as unknown as RenderEnv,
    svg as unknown as SVGSVGElement,
    31,
  );
  const plot = r.state.plot!;
  return {
    plot,
    labels: all(svg)
      .filter(
        (n) => n.getAttribute("class") === "axylo-tick" && n.getAttribute("text-anchor") !== "end",
      )
      .map((n) => ({ text: n.textContent, x: Number(n.getAttribute("x")) })),
  };
}

describe("calendar month labels name the weeks under them", () => {
  it("a rolling window that starts 3 days before a month end labels the next month, not the stub", () => {
    // 2024-01-29 is a Monday: with weeks starting Sunday, column 0 holds Jan 29–31 and Feb 1–3, so three of its
    // six days are January and every later column up to March 1 is February. Size: 338 days + 1 lead day = 49
    // weeks, min((720 − 40) / 49, (140 − 24) / 7) ≈ 13.9 px, so Feb 1 (column 0) is 0 px from the stub's slot.
    const { labels, plot } = monthLabels("2024-01-29", "2024-12-31", 720, 140);
    expect(labels.map((l) => l.text)).toEqual(MONTHS.slice(1));
    expect(labels[0]!.x).toBe(plot.left);
  });

  it("keeps the stub label where the stub has room before the next month", () => {
    // 2024-01-10 (a Wednesday) puts Feb 1 in column 3, 3 × min(680 / 13, 116 / 7) ≈ 49.7 px from the stub: ≥ 28 px.
    expect(monthLabels("2024-01-10", "2024-03-31", 720, 140).labels.map((l) => l.text)).toEqual([
      "Jan",
      "Feb",
      "Mar",
    ]);
    // A range inside one month has no next month to give the slot to.
    expect(monthLabels("2024-01-20", "2024-01-31", 720, 140).labels.map((l) => l.text)).toEqual([
      "Jan",
    ]);
    // December rolls over to January of the next year.
    expect(monthLabels("2024-12-30", "2025-02-28", 720, 140).labels.map((l) => l.text)).toEqual([
      "Jan",
      "Feb",
    ]);
  });

  it("pinned: [10678, 379, 348, 64, 0] keeps month labels 28 px apart at the emitted hundredth-pixel precision", () => {
    // fast-check counterexample: the emitted x values differ by exactly 28.00 px, but IEEE-754 subtraction of the
    // decimals gave 27.99999999999997. The spec's 28 px is judged at the precision that is drawn (hundredths).
    const first = 10678,
      { labels } = monthLabels(civilText(first), civilText(first + 378), 348, 64, 0);
    expect(labels.length).toBeGreaterThan(1);
    for (let i = 1; i < labels.length; i++)
      expect(Math.round((labels[i]!.x - labels[i - 1]!.x) * 100)).toBeGreaterThanOrEqual(2800);
  });

  it("for any range, the first whole month is named and every label covers days of its month", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: daysFromCivil(1990, 1, 1), max: daysFromCivil(2040, 1, 1) }),
        fc.integer({ min: 1, max: 800 }),
        fc.integer({ min: 240, max: 1400 }),
        fc.integer({ min: 60, max: 300 }),
        fc.constantFrom<0 | 1>(0, 1),
        (first, length, width, height, weekStart) => {
          const last = first + length - 1,
            { labels, plot } = monthLabels(
              civilText(first),
              civilText(last),
              width,
              height,
              weekStart,
            ),
            size = plot.height / 7,
            lead = (((first + 4) % 7) + 7 - weekStart) % 7;
          for (let i = 1; i < labels.length; i++)
            // Judged in whole hundredths, the precision the x attributes are emitted at.
            expect(Math.round((labels[i]!.x - labels[i - 1]!.x) * 100)).toBeGreaterThanOrEqual(2800);
          for (const label of labels) {
            const col = Math.round((label.x - plot.left) / size),
              month = MONTHS.indexOf(label.text) + 1;
            let covered = false;
            for (let row = 0; row < 7 && !covered; row++) {
              const day = first + col * 7 + row - lead;
              covered = day >= first && day <= last && civilFromDays(day)[1] === month;
            }
            expect(covered).toBe(true);
          }
          // The first 1st-of-month inside the range: when its label fits the right edge it is always drawn.
          const [y, m, d] = civilFromDays(first),
            firstOfMonth =
              d === 1 ? first : m === 12 ? daysFromCivil(y + 1, 1, 1) : daysFromCivil(y, m + 1, 1);
          if (firstOfMonth > last) return;
          const x = plot.left + Math.floor((firstOfMonth - first + lead) / 7) * size;
          if (x + 20 > width) return;
          const name = MONTHS[civilFromDays(firstOfMonth)[1] - 1];
          expect(labels.some((l) => l.text === name && Math.abs(l.x - x) < 0.01)).toBe(true);
        },
      ),
      { numRuns: 300 },
    );
  });
});
