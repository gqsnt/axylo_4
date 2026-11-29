import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { encodeLinePath, indexLine, xOrder, type Plot } from "../src/charts/cartesian-core";
import { lineDriver, type LineOptions, type LineState } from "../src/charts/line";
import type { Diagnostic, RenderEnv } from "../src/shell/contracts";

type Domain = readonly [number, number];

// K2 point-scan oracle. Find edge neighbors by linear search and collect runs independently.
function reference(
  x: ArrayLike<number>,
  y: ArrayLike<number>,
  order: Uint32Array | null,
  xd: Domain,
  yd: Domain,
  plot: Plot,
): string {
  const at = (rank: number) => order?.[rank] ?? rank;
  let lo = 0;
  while (lo < x.length && x[at(lo)]! < xd[0]) lo++;
  let hi = lo;
  while (hi < x.length && x[at(hi)]! <= xd[1]) hi++;
  if (!hi || lo === x.length) return "";
  const start = Math.max(0, lo - 1);
  const end = Math.min(x.length, hi + 1);
  const kx = plot.width / (xd[1] - xd[0]);
  const ky = plot.height / (yd[1] - yd[0]);
  const px = (i: number) => plot.left + (x[i]! - xd[0]) * kx;
  const fragments: string[] = [];
  let pen = "M";
  let run: number[] = [];
  let bucket = NaN;
  const emit = (i: number) => {
    const py = plot.top + plot.height - (y[i]! - yd[0]) * ky;
    fragments.push(pen + Math.round(px(i) * 10) / 10 + "," + Math.round(py * 10) / 10);
    pen = "L";
  };
  const flush = () => {
    if (!run.length) return;
    let low = 0,
      high = 0;
    for (let j = 1; j < run.length; j++) {
      if (y[run[j]!]! < y[run[low]!]!) low = j;
      if (y[run[j]!]! > y[run[high]!]!) high = j;
    }
    for (const j of [...new Set([0, low, high, run.length - 1])].sort((a, b) => a - b))
      emit(run[j]!);
    run = [];
  };
  for (let rank = start; rank < end; rank++) {
    const i = at(rank);
    if (!Number.isFinite(y[i])) {
      flush();
      pen = "M";
      bucket = NaN;
    } else if (end - start <= 2 * plot.width) emit(i);
    else {
      const next = Math.floor(px(i));
      if (next !== bucket) flush();
      bucket = next;
      run.push(i);
    }
  }
  flush();
  return fragments.join("");
}

function compare(
  x: Float64Array,
  y: Float64Array,
  order: Uint32Array | null,
  xd: Domain,
  yd: Domain,
  plot: Plot,
) {
  const expected = reference(x, y, order, xd, yd, plot);
  const cache = {};
  expect(encodeLinePath(x, y, order, x.length, ...xd, ...yd, plot)).toBe(expected);
  expect(encodeLinePath(x, y, order, x.length, ...xd, ...yd, plot, cache)).toBe(expected);
  return cache;
}

function adjacent(x: number, up: boolean): number {
  if (x === 0) return up ? Number.MIN_VALUE : -Number.MIN_VALUE;
  const bits = new DataView(new ArrayBuffer(8));
  bits.setFloat64(0, x);
  bits.setBigUint64(0, bits.getBigUint64(0) + (x > 0 === up ? 1n : -1n));
  return bits.getFloat64(0);
}

