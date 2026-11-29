import { describe, expect, it } from "vitest";
import { build, type Metafile } from "esbuild";
import { encodeBandPath } from "../src/charts/band-path";
import type { Plot } from "../src/charts/cartesian-core";
import { fileURLToPath } from "node:url";

const pkg = fileURLToPath(new URL("..", import.meta.url));

type Domain = readonly [number, number];

// Independent, uncapped reference of the band algorithm (one scratch slot per scanned point),
// written from the "both boundaries' extrema per device column" rule rather than copied output.
function reference(
  x: ArrayLike<number>,
  low: ArrayLike<number>,
  high: ArrayLike<number>,
  xDomain: Domain,
  yDomain: Domain,
  plot: Plot,
  dpr: number,
  sign?: ArrayLike<number>,
): string {
  const unit = (v: number, [a, b]: Domain) => (v - a) / (b - a);
  const px = (i: number) => plot.left + unit(x[i]!, xDomain) * plot.width;
  const py = (v: number) => plot.top + plot.height + unit(v, yDomain) * -plot.height;
  let start = 0;
  while (start < x.length && x[start]! < xDomain[0]) start++;
  start = Math.max(0, start - 1);
  let end = 0;
  while (end < x.length && x[end]! < xDomain[1]) end++;
  if (end < x.length && x[end] === xDomain[1]) end++;
  end = Math.min(x.length, end + 1);
  const dense = end - start > 2 * plot.width * dpr;
  const runs: number[][] = [];
  let run: number[] = [];
  let group: number[] | null = null;
  let column = NaN;
  const flush = () => {
    if (group) run.push(...[...new Set(group)].sort((a, b) => a - b));
    group = null;
  };
  const close = () => {
    flush();
    if (run.length) runs.push(run);
    run = [];
  };
  let previous = 0;
  for (let i = start; i < end; i++) {
    if (!Number.isFinite(high[i])) {
      close();
      previous = 0;
      continue;
    }
    const s = sign?.[i] ?? 0;
    if (previous * s < 0) close();
    if (s) previous = s;
    if (!dense) {
      run.push(i);
      continue;
    }
    const c = Math.floor(px(i) * dpr);
    if (!group || c !== column) {
      flush();
      group = [i, i, i, i, i, i];
      column = c;
      continue;
    }
    if (low[i]! < low[group[1]!]!) group[1] = i;
    if (low[i]! > low[group[2]!]!) group[2] = i;
    if (high[i]! < high[group[3]!]!) group[3] = i;
    if (high[i]! > high[group[4]!]!) group[4] = i;
    group[5] = i;
  }
  close();
  return runs
    .map(
      (r) =>
        r.map((i, j) => (j ? "L" : "M") + `${px(i)},${py(high[i]!)}`).join("") +
        r
          .slice()
          .reverse()
          .map((i) => `L${px(i)},${py(low[i]!)}`)
          .join("") +
        "Z",
    )
    .join("");
}

function series(n: number, seed: number) {
  let s = seed >>> 0;
  const rand = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  const x = new Float64Array(n);
  const low = new Float64Array(n);
  const high = new Float64Array(n);
  const sign = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    x[i] = i;
    // Quantised values force ties inside a device column.
    high[i] = Math.round((rand() - 0.5) * 8);
    low[i] = rand() < 0.5 ? 0 : Math.round((rand() - 0.5) * 4);
    sign[i] = high[i]! >= 0 ? 1 : -1;
    if (rand() < 0.002) high[i] = NaN;
  }
  return { x, low, high, sign };
}

const cases: Array<{ name: string; n: number; plot: Plot; dpr: number; domain?: Domain }> = [
  { name: "sparse", n: 40, plot: { left: 3, top: 2, width: 200, height: 100 }, dpr: 1 },
  {
    name: "dense fractional origin",
    n: 5_000,
    plot: { left: 10.3, top: 1, width: 97.7, height: 50 },
    dpr: 1.5,
  },
  {
    name: "dense zoomed",
    n: 20_000,
    plot: { left: 0.5, top: 0, width: 300, height: 80 },
    dpr: 2,
    domain: [4000.5, 9000.25],
  },
  { name: "dense 100k", n: 100_000, plot: { left: 7.25, top: 0, width: 640, height: 300 }, dpr: 2 },
  {
    name: "dense 1M",
    n: 1_000_000,
    plot: { left: 0, top: 0, width: 1280, height: 400 },
    dpr: 1.25,
  },
];

