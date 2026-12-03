import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import { kde, type KdeOptions } from "../../src/stats";

type Settings = Required<KdeOptions>;

/** Direct cosine coefficients and analytic cell means for the Gaussian reflected at both walls. */
function directSeries(sample: Float64Array, options: Settings) {
  const {
    bandwidth,
    clamp: [a, b],
    normalize,
    points,
  } = options;
  const sorted = sample.slice().sort();
  const lo = Math.max(a, sorted[0]! - bandwidth - bandwidth - bandwidth);
  const hi = Math.min(b, sorted[sorted.length - 1]! + bandwidth + bandwidth + bandwidth);
  const grid = Float64Array.from({ length: points }, (_, i) =>
    i === points - 1 ? hi : lo + (hi - lo) * (i / (points - 1)),
  );
  const angle = (x: number) => Math.PI * ((x - a) / (b - a));
  const scale = Math.PI * (bandwidth / (b - a));
  // Include harmonics through 64 so the comparison also covers the omitted Gaussian tail.
  const terms = new Float64Array(64);
  for (let i = 0; i < terms.length; i++) {
    const m = i + 1;
    let sum = 0;
    for (const x of sorted) sum += Math.cos(m * angle(x));
    terms[i] = ((2 * sum) / sorted.length) * Math.exp(-((m * scale) ** 2) / 2);
  }
  const density = grid.map((x, i) => {
    const left = angle(x / 2 + (grid[i - 1] ?? x) / 2);
    const right = angle(x / 2 + (grid[i + 1] ?? x) / 2);
    let sum = 1;
    for (let j = 0; j < terms.length; j++) {
      const m = j + 1;
      const cellMean =
        right === left
          ? Math.cos(m * left)
          : (Math.sin(m * right) - Math.sin(m * left)) / (m * (right - left));
      sum += terms[j]! * cellMean;
    }
    return Math.max(sum, 0);
  });
  let area = 0;
  for (let i = 1; i < points; i++) {
    area += ((density[i - 1]! + density[i]!) / 2) * (grid[i]! - grid[i - 1]!);
  }
  const divisor = normalize === "area" ? area : Math.max(...density);
  return { grid, density: density.map((y) => y / divisor) };
}

function checkSeries(sample: Float64Array, options: Settings) {
  const actual = kde(sample, options);
  const expected = directSeries(sample, options);
  expect(actual.grid).toEqual(expected.grid);
  let maxError = 0;
  for (let i = 0; i < actual.density.length; i++) {
    maxError = Math.max(maxError, Math.abs(actual.density[i]! - expected.density[i]!));
  }
  expect(maxError).toBeLessThan(1e-12);
}

const sampleCount = 4096;
let state = 12345;
function uniform() {
  state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
  return (state + 0.5) / 2 ** 32;
}
const normal = Float64Array.from(
  { length: sampleCount },
  () => Math.sqrt(-2 * Math.log(uniform())) * Math.cos(2 * Math.PI * uniform()),
);

describe("reflected KDE exact cosine series", () => {
  it("uses at most one sample cosine per retained value plus grid overhead", () => {
    const count = 10_000;
    const sample = Float64Array.from({ length: count }, (_, i) => i / (count - 1));
    const spy = vi.spyOn(Math, "cos");
    let calls: number;
    try {
      kde(sample, { bandwidth: 1 / 16, clamp: [0, 1] });
      calls = spy.mock.calls.length;
    } finally {
      spy.mockRestore();
    }
    expect(calls).toBeLessThanOrEqual(count + 100);
  });

  const ramp = Float64Array.from({ length: sampleCount }, (_, i) => i / (sampleCount - 1));
  const cases = [
    { name: "normal", sample: normal, clamp: [-8, 8], bandwidth: 1 },
    {
      name: "bimodal",
      sample: normal.map((x, i) => x / 4 + (i % 2 ? 1 : -1)),
      clamp: [-3, 3],
      bandwidth: 0.375,
    },
    { name: "skewed", sample: ramp.map((x) => 4 * x ** 5), clamp: [0, 4], bandwidth: 0.25 },
    {
      name: "tight support",
      sample: ramp.map((x) => 1.25 + x / 32),
      clamp: [1.25, 1.25 + 1 / 32],
      bandwidth: 1 / 512,
    },
    { name: "constant", sample: ramp.map(() => 0.25), clamp: [0, 1], bandwidth: 0.125 },
  ] as const;
  for (const { name, sample, clamp, bandwidth } of cases) {
    for (const normalize of ["area", "width"] as const) {
      it(`matches direct cosines for ${name} input with ${normalize} normalization`, () => {
        checkSeries(sample, { bandwidth, clamp, normalize, points: 129 });
      });
    }
  }

  it("uses point values where the cell edges round onto the same grid value", () => {
    const ulp = Number.EPSILON;
    checkSeries(Float64Array.of(1, 1 + ulp, 1 + 3 * ulp), {
      bandwidth: ulp,
      clamp: [1, 1 + 3 * ulp],
      normalize: "width",
      points: 4,
    });
  });

  it("agrees with the direct series across sample angles and bandwidths", () => {
    fc.assert(
      fc.property(
        fc.array(fc.double({ min: 0, max: 1, noNaN: true }), { minLength: 1, maxLength: 64 }),
        fc.double({ min: 1 / 16, max: 4, noNaN: true }),
        fc.constantFrom("area" as const, "width" as const),
        (sample, bandwidth, normalize) => {
          checkSeries(Float64Array.from(sample), {
            bandwidth,
            clamp: [0, 1],
            normalize,
            points: 63,
          });
        },
      ),
      { seed: 7214 },
    );
  });
});
