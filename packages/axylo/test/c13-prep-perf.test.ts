import { deepStrictEqual } from "node:assert";
import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import { chordDriver, prepareChord } from "../src/charts/chord.js";
import { histogramDriver } from "../src/charts/histogram.js";
import { parallelDriver, type ParallelOptions } from "../src/charts/parallel.js";
import type { Diagnostic, RenderEnv } from "../src/shell/contracts.js";
import { FakeDocument, type FakeElement } from "./hierarchy/fake-dom.js";

const env: RenderEnv = {
  width: 640,
  height: 360,
  locale: "en-US",
  theme: { values: {}, forcedColors: false },
};
const surface = () => new FakeDocument().createElementNS("http://www.w3.org/2000/svg", "svg");
const asSvg = (svg: FakeElement) => svg as unknown as SVGSVGElement;
const byClass = (svg: FakeElement, name: string) =>
  svg.all((node) => (node.getAttribute("class") ?? "").split(" ").includes(name));
const notes = () => {
  const list: Diagnostic[] = [];
  return { list, report: (d: Diagnostic) => void list.push(d) };
};
const sample = fc.oneof(
  fc.double({ min: -100, max: 100, noNaN: true }),
  fc.integer({ min: -4, max: 4 }),
  fc.constantFrom(NaN, -Infinity, Infinity, -0, 0),
);
const midpoint = (a: number, b: number) => {
  const sum = a + b;
  return Number.isFinite(sum) ? sum / 2 : a / 2 + b / 2;
};

function parallelStats(options: ParallelOptions): number[] {
  const dims = options.dimensions;
  const order = options.order ?? dims.map((_, i) => i);
  const out: number[] = [];
  for (let p = 1; p < order.length; p++) {
    const a = dims[order[p - 1]!]!.values;
    const b = dims[order[p]!]!.values;
    const left: number[] = [];
    const right: number[] = [];
    for (let r = 0; r < a.length; r++) {
      if (!Number.isFinite(a[r]) || !Number.isFinite(b[r])) continue;
      const passes = Object.entries(options.brushes ?? {}).every(([d, [lo, hi]]) => {
        const value = dims[+d]!.values[r]!;
        return value >= Math.min(lo, hi) && value <= Math.max(lo, hi);
      });
      if (passes) {
        left.push(a[r]!);
        right.push(b[r]!);
      }
    }
    for (const column of [left, right]) {
      const sorted = Float64Array.from(column).sort();
      const m = Math.floor(sorted.length / 2);
      out.push(
        sorted[0] ?? NaN,
        sorted[sorted.length - 1] ?? NaN,
        sorted.length === 0
          ? NaN
          : sorted.length % 2
            ? sorted[m]!
            : midpoint(sorted[m - 1]!, sorted[m]!),
      );
    }
  }
  return out;
}

