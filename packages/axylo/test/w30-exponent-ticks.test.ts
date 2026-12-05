// Spec F6: ticks may be compact. A value the double itself spells with an exponent (below 1e-6, from 1e21)
// keeps that exponent on its tick: six digits of mantissa in the chart's number style, `E`, the power of ten.
import { describe, expect, it } from "vitest";
import { formatExact, formatReadout, formatSig6, tickText } from "../src/format/fast.js";

describe("tickText", () => {
  it("writes mantissa, E and the power of ten for exponent-range values", () => {
    expect(tickText(1e-30, undefined, formatSig6)).toBe("1E-30");
    expect(tickText(1.25e-30, undefined, formatSig6)).toBe("1.25E-30");
    expect(tickText(-1.5e-7, undefined, formatSig6)).toBe("-1.5E-7");
    expect(tickText(1e21, undefined, formatSig6)).toBe("1E21");
    expect(tickText(2.5e30, undefined, formatSig6)).toBe("2.5E30");
    expect(tickText(5e-324, undefined, formatSig6)).toBe("5E-324");
  });

  it("uses the locale's decimal mark in the mantissa", () => {
    expect(tickText(1.25e-30, "de-DE", formatSig6)).toBe("1,25E-30");
  });

  it("rounds to six digits before it reads the exponent, so tick noise carries into the power", () => {
    // 9.999999999999999e-30 is the 1e-29 gridline one rounding step low.
    expect(tickText(9.999999999999999e-30, undefined, formatSig6)).toBe("1E-29");
    expect(tickText(1.5000000000000002e-30, undefined, formatSig6)).toBe("1.5E-30");
    // 9.9999996e-7 is 0.000001 to six digits: no exponent left to keep.
    expect(tickText(9.9999996e-7, undefined, formatSig6)).toBe("0.000001");
  });

  it("leaves every other value to the chart's own formatter", () => {
    for (const v of [0, -0, 1, 0.001, 0.000001, 1234.5, 1e20, NaN, Infinity, -Infinity])
      expect(tickText(v, undefined, formatSig6)).toBe(formatSig6(v));
    expect(tickText(1234.5, "de-DE", formatExact)).toBe(formatExact(1234.5, "de-DE"));
  });

  it("the readout past a hundred fraction places is still the six-digit exponent form", () => {
    expect(formatReadout(5e-300)).toBe("5E-300");
    expect(formatReadout(1.2345678e-200)).toBe("1.23457E-200");
    expect(formatReadout(-2.5e-150)).toBe("-2.5E-150");
  });
});
