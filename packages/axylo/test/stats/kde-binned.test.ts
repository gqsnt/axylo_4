import { afterAll, describe, expect, it } from "vitest";
import { kde, violinData, type KdeOptions } from "../../src/stats";

import { densityOnGrid } from "../../src/stats/kde";
import { pairedTimings, violinFixture } from "./violin-benchmark";

type Sample = readonly (number | null)[];
type Settings = KdeOptions & { bandwidth: number };
const range = (n: number, f: (i: number) => number) => Array.from({ length: n }, (_, i) => f(i));

// Four-point Gauss-Legendre integration, independent of both production CDF/Simpson formulas.
// Split in bandwidth units so even a kernel inside a very wide grid cell is resolved.
const nodes = [1, -1].flatMap((sign) =>
  [1, -1].map((side) => ({
    position: side * Math.sqrt((3 + sign * 2 * Math.sqrt(6 / 5)) / 7),
    weight: (18 - sign * Math.sqrt(30)) / 36,
  })),
);
function mass(left: number, right: number): number {
  const u = Math.max(-39, left),
    v = Math.min(39, right);
  const parts = Math.ceil((v - u) * 4);
  let sum = 0;
  for (let i = 0; i < parts; i++) {
    const half = (v - u) / (2 * parts),
      mid = u + (2 * i + 1) * half;
    for (const { position, weight } of nodes) {
      const z = mid + position * half;
      sum += half * weight * Math.exp(-0.5 * z * z);
    }
  }
  return sum;
}

function reference(input: Sample, options: Settings) {
  const h = options.bandwidth,
    [a, b] = options.clamp ?? [-Infinity, Infinity];
  const finite = input.filter((x): x is number => typeof x === "number" && Number.isFinite(x));
  const sample = finite.filter((x) => x >= a && x <= b).sort((x, y) => x - y);
  const n = sample.length,
    min = sample[0]!,
    max = sample[n - 1]!;
  const lo = Math.max(a, min - 3 * h),
    hi = Math.min(b, max + 3 * h);
  const points = options.points ?? 128;
  const grid = Float64Array.from(range(points, (k) => lo + (k / (points - 1)) * (hi - lo)));
  grid[points - 1] = hi;
  const quantile = (p: number) => {
    const rank = p * (n - 1),
      i = Math.floor(rank),
      frac = rank - i;
    return (1 - frac) * sample[i]! + frac * sample[Math.ceil(rank)]!;
  };
  // The fixtures are dyadic, and all their sums fit exactly in a double.
  const summary = {
    n,
    missing: input.length - finite.length,
    outside: finite.length - n,
    min,
    q1: quantile(0.25),
    median: quantile(0.5),
    q3: quantile(0.75),
    max,
    mean: sample.reduce((s, x) => s + x, 0) / n,
  };

  const images = new Map<number, number>();
  const add = (x: number) => images.set(x, (images.get(x) ?? 0) + 1);
  const span = b - a,
    narrow = span / h <= 16.6;
  for (const x of sample) {
    if (narrow) {
      // The infinite reflected image sum agrees with the cosine series. Beyond 39h exp underflows.
      const periods = Math.ceil((39 * h) / (2 * span)) + 1;
      for (let m = -periods; m <= periods; m++) {
        add(x + 2 * m * span);
        add(2 * a - x + 2 * m * span);
      }
    } else {
      add(x);
      if (Number.isFinite(a)) add(2 * a - x);
      if (Number.isFinite(b)) add(2 * b - x);
    }
  }
  const density = grid.map((y, k) => {
    const left = (grid[k - 1] ?? y) / 2 + y / 2,
      right = (grid[k + 1] ?? y) / 2 + y / 2;
    let sum = 0;
    for (const [x, count] of images) {
      const u = (left - x) / h,
        v = (right - x) / h;
      // REACH selects whole cells. A straddling cell keeps all of its mass, including the far edge.
      if (narrow || (u < 8.3 && v > -8.3)) sum += count * mass(u, v);
    }
    return sum / (right - left);
  });
  const area = density.reduce(
    (sum, y, k) => (k ? sum + ((y + density[k - 1]!) * (grid[k]! - grid[k - 1]!)) / 2 : sum),
    0,
  );
  const divisor = options.normalize === "width" ? Math.max(...density) : area;
  return { summary, grid, density: density.map((y) => y / divisor) };
}

