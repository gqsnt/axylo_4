// C18: the two helpers behind the ridgeline/horizon path diet and the stats sort.
// Expected values come from their contracts: reduceColumns keeps, per pixel column of each gap-free run, the
// first, lowest, highest and last original point in source order; sortDoubles equals Float64Array.prototype.sort.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { COLUMNS_PER_PIXEL, reduceColumns, reducible } from "../src/charts/column-reduce.js";
import { sortDoubles } from "../src/stats/kde.js";
import { summarizeBox } from "../src/stats.js";

interface Group {
  first: number;
  last: number;
  low: number;
  high: number;
  size: number;
}

/** Naive reference: one group per (gap-free run, pixel column), from the full data. */
function groups(px: ArrayLike<number>, v: ArrayLike<number>, count: number): Group[] {
  const out: Group[] = [];
  let key = NaN,
    open: Group | null = null;
  for (let i = 0; i < count; i++) {
    const value = v[i]!;
    if (!Number.isFinite(value)) {
      open = null;
      continue;
    }
    const column = Math.floor(px[i]! * COLUMNS_PER_PIXEL);
    if (!open || column !== key) {
      out.push((open = { first: value, last: value, low: value, high: value, size: 0 }));
      key = column;
    }
    open.last = value;
    open.low = Math.min(open.low, value);
    open.high = Math.max(open.high, value);
    open.size++;
  }
  return out;
}

const polyline = fc.array(
  fc.tuple(
    fc.double({ min: 0, max: 3, noNaN: true }),
    fc.oneof(
      { weight: 8, arbitrary: fc.double({ min: -1e6, max: 1e6, noNaN: true }) },
      { weight: 1, arbitrary: fc.constantFrom(NaN, Infinity, -Infinity) },
    ),
  ),
  { maxLength: 400 },
);

describe("C18 reduceColumns", () => {
  it("keeps every column's first, last and vertical extent, and only original points in order", () => {
    fc.assert(
      fc.property(polyline, (points) => {
        const count = points.length,
          px = new Float64Array(count),
          v = new Float64Array(count);
        let x = 0;
        for (const [i, [step, value]] of points.entries()) {
          px[i] = x += step;
          v[i] = value;
        }
        const fullX = px.slice(),
          fullV = v.slice(),
          before = groups(fullX, fullV, count);
        const kept = reduceColumns(px, v, count),
          after = groups(px, v, kept);
        expect(after.map(({ size, ...extent }) => extent)).toEqual(
          before.map(({ size, ...extent }) => extent),
        );
        for (const group of after) expect(group.size).toBeLessThanOrEqual(4);
        // Subsequence of the originals: walk the full data once.
        let at = 0;
        for (let k = 0; k < kept; k++) {
          if (!Number.isFinite(v[k]!)) continue;
          while (at < count && !(fullX[at] === px[k] && Object.is(fullV[at], v[k]))) at++;
          expect(at).toBeLessThan(count);
          at++;
        }
      }),
      { numRuns: 300 },
    );
  });

  it("bounds a dense zigzag by four points per column", () => {
    const count = 100_000,
      width = 400,
      px = new Float64Array(count),
      v = new Float64Array(count);
    for (let i = 0; i < count; i++) {
      px[i] = (i / (count - 1)) * width;
      v[i] = i % 2 ? 1 : -1;
    }
    expect(reducible(count, width)).toBe(true);
    expect(reducible(4 * COLUMNS_PER_PIXEL * width, width)).toBe(false);
    const kept = reduceColumns(px, v, count);
    expect(kept).toBeLessThanOrEqual(4 * (COLUMNS_PER_PIXEL * width + 1));
    expect(Math.min(...v.subarray(0, kept))).toBe(-1);
    expect(Math.max(...v.subarray(0, kept))).toBe(1);
  });
});

describe("C18 sortDoubles", () => {
  const shapes: readonly ((u: number, w: number) => number)[] = [
    (u) => u ** 3 * 100,
    (u) => (u - 0.5) * 1e6,
    (u) => Math.floor(u * 1000),
    (u, w) => (w < 0.5 ? -1 : 1) * 2 ** (u * 2000 - 1000),
    (u, w) => (w < 0.3 ? (u < 0.5 ? -0 : 0) : u - 0.5),
    (u, w) =>
      w < 0.01
        ? u < 0.5
          ? -Number.MAX_VALUE
          : Number.MAX_VALUE
        : w < 0.02
          ? Number.MIN_VALUE * (u < 0.5 ? -1 : 1)
          : u,
  ];
  it("matches the native typed-array sort bit for bit above and below the radix cutoff", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 2 ** 31 - 1 }),
        fc.nat(shapes.length - 1),
        fc.constantFrom(0, 1, 100, 32767, 32768, 50_001),
        (seed, shape, n) => {
          const next = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
          const values = Float64Array.from({ length: n }, () => shapes[shape]!(next(), next()));
          const expected = values.slice().sort(),
            got = sortDoubles(values.slice());
          let differs = -1;
          for (let i = 0; i < n && differs < 0; i++)
            if (!Object.is(expected[i], got[i])) differs = i;
          expect(differs).toBe(-1);
        },
      ),
      { numRuns: 40 },
    );
  });

  it("sorts a view that starts inside its buffer", () => {
    const n = 40_000,
      whole = Float64Array.from({ length: n + 3 }, (_, i) => ((i * 7919) % 10007) - 5000.5),
      view = whole.subarray(3);
    const expected = view.slice().sort();
    expect(Array.from(sortDoubles(view))).toEqual(Array.from(expected));
    expect(whole[0]).toBe(-5000.5);
  });

  it("orders negative subnormals and −0 when all values share the high digit", () => {
    const count = 32768;
    const values = Float64Array.from({ length: count }, (_, i) => -i * Number.MIN_VALUE);
    expect(sortDoubles(values)).toBe(values);
    expect(values[0]).toBe((1 - count) * Number.MIN_VALUE);
    expect(values[count - 1]).toBe(-0);
    expect(values.every((value, i) => !i || values[i - 1]! <= value)).toBe(true);
  });

  it("gives a large box summary its spec values", () => {
    // 0..99999 shuffled by a fixed stride (coprime to n): R-7 quartiles of 0..n-1 are p * (n - 1).
    const n = 100_000,
      values = Float64Array.from({ length: n }, (_, i) => (i * 37_337) % n);
    const box = summarizeBox(values);
    expect([box.min, box.q1, box.median, box.q3, box.max]).toEqual([
      0, 24999.75, 49999.5, 74999.25, 99999,
    ]);
    expect(box.mean).toBe(49999.5);
    expect(box.outliers.length).toBe(0);
  });
});
