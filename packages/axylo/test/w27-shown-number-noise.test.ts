// Spec F6 for the shared formatter behind the polar, flow, funnel, hierarchy and parallel readouts: the full
// integer part, and the fraction with up to six digits not counting its leading zeros below one. Expected
// strings are the spec's own examples or plain decimal arithmetic, never the formatter's output.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { fastNumberFormatter, formatExact } from "../src/format/fast";

const shown = (value: number, locale?: string) => fastNumberFormatter(locale).format(value);

describe("fastNumberFormatter writes the F6 readout", () => {
  it("spells the spec's examples", () => {
    expect(shown(0.1 + 0.2)).toBe("0.3");
    expect(shown(123456.75)).toBe("123,456.75");
    expect(shown(0.000123456)).toBe("0.000123456");
  });

  it("drops the noise of everyday sums, products and differences", () => {
    expect(shown(1.1 * 3)).toBe("3.3");
    expect(shown(0.7 + 0.1)).toBe("0.8");
    expect(shown(4.35 * 100)).toBe("435");
    expect(shown(25 * 1.1)).toBe("27.5");
    expect(shown(-(0.1 + 0.2))).toBe("-0.3");
    expect(shown(60 * 1e-7)).toBe("0.000006");
    expect(shown(1234567.1 + 0.2)).toBe("1,234,567.3");
  });

  it("keeps integers, large values and non-numbers as they were", () => {
    expect(shown(0)).toBe("0");
    expect(shown(1234.5)).toBe("1,234.5");
    expect(shown(9007199254740991)).toBe("9,007,199,254,740,991");
    expect(shown(1e21)).toBe("1,000,000,000,000,000,000,000");
    expect(shown(Infinity)).toBe("∞");
    expect(shown(-Infinity)).toBe("-∞");
    expect(shown(NaN)).toBe("NaN");
  });

  it("never says minus zero", () => {
    expect(shown(-0)).toBe("0");
    expect(shown(-1e-9 * 0)).toBe("0");
  });

  it("rounds in the page locale too", () => {
    expect(shown(0.1 + 0.2, "de-DE")).toBe("0,3");
    expect(shown(1234567.1 + 0.2, "de-DE")).toBe("1.234.567,3");
  });

  it("a sum of thousandths reads as the thousandths it is (property)", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -1e6, max: 1e6 }),
        fc.integer({ min: -1e6, max: 1e6 }),
        (a, b) => {
          // (a + b) / 1000 is the double nearest the decimal; the sum of the two parts may sit an ulp away.
          expect(shown(a / 1000 + b / 1000)).toBe(shown((a + b) / 1000));
          expect(shown(a / 1000 + b / 1000)).not.toMatch(/\.\d{4,}/);
        },
      ),
      { numRuns: 500 },
    );
  });

  it("formatExact still keeps every digit, minus zero and infinity", () => {
    expect(formatExact(0.1 + 0.2)).toBe("0.30000000000000004");
    expect(formatExact(1234567.891)).toBe("1,234,567.891");
    expect(formatExact(-0)).toBe("-0");
    expect(formatExact(Infinity)).toBe("∞");
    expect(formatExact(-Infinity)).toBe("-∞");
    expect(formatExact(NaN)).toBe("NaN");
  });
});