describe("parallel preparation", () => {
  it.each([2, 20])("omits both row-sized indices with maxLines=%i", (maxLines) => {
    const rows = 11;
    const dimensions = [
      { label: "A", values: Float64Array.from({ length: rows }, (_, i) => i) },
      { label: "B", values: Float64Array.from({ length: rows }, (_, i) => rows - i) },
    ];
    const options = { dimensions, maxLines, order: [1, 0] };
    const prepare = (o: ParallelOptions) => {
      const prepared = parallelDriver.prepare(o, notes());
      if (!prepared.ok) throw new Error("parallel fixture rejected");
      return prepared.state;
    };
    const explicit = prepare({
      ...options,
      groups: new Uint32Array(rows),
      brushes: { 0: [0, rows - 1] },
    });
    const explicitSvg = surface();
    parallelDriver.measureAndRender(explicit, env, asSvg(explicitSvg), 31);

    const allocated: number[] = [];
    const observed = new Proxy(Uint32Array, {
      construct(target, args, newTarget) {
        const value = Reflect.construct(target, args, newTarget) as Uint32Array;
        allocated.push(value.length);
        return value;
      },
    });
    const paint = (o: ParallelOptions) => {
      const state = prepare(o);
      const svg = surface();
      parallelDriver.measureAndRender(state, env, asSvg(svg), 31);
      return { state, svg };
    };
    vi.stubGlobal("Uint32Array", observed);
    const cases = (() => {
      try {
        return [paint(options), paint({ ...options, brushes: {} })];
      } finally {
        vi.unstubAllGlobals();
      }
    })();
    expect(allocated).toEqual(maxLines < rows ? [2, maxLines, 2, maxLines] : [2, 2]);
    for (const { state, svg } of cases) {
      expect(state.group).toBeUndefined();
      expect([...state.active]).toEqual([...explicit.active]);
      expect([...state.drawn]).toEqual([...explicit.drawn]);
      expect(parallelDriver.table(state, 0, rows)).toEqual(parallelDriver.table(explicit, 0, rows));
      for (const cls of ["axylo-line", "axylo-band", "axylo-median", "axylo-axis", "axylo-tick"]) {
        expect(byClass(svg, cls).map((mark) => [...mark.attributes])).toEqual(
          byClass(explicitSvg, cls).map((mark) => [...mark.attributes]),
        );
      }
      const hit = parallelDriver.createLookup!(state);
      const expectedHit = parallelDriver.createLookup!(explicit);
      for (let i = 0; i < rows * dimensions.length; i++) {
        expect(parallelDriver.readPoint(state, i)).toEqual(parallelDriver.readPoint(explicit, i));
        expect(parallelDriver.navigate(state, i, "ArrowDown")).toBe(
          parallelDriver.navigate(explicit, i, "ArrowDown"),
        );
        const focus = parallelDriver.focusCoords!(state, i)!;
        expect(focus).toEqual(parallelDriver.focusCoords!(explicit, i));
        expect(hit.hit(focus.x, focus.y)).toEqual(expectedHit.hit(focus.x, focus.y));
        expect(parallelDriver.resolveKey!(state, Math.floor(i / dimensions.length))).toBe(
          i - (i % dimensions.length),
        );
        expect(parallelDriver.keyOf!(state, i)).toBe(parallelDriver.keyOf!(explicit, i));
      }
    }
  });

  it("matches full-sort paired statistics exactly for odd, even and single finite counts", () => {
    const check = (
      values: readonly (readonly number[])[],
      brushes?: ParallelOptions["brushes"],
    ) => {
      const options: ParallelOptions = {
        dimensions: values.map((column, i) => ({
          label: String(i),
          values: Float64Array.from(column),
        })),
        order: [2, 0, 1],
        brushes,
        maxLines: 1,
      };
      const sink = notes();
      const prepared = parallelDriver.prepare(options, sink);
      if (!prepared.ok) throw new Error("parallel fixture rejected");
      parallelDriver.measureAndRender(prepared.state, env, asSvg(surface()), 31);
      if (prepared.state.active.length > 1) {
        expect(Array.from(prepared.state.stats!)).toEqual(parallelStats(options));
        expect(sink.list.at(-1)).toMatchObject({
          code: "AX132",
          count: prepared.state.active.length - 1,
        });
      }
      expect(sink.list.filter((d) => d.code === "AX103").map((d) => [d.index, d.count])).toEqual(
        values.flatMap((column) => {
          const bad = column.filter((v) => !Number.isFinite(v)).length;
          return bad ? [[column.findIndex((v) => !Number.isFinite(v)), bad]] : [];
        }),
      );
    };
    check([
      [-0, 0, NaN, -0],
      [1, NaN, 2, NaN],
      [9e307, 1e308, NaN, Number.MAX_VALUE],
    ]);
    check([
      [0, -0, 0, -0],
      [9e307, 1e308, 1e308, Number.MAX_VALUE],
      [NaN, NaN, NaN, NaN],
    ]);
    fc.assert(
      fc.property(
        fc.array(fc.tuple(sample, sample, sample), { minLength: 2, maxLength: 240 }),
        fc.boolean(),
        (rows, brushed) =>
          check(
            [0, 1, 2].map((i) => rows.map((row) => row[i]!)),
            brushed ? { 1: [1, -3] } : undefined,
          ),
      ),
      { seed: 1301, numRuns: 160 },
    );
  });
});

