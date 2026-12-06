// Round 18 DX/SRE: a line's x column is numbers (`ArrayLike<number>`), and spec 3.5 AX103 is the answer to an x
// that is not a finite number: "x positions cannot have gaps", error state. The line driver folds its "is x
// already increasing?" check into the first value scan, and that check compared with `>`, which also orders
// Dates (by time), bigints, and strings (by spelling). So a column of `Date` objects, or of the year strings a
// CSV parser returns, was certified as sorted numbers and drawn — with "No data" for every x in the summary
// and the table, a `'2020' + 1 = '20201'` domain for a single point, and a bare TypeError for bigints — while
// the very same column in any other order (or `'98','99','100'`, which spelling does not sort) was refused.
// Expected values below follow the option type and spec 3.5; none are pasted from a run.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { lineDriver, type LineOptions } from "../src/charts/line";
import type { Diagnostic } from "../src/shell/contracts";

function prepare(x: unknown, values: ArrayLike<number>) {
  const heard: Diagnostic[] = [];
  const options = { data: { x, series: [{ name: "A", values }] } } as unknown as LineOptions;
  const result = lineDriver.prepare(options, { report: (d) => heard.push(d) });
  return { result, heard };
}

/** What spec 3.5 asks for when x[index] is not a finite number: one AX103 error on x, and no chart state. */
function expectRefused(x: unknown, values: ArrayLike<number>, index: number) {
  const { result, heard } = prepare(x, values);
  expect(result.ok).toBe(false);
  expect(heard.map((d) => [d.code, d.severity, d.field, d.index])).toEqual([
    ["AX103", "error", "x", index],
  ]);
}

const day = (n: number) => new Date(Date.UTC(2026, 0, n));
const Y4 = [10, 22, 18, 30];

describe("line: an x column that is not numbers is refused whatever order it arrives in", () => {
  const columns: readonly (readonly [string, unknown, ArrayLike<number>, number])[] = [
    ["Date objects, oldest first", [day(1), day(2), day(3), day(4)], Y4, 0],
    ["year strings from a CSV", ["2019", "2020", "2021", "2022"], Y4, 0],
    ["one year string", ["2020"], [5], 0],
    ["one Date", [day(1)], [5], 0],
    ["a string among numbers", [1, "2", 3, 4], Y4, 1],
    ["bigints", [1n, 2n, 3n, 4n], Y4, 0],
    ["a BigInt64Array", BigInt64Array.from([1n, 2n, 3n, 4n]), Y4, 0],
    ["booleans", [false, true], [1, 2], 0],
    ["objects with valueOf", [{ valueOf: () => 1 }, { valueOf: () => 2 }], [1, 2], 0],
    ["one-element arrays", [[1], [2], [3], [4]], Y4, 0],
  ];
  for (const [name, x, values, index] of columns) {
    it(`${name}: AX103 on x[${index}]`, () => expectRefused(x, values, index));
    // Typed values of at least four rows take the scan's unrolled branch, which checks x four at a time.
    if (values.length >= 4)
      it(`${name}, typed values: AX103 on x[${index}]`, () =>
        expectRefused(x, Float64Array.from(values), index));
  }

  it("gives one verdict for a column and its reverse (Dates, decimal strings, bigints)", () => {
    const spellings: readonly ((v: number) => unknown)[] = [(v) => new Date(v), String, BigInt];
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.integer({ min: 0, max: 4_000_000 }), { minLength: 1, maxLength: 40 }),
        fc.constantFrom(...spellings),
        fc.boolean(),
        (numbers, spell, typed) => {
          const rising = numbers.slice().sort((a, b) => a - b);
          const y = typed ? new Float64Array(rising.length) : rising.map(() => 0);
          // Every element is the wrong type, so the first one in each order is the one named.
          expectRefused(rising.map(spell), y, 0);
          expectRefused(rising.slice().reverse().map(spell), y, 0);
        },
      ),
    );
  });
});

describe("line: increasing finite numbers are still certified in the one scan, without a sort order", () => {
  it("accepts any increasing finite column, plain or typed, with plain or typed values", () => {
    fc.assert(
      fc.property(
        // SameValueZero: the default (Object.is) treats 0 and -0 as distinct, and AX108 rightly refuses [0, -0] as a repeat.
        fc.uniqueArray(fc.double({ noNaN: true, noDefaultInfinity: true }), { maxLength: 40, comparator: "SameValueZero" }),
        fc.boolean(),
        fc.boolean(),
        (numbers, typedX, typedY) => {
          const rising = numbers.slice().sort((a, b) => a - b);
          const x = typedX ? Float64Array.from(rising) : rising;
          const y = typedY ? new Float64Array(rising.length) : rising.map(() => 0);
          const { result, heard } = prepare(x, y);
          expect(heard).toEqual([]);
          expect(result.ok).toBe(true);
          // null is "already in order": the borrowed column is read in place and no rank array is built.
          if (result.ok) expect(result.state.order).toBeNull();
        },
      ),
    );
  });

  it("accepts the other numeric typed columns", () => {
    for (const x of [
      Float32Array.of(1, 2, 3, 4),
      Int32Array.of(-2, 0, 5, 9),
      Uint8Array.of(1, 2, 3, 4),
    ]) {
      const { result, heard } = prepare(x, Y4);
      expect(heard).toEqual([]);
      expect(result.ok && result.state.order).toBeNull();
    }
  });

  it("still names the first x that is NaN or infinite", () => {
    expectRefused([1, 2, 3, Infinity], Y4, 3);
    expectRefused(Float64Array.of(1, 2, 3, Infinity), Float64Array.from(Y4), 3);
    expectRefused([1, NaN, 3, 4], Y4, 1);
    expectRefused([-Infinity, 2, 3, 4], Y4, 0);
  });
});