describe("K1c band path", () => {
  for (const c of cases) {
    it(`matches the uncapped reference with ties, gaps and sign changes (${c.name})`, () => {
      const { x, low, high, sign } = series(c.n, c.n);
      const xd: Domain = c.domain ?? [0, c.n - 1];
      const yd: Domain = [-6, 6];
      for (const s of [undefined, sign]) {
        expect(encodeBandPath(x, low, high, null, xd, yd, c.plot, c.dpr, s)).toBe(
          reference(x, low, high, xd, yd, c.plot, c.dpr, s),
        );
      }
    });

    it(`treats a null or omitted low as an all-zero column, bit for bit (${c.name})`, () => {
      const { x, high, sign } = series(c.n, c.n + 7);
      const zero = new Float64Array(c.n);
      const xd: Domain = c.domain ?? [0, c.n - 1];
      const yd: Domain = [-6, 6];
      for (const s of [undefined, sign]) {
        const explicit = encodeBandPath(x, zero, high, null, xd, yd, c.plot, c.dpr, s);
        expect(encodeBandPath(x, null, high, null, xd, yd, c.plot, c.dpr, s)).toBe(explicit);
        expect(encodeBandPath(x, undefined, high, null, xd, yd, c.plot, c.dpr, s)).toBe(explicit);
      }
    });
  }

  it("reads through a sort order exactly like the sorted columns (zoomed, fractional origin and DPR, two exterior neighbours)", () => {
    const c = cases[2]!;
    const { x, low, high, sign } = series(c.n, 7);
    // Store row k at a scrambled position; order[k] points back to it.
    const order = new Uint32Array(c.n);
    for (let k = 0; k < c.n; k++) order[k] = (k * 7919) % c.n;
    const sx = new Float64Array(c.n), sl = new Float64Array(c.n), sh = new Float64Array(c.n), ss = new Float64Array(c.n);
    for (let k = 0; k < c.n; k++) {
      const i = order[k]!;
      sx[i] = x[k]!;
      sl[i] = low[k]!;
      sh[i] = high[k]!;
      ss[i] = sign[k]!;
    }
    const xd = c.domain!;
    const yd: Domain = [-6, 6];
    expect(encodeBandPath(sx, sl, sh, order, xd, yd, c.plot, c.dpr, ss)).toBe(
      reference(x, low, high, xd, yd, c.plot, c.dpr, sign),
    );
  });

  it("keeps non-finite entries of an explicit low column", () => {
    const x = [0, 1, 2];
    const low = [0, NaN, 1];
    const high = [2, 2, 2];
    const plot = { left: 0, top: 0, width: 100, height: 10 };
    expect(encodeBandPath(x, low, high, null, [0, 2], [0, 2], plot, 1)).toBe(
      reference(x, low, high, [0, 2], [0, 2], plot, 1),
    );
    expect(encodeBandPath(x, low, high, null, [0, 2], [0, 2], plot, 1)).toContain("NaN");
  });

  it("finds exact 100k extrema without a 100k scratch array", () => {
    const n = 100_000;
    const x = new Float64Array(n);
    const high = new Float64Array(n).fill(1);
    const low = new Float64Array(n);
    for (let i = 0; i < n; i++) x[i] = i;
    high[50_000] = 1e6;
    high[70_000] = -1e6;
    low[30_000] = -1e6;
    const plot = { left: 0, top: 0, width: 100, height: 100 };
    const lengths: number[] = [];
    const Native = globalThis.Uint32Array;
    globalThis.Uint32Array = new Proxy(Native, {
      construct(target, args: unknown[]) {
        if (typeof args[0] === "number") lengths.push(args[0]);
        return Reflect.construct(target, args) as object;
      },
    });
    let d: string;
    try {
      d = encodeBandPath(x, low, high, null, [0, n - 1], [-1e6, 1e6], plot, 1);
    } finally {
      globalThis.Uint32Array = Native;
    }
    // Spike/dip land at the plot's top/bottom edges (y = 0 / 100) at their own x positions.
    expect(d).toContain(`L${(50_000 / (n - 1)) * 100},0L`);
    expect(d).toContain(`L${(70_000 / (n - 1)) * 100},100L`);
    expect(d).toContain(`L${(30_000 / (n - 1)) * 100},100`);
    expect(d.match(/M/g)).toHaveLength(1);
    expect(Math.max(...lengths)).toBeLessThanOrEqual(6 * (Math.ceil(100 * 1) + 3));
  });
});

describe("K1c bundle boundaries", () => {
  const entries = ["line", "bar", "scatter", "histogram", "candlestick", "area"];
  const reached = (meta: Metafile, entry: string): number => {
    const outputs = meta.outputs;
    const start = Object.keys(outputs).find((o) =>
      outputs[o]!.entryPoint?.endsWith(`charts/${entry}.ts`),
    );
    const seen = new Set<string>();
    const walk = (o: string): void => {
      if (seen.has(o)) return;
      seen.add(o);
      for (const imp of outputs[o]!.imports) if (!imp.external) walk(imp.path);
    };
    walk(start!);
    let bytes = 0;
    for (const o of seen)
      for (const [file, info] of Object.entries(outputs[o]!.inputs))
        if (file.endsWith("charts/band-path.ts")) bytes += info.bytesInOutput;
    return bytes;
  };

  it("split production graph: line, bar, scatter, histogram and candlestick reach 0 B of band-path.ts; area does not", async () => {
    const result = await build({
      entryPoints: Object.fromEntries(entries.map((e) => [`charts/${e}`, `src/charts/${e}.ts`])),
      absWorkingDir: pkg,
      outdir: "out",
      bundle: true,
      splitting: true,
      format: "esm",
      minify: true,
      target: "es2022",
      write: false,
      metafile: true,
      logLevel: "silent",
      define: { __DEV__: "false", __BENCH__: "false" },
    });
    for (const e of entries.filter((e) => e !== "area"))
      expect([e, reached(result.metafile, e)]).toEqual([e, 0]);
    expect(reached(result.metafile, "area")).toBeGreaterThan(0);
  });

  it("standalone charts/line bundle has 0 B of band-path.ts", async () => {
    const result = await build({
      stdin: { contents: 'export * from "./src/charts/line.ts";', resolveDir: pkg },
      bundle: true,
      format: "esm",
      minify: true,
      write: false,
      metafile: true,
      logLevel: "silent",
      define: { __DEV__: "false", __BENCH__: "false" },
    });
    const out = Object.values(result.metafile.outputs)[0]!;
    const bytes = Object.entries(out.inputs)
      .filter(([f]) => f.endsWith("charts/band-path.ts"))
      .reduce((s, [, i]) => s + i.bytesInOutput, 0);
    expect(bytes).toBe(0);
  });
});
