import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { bubbleDriver } from "../src/charts/bubble";
import { scatterDriver } from "../src/charts/scatter";
import type { ChartDriver, SyncKey } from "../src/shell/contracts";

function prepareResolver<O, S, P>(driver: ChartDriver<O, S, P>, options: NoInfer<O>) {
  const result = driver.prepare(options, { report() {} });
  if (!result.ok || !driver.resolveKey) throw new Error("Expected a chart with keyed lookup");
  const resolve = driver.resolveKey;
  return Object.assign(
    (key: SyncKey, seriesIndex?: number) => resolve(result.state, key, seriesIndex),
    { state: result.state },
  );
}

const row = fc.record({
  x: fc.oneof(fc.integer({ min: -3, max: 3 }), fc.double(), fc.constant(-0)),
  y: fc.oneof(fc.integer({ min: -3, max: 3 }), fc.double(), fc.constant(-0)),
  size: fc.constantFrom(0, 1, 4, -1, NaN, Infinity),
  label: fc.constantFrom("A", "B", "C", ""),
});
const clouds = fc.array(fc.array(row, { maxLength: 20 }), { maxLength: 4 });

describe("scatter and bubble numeric key resolution", () => {
  it("uses distance in double precision even when distinct coordinates tie after subtraction", () => {
    const options = {
      series: [
        { x: [2e16, -1, 1], y: [3, 5, 1], size: [1, 1, 1] },
        { x: [0, -0], y: [3, 1], size: [1, 1] },
      ],
    };
    for (const resolve of [
      prepareResolver(scatterDriver, options),
      prepareResolver(bubbleDriver, options),
    ]) {
      // The sorted ranks are -1, -0, 0, 1, 2e16. All five are distance 1e16.
      expect(resolve(1e16)).toBe(0);
      expect(resolve(1e16, 0)).toBe(4);
      expect(resolve(1e16, 1)).toBe(2);
      expect(resolve(-0)).toBe(1);
      expect(resolve(0, 0)).toBe(1);
      expect(resolve(0, 1)).toBe(2);
      expect(resolve(-2)).toBe(-1);
      expect(resolve(NaN)).toBe(-1);
      expect(resolve(Infinity)).toBe(-1);
    }
  });

  it("keeps x/y/source order, preferred series and label fallback for any generated cloud", () => {
    fc.assert(
      fc.property(
        clouds,
        fc.oneof(
          fc.double(),
          fc.integer({ min: -6, max: 6 }),
          fc.constantFrom("", "A", "B", "absent"),
        ),
        fc.option(fc.oneof(fc.integer({ min: -1, max: 5 }), fc.constantFrom(1.75, NaN, Infinity)), {
          nil: undefined,
        }),
        (samples, key, preference) => {
          const series = samples.map((rows) => ({
            x: Float64Array.from(rows, (point) => point.x),
            y: Float64Array.from(rows, (point) => point.y),
            size: Float64Array.from(rows, (point) => point.size),
            labels: rows.map((point) => point.label),
          }));
          const ordered = samples
            .flatMap((rows, seriesIndex) => rows.map((point) => ({ ...point, seriesIndex })))
            .filter(({ x, y }) => Number.isFinite(x) && Number.isFinite(y))
            .sort((a, b) => a.x - b.x || a.y - b.y);
          const preferred =
            preference === undefined
              ? -1
              : Math.min(
                  series.length - 1,
                  Math.max(0, Number.isFinite(preference) ? Math.floor(preference) : 0),
                );
          for (const [resolve, points] of [
            [prepareResolver(scatterDriver, { series }), ordered],
            [
              prepareResolver(bubbleDriver, { series }),
              ordered.filter(({ size }) => size >= 0 && Number.isFinite(size)),
            ],
          ] as const) {
            let expected = -1;
            if (typeof key === "string") {
              const matches = points
                .map((point, index) => ({ point, index }))
                .filter(({ point }) => point.label === key);
              expected =
                (matches.find(({ point }) => point.seriesIndex === preferred) ?? matches[0])
                  ?.index ?? -1;
            } else if (points.length && key >= points[0]!.x && key <= points.at(-1)!.x) {
              const distances = points.map(({ x }) => Math.abs(x - key));
              const closest = Math.min(...distances);
              expected = distances.indexOf(closest);
              for (let i = points.length - 1; i >= 0; i--) {
                if (points[i]!.seriesIndex === preferred && distances[i] === closest) {
                  expected = i;
                  break;
                }
              }
            }
            expect(resolve(key, preference)).toBe(expected);
          }
        },
      ),
      { numRuns: 1000 },
    );
  });

  it("reads only logarithmically many values from a borrowed million-point column", () => {
    const count = 1_000_000;
    const values = Float64Array.from({ length: count }, (_, i) => 2 * i);
    let reads = 0;
    const x = new Proxy<ArrayLike<number>>(
      { length: count },
      {
        get(target, key, receiver) {
          if (typeof key === "string" && /^\d+$/.test(key)) {
            reads++;
            return values[+key];
          }
          return Reflect.get(target, key, receiver);
        },
      },
    );
    const options = {
      series: [{ x, y: new Float64Array(count), size: new Float64Array(count).fill(1) }],
    };
    for (const resolve of [
      prepareResolver(scatterDriver, options),
      prepareResolver(bubbleDriver, options),
    ]) {
      for (const index of [0, 87_000, 900_000, count - 2]) {
        reads = 0;
        expect(resolve(2 * index, 0)).toBe(index);
        expect(resolve(2 * index + 1)).toBe(index);
        expect(resolve(2 * index + 1, 0)).toBe(index + 1);
        // Three searches halve the rank range on every step, plus constant endpoint and tie checks.
        expect(reads).toBeLessThan(3 * (3 * Math.ceil(Math.log2(count)) + 8));
      }
      expect(resolve.state.series[0]!.x).toBe(x);
      expect(resolve.state.order).toBeNull();
      expect(resolve.state.rowAt).toBeNull();
      expect(resolve.state.seriesAt).toBeNull();
    }
  });
});
