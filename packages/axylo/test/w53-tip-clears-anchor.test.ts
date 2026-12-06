import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { beside } from "../src/features/readout";
import { AXYLO_FEEL_READOUT_CSS } from "../src/theme/feel-css";

// The widest readout the stylesheet allows in a stage `span` px wide, from the shared readout rule's max-width.
function maxTipWidth(span: number): number {
  const rule = /\.axylo-tooltip, \.axylo-readout \{[^}]*?max-width:min\(([^)]*)\)/.exec(
    AXYLO_FEEL_READOUT_CSS,
  );
  expect(rule).not.toBeNull();
  // Each argument is "<n>px", "<n>%" or "<n>% - <n>px".
  const terms = rule![1]!.split(",").map((term) => {
    const [, value, unit, less = "0"] = /^\s*([\d.]+)(px|%)(?: - ([\d.]+)px)?\s*$/.exec(term)!;
    return (unit === "%" ? (span * +value!) / 100 : +value!) - +less;
  });
  return Math.min(...terms);
}

// A readout too wide to sit beside the hovered mark is clamped over it: on a 320 px phone a 200 px readout over a
// mid-plot point covers the point and catches the pointer, so the marks under it can no longer be hovered. When
// the readout is also taller than half the stage (8 rows in a 240 px chart), no vertical placement clears it either.
describe("W53 readout never covers the hovered mark horizontally", () => {
  it("leaves the 12 px gap beside any anchor for any readout the stylesheet allows (non-strip stages)", () => {
    fc.assert(
      fc.property(
        // Stages narrower than 200 px use the full-width strip, which this rule does not size.
        fc.integer({ min: 200, max: 1400 }),
        fc.double({ min: 0, max: 1, noNaN: true }),
        fc.double({ min: 0, max: 1, noNaN: true }),
        (span, at01, size01) => {
          const size = maxTipWidth(span) * size01;
          const at = span * at01;
          const x = beside(at, size, span);
          expect(x).toBeGreaterThanOrEqual(0);
          expect(x + size).toBeLessThanOrEqual(span + 1e-9);
          // Clear of the anchor by the mouse gap on one side or the other.
          expect(x + size <= at - 12 + 1e-9 || x >= at + 12 - 1e-9).toBe(true);
        },
      ),
    );
  });

  it("caps a 320 px phone readout at 148 px so a mid-plot point keeps a side", () => {
    expect(maxTipWidth(320)).toBe(148);
    // Wide stages keep the 320 px ceiling.
    expect(maxTipWidth(1400)).toBe(320);
    const x = beside(160, maxTipWidth(320), 320);
    expect(x).toBe(172);
  });
});
