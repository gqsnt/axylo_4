import sizeCaps from "../../../scripts/size-caps.json" with { type: "json" };
import { gzipSync } from "node:zlib";
import esbuild from "esbuild";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  coordinate,
  encodeLinePath,
  indexLine,
  scanExtent,
  type Extent,
  type Plot,
} from "../src/charts/cartesian-core";
import { lineDriver, type LineOptions, type LineState } from "../src/charts/line";
import { regularX } from "../src/features/regular-x";
import type { Diagnostic, RenderEnv } from "../src/shell/contracts";

const { gzip9Bytes } = sizeCaps;

type Domain = readonly [number, number];

/** Spec F5 reference oracle supporting arbitrary DPR. */
function referenceDpr(
  x: ArrayLike<number>,
  y: ArrayLike<number>,
  xd: Domain,
  yd: Domain,
  plot: Plot,
  dpr = 1,
): string {
  const n = x.length;
  let lo = 0;
  while (lo < n && x[lo]! < xd[0]) lo++;
  let hi = lo;
  while (hi < n && x[hi]! <= xd[1]) hi++;
  if (!hi || lo === n) return "";
  const start = Math.max(0, lo - 1);
  const end = Math.min(n, hi + 1);
  const kx = plot.width / (xd[1] - xd[0]);
  const ky = plot.height / (yd[1] - yd[0]);
  const scale = dpr > 1 && Number.isFinite(dpr) ? dpr : 1;
  const decimate = end - start > 2 * plot.width * scale;
  const px = (i: number) => plot.left + (x[i]! - xd[0]) * kx;
  const out: string[] = [];
  let pen = "M";
  let run: number[] = [];
  let bucket = NaN;
  const emit = (i: number) => {
    const py = plot.top + plot.height - (y[i]! - yd[0]) * ky;
    out.push(pen + Math.round(px(i) * 10) / 10 + "," + Math.round(py * 10) / 10);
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
  for (let i = start; i < end; i++) {
    if (!Number.isFinite(y[i])) {
      flush();
      pen = "M";
      bucket = NaN;
    } else if (!decimate) emit(i);
    else {
      const next = Math.floor(px(i) * scale);
      if (next !== bucket) flush();
      bucket = next;
      run.push(i);
    }
  }
  flush();
  return out.join("");
}

describe("P1-A TENTHS coordinate LUT", () => {
  const oracle = (v: number) => String(Math.round(v * 10) / 10);

  it("matches Math.round(v * 10) / 10 across LUT, negative, overflow, 2^32 wrap, and non-finite edge cases", () => {
    const cases = [
      0,
      -0,
      -0.01,
      -0.049,
      -0.05,
      -0.051,
      0.049,
      0.05,
      0.1,
      -0.1,
      12.34,
      -12.34,
      1638.3,
      1638.34,
      1638.35,
      1638.4,
      -1638.3,
      -1638.35,
      -1638.4,
      1e5,
      -1e5,
      214748364.7,
      214748364.9,
      -214748364.9,
      429496729.6, // 2^32 / 10: unsigned 32-bit shift would wrap to 0
      -429496729.6,
      1e22,
      -1e22,
      NaN,
      Infinity,
      -Infinity,
    ];
    for (const v of cases) {
      expect(coordinate(v), `v=${Object.is(v, -0) ? "-0" : String(v)}`).toBe(oracle(v));
    }
    // Non-finite calls must not corrupt subsequent LUT lookups.
    expect(coordinate(0)).toBe("0");
    expect(coordinate(100.5)).toBe("100.5");
    expect(coordinate(-100.5)).toBe("-100.5");
  });

  it("matches oracle for arbitrary finite doubles", () => {
    fc.assert(
      fc.property(fc.double({ min: -1e7, max: 1e7, noNaN: true }), (v) => {
        expect(coordinate(v)).toBe(oracle(v));
      }),
      { numRuns: 300 },
    );
  });
});

describe("P1-A 2-level min/max pyramid (B1=32, B2=1024) & DPR honesty", () => {
  const plot: Plot = { left: 48, top: 12, width: 740, height: 280 };

  it("skips 1024-point Level-2 superblocks in O(1) while preserving exact tied extrema", () => {
    const n = 16_384;
    const x = Float64Array.from({ length: n }, (_, i) => i);
    const y = new Float64Array(n).fill(5);
    // Place tied extrema across L2 superblock boundaries.
    y[1024] = y[4096] = -10;
    y[2047] = y[6143] = 25;
    const tinyPlot: Plot = { left: 0, top: 0, width: 4, height: 100 };
    const cache = { indices: [indexLine(y, n)] };

    let yReads = 0;
    const countedY = new Proxy(y, {
      get(target, prop) {
        if (typeof prop === "string" && /^\d+$/.test(prop)) yReads++;
        return Reflect.get(target, prop);
      },
    });

    const expected = referenceDpr(x, y, [0, n - 1], [-20, 30], tinyPlot, 1);
    const actual = encodeLinePath(x, countedY, null, n, 0, n - 1, -20, 30, tinyPlot, cache, 0, 1, true);
    expect(actual).toBe(expected);
    // 16,384 points across 4 columns: L1 alone would do >= 500 block/edge reads; L2 skips 1024-pt superblocks.
    expect(yReads).toBeLessThan(200);
  });

  it("stores one 4-byte entry per complete 256-point block at 1M samples", () => {
    const y = new Float64Array(1_000_000);
    const blocks = indexLine(y, y.length);
    expect(blocks).toHaveLength(Math.floor(y.length / 256));
    expect(blocks.byteLength).toBe(15_624);
  });

  it("preserves 100% bit-for-bit DPR-1 and DPR-2 parity across 100k zoom/pan steps (cold, warm, noGaps)", () => {
    const n = 100_000;
    const x = new Float64Array(n);
    const y = new Float64Array(n);
    let seed = 42;
    const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
    for (let i = 0; i < n; i++) {
      x[i] = i * 0.5 + (i > 0 ? 0 : 0);
      y[i] = Math.sin(i * 0.0017) * 40 + (rand() - 0.5) * 15;
    }
    const domains: Domain[] = [
      [0, (n - 1) * 0.5],
      [10_000, 40_000],
      [22_500, 27_500],
      [24_500, 25_500],
      [40_000, 45_000],
    ];
    const cache = {};
    for (const dpr of [1, 2]) {
      for (const xd of domains) {
        const expected = referenceDpr(x, y, xd, [-60, 60], plot, dpr);
        expect(encodeLinePath(x, y, null, n, ...xd, -60, 60, plot, undefined, 0, dpr, false)).toBe(expected);
        expect(encodeLinePath(x, y, null, n, ...xd, -60, 60, plot, undefined, 0, dpr, true)).toBe(expected);
        expect(encodeLinePath(x, y, null, n, ...xd, -60, 60, plot, cache, 0, dpr, false)).toBe(expected);
        expect(encodeLinePath(x, y, null, n, ...xd, -60, 60, plot, cache, 0, dpr, true)).toBe(expected);
      }
    }
  });

  it("handles gaps inside and on Level-2 (1024) and Level-1 (32) boundaries at DPR 1 and DPR 2", () => {
    const n = 8_192;
    const x = Float64Array.from({ length: n }, (_, i) => i * 1.13 + (i & 7) * 0.01);
    const y = Float64Array.from({ length: n }, (_, i) => Math.cos(i * 0.03) * 100);
    for (const idx of [0, 31, 32, 33, 1023, 1024, 1025, 2048, 3071, 4096, 5555, n - 1]) {
      y[idx] = idx % 2 === 0 ? NaN : Infinity;
    }
    const cache = {};
    for (const dpr of [1, 2]) {
      for (const xd of [
        [0, x[n - 1]!],
        [500, 6000],
        [1000, 2500],
      ] as Domain[]) {
        const expected = referenceDpr(x, y, xd, [-100, 100], plot, dpr);
        expect(encodeLinePath(x, y, null, n, ...xd, -100, 100, plot, undefined, 0, dpr, false)).toBe(expected);
        expect(encodeLinePath(x, y, null, n, ...xd, -100, 100, plot, cache, 0, dpr, false)).toBe(expected);
      }
    }
  });

  it("matches unindexed reference with RegularX at DPR 1 and DPR 2", () => {
    const n = 12_000;
    const rx = regularX(100, 0.25, n);
    const xArr = Float64Array.from({ length: n }, (_, i) => 100 + i * 0.25);
    const y = Float64Array.from({ length: n }, (_, i) => Math.sin(i * 0.02) * 50 + (i % 17));
    const cache = {};
    for (const dpr of [1, 2]) {
      const xd: Domain = [200, 2900];
      const expected = referenceDpr(xArr, y, xd, [-60, 70], plot, dpr);
      expect(encodeLinePath(rx, y, null, n, ...xd, -60, 70, plot, undefined, 0, dpr, true)).toBe(expected);
      expect(encodeLinePath(rx, y, null, n, ...xd, -60, 70, plot, cache, 0, dpr, true)).toBe(expected);
    }
  });
});

describe("P1-A scanExtent & viewFast tick cache", () => {
  it("detects sorted, unsorted, duplicate, and non-finite x in single-pass scanExtent", () => {
    const y = new Float64Array([1, 5, NaN, -3, Infinity]);
    const ext: Extent = { min: Infinity, max: -Infinity, count: 0 };

    scanExtent(y, null, ext, new Float64Array([0, 1, 2, 3, 4]));
    expect(ext).toEqual({ min: -3, max: 5, count: 2, sorted: true });

    scanExtent(y, null, ext, new Float64Array([0, 2, 2, 3, 4]));
    expect(ext.sorted).toBe(false);

    scanExtent(y, null, ext, new Float64Array([0, 1, NaN, 3, 4]));
    expect(ext.sorted).toBe(false);

    scanExtent(y, null, ext, new Float64Array([0, 1, 2, Infinity, 4]));
    expect(ext.sorted).toBe(false);

    scanExtent(y, null, ext, new Float64Array([0, 1, 2, 3, Infinity]));
    expect(ext.sorted).toBe(false);
  });

  it("preserves spec.x.format in viewFast so renderXTicks reuses cached tick labels", () => {
    class MiniEl {
      readonly children: MiniEl[] = [];
      readonly attrs = new Map<string, string>();
      parent: MiniEl | null = null;
      textContent = "";
      id = "";
      constructor(
        readonly localName: string,
        readonly ownerDocument: { createElementNS: (_ns: string, tag: string) => MiniEl },
      ) {}
      get lastElementChild(): MiniEl | null {
        return this.children[this.children.length - 1] ?? null;
      }
      insertBefore(node: MiniEl, before: MiniEl | null) {
        node.remove();
        const idx = before ? this.children.indexOf(before) : -1;
        if (idx >= 0) this.children.splice(idx, 0, node);
        else this.children.push(node);
        node.parent = this;
        return node;
      }
      remove() {
        if (!this.parent) return;
        const idx = this.parent.children.indexOf(this);
        if (idx >= 0) this.parent.children.splice(idx, 1);
        this.parent = null;
      }
      getAttribute(name: string) {
        return this.attrs.get(name) ?? null;
      }
      hasAttribute(name: string) {
        return this.attrs.has(name);
      }
      setAttribute(name: string, value: string) {
        this.attrs.set(name, value);
      }
      removeAttribute(name: string) {
        this.attrs.delete(name);
      }
    }
    const doc = { createElementNS: (_ns: string, tag: string): MiniEl => new MiniEl(tag, doc) };
    const svg = new MiniEl("svg", doc);
    const env: RenderEnv = { width: 800, height: 320, locale: "en-US", theme: { values: {}, forcedColors: false }, dpr: 2 };
    const calls = new Map<number, number>();
    const options: LineOptions = {
      data: {
        x: Float64Array.from({ length: 5000 }, (_, i) => i),
        series: [{ name: "s0", values: Float64Array.from({ length: 5000 }, (_, i) => Math.sin(i * 0.01)) }],
      },
      xAxis: {
        format: (v) => {
          calls.set(v, (calls.get(v) ?? 0) + 1);
          return `t=${v}`;
        },
      },
    };
    const sink = { report: (_d: Diagnostic) => {} };
    const prep = lineDriver.prepare(options, sink);
    expect(prep.ok).toBe(true);
    const state = (prep as { ok: true; state: LineState }).state;
    lineDriver.measureAndRender(state, env, svg as unknown as SVGSVGElement, 31);

    // Pan slightly so most tick values remain in view — cached ticks must NOT re-call format().
    const before2000 = calls.get(2000) ?? 0;
    expect(before2000).toBe(1);
    expect(lineDriver.viewFast!(state, [50, 4950], svg as unknown as SVGSVGElement)).toBe(true);
    expect(lineDriver.viewFast!(state, [100, 4900], svg as unknown as SVGSVGElement)).toBe(true);
    expect(calls.get(2000)).toBe(1);
  });
});

describe("P1-A Pareto-V2 bundle & bare-import guardrails", () => {
  it("keeps charts/line within the gzip-9 cap and bare imports at 0 B", () => {
    const lineOut = esbuild.buildSync({
      stdin: {
        contents: `export * from "./packages/axylo/src/charts/line.ts";`,
        resolveDir: process.cwd(),
        loader: "ts",
      },
      bundle: true,
      minify: true,
      format: "esm",
      write: false,
      define: { __DEV__: "false" },
    }).outputFiles[0]!.contents;
    const gz9 = gzipSync(lineOut, { level: 9 }).length;
    expect(gz9).toBeLessThanOrEqual(gzip9Bytes["axylo/charts/line"]);

    for (const entry of [
      "./packages/axylo/src/charts/line.ts",
      "./packages/axylo/src/charts/cartesian-core.ts",
      "./packages/axylo/src/features/stream.ts",
    ]) {
      const bare = esbuild.buildSync({
        stdin: { contents: `import "${entry}";`, resolveDir: process.cwd(), loader: "ts" },
        bundle: true,
        minify: true,
        format: "esm",
        write: false,
        ignoreAnnotations: true,
        define: { __DEV__: "false" },
      }).outputFiles[0]!.contents;
      expect(bare.length, entry).toBe(0);
    }
  });
});