describe("line envelope", () => {
  it("consumes full blocks and keeps the earliest tied extrema across blocks", () => {
    const n = 4160;
    const x = Float64Array.from({ length: n }, (_, i) => i);
    const y = new Float64Array(n).fill(4);
    y[768] = y[1408] = -2;
    y[2048] = y[3000] = 10;
    let visits = 0;
    const counted = new Proxy(y, {
      get(target, key) {
        if (typeof key === "string" && /^\d+$/.test(key)) visits++;
        return Reflect.get(target, key, target);
      },
    });
    const plot = { left: -1, top: -12, width: 1, height: 12 };
    const cache = { indices: [indexLine(y, n)] };
    const got = encodeLinePath(x, counted, null, n, 0, n, -2, 10, plot, cache);
    expect(got).toBe("M-1,-6L-0.8,0L-0.5,-12L0,-6");
    expect(visits).toBeLessThan(n / 4);
    expect(compare(x, y, null, [0, n], [-2, 10], plot)).toHaveProperty("indices");
  });

  it("keeps each gap and the immediate viewport neighbors even in one bucket", () => {
    const x = Float64Array.from({ length: 4099 }, (_, i) => i);
    const y = new Float64Array(x.length).fill(5);
    y[61] = 0;
    y[63] = NaN;
    y[64] = Infinity;
    y[65] = 10;
    y[66] = -Infinity;
    y[67] = 0;
    const plot = { left: -0.5, top: -10, width: 0.4, height: 10 };
    const xd = [62, 68] as const;
    const yd = [0, 10] as const;
    expect(encodeLinePath(x, y, null, x.length, ...xd, ...yd, plot)).toBe(
      "M-0.6,0L-0.5,-5M-0.3,-10M-0.2,0L-0.1,-5L0,-5",
    );
    for (const view of [
      xd,
      [62, 4000],
      [64, 4097],
      [4097.25, 4097.5],
      [4100, 4101],
      [-5, -1],
    ] as const)
      compare(x, y, null, view, yd, plot);
  });

  it("matches the forward projection at and next to floating-point bucket boundaries", () => {
    for (const [x0, x1, left, width] of [
      [1.77e12 + 0.125, 1.77e12 + 1.25, -4.1, 9.2],
      [-1e15, -1e15 + 128, 0.99, 8.5],
      [-1e-300, 2e-300, -2.1, 11],
      [-1e300, 2e300, 2 ** 52, 12],
      [-Number.MAX_VALUE, Number.MAX_VALUE, -3, 5],
      [0, 10 * Number.MIN_VALUE, 0, 1],
    ] as const) {
      const kx = width / (x1 - x0);
      const xs = new Set([x0, x1, adjacent(x0, true), adjacent(x1, false)]);
      for (let j = -3; j <= 15; j++) {
        const candidate = x0 + (Math.floor(left) + j - left) / kx;
        if (Number.isFinite(candidate)) {
          xs.add(candidate);
          xs.add(adjacent(candidate, false));
          xs.add(adjacent(candidate, true));
        }
      }
      const x = Float64Array.from([...xs].filter(Number.isFinite).sort((a, b) => a - b));
      const y = Float64Array.from(x, (_, i) => (i % 7) - 3);
      compare(x, y, null, [x0, x1], [-3, 3], { left, top: -55, width, height: 20 });
    }
  });

  it("preserves integer-tenths strings and legacy large projections", () => {
    const values = Float64Array.of(
      0,
      -0,
      0.05,
      -0.05,
      -0.051,
      1,
      -1,
      11.05,
      -11.05,
      214748364.7,
      -214748364.8,
      214748364.9,
      -214748364.9,
      1e22,
      Number.MAX_VALUE,
    );
    const x = Float64Array.from(values, (_, i) => i);
    const plot = { left: -1, top: -1, width: 100, height: 1 };
    compare(x, values, null, [0, x.length], [0, 1], plot);
    fc.assert(
      fc.property(fc.double({ noNaN: true, noDefaultInfinity: true }), (value) => {
        const text = encodeLinePath([0], [-value], null, 1, 0, 1, 0, 1, plot);
        expect(text).toBe("M-1," + Math.round(value * 10) / 10);
      }),
    );
  });

  it("matches K2 for irregular x, mixed gaps, plateaus and permuted inputs", () => {
    const sample = fc.integer({ min: -8, max: 8 });
    fc.assert(
      fc.property(
        fc.array(sample, { minLength: 8, maxLength: 127 }),
        fc.array(fc.integer({ min: 0, max: 4200 }), { maxLength: 16 }),
        fc.integer({ min: 4096, max: 4200 }),
        fc.integer({ min: -100, max: 4200 }),
        fc.integer({ min: 1, max: 4300 }),
        fc.constantFrom(0.01, 1e-275, 1e275),
        fc.constantFrom(0.9, 3, 7.625, 53, 900, 4000),
        (pattern, gaps, n, from, span, scale, width) => {
          const x = Float64Array.from({ length: n }, (_, i) => (i * 8 + (i % 7) - 1000) * scale);
          const y = Float64Array.from(x, (_, i) => pattern[(i >>> 2) % pattern.length]!);
          gaps.forEach((i, j) => {
            if (i < n) y[i] = [NaN, Infinity, -Infinity][j % 3]!;
          });
          const xd = [(from * 8 - 1000) * scale, ((from + span) * 8 - 1000) * scale] as const;
          const yd = [-5, 5] as const;
          const plot = { left: -5.125, top: -37, width, height: 41 };
          compare(x, y, null, xd, yd, plot);
          const reversedX = x.slice().reverse(),
            reversedY = y.slice().reverse();
          const order = xOrder(reversedX, {
            report() {
              throw new Error("unexpected diagnostic");
            },
          });
          if (!order) throw new Error("reversed input requires an order");
          expect(compare(reversedX, reversedY, order, xd, yd, plot)).not.toHaveProperty("indices");
        },
      ),
      { numRuns: 200 },
    );
  });
});

