import { describe, expect, it } from 'vitest';
import { densityOnGrid, sortDoubles } from '../../src/stats/kde';

// Deterministic normal sample (Box–Muller over a fixed LCG) so expectations do not depend on Math.random.
function normals(n: number, mean: number, seed: number): number[] {
  let s = seed >>> 0;
  const u = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) + 0.5) / 2 ** 32;
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push(mean + Math.sqrt(-2 * Math.log(u())) * Math.cos(2 * Math.PI * u()));
  return out;
}

function compare(values: number[], h: number, a = -Infinity, b = Infinity) {
  const sample = sortDoubles(Float64Array.from(values));
  const lo = Math.max(a, sample[0]! - 3 * h), hi = Math.min(b, sample[sample.length - 1]! + 3 * h);
  const [, fast] = densityOnGrid(sample, h, lo, hi, a, b, 128, false, true);
  const [, exact] = densityOnGrid(sample, h, lo, hi, a, b, 128, false, false);
  let worst = 0;
  for (let k = 0; k < 128; k++) {
    // An exact zero must stay an exact zero; anything else must be within the binned accuracy bound.
    expect(fast[k] === 0).toBe(exact[k] === 0);
    if (exact[k]! > 0) worst = Math.max(worst, Math.abs(fast[k]! - exact[k]!) / exact[k]!);
  }
  return worst;
}

describe('binned KDE keeps the fast path on sparse cells', () => {
  const bulk = normals(20000, 0, 7);
  it.each([
    ['one outlier at 7', [...bulk, 7], 0.2],
    ['one outlier at 15 (cells wider than h)', [...bulk, 15], 0.1],
    ['bimodal valley at ±8', [...normals(10000, -8, 3), ...normals(10000, 8, 5)], 0.25],
  ])('%s matches the direct evaluator', (_, values, h) => {
    expect(compare(values, h)).toBeLessThan(1e-4);
  });

  it('matches the direct evaluator with reflected walls', () => {
    const values = normals(20000, 0, 11).map(Math.abs).filter(v => v <= 6);
    values.push(5.9);
    expect(compare(values, 0.15, 0, 6)).toBeLessThan(1e-4);
  });
});
