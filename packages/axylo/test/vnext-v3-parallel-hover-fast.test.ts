import fc from "fast-check";
import { expect, it, vi } from "vitest";
import {
  parallel,
  parallelDriver,
  type ParallelOptions,
  type ParallelState,
} from "../src/charts/parallel";
import type { LookupHit, RenderEnv } from "../src/shell/contracts";
import { internalsOf, lookupOf } from "../src/shell/runtime";
import { FakeDocument, type FakeElement } from "./hierarchy/fake-dom";

const env: RenderEnv = {
  width: 640,
  height: 300,
  locale: "en",
  theme: { values: {}, forcedColors: false },
};
const sink = { report() {} };

function render(options: ParallelOptions, at = env): ParallelState {
  const prepared = parallelDriver.prepare(options, sink);
  if (!prepared.ok) throw new Error("Invalid parallel fixture");
  const svg = new FakeDocument().createElementNS("http://www.w3.org/2000/svg", "svg");
  parallelDriver.measureAndRender(prepared.state, at, svg as unknown as SVGSVGElement, 31);
  return prepared.state;
}

// Use the rendered axis projections, and compute point-to-segment distance exhaustively.
function reference(s: ParallelState, x: number, y: number): LookupHit | null {
  const { left, top, width, height } = s.plot!;
  if (x < left || x > left + width || y < top || y > top + height) return null;
  const axes = s.axes!;
  let distance = 6;
  let rank = Infinity;
  let index = -1;
  for (let p = 0; p < axes.length - 1; p++) {
    const a = axes[p]!;
    const b = axes[p + 1]!;
    // Preserve the six-pixel horizontal slab used to select adjacent pairs.
    if (x < a.lineX - 6 || x > b.lineX + 6) continue;
    let sample = 0;
    for (const row of s.drawn) {
      const rowRank = Math.floor((sample++ * s.active.length) / s.drawn.length);
      const u = a.values[row]!;
      const v = b.values[row]!;
      if (!Number.isFinite(u) || !Number.isFinite(v)) continue;
      const y0 = a.y(u);
      const dx = b.lineX - a.lineX;
      const dy = b.y(v) - y0;
      const length2 = dx * dx + dy * dy;
      const along = length2 ? ((x - a.lineX) * dx + (y - y0) * dy) / length2 : 0;
      const t = Math.max(0, Math.min(1, along));
      const d = Math.hypot(a.lineX + dx * t - x, y0 + dy * t - y);
      if (d < distance || (d === distance && rowRank < rank)) {
        distance = d;
        rank = rowRank;
        index = rank * axes.length + (t < 0.5 ? p : p + 1);
      }
    }
  }
  return index < 0 ? null : { index, distance };
}

it("matches exhaustive lookup with order, inversion, gaps, brushes and sampling", () => {
  const value = fc.oneof(
    fc.integer({ min: -20, max: 20 }),
    fc.constantFrom(NaN, Infinity, -Infinity),
  );
  fc.assert(
    fc.property(
      fc.array(fc.tuple(value, value, value, value), { minLength: 4, maxLength: 30 }),
      fc.tuple(fc.boolean(), fc.boolean(), fc.boolean(), fc.boolean()),
      fc.array(
        fc.tuple(
          fc.double({ min: -0.02, max: 1.02, noNaN: true }),
          fc.double({ min: -0.02, max: 1.02, noNaN: true }),
        ),
        { minLength: 16, maxLength: 16 },
      ),
      fc.constantFrom(66, 320.125, 640, 800.03125, 1e17),
      fc.constantFrom(56, 150.25, 300, 1e17),
      (data, invert, queries, width, height) => {
        const dimensions = invert.map((flip, d) => ({
          label: `D${d}`,
          values: Float64Array.from(data, (row) => row[d]!),
          invert: flip,
          domain: [-16, 16] as const,
        }));
        for (const brushes of [undefined, { 2: [15, -12] as const }]) {
          for (const maxLines of [2, data.length]) {
            const state = render(
              { dimensions, order: [2, 0, 3, 1], brushes, maxLines },
              { ...env, width, height },
            );
            const lookup = parallelDriver.createLookup!(state);
            const plot = state.plot!;
            const check = (x: number, y: number) =>
              expect(lookup.hit(x, y)).toEqual(reference(state, x, y));
            for (const [x, y] of queries)
              check(plot.left + x * plot.width, plot.top + y * plot.height);
            for (const row of state.drawn) {
              for (const axis of state.axes!) {
                const v = axis.values[row]!;
                if (Number.isFinite(v)) {
                  const y = axis.y(v);
                  check(axis.lineX, y);
                  check(axis.lineX, y + 6);
                }
              }
            }
          }
        }
      },
    ),
    { seed: 0xa5810, numRuns: 80 },
  );
});

