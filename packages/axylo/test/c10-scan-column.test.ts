import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { scanColumn, type Extent } from "../src/charts/cartesian-core";

// The definition the fast path must match: gaps are the non-finite values, min/max the finite extremes with the
// first index on ties, a 32-block index entry packs (low << 10 | high) or -1 when the block holds a gap, and a
// 1024-superblock entry does the same with indices modulo 1024. x is sorted when strictly increasing and finite at the end.
function reference(
  values: ArrayLike<number>,
  n: number,
  blocks: boolean,
  x?: ArrayLike<number>,
): Extent {
  const small = n >>> 5;
  const index = blocks ? new Int32Array(small + (n >>> 10)) : undefined;
  let min = Infinity,
    max = -Infinity,
    gaps = 0;
  for (let i = 0; i < n; i++) {
    const v = values[i]!;
    if (!Number.isFinite(v)) gaps++;
    else {
      if (v < min) min = v;
      if (v > max) max = v;
    }
  }
  const pack = (start: number, end: number, mod: boolean): number => {
    let low = -1,
      high = -1;
    for (let i = start; i < end; i++) {
      const v = values[i]!;
      if (!Number.isFinite(v)) return -1;
      if (low < 0 || v < values[low]!) low = i;
      if (high < 0 || v > values[high]!) high = i;
    }
    return mod ? ((low & 1023) << 10) | (high & 1023) : ((low - start) << 10) | (high - start);
  };
  if (index) {
    for (let b = 0; b < small; b++) index[b] = pack(b * 32, b * 32 + 32, false);
    for (let s = 0; s < n >>> 10; s++) index[small + s] = pack(s * 1024, s * 1024 + 1024, true);
  }
  const out: Extent = { min, max, count: gaps, blocks: index };
  if (x) {
    let sorted = true,
      last = -Infinity;
    for (let i = 0; i < n; i++) {
      if (!(x[i]! > last)) sorted = false;
      last = x[i]!;
    }
    out.sorted = sorted && last < Infinity;
  }
  return out;
}

const value = fc.oneof(
  { weight: 6, arbitrary: fc.double({ noNaN: true, noDefaultInfinity: true }) },
  { weight: 3, arbitrary: fc.integer({ min: -3, max: 3 }) },
  { weight: 1, arbitrary: fc.constantFrom(NaN, Infinity, -Infinity, -0, 0) },
);

function check(values: Float64Array, blocks: boolean, x?: ArrayLike<number>): void {
  const got = scanColumn(values, values.length, blocks, undefined, x);
  const want = reference(values, values.length, blocks, x);
  expect(got.min).toBe(want.min);
  expect(got.max).toBe(want.max);
  expect(got.count).toBe(want.count);
  expect(got.sorted).toBe(want.sorted);
  expect(got.blocks ? [...got.blocks] : undefined).toEqual(
    want.blocks ? [...want.blocks] : undefined,
  );
}

describe("scanColumn IEEE-754 fast path", () => {
  it("matches the definition for any mix of finite, NaN and infinite values", () => {
    fc.assert(
      fc.property(fc.array(value, { maxLength: 2200 }), fc.boolean(), (list, blocks) => {
        check(Float64Array.from(list), blocks);
      }),
      { numRuns: 150 },
    );
  });

  it("matches the definition for unsorted, duplicate and infinite x", () => {
    fc.assert(
      fc.property(fc.array(fc.tuple(value, value), { maxLength: 300 }), (pairs) => {
        check(
          Float64Array.from(pairs, (p) => p[0]),
          true,
          Float64Array.from(pairs, (p) => p[1]),
        );
      }),
      { numRuns: 150 },
    );
  });

  it("handles leading, middle and trailing gaps, all-gap blocks, tails and superblocks", () => {
    const n = 2048 + 45;
    const ys = new Float64Array(n);
    for (let i = 0; i < n; i++) ys[i] = (i * 37) % 101;
    ys[0] = NaN;
    ys[500] = Infinity;
    ys[n - 1] = -Infinity;
    ys.fill(NaN, 64, 96);
    ys.fill(Infinity, 1056, 1088);
    const out = scanColumn(ys, n, true);
    expect(out.count).toBe(3 + 32 + 32);
    expect(out.min).toBe(0);
    expect(out.max).toBe(100);
    expect(out.blocks).toHaveLength((n >>> 5) + (n >>> 10));
    expect(out.blocks![0]).toBe(-1);
    expect(out.blocks![2]).toBe(-1);
    expect(out.blocks![33]).toBe(-1);
    // Both superblocks hold a gap; block 1 is clean.
    expect(out.blocks![n >>> 5]).toBe(-1);
    expect(out.blocks![(n >>> 5) + 1]).toBe(-1);
    expect(out.blocks![1]).not.toBe(-1);
    check(ys, true);

    const gapsOnly = new Float64Array(32).fill(NaN);
    const empty = scanColumn(gapsOnly, 32, true);
    expect(empty).toMatchObject({ min: Infinity, max: -Infinity, count: 32 });
    expect([...empty.blocks!]).toEqual([-1]);
    const infinite = scanColumn(new Float64Array(32).fill(-Infinity), 32, true);
    expect(infinite).toMatchObject({ min: Infinity, max: -Infinity, count: 32 });

    const constant = new Float64Array(1024).fill(7);
    const flat = scanColumn(constant, 1024, true);
    expect(flat).toMatchObject({ min: 7, max: 7, count: 0 });
    // Ties keep the first index, so every block packs (0, 0) and the superblock does too.
    expect([...flat.blocks!].every((b) => b === 0)).toBe(true);

    const rising = Float64Array.from({ length: 1024 }, (_, i) => i);
    const up = scanColumn(rising, 1024, true, undefined, rising);
    expect(up.sorted).toBe(true);
    expect(up.blocks![0]).toBe(31);
    expect(up.blocks![32]).toBe(1023);
    check(rising, true, rising);
  });
});

describe("scanColumn on plain and sparse arrays", () => {
  it("treats null, undefined, numeric strings and holes in a full block as gaps", () => {
    for (const bad of [null, undefined, "5", "hole"] as const) {
      const arr: unknown[] = Array.from({ length: 32 }, (_, i) => i + 1);
      if (bad === "hole") delete arr[7];
      else arr[7] = bad;
      const out = scanColumn(arr as ArrayLike<number>, 32, true);
      expect(out.count).toBe(1);
      expect(out.blocks![0]).toBe(-1);
      // Values 1..32 minus index 7 (value 8): the extremes stay numeric.
      expect(out.min).toBe(1);
      expect(out.max).toBe(32);
      expect(typeof out.min).toBe("number");
    }
  });

  it("finds a sparse hole at the indexing threshold exactly as below it", () => {
    for (const n of [65_535, 65_536]) {
      const arr: number[] = Array.from({ length: n }, (_, i) => i % 97);
      delete arr[1];
      const out = scanColumn(arr, n, true);
      expect(out.count).toBe(1);
      expect(out.min).toBe(0);
      expect(out.max).toBe(96);
      expect(out.blocks![0]).toBe(-1);
    }
  });
});