describe("line ingest and index lifetime", () => {
  const collect = () => {
    const diagnostics: Diagnostic[] = [];
    return { diagnostics, report: (d: Diagnostic) => diagnostics.push(d) };
  };

  it("finds non-finite X before duplicate X and counts raw gaps only for drawable X", () => {
    const prepare = (x: number[], strict = false) => {
      const sink = collect();
      const data = { x, series: [{ values: [NaN, 4, -Infinity] }, { values: [9, Infinity, -2] }] };
      return { result: lineDriver.prepare({ data, strict }, sink), diagnostics: sink.diagnostics };
    };
    for (const [xs, code] of [
      [[0, 0, NaN], "AX103"],
      [[0, 1, Infinity], "AX103"],
      [[1, 0, 1], "AX108"],
    ] as const) {
      const { result, diagnostics } = prepare([...xs]);
      expect(result.ok).toBe(false);
      expect(diagnostics).toMatchObject([{ code, severity: "error", field: "x", index: 2 }]);
    }
    const { result, diagnostics } = prepare([0, 1, 2]);
    if (!result.ok) throw new Error("rejected sorted input");
    expect(result.state).toMatchObject({ order: null, dataYMin: -2, dataYMax: 9, gaps: 3 });
    expect(diagnostics).toMatchObject([
      { code: "AX103", severity: "warning", field: "series", count: 3 },
    ]);
    expect(prepare([0, 1, 2], true).result.ok).toBe(false);
  });

  it("builds on dense redraw, reuses across views, and invalidates on replacement or stream patch", () => {
    const n = 8192;
    const x = Float64Array.from({ length: n }, (_, i) => i);
    const y = new Float64Array(n).fill(4);
    const opts = { data: { x, series: [{ values: y }] }, yDomain: [0, 10] } as const;
    const sink = collect();
    const prepare = (o: LineOptions, prev?: LineState) => {
      const result = lineDriver.prepare(o, sink, prev);
      if (!result.ok) throw new Error("rejected input");
      return result.state;
    };
    const svg = new ElementStub("svg") as unknown as SVGSVGElement;
    const env: RenderEnv = {
      width: 96,
      height: 200,
      locale: "en",
      theme: { values: {}, forcedColors: false },
    };
    let state = prepare(opts);
    const draw = (width = env.width, dirty = 3) =>
      lineDriver.measureAndRender(state, { ...env, width }, svg, dirty);
    draw();
    expect(state.indices).toBeUndefined();
    state = prepare({ ...opts, xDomain: [30, 32] }, state);
    draw(env.width, 1);
    expect(state.indices).toBeUndefined();
    state = prepare(opts, state);
    draw(env.width, 1);
    const indices = state.indices;
    expect(indices).toHaveLength(1);
    state = prepare({ ...opts, xDomain: [64, 7000] }, state);
    draw(115);
    expect(state.indices).toBe(indices);

    const bank = {
      x: x.slice(),
      series: [y.slice()],
      count: n - 1,
      xMin: 0,
      xMax: n - 2,
      yMin: 4,
      yMax: 4,
    };
    expect(lineDriver.patchFast?.(state, bank, svg)).toBe(true);
    expect(state.indices).toBeNull();
    draw();
    const data = {
      x: bank.x.subarray(0, bank.count),
      series: [{ values: bank.series[0]!.subarray(0, bank.count) }],
    };
    state = prepare({ ...opts, data }, state);
    draw();
    draw(115);
    expect(state.indices).toBeNull();

    // The stream's declined/queued fallback submits fresh slices through prepare.
    const fallback = { x: data.x.slice(), series: [{ values: data.series[0]!.values.slice() }] };
    fallback.series[0]!.values[40] = NaN;
    expect(
      lineDriver.patchFast?.(
        state,
        { ...bank, x: fallback.x, series: [fallback.series[0]!.values] },
        svg,
      ),
    ).toBe(false);
    state = prepare({ ...opts, data: fallback }, state);
    draw();
    expect(state.indices).toBeUndefined();
    draw(115);
    expect(state.indices).toHaveLength(1);
    expect(state.indices).not.toBe(indices);
  });
});

class ElementStub {
  children: ElementStub[] = [];
  parent?: ElementStub;
  textContent = "";
  id = "";
  private attrs = new Map<string, string>();
  ownerDocument = { createElementNS: (_: string, tag: string) => new ElementStub(tag) };
  constructor(readonly localName: string) {}
  get lastElementChild() {
    return this.children.at(-1);
  }
  getAttribute(name: string) {
    return this.attrs.get(name) ?? null;
  }
  setAttribute(name: string, value: string) {
    this.attrs.set(name, value);
  }
  removeAttribute(name: string) {
    this.attrs.delete(name);
  }
  hasAttribute(name: string) {
    return this.attrs.has(name);
  }
  insertBefore(child: ElementStub, before: ElementStub | null) {
    child.parent = this;
    this.children.splice(before ? this.children.indexOf(before) : this.children.length, 0, child);
  }
  remove() {
    if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1);
  }
}