it("breaks a shared-axis tie by draw order and includes the tolerance boundary", () => {
  const state = render({
    dimensions: [
      { label: "Left", domain: [0, 10], values: [NaN, 5] },
      { label: "Middle", domain: [0, 10], values: [5, 5] },
      { label: "Right", domain: [0, 10], values: [5, NaN] },
    ],
  });
  const lookup = parallelDriver.createLookup!(state);
  // Both rows meet at (320, 152), but row zero is only available in the second pair.
  expect(lookup.hit(320, 158)).toEqual({ index: 1, distance: 6 });
  expect(lookup.hit(320, 158.0001)).toBeNull();
  // Halfway across row one's left segment, the middle axis wins.
  expect(lookup.hit(176, 152)).toEqual({ index: 4, distance: 0 });
});

it("preserves draw order when the squared distances differ but the distances tie", () => {
  const state = render(
    {
      dimensions: [
        { label: "Left", domain: [0, 100], values: [40, 25] },
        { label: "Right", domain: [0, 100], values: [56, 86] },
      ],
    },
    { ...env, height: 152 },
  );
  // The segments run from (32, 88) to (608, 72) and (32, 103) to (608, 42).
  const x = 110.47875727107748;
  const y = 90.24294891561787;
  const expected = reference(state, x, y);
  expect(expected?.index).toBe(0);
  expect(parallelDriver.createLookup!(state).hit(x, y)).toEqual(expected);
});

it("uses the first endpoint for a zero-length segment between coincident dense axes", () => {
  const state = render(
    {
      maxLines: 1,
      dimensions: Array.from({ length: 50 }, (_, p) => ({
        label: String(p),
        domain: [0, 10],
        values: [p < 2 ? 5 : NaN, 0],
      })),
    },
    { ...env, width: 66 },
  );
  // Both of the row's finite endpoints snap to (32, 152) on the dense grid.
  expect(parallelDriver.createLookup!(state).hit(32, 152)).toEqual({ index: 0, distance: 0 });
});

it("projects lazily, rebuilds after resize and brush, and clears lookup on destroy", async () => {
  const document = new FakeDocument();
  const element = document.body.appendChild(document.createElement("section"));
  const options = {
    dimensions: [
      { label: "A", domain: [0, 10] as const, values: [5, 0] },
      { label: "B", domain: [0, 10] as const, values: [5, 0] },
    ],
  };
  const builds = vi.spyOn(parallelDriver, "createLookup");
  const chart = parallel(element as unknown as HTMLElement, options, { size: env, sink });
  try {
    await chart.ready;
    const mount = internalsOf(chart)!;
    const axes = (mount.state() as ParallelState).axes!;
    const projections = axes.map((axis) => vi.spyOn(axis, "y"));
    const nextRender = (change: () => void) =>
      new Promise<void>((resolve) => {
        const off = chart.on("render", () => {
          off();
          resolve();
        });
        change();
      });

    expect(builds).not.toHaveBeenCalled();
    const first = lookupOf(mount.host)!;
    expect(first.hit(100, 152)).toEqual({ index: 0, distance: 0 });
    expect(first.hit(110, 152)?.index).toBe(0);
    expect(lookupOf(mount.host)).toBe(first);
    expect(builds).toHaveBeenCalledTimes(1);
    for (const project of projections) expect(project).toHaveBeenCalledTimes(2);

    await nextRender(() => chart.resize(640, 500));
    expect(builds).toHaveBeenCalledTimes(1);
    const resized = lookupOf(mount.host)!;
    expect(resized).not.toBe(first);
    expect(resized.hit(100, 152)).toBeNull();
    expect(resized.hit(100, 252)).toEqual({ index: 0, distance: 0 });

    const svg = mount.svg as unknown as FakeElement;
    const viewBox = { left: 0, top: 0, width: 640, height: 500 };
    Object.defineProperty(svg, "viewBox", { value: { baseVal: viewBox } });
    const bounds = vi.spyOn(svg, "getBoundingClientRect").mockReturnValue(viewBox);
    let flush: FrameRequestCallback | undefined;
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      flush = callback;
      return 1;
    });
    try {
      await nextRender(() => {
        const pointer = { isPrimary: true, button: 0, pointerId: 1, clientX: 32, clientY: 476 };
        svg.dispatch("pointerdown", { ...pointer, type: "pointerdown" });
        svg.dispatch("pointerup", { ...pointer, type: "pointerup" });
        expect(flush).toBeTypeOf("function");
        flush!(0);
      });
    } finally {
      bounds.mockRestore();
      vi.unstubAllGlobals();
    }
    expect(builds).toHaveBeenCalledTimes(2);
    const brushed = lookupOf(mount.host)!;
    expect(brushed).not.toBe(resized);
    expect(brushed.hit(100, 252)).toBeNull();
    expect(brushed.hit(100, 476)).toEqual({ index: 0, distance: 0 });

    chart.destroy();
    expect(lookupOf(mount.host)).toBeNull();
    expect(internalsOf(chart)).toBeNull();
    expect(builds).toHaveBeenCalledTimes(3);
  } finally {
    chart.destroy();
    builds.mockRestore();
  }
});
