import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { SERIES_PAINT } from "../src/charts/basic-core";
import { inkOn } from "../src/charts/polar-core";
import { DARK, LIGHT } from "../src/theme/palette";
import { paletteInk, schemeInks, slotInkRatio, wcagRatio } from "./palette-ink";

describe("label ink on a default palette slot without contrast-color()", () => {
  it.each([0, 1, 2, 3, 4, 5, 6, 7])(
    "slot %i reaches 4.5:1 on the color each scheme paints",
    (slot) => {
      const ink = inkOn(SERIES_PAINT[slot]!)!;
      expect(ink).toBe(paletteInk(slot));
      const [light, dark] = schemeInks(ink);
      expect(wcagRatio(light, LIGHT.series[slot]!)).toBeGreaterThanOrEqual(4.5);
      expect(wcagRatio(dark, DARK.series[slot]!)).toBeGreaterThanOrEqual(4.5);
    },
  );

  it("for any wrapping of a default slot paint, the ink is the slot's", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 7 }), fc.boolean(), (slot, forced) => {
        const paint = forced
          ? `var(--axylo-forced-series, ${SERIES_PAINT[slot]})`
          : SERIES_PAINT[slot]!;
        expect(slotInkRatio(inkOn(paint)!, slot)).toBeGreaterThanOrEqual(4.5);
      }),
    );
  });

  it("reads a three-digit hex as its six-digit color", () => {
    expect(inkOn("#fff")).toBe("#111827");
    expect(inkOn("#000")).toBe("#ffffff");
    expect(inkOn("var(--brand, #fc0)")).toBe(inkOn("#ffcc00"));
    expect(inkOn("var(--brand-default-series-1, #fc0)")).toBe(inkOn("#ffcc00"));
  });

  it("for any literal color, the ink is one hex that reaches 4.5:1 on it", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 0xffffff }), (n) => {
        const hex = "#" + n.toString(16).padStart(6, "0");
        const ink = inkOn(hex)!;
        expect(["#ffffff", "#111827", "#000000"]).toContain(ink);
        expect(wcagRatio(ink, hex)).toBeGreaterThanOrEqual(4.5);
      }),
    );
  });
});
