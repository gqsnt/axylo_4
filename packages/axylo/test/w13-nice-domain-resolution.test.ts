import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { domainOf, niceDomain } from "../src/charts/cartesian-core.js";

// A value domain exists to place every datum inside the plot: it must contain the data it was built from and
// have a width, or the projection divides by zero and the marks are written as NaN.
const contains = ([lo, hi]: readonly [number, number], min: number, max: number): void => {
  expect(lo).toBeLessThanOrEqual(min);
  expect(hi).toBeGreaterThanOrEqual(max);
  expect(hi).toBeGreaterThan(lo);
};

describe("niceDomain keeps the data inside a domain that has a width", () => {
  it("values one rounding step apart (0.7 + 0.2 + 0.1 against 1) do not collapse the domain", () => {
    const sum = 0.7 + 0.2 + 0.1;
    expect(sum).toBe(0.9999999999999999);
    contains(niceDomain(sum, 1, 5), sum, 1);
    contains(domainOf(sum, 1), sum, 1);
  });

  it("neighbouring doubles at a large magnitude do not collapse the domain", () => {
    contains(niceDomain(1e15, 1e15 + 0.125, 5), 1e15, 1e15 + 0.125);
    contains(domainOf(1e15, 1e15 + 0.125), 1e15, 1e15 + 0.125);
  });

  it("for any two distinct finite values the domain contains both and has a width", () => {
    const value = fc
      .double({ min: -1e300, max: 1e300, noNaN: true, noDefaultInfinity: true })
      // Subnormal magnitudes are outside this property: their step underflows before the lattice is reached.
      .filter((v) => v === 0 || Math.abs(v) >= 1e-300);
    fc.assert(
      fc.property(value, value, (a, b) => {
        fc.pre(a !== b);
        const min = Math.min(a, b),
          max = Math.max(a, b);
        contains(niceDomain(min, max, 5), min, max);
      }),
      { numRuns: 2000 },
    );
  });

  it("for any value and its next representable neighbour the domain contains both and has a width", () => {
    const value = fc.double({ min: 1e-300, max: 1e300, noNaN: true, noDefaultInfinity: true });
    const next = (v: number): number => {
      const view = new DataView(new ArrayBuffer(8));
      view.setFloat64(0, v);
      view.setBigUint64(0, view.getBigUint64(0) + 1n);
      return view.getFloat64(0);
    };
    fc.assert(
      fc.property(value, fc.boolean(), (v, negative) => {
        const a = negative ? -next(v) : v,
          b = negative ? -v : next(v);
        contains(niceDomain(a, b, 5), a, b);
      }),
      { numRuns: 2000 },
    );
  });

  it("an ordinary range keeps its whole-step domain", () => {
    // Step 5 for 3..22 over five intervals: floor(3 / 5) * 5 = 0 and ceil(22 / 5) * 5 = 25.
    expect(niceDomain(3, 22, 5)).toEqual([0, 25]);
    expect(niceDomain(10, 30, 5)).toEqual([10, 30]);
  });
});
