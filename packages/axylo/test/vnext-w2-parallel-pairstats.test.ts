import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { pairStats, parallelDriver, type ParallelOptions } from "../src/charts/parallel";

const quiet = { report() {} };
const stateOf = (options: ParallelOptions) => {
  const prepared = parallelDriver.prepare(options, quiet);
  if (!prepared.ok) throw new Error("rejected");
  return prepared.state;
};

// Independent reference: sort the rows finite at both ends of each neighbouring pair.
const reference = (columns: number[][], rows: readonly number[]): number[] => {
  const out: number[] = [];
  const stat = (xs: number[]): number[] => {
    if (!xs.length) return [NaN, NaN, NaN];
    const sorted = [...xs].sort((x, y) => x - y),
      mid = sorted.length >> 1;
    return [
      sorted[0]!,
      sorted[sorted.length - 1]!,
      sorted.length & 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2,
    ];
  };
  for (let p = 0; p + 1 < columns.length; p++) {
    const keep = rows.filter(
      (r) => Number.isFinite(columns[p]![r]!) && Number.isFinite(columns[p + 1]![r]!),
    );
    out.push(
      ...stat(keep.map((r) => columns[p]![r]!)),
      ...stat(keep.map((r) => columns[p + 1]![r]!)),
    );
  }
  return out;
};

const same = (got: Float64Array, want: number[]): void => {
  expect(got.length).toBe(want.length);
  for (let i = 0; i < want.length; i++) {
    if (Number.isNaN(want[i]!)) expect(got[i]).toBeNaN();
    else expect(got[i]).toBeCloseTo(want[i]!, 9);
  }
};

const optionsOf = (columns: number[][], brush?: [number, number]): ParallelOptions => ({
  dimensions: columns.map((values, i) => ({ label: "D" + i, values })),
  brushes: brush ? { 0: brush } : undefined,
});

describe("pairStats single scratch buffer", () => {
  it("matches the reference on a gap-free table", () => {
    const columns = [
      [3, 1, 2, 9, 5],
      [10, 40, 30, 20, 25],
      [0.5, 0.1, 0.9, 0.3, 0.2],
    ];
    same(pairStats(stateOf(optionsOf(columns))), reference(columns, [0, 1, 2, 3, 4]));
  });
  it("matches the reference when a column has gaps", () => {
    const columns = [
      [3, NaN, 2, 9, 5, 4],
      [10, 40, Infinity, 20, 25, 1],
      [0.5, 0.1, 0.9, NaN, 0.2, 0.7],
    ];
    same(pairStats(stateOf(optionsOf(columns))), reference(columns, [0, 1, 2, 3, 4, 5]));
  });
  it("matches the reference on the brushed (indexed) path", () => {
    const columns = [
      [3, 1, 2, 9, 5, 4],
      [10, 40, 30, NaN, 25, 1],
      [0.5, 0.1, 0.9, 0.3, 0.2, 0.7],
    ];
    same(pairStats(stateOf(optionsOf(columns, [2, 5]))), reference(columns, [0, 2, 4, 5]));
  });
  it("holds for any table, any gaps and any brush (property)", () => {
    const cell = fc.oneof(fc.double({ min: -1e6, max: 1e6, noNaN: true }), fc.constant(NaN));
    fc.assert(
      fc.property(
        fc.integer({ min: 2, max: 5 }),
        fc.integer({ min: 1, max: 40 }),
        fc.double({ min: -1e6, max: 1e6, noNaN: true }),
        fc.double({ min: -1e6, max: 1e6, noNaN: true }),
        fc.boolean(),
        fc.infiniteStream(cell),
        (m, rows, a, b, brushed, stream) => {
          const it = stream[Symbol.iterator]();
          const columns = Array.from({ length: m }, () =>
            Array.from({ length: rows }, () => it.next().value as number),
          );
          const state = stateOf(
            optionsOf(columns, brushed ? [Math.min(a, b), Math.max(a, b)] : undefined),
          );
          const kept = Array.from({ length: rows }, (_, r) => r).filter(
            (r) =>
              !brushed || (columns[0]![r]! >= Math.min(a, b) && columns[0]![r]! <= Math.max(a, b)),
          );
          same(pairStats(state), reference(columns, kept));
        },
      ),
      { numRuns: 100 },
    );
  });
  it("reuses a larger scratch, grows a smaller one, and releases it on the microtask", async () => {
    const big = (n: number) =>
      optionsOf([
        Array.from({ length: n }, (_, i) => i),
        Array.from({ length: n }, (_, i) => n - i),
      ]);
    const first = pairStats(stateOf(big(64)));
    // A smaller render after a larger one must not read stale rows left in the longer buffer.
    same(
      pairStats(stateOf(big(8))),
      reference(
        [
          [0, 1, 2, 3, 4, 5, 6, 7],
          [8, 7, 6, 5, 4, 3, 2, 1],
        ],
        [0, 1, 2, 3, 4, 5, 6, 7],
      ),
    );
    same(
      pairStats(stateOf(big(200))),
      reference(
        [Array.from({ length: 200 }, (_, i) => i), Array.from({ length: 200 }, (_, i) => 200 - i)],
        Array.from({ length: 200 }, (_, i) => i),
      ),
    );
    expect(first[0]).toBe(0);
    await Promise.resolve();
    same(
      pairStats(stateOf(big(8))),
      reference(
        [
          [0, 1, 2, 3, 4, 5, 6, 7],
          [8, 7, 6, 5, 4, 3, 2, 1],
        ],
        [0, 1, 2, 3, 4, 5, 6, 7],
      ),
    );
  });
  it("labels a missing dimension by its position", () => {
    const state = stateOf({
      dimensions: [
        { label: undefined as unknown as string, values: [1, 2] },
        { label: null as unknown as string, values: [3, 4] },
      ],
    });
    expect(parallelDriver.readPoint(state, 0)?.text).toMatch(/, 1: /);
    expect(parallelDriver.readPoint(state, 1)?.text).toMatch(/, 2: /);
  });
});