const mix = (lo: number, hi: number, t: number) =>
  Number.isFinite(hi - lo) ? lo + (hi - lo) * t : lo * (1 - t) + hi * t;

function histogramReference(values: readonly number[]) {
  // Extrema retain the first sign of zero, while the quartiles use typed-array sort order.
  const finite = values.filter(Number.isFinite);
  const sorted = Float64Array.from(finite).sort();
  const total = finite.length;
  const diagnostics: Pick<Diagnostic, "code" | "severity" | "field" | "index" | "count">[] = [];
  if (total < values.length)
    diagnostics.push({
      code: "AX103",
      severity: "warning",
      field: "values",
      index: values.findIndex((value) => !Number.isFinite(value)),
      count: values.length - total,
    });
  const warn = (count: number) =>
    diagnostics.push({ code: "AX150", severity: "warning", field: "bins", count });
  const edges: number[] = [];
  if (total) {
    const zero = finite.find((v) => v === 0)!;
    const min = sorted[0] === 0 ? zero : sorted[0]!;
    const max = sorted[total - 1] === 0 ? zero : sorted[total - 1]!;
    if (min === max) {
      const pad = Math.max(0.5, Math.abs(min) * 0.05);
      edges.push(Math.max(-Number.MAX_VALUE, min - pad), Math.min(Number.MAX_VALUE, max + pad));
    } else {
      const scale = Math.max(Math.abs(min), Math.abs(max));
      const quartile = (p: number) => {
        const at = (total - 1) * p;
        return mix(sorted[Math.floor(at)]! / scale, sorted[Math.ceil(at)]! / scale, at % 1);
      };
      const width = 2 * (quartile(0.75) - quartile(0.25));
      let bins =
        width > 0
          ? Math.max(1, Math.ceil(((max / scale - min / scale) * Math.cbrt(total)) / width))
          : Math.ceil(1 + Math.log2(total));
      if (bins > 100_000) {
        warn(bins);
        bins = 100_000;
      }
      edges.push(min);
      for (let i = 1; i < bins; i++) {
        const edge = mix(min, max, i / bins);
        if (edge > edges.at(-1)! && edge < max) edges.push(edge);
      }
      if (edges.length < bins) warn(bins - edges.length);
      edges.push(max);
    }
  }
  // With sorted samples each boundary is walked once, independently of bin lookup.
  const counts = Array.from({ length: Math.max(0, edges.length - 1) }, () => 0);
  let bin = 0;
  for (const value of sorted) {
    while (bin + 1 < counts.length && value >= edges[bin + 1]!) bin++;
    counts[bin]!++;
  }
  return { edges, counts, diagnostics, total };
}

it("matches full-sort Freedman–Diaconis edges, counts, raw table and diagnostics exactly", () => {
  const check = (values: number[]) => {
    const expected = histogramReference(values);
    const sink = notes();
    const prepared = histogramDriver.prepare(
      { values: Float64Array.from(values), bins: "fd" },
      sink,
    );
    if (!prepared.ok) throw new Error("histogram fixture rejected");
    const { state } = prepared;
    deepStrictEqual(Array.from(state.edges), expected.edges);
    deepStrictEqual(Array.from(state.counts), expected.counts);
    const rows = expected.counts.map((count, i) =>
      [expected.edges[i], expected.edges[i + 1], count, count / expected.total].map(String),
    );
    deepStrictEqual(histogramDriver.table(state, 0, 150_000, String).rows, rows);
    expect(
      sink.list.map(({ code, severity, field, index, count }) => ({
        code,
        severity,
        field,
        index,
        count,
      })),
    ).toEqual(
      expected.diagnostics.map(({ code, severity, field, index, count }) => ({
        code,
        severity,
        field,
        index,
        count,
      })),
    );
  };
  for (const values of [
    [],
    [NaN],
    [4],
    [-0, 0, NaN],
    [-0, 0, 0, 1],
    [-1, -0, 0, 0],
    [1, 1 + Number.EPSILON],
    [-Number.MAX_VALUE, -0, 0, Number.MAX_VALUE, Infinity],
    [0, 1, 2, 3, 10_000_000],
  ])
    check(values);
  fc.assert(fc.property(fc.array(sample, { maxLength: 360 }), check), { seed: 1302, numRuns: 180 });
});