const ramp = range(2048, (i) => (i % 1024) / 256);
const cases: { name: string; sample: Sample; settings: Settings; zeros?: boolean }[] = [
  { name: "skewed", sample: ramp.map((x) => x * x), settings: { bandwidth: 0.5 } },
  {
    name: "bimodal",
    sample: ramp.map((x, i) => (i % 2 ? 1.5 : -1.5) + x / 8),
    settings: { bandwidth: 0.25 },
  },
  {
    name: "separated modes with a reach boundary and exact zeros",
    sample: ramp.map((x, i) => (i % 2 ? 9 : -9) + x / 16),
    settings: { bandwidth: 0.5 },
    zeros: true,
  },
  {
    name: "bandwidth below a grid step",
    sample: ramp,
    settings: { bandwidth: 1 / 512, points: 48 },
  },
  {
    name: "one reflecting wall outside the grid",
    sample: ramp,
    settings: { bandwidth: 0.25, clamp: [-1, Infinity] },
  },
  {
    name: "upper wall and discarded observations",
    sample: [...ramp, NaN, null, Infinity, 5],
    settings: { bandwidth: 0.125, clamp: [-Infinity, 3] },
  },
  {
    name: "two reflecting walls",
    sample: ramp,
    settings: { bandwidth: 0.125, clamp: [1 / 8, 3.5] },
  },
  {
    name: "multiple reflections on a tight support",
    sample: ramp,
    settings: { bandwidth: 2, clamp: [0, 4] },
  },
  {
    name: "large periodic sample",
    sample: range(32768, (i) => ((i * 977) % 2048) / 1024 - 1),
    settings: { bandwidth: 0.125 },
  },
];

describe("large-sample Gaussian cell means", () => {
  let worst = 0,
    exactZeros = 0;
  afterAll(() =>
    console.info(
      `Gaussian quadrature: max relative error ${worst}, ${exactZeros} exact zero cells`,
    ),
  );
  for (const { name, sample, settings, zeros } of cases) {
    for (const normalize of ["area", "width"] as const) {
      it(`${name}, ${normalize}`, () => {
        const options = { ...settings, normalize };
        const actual = kde(sample, options),
          exact = reference(sample, options);
        expect(actual.grid).toEqual(exact.grid);
        expect(actual.bandwidth).toBe(options.bandwidth);
        expect(actual.summary).toEqual(exact.summary);
        let maxRelative = 0,
          zeroCount = 0;
        exact.density.forEach((y, k) => {
          if (y === 0) {
            expect(actual.density[k]).toBe(0);
            zeroCount++;
          } else {
            maxRelative = Math.max(maxRelative, Math.abs(actual.density[k]! / y - 1));
          }
        });
        worst = Math.max(worst, maxRelative);
        exactZeros += zeroCount;
        if (zeros) expect(zeroCount).toBeGreaterThan(0);
        expect(maxRelative).toBeLessThan(1e-4);
      });
    }
  }

  it("keeps the exact Silverman bandwidth and summary of a symmetric dyadic sample", () => {
    const sample = range(4097, (i) => (i - 2048) / 2048);
    // For -m,...,m divided by m, unbiased variance is (m+1)(2m+1)/(6m²).
    const m = 2048,
      sd = Math.sqrt(((m + 1) * (2 * m + 1)) / (6 * m * m));
    const h = 0.9 * sd * sample.length ** -0.2;
    const result = kde(sample);
    expect(result.bandwidth).toBe(h);
    expect(result.summary).toEqual({
      n: sample.length,
      min: -1,
      max: 1,
      q1: -0.5,
      median: 0,
      q3: 0.5,
      mean: 0,
      missing: 0,
      outside: 0,
    });
    const lo = -1 - h - h - h,
      hi = 1 + h + h + h;
    expect(result.grid).toEqual(
      Float64Array.from({ length: 128 }, (_, k) => (k === 127 ? hi : lo + (k / 127) * (hi - lo))),
    );
  });
});

it("preserves stored-edge geometry when a large sample's clamp spans only a few ulps", () => {
  const lo = 1.25,
    hi = lo + 3 * Number.EPSILON,
    h = Number.EPSILON / 16;
  const values = Float64Array.from(
    { length: 1024 },
    (_, i) => lo + (i % 4) * Number.EPSILON,
  ).sort();
  for (const peak of [false, true]) {
    const result = kde(values, {
      bandwidth: h,
      clamp: [lo, hi],
      points: 4,
      normalize: peak ? "width" : "area",
    });
    expect(result.grid).toEqual(
      Float64Array.of(lo, lo + Number.EPSILON, lo + 2 * Number.EPSILON, hi),
    );
    expect(result.density).toEqual(densityOnGrid(values, h, lo, hi, lo, hi, 4, peak, false)[1]);
  }
});

it("evaluates ten 5,000-sample KDEs at least eight times faster than direct cell integration", () => {
  const data = violinFixture();
  const { columns } = data;
  const groups = Array.from({ length: 10 }, (_, g) => {
    const sample = Float64Array.from({ length: 5000 }, (_, i) => columns.v[10 * i + g]!).sort();
    const { grid, bandwidth } = kde(sample);
    return { sample, h: bandwidth, lo: grid[0]!, hi: grid[grid.length - 1]! };
  });
  // Give the direct evaluator its sorted samples, grid and h up front. The public transform
  // has to do the grouping, sorting and summarization on the clock as well.
  const direct = () => {
    for (const { sample, h, lo, hi } of groups)
      densityOnGrid(sample, h, lo, hi, -Infinity, Infinity, 128, false, false);
  };
  const { before, after } = pairedTimings(
    direct,
    () => violinData(data, { group: "g", value: "v" }),
    5,
    9,
  );
  console.info(`KDE medians: direct ${before.toFixed(2)} ms, violinData ${after.toFixed(2)} ms`);
  expect(before / after).toBeGreaterThanOrEqual(8);
}, 60_000);