const chordRef = (matrix: readonly (readonly number[])[]) => {
  const ranks: { i: number; j: number; value: number; reverse: number }[] = [];
  for (let i = 0; i < matrix.length; i++) {
    for (let j = i; j < matrix.length; j++) {
      const value = matrix[i]![j]!;
      const reverse = i === j ? 0 : matrix[j]![i]!;
      if (value > 0 || reverse > 0) ranks.push({ i, j, value, reverse });
    }
  }
  const visible = ranks
    .map((_, i) => i)
    .sort((a, b) => {
      const left = ranks[a]!;
      const right = ranks[b]!;
      return right.value + right.reverse - (left.value + left.reverse) || a - b;
    })
    .slice(0, 2000)
    .sort((a, b) => a - b);
  return { ranks, visible };
};

it("selects exactly 2,000 chord ribbons with stable ties and source paint order", () => {
  const check = (matrix: number[][], render = false) => {
    const labels = matrix.map((_, i) => String(i));
    const { ranks, visible } = chordRef(matrix);
    const sink = notes();
    const state = prepareChord({ labels, matrix }, sink);
    if (!state) throw new Error("chord fixture rejected");
    expect(state.visible && Array.from(state.visible)).toEqual(
      ranks.length > 2000 ? visible : null,
    );
    expect(chordDriver.table(state, 0, ranks.length, String).rows).toEqual(
      ranks.map(({ i, j, value, reverse }) => [i, j, value, reverse].map(String)),
    );
    expect(sink.list).toEqual(
      ranks.length > 2000
        ? [
            {
              code: "AX132",
              severity: "hint",
              count: ranks.length - 2000,
              message: "Only the largest chord ribbons are drawn. The table lists every flow.",
            },
          ]
        : [],
    );
    if (render) {
      const svg = surface();
      chordDriver.measureAndRender(state, env, asSvg(svg), 31);
      expect(
        byClass(svg, "axylo-ribbon").map((mark) => Number(mark.getAttribute("data-index"))),
      ).toEqual(visible.map((k) => labels.length + k));
    }
  };
  check([[7]], true);
  // Tied diagonal and off-diagonal weights cut through the cap.
  check(
    Array.from({ length: 64 }, (_, i) => Array.from({ length: 64 }, (_, j) => (i === j ? 2 : 1))),
    true,
  );
  for (const count of [2000, 2001]) {
    let used = 0;
    check(
      Array.from({ length: 64 }, (_, i) =>
        Array.from({ length: 64 }, (_, j) => (i <= j && used++ < count ? 1 : 0)),
      ),
      true,
    );
  }
  fc.assert(
    fc.property(
      fc.array(fc.integer({ min: 0, max: 15 }), { minLength: 61, maxLength: 101 }),
      fc.integer({ min: 65, max: 76 }),
      (weights, n) =>
        check(
          Array.from({ length: n }, (_, i) =>
            Array.from(
              { length: n },
              (_, j) => weights[(i * 43 + j * 17 + i * j) % weights.length]!,
            ),
          ),
        ),
    ),
    { seed: 1303, numRuns: 30 },
  );
  const sink = notes();
  expect(prepareChord({ labels: ["A"], matrix: [[NaN]] }, sink)).toBeNull();
  expect(sink.list).toEqual([
    {
      code: "AX103",
      field: "matrix",
      index: 0,
      severity: "error",
      message: "Chord flows must be finite numbers.",
    },
  ]);
});
