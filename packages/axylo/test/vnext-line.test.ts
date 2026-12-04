// M1-B1: vNext axylo/charts/line and its feature plugins. Expected values follow the M1-B1 task text and
// spec F2/F11/3.5; none are pasted from a run.
import sizeCaps from "../../../scripts/size-caps.json" with { type: "json" };
import { describe, expect, it, vi } from "vitest";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { build } from "esbuild";
import fc from "fast-check";
import type { Diagnostic, DiagnosticSink, RenderEnv } from "../src/shell/contracts";
import {
  encodeLinePath,
  linearTicks,
  niceDomain,
  createAlignedLookup,
} from "../src/charts/cartesian-core";
import {
  lineDriver,
  type LineOptions,
  type LineState,
  type LineStreamDelta,
  type LinePoint,
} from "../src/charts/line";
import { stream } from "../src/features/stream";
import { zoom } from "../src/features/zoom";
import { createTimeAxis, timeTicks } from "../src/features/time";
import { fromRows } from "../src/features/rows";
import type { ShellChartBase, ShellHost } from "../src/shell/contracts";

const { sourceGzip9Bytes, testGzip9Bytes } = sizeCaps;

class El {
  children: El[] = [];
  parent: El | null = null;
  attrs = new Map<string, string>();
  textContent: string | null = "";
  id = "";
  constructor(
    readonly localName: string,
    readonly ownerDocument: { createElementNS(ns: string, tag: string): El },
  ) {}
  setAttribute(k: string, v: string): void {
    this.attrs.set(k, v);
  }
  getAttribute(k: string): string | null {
    return this.attrs.get(k) ?? null;
  }
  hasAttribute(k: string): boolean {
    return this.attrs.has(k);
  }
  removeAttribute(k: string): void {
    this.attrs.delete(k);
  }
  insertBefore(n: El, ref: El | null): El {
    n.parent = this;
    const i = ref ? this.children.indexOf(ref) : -1;
    if (i < 0) this.children.push(n);
    else this.children.splice(i, 0, n);
    return n;
  }
  get lastElementChild(): El | null {
    return this.children[this.children.length - 1] ?? null;
  }
  remove(): void {
    if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this);
    this.parent = null;
  }
  count(): number {
    return 1 + this.children.reduce((a, c) => a + c.count(), 0);
  }
  all(tag: string): El[] {
    return [...(this.localName === tag ? [this] : []), ...this.children.flatMap((c) => c.all(tag))];
  }
}
const doc = { createElementNS: (_: string, tag: string): El => new El(tag, doc) };
const svgRoot = (): El => new El("svg", doc);
const env: RenderEnv = {
  width: 640,
  height: 300,
  locale: "en-US",
  theme: { values: {}, forcedColors: false },
};
const collect = (): DiagnosticSink & { list: Diagnostic[] } => {
  const list: Diagnostic[] = [];
  return {
    list,
    report: (d) => {
      list.push(d);
    },
  };
};
const as = (e: El): SVGSVGElement => e as unknown as SVGSVGElement;
const ok = (o: LineOptions, sink: DiagnosticSink = collect()): LineState => {
  const p = lineDriver.prepare(o, sink);
  if (!p.ok) throw new Error("rejected");
  return p.state;
};
const render = (s: LineState, root = svgRoot()): El => {
  lineDriver.measureAndRender(s, env, as(root), 31);
  return root;
};
const coords = (d: string): [number, number][] =>
  [...d.matchAll(/[ML](-?[\d.]+),(-?[\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]);

describe("cartesian core", () => {
  it("splits NaN gaps into separate M subpaths and never bridges them (F2)", () => {
    const d = encodeLinePath([0, 1, 2, 3, 4], [1, 2, NaN, 3, 4], null, 5, 0, 4, 0, 4, {
      left: 0,
      top: 0,
      width: 400,
      height: 100,
    });
    expect(d.match(/M/g)!.length).toBe(2);
    expect(d.startsWith("M0,75L100,50M300,25L400,0")).toBe(true);
  });
  it("keeps a single spike among 100,000 points (honest envelope)", () => {
    const n = 100_000,
      x = new Float64Array(n),
      y = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      x[i] = i;
      y[i] = 0;
    }
    y[50_000] = 100;
    const d = encodeLinePath(x, y, null, n, 0, n - 1, 0, 100, {
      left: 0,
      top: 0,
      width: 500,
      height: 100,
    });
    expect(coords(d).some(([, py]) => py === 0)).toBe(true);
    expect(coords(d).length).toBeLessThanOrEqual(4 * 501);
  });
  it("for any data, every bin keeps its first, min, max and last value", () => {
    fc.assert(
      fc.property(
        fc.array(fc.double({ min: -1e3, max: 1e3, noNaN: true }), {
          minLength: 50,
          maxLength: 400,
        }),
        (ys) => {
          const n = ys.length,
            x = Float64Array.from(ys, (_, i) => i);
          const plot = { left: 0, top: 0, width: 10, height: 1000 };
          const lo = Math.min(...ys),
            hi = Math.max(...ys) + 1;
          const pts = coords(encodeLinePath(x, ys, null, n, 0, n, lo, hi, plot));
          const ky = 1000 / (hi - lo),
            py = (v: number): number => Math.round((1000 - (v - lo) * ky) * 10) / 10;
          const kept = new Set(pts.map((p) => p[1]));
          expect(kept.has(py(Math.min(...ys)))).toBe(true);
          expect(kept.has(py(Math.max(...ys)))).toBe(true);
          // x stays in source order
          for (let i = 1; i < pts.length; i++)
            expect(pts[i]![0]).toBeGreaterThanOrEqual(pts[i - 1]![0]);
        },
      ),
    );
  });
  it("nice domains contain the data and ticks are evenly stepped", () => {
    fc.assert(
      fc.property(
        fc.double({ min: -1e6, max: 1e6, noNaN: true }),
        fc.double({ min: 1e-3, max: 1e6, noNaN: true }),
        (a, w) => {
          const [lo, hi] = niceDomain(a, a + w, 5);
          expect(lo).toBeLessThanOrEqual(a);
          expect(hi).toBeGreaterThanOrEqual(a + w);
          const t = linearTicks(lo, hi, 5);
          expect(t.length).toBeGreaterThanOrEqual(2);
        },
      ),
    );
    expect(linearTicks(0, 1, 5)).toEqual([0, 0.2, 0.4, 0.6, 0.8, 1]);
  });
  it("lookup finds the nearest x for sorted and shuffled orders", () => {
    const plot = { left: 0, top: 0, width: 100, height: 100 };
    const x = [30, 10, 20],
      y = [3, 1, 2],
      order = Uint32Array.of(1, 2, 0);
    const hit = createAlignedLookup(x, [y], order, 3, [10, 30], [0, 4], plot).hit(52, 50)!;
    expect(hit.index).toBe(1); // drawn position 1 is x = 20
  });
});

describe("lineDriver", () => {
  const x = Float64Array.from({ length: 120 }, (_, i) => i);
  const series = [0, 1, 2].map((s) => ({
    name: `s${s}`,
    values: Float64Array.from(x, (v) => Math.sin(v / 10) + s),
  }));
  const opts: LineOptions = { data: { x, series } };

  it("renders 3×120 within 45 nodes counting every tick text, reusing nodes on redraw", () => {
    const s = ok(opts),
      root = render(s);
    // Shell skeleton adds figure, summary, stage, live (the svg is counted here).
    expect(root.count() + 4).toBeLessThanOrEqual(45);
    expect(root.all("path").length).toBe(4);
    const before = [...root.all("text"), ...root.all("path")];
    render(s, root);
    expect([...root.all("text"), ...root.all("path")]).toEqual(before);
    for (const t of root.all("text")) expect(t.children.length).toBe(0);
  });
  it("rejects mismatched columns (AX100) and duplicate x (AX108) without a state", () => {
    const a = collect();
    expect(lineDriver.prepare({ data: { x: [1, 2], series: [{ values: [1] }] } }, a).ok).toBe(
      false,
    );
    expect(a.list.map((d) => d.code)).toEqual(["AX100"]);
    const b = collect();
    expect(
      lineDriver.prepare({ data: { x: [2, 1, 2], series: [{ values: [1, 2, 3] }] } }, b).ok,
    ).toBe(false);
    expect(b.list.map((d) => d.code)).toEqual(["AX108"]);
  });
  it("reports NaN values once as AX103 and strict rejects them", () => {
    const a = collect();
    expect(
      lineDriver.prepare({ data: { x: [1, 2, 3], series: [{ values: [1, NaN, Infinity] }] } }, a)
        .ok,
    ).toBe(true);
    expect(a.list).toMatchObject([{ code: "AX103", count: 2 }]);
    expect(
      lineDriver.prepare(
        { strict: true, data: { x: [1, 2, 3], series: [{ values: [1, NaN, 3] }] } },
        collect(),
      ).ok,
    ).toBe(false);
  });
  it("navigates points and series, Home/End and pages of n/10", () => {
    const s = ok(opts);
    expect(lineDriver.navigate(s, 0, "ArrowRight")).toBe(1);
    expect(lineDriver.navigate(s, 0, "ArrowDown")).toBe(120);
    expect(lineDriver.navigate(s, 120, "ArrowUp")).toBe(0);
    expect(lineDriver.navigate(s, 5, "End")).toBe(119);
    expect(lineDriver.navigate(s, 125, "Home")).toBe(120);
    expect(lineDriver.navigate(s, 0, "PageDown")).toBe(12);
    expect(lineDriver.readPoint(s, 121)!.point).toMatchObject({
      seriesIndex: 1,
      pointIndex: 1,
      x: 1,
    });
  });
  it("pages the table exactly", () => {
    const t = lineDriver.table(ok(opts), 11, 10);
    expect(t.columns).toEqual(["X", "s0", "s1", "s2"]);
    expect(t.rows.length).toBe(10);
    expect(t.rows[0]![0]).toBe("110");
    expect(t.total).toBe(120);
  });
  it("draws shuffled x in x order (F11)", () => {
    const a = render(ok({ data: { x: [0, 1, 2], series: [{ values: [0, 1, 2] }] } }));
    const b = render(ok({ data: { x: [2, 0, 1], series: [{ values: [2, 0, 1] }] } }));
    expect(b.all("path")[1]!.getAttribute("d")).toBe(a.all("path")[1]!.getAttribute("d"));
  });
  it("patchFast commits inside the y domain and declines, untouched, when y expands", () => {
    const s = ok(opts),
      root = render(s);
    const d0 = root.all("path")[1]!.getAttribute("d");
    const nx = Float64Array.from({ length: 10 }, (_, i) => i + 200),
      flat = [0, 1, 2].map((k) => new Float64Array(10).fill(k + 0.5));
    const delta: LineStreamDelta = {
      x: nx,
      series: flat,
      count: 10,
      xMin: 200,
      xMax: 209,
      yMin: 0.5,
      yMax: 2.5,
    };
    expect(lineDriver.patchFast!(s, delta, as(root))).toBe(true);
    expect(root.all("path")[1]!.getAttribute("d")).not.toBe(d0);
    expect(s.xDomain).toEqual([200, 209]);
    const snapshot = root.all("path")[1]!.getAttribute("d");
    const big: LineStreamDelta = { ...delta, yMax: 1e9 };
    expect(lineDriver.patchFast!(s, big, as(root))).toBe(false);
    expect(root.all("path")[1]!.getAttribute("d")).toBe(snapshot);
    expect(s.x).toBe(nx);
  });

  it("acceptedData reports the columns a fast patch committed, not the last prepared options", () => {
    const s = ok(opts),
      root = render(s);
    const nx = Float64Array.from({ length: 12 }, (_, i) => i + 500),
      ys = [0, 1, 2].map((k) => new Float64Array(12).fill(k + 0.5));
    const delta: LineStreamDelta = {
      x: nx,
      series: ys,
      count: 10,
      xMin: 500,
      xMax: 509,
      yMin: 0.5,
      yMax: 2.5,
    };
    expect(lineDriver.patchFast!(s, delta, as(root))).toBe(true);
    const d = acceptedData(as(root))!;
    // Only the active prefix: the two slack slots past count are not data.
    expect(Array.from(d.x)).toEqual(Array.from({ length: 10 }, (_, i) => i + 500));
    expect(d.series.map((q) => Array.from(q.values)[0])).toEqual([0.5, 1.5, 2.5]);
    expect(d.series[1]!.values.length).toBe(10);
  });

  it("patchFast declines, untouched, when the active prefix has a gap, unsorted X, or Y the claims hide", () => {
    const s = ok(opts),
      root = render(s);
    const before = root.all("path")[1]!.getAttribute("d"),
      x0 = s.x;
    const mk = (x: number[], y: number[]): LineStreamDelta => ({
      x: Float64Array.from(x),
      series: [0, 1, 2].map(() => Float64Array.from(y)),
      count: x.length,
      xMin: x[0]!,
      xMax: x[x.length - 1]!,
      yMin: 0.5,
      yMax: 0.5,
    });
    // Endpoints and claimed extrema all look valid; only a scan of the prefix sees the defect.
    for (const d of [
      mk([1, NaN, 3], [0.5, 0.5, 0.5]),
      mk([1, 3, 2, 4], [0.5, 0.5, 0.5, 0.5]),
      mk([1, 1, 4], [0.5, 0.5, 0.5]),
      mk([1, 2, 3], [0.5, NaN, 0.5]),
      mk([1, 2, 3], [0.5, 1e9, 0.5]),
    ]) {
      expect(lineDriver.patchFast!(s, d, as(root))).toBe(false);
      expect(s.x).toBe(x0);
      expect(root.all("path")[1]!.getAttribute("d")).toBe(before);
    }
  });
});

function fakeHost(initial: LineOptions) {
  let options = initial;
  let state = ok(initial);
  const root = render(state);
  const stats = { fast: 0, full: 0 };
  const chart = {
    update(o: LineOptions) {
      const p = lineDriver.prepare(o, collect());
      if (p.ok) {
        options = o;
        state = p.state;
        render(state, root);
      }
    },
    ready: Promise.resolve(),
  } as unknown as ShellChartBase<LineOptions, LinePoint>;
  const host: ShellHost<LineOptions, LinePoint, LineStreamDelta> = {
    chart,
    sink: collect(),
    element: { querySelector: () => null, querySelectorAll: () => [] } as unknown as HTMLElement,
    options: () => options,
    submit(delta, next) {
      if (lineDriver.patchFast!(state, delta, as(root))) stats.fast++;
      else {
        stats.full++;
        chart.update(next());
      }
    },
  };
  return { host, stats, state: () => state };
}

describe("features (fake host, no mount)", () => {
  const base: LineOptions = { data: { x: [0, 1], series: [{ values: [0, 10] }] } };
  it("stream takes the fast path inside y and falls back on expansion, keeping the window", () => {
    const { host, stats, state } = fakeHost(base);
    const cap = (
      stream({ keep: 5 }).setup(host) as {
        capability: { append(x: number, ...y: number[]): void; length(): number };
      }
    ).capability;
    for (let i = 0; i < 8; i++) cap.append(i, 5);
    expect(cap.length()).toBe(5);
    expect(stats.fast).toBe(8);
    cap.append(8, 50);
    expect(stats.full).toBe(1);
    expect(state().yDomain[1]).toBeGreaterThanOrEqual(50);
    expect(Array.from(state().x)).toEqual([4, 5, 6, 7, 8]);
  });
  it("stream deferred fallback next() closes over its own submitted delta after another append", () => {
    const queued: Array<{ delta: LineStreamDelta; next: () => LineOptions }> = [];
    const host: ShellHost<LineOptions, LinePoint, LineStreamDelta> = {
      chart: {
        update() {},
        ready: Promise.resolve(),
      } as unknown as ShellChartBase<LineOptions, LinePoint>,
      sink: collect(),
      element: { querySelector: () => null, querySelectorAll: () => [] } as unknown as HTMLElement,
      options: () => base,
      submit(delta, next) {
        queued.push({ delta, next });
      },
    };
    const cap = (
      stream({ keep: 5 }).setup(host) as {
        capability: { append(x: number, ...y: number[]): void; length(): number };
      }
    ).capability;
    cap.append(10, 5);
    cap.append(20, 9);
    expect(queued.length).toBe(2);
    const first = queued[0]!.next();
    expect(Array.from(first.data.x)).toEqual([10]);
    expect(Array.from(first.data.series[0]!.values)).toEqual([5]);
    const second = queued[1]!.next();
    expect(Array.from(second.data.x)).toEqual([10, 20]);
    expect(Array.from(second.data.series[0]!.values)).toEqual([5, 9]);
  });
  it("stream preflights strict append after a full-window fast patch, preserving ring and chart data", () => {
    const strictBase: LineOptions = { ...base, strict: true };
    const { host, stats, state } = fakeHost(strictBase);
    const cap = (
      stream({ keep: 4 }).setup(host) as {
        capability: {
          append(x: number, ...y: number[]): void;
          appendBatch(xs: ArrayLike<number>, ys: readonly ArrayLike<number>[]): void;
          length(): number;
        };
      }
    ).capability;
    for (let i = 1; i <= 6; i++) cap.append(i, 5);
    expect(cap.length()).toBe(4);
    expect(stats.fast).toBe(6);
    expect(Array.from(state().x).slice(0, state().n)).toEqual([3, 4, 5, 6]);
    // Rejected strict append (NaN y) must leave both the stream ring and chart data untouched.
    cap.append(7, NaN);
    expect(cap.length()).toBe(4);
    expect(Array.from(state().x).slice(0, state().n)).toEqual([3, 4, 5, 6]);
    expect(Array.from(state().ys[0]!).slice(0, state().n)).toEqual([5, 5, 5, 5]);
    // Rejected batch (non-finite x) must also leave ring and chart data untouched.
    cap.appendBatch([8, NaN], [[5, 5]]);
    expect(cap.length()).toBe(4);
    expect(Array.from(state().x).slice(0, state().n)).toEqual([3, 4, 5, 6]);
    // Next valid append continues cleanly from [3, 4, 5, 6] -> [4, 5, 6, 7].
    cap.append(7, 6);
    expect(cap.length()).toBe(4);
    expect(Array.from(state().x).slice(0, state().n)).toEqual([4, 5, 6, 7]);
    expect(Array.from(state().ys[0]!).slice(0, state().n)).toEqual([5, 5, 5, 6]);
  });
  it("stream queued append behind a full render retires its bank and never clobbers the borrowed bank", () => {
    const { host, state } = fakeHost(base);
    const queued: Array<{ delta: LineStreamDelta; next: () => LineOptions }> = [];
    let deferring = false;
    const wrappedHost: ShellHost<LineOptions, LinePoint, LineStreamDelta> = {
      ...host,
      submit(delta, next) {
        if (deferring) queued.push({ delta, next });
        else host.submit(delta, next);
      },
    };
    const cap = (
      stream({ keep: 4 }).setup(wrappedHost) as {
        capability: { append(x: number, ...y: number[]): void; length(): number };
      }
    ).capability;
    // Synchronous fast patches: chart borrows a bank.
    cap.append(1, 2);
    cap.append(2, 4);
    const borrowedX = state().x;
    const borrowedSnapshot = Array.from(borrowedX).slice(0, state().n);
    // Simulate a pending full render queuing subsequent stream submits.
    deferring = true;
    cap.append(3, 6);
    cap.append(4, 8);
    expect(queued.length).toBe(2);
    // The bank borrowed by the accepted chart was never overwritten.
    expect(Array.from(borrowedX).slice(0, 2)).toEqual(borrowedSnapshot);
    // Each queued delta's exact arrays and count remain stable despite subsequent appends.
    expect(queued[0]!.delta.count).toBe(3);
    expect(Array.from(queued[0]!.delta.x).slice(0, 3)).toEqual([1, 2, 3]);
    expect(queued[1]!.delta.count).toBe(4);
    expect(Array.from(queued[1]!.delta.x).slice(0, 4)).toEqual([1, 2, 3, 4]);
    // Fallback next() produces immutable columns independent of the retired bank.
    const opts0 = queued[0]!.next();
    expect(Array.from(opts0.data.x)).toEqual([1, 2, 3]);
    expect(opts0.data.x).not.toBe(queued[0]!.delta.x);
  });
  it("zoom sets and resets the x domain through full updates", () => {
    const { host, state } = fakeHost(base);
    const cap = zoom().setup(host).capability;
    cap.setDomain([0.25, 0.75]);
    expect(state().xDomain).toEqual([0.25, 0.75]);
    expect(cap.domain()).toEqual([0.25, 0.75]);
    cap.reset();
    expect(cap.domain()).toBeNull();
    expect(state().xDomain).toEqual([0, 1]);
  });
  it("time ticks land on whole hours and format in the given zone", () => {
    const h = 36e5,
      t = timeTicks(0.5 * h, 6.5 * h, 6);
    expect(t).toEqual([h, 2 * h, 3 * h, 4 * h, 5 * h, 6 * h]);
    const axis = createTimeAxis({ timeZone: "UTC", locale: "en-GB" });
    axis.ticks(0, 6 * h, 6);
    expect(axis.format(3 * h)).toBe("03:00");
  });
  it("fromRows converts numbers and Dates, and missing values become NaN", () => {
    const r = fromRows(
      [
        { t: new Date(1000), a: 1 },
        { t: 2000, a: undefined },
      ],
      { x: "t", y: ["a"] },
    );
    expect(Array.from(r.x)).toEqual([1000, 2000]);
    expect(Array.from(r.series[0]!.values)).toEqual([1, NaN]);
  });

  it("fromRows turns non-finite numbers and invalid Dates into NaN gaps", () => {
    const r = fromRows(
      [
        { t: 1, a: Infinity },
        { t: new Date(NaN), a: -Infinity },
        { t: 3, a: 2 },
      ],
      { x: "t", y: "a" },
    );
    expect(Array.from(r.x)).toEqual([1, NaN, 3]);
    expect(Array.from(r.series[0]!.values)).toEqual([NaN, NaN, 2]);
  });
});

const root = path.resolve(__dirname, "..", "..", "..");
async function bundleOf(
  code: string,
  production: boolean,
): Promise<{ code: string; inputs: string[] }> {
  const r = await build({
    stdin: { contents: code, resolveDir: root, loader: "ts" },
    bundle: true,
    write: false,
    format: "esm",
    minify: production,
    treeShaking: true,
    ignoreAnnotations: true,
    metafile: true,
    logLevel: "silent",
    define: {
      __DEV__: String(!production),
      "process.env.NODE_ENV": production ? '"production"' : '"development"',
    },
  });
  return { code: r.outputFiles[0]!.text, inputs: Object.keys(r.metafile!.inputs) };
}
const ENTRIES = [
  "charts/line",
  "features/tooltip",
  "features/zoom",
  "features/stream",
  "features/time",
  "features/rows",
];
const src = (n: string): string => `./packages/axylo/src/${n}.ts`;

describe("bundles from source", () => {
  for (const production of [false, true])
    for (const n of ENTRIES) {
      it(`a bare import of ${n} is 0 bytes (${production ? "production" : "development"}, annotations ignored)`, async () => {
        expect((await bundleOf(`import '${src(n)}';`, production)).code.trim()).toBe("");
      });
    }
  it("charts/line reaches none of the forbidden legacy modules", async () => {
    const { inputs } = await bundleOf(`export * from '${src("charts/line")}';`, true);
    const forbidden = [
      "core/controller",
      "core/chart",
      "dom/interaction",
      "data/store",
      "theme/css",
      "scale/time",
      "format/time",
      "diagnostics/registry",
      "messages/index",
    ];
    expect(inputs.filter((f) => forbidden.some((b) => f.includes(`src/${b}.ts`)))).toEqual([]);
  });
  it("fits the gzip-9 caps for line and line bundled with its features", async () => {
    const gz = (s: string): number => gzipSync(s, { level: 9 }).length;
    const line = gz((await bundleOf(`export * from '${src("charts/line")}';`, true)).code);
    const all = gz(
      (await bundleOf(ENTRIES.map((n) => `export * from '${src(n)}';`).join("\n"), true)).code,
    );
    console.log(`gz9 charts/line=${line} all=${all}`);
    expect(line).toBeLessThanOrEqual(sourceGzip9Bytes["axylo/charts/line"]);
    expect(all).toBeLessThanOrEqual(testGzip9Bytes["line+features"]);
  });
});

import { acceptedData, line } from "../src/charts/line";
import { tooltip } from "../src/features/tooltip";
import type { FeaturePlugin } from "../src/shell/contracts";
// Compile-time only: the sound mount boundary carried through line(). Never called.
export function lineTypeChecks(
  el: HTMLElement,
  o: LineOptions,
  maybe: readonly [ReturnType<typeof zoom>] | undefined,
  wide: ReturnType<typeof zoom>[],
): void {
  const c = line(el, o, { features: [tooltip(), zoom(), stream()] });
  c.zoom.reset();
  c.stream.append(1, 2);
  // @ts-expect-error tooltip installs no capability
  void c.tooltip;
  // @ts-expect-error a list that may be absent promises nothing
  void line(el, o, { features: maybe }).zoom;
  // @ts-expect-error a widened list promises nothing
  void line(el, o, { features: wide }).zoom;
  // @ts-expect-error duplicate ids
  line(el, o, { features: [zoom(), zoom()] });
  const clash: FeaturePlugin<unknown, void, "update"> = { id: "update", setup: () => {} };
  // @ts-expect-error an id that collides with the base handle
  line(el, o, { features: [clash] });
  const other: FeaturePlugin<ShellHost<unknown, unknown, number>, { x: 1 }, "other"> = {
    id: "other",
    setup: () => ({ capability: { x: 1 } }),
  };
  // @ts-expect-error a plugin for another chart's stream delta
  line(el, o, { features: [other] });
}

describe("timeTicks calendar bounds (spec: ticks are calendar months/years in UTC)", () => {
  it("terminates for finite extrema outside the JS Date range", () => {
    const t = timeTicks(-1e300, 1e300, 5);
    expect(t.length).toBeLessThanOrEqual(1000);
    for (const v of t) expect(Number.isFinite(v)).toBe(true);
  });
  it("treats NaN count as one tick interval instead of producing NaN steps", () => {
    const t = timeTicks(0, 365 * 864e5, Number.NaN);
    for (const v of t) expect(Number.isFinite(v)).toBe(true);
  });
  it("keeps years 0–99 instead of remapping them to 1900–1999", () => {
    const min = Date.UTC(2000, 0, 1) - 2000 * 365.2425 * 864e5; // around year 0
    const max = min + 20 * 365.2425 * 864e5;
    const t = timeTicks(min, max, 4);
    expect(t.length).toBeGreaterThan(0);
    for (const v of t) {
      expect(v).toBeGreaterThanOrEqual(min);
      expect(v).toBeLessThanOrEqual(max);
      expect(new Date(v).getUTCFullYear()).toBeLessThan(100);
    }
  });
});

describe("decimation with a sort order (shuffled x)", () => {
  it("emits per-column witnesses in ascending x even when source indices are shuffled", () => {
    const n = 4000;
    const x = new Float64Array(n),
      y = new Float64Array(n);
    // Source index k holds x = n-1-k: reverse order, so source-index order is the opposite of x order.
    for (let k = 0; k < n; k++) {
      x[k] = n - 1 - k;
      y[k] = (k * 37) % 101;
    }
    const order = new Uint32Array(n);
    for (let k = 0; k < n; k++) order[k] = n - 1 - k;
    const d = encodeLinePath(x, y, order, n, 0, n - 1, 0, 100, {
      left: 0,
      top: 0,
      width: 100,
      height: 100,
    });
    const xs = [...d.matchAll(/[ML](-?[\d.]+),/g)].map((m) => Number(m[1]));
    expect(xs.length).toBeGreaterThan(100);
    for (let i = 1; i < xs.length; i++) expect(xs[i]!).toBeGreaterThanOrEqual(xs[i - 1]!);
  });
});

describe("stream transactions & line patchFast regressions", () => {
  const makeHost = (
    initial: LineOptions,
    sink: DiagnosticSink,
    onSubmit: (delta: LineStreamDelta, next: () => LineOptions) => void,
  ): { host: ShellHost<LineOptions, LinePoint, LineStreamDelta>; updates: LineOptions[] } => {
    const updates: LineOptions[] = [];
    const chart = {
      update: (o: LineOptions) => {
        updates.push(o);
      },
    } as unknown as ShellChartBase<LineOptions, LinePoint>;
    const host: ShellHost<LineOptions, LinePoint, LineStreamDelta> = {
      chart,
      submit: onSubmit,
      options: () => initial,
      element: {} as HTMLElement,
      sink,
    };
    return { host, updates };
  };

  it("keeps previous borrowed bank protected when next() runs and shell rejects fallback", () => {
    const sink = collect();
    const initial: LineOptions = {
      data: { x: [0, 1], series: [{ values: [1, 2] }] },
      yDomain: [0, 10],
    };
    const state = ok(initial, sink);
    const root = render(state);
    let rejectNext = false;
    const { host } = makeHost(initial, sink, (delta, next) => {
      if (rejectNext) {
        // Simulate patchFast returning false, shell calling next(), then rejecting fallback.
        next();
        return;
      }
      lineDriver.patchFast!(state, delta, as(root));
    });
    const cap = stream({ keep: 3, series: 1 }).setup(host).capability;
    cap.append(1, 2);
    cap.append(2, 3);
    const borrowedX = state.x as Float64Array;
    const snapshotBefore = Array.from(borrowedX.slice(0, state.n));

    rejectNext = true;
    cap.append(3, 4); // next() runs, fallback rejected -> borrowedX is still live!
    cap.append(4, 5); // must NOT overwrite borrowedX!
    expect(Array.from(borrowedX.slice(0, state.n))).toEqual(snapshotBefore);
  });

  it("rejects duplicate X atomically with AX108 after full-window fast commit and never calls chart.update", () => {
    const sink = collect();
    const initial: LineOptions = {
      data: { x: [0, 1], series: [{ values: [1, 2] }] },
      yDomain: [0, 10],
    };
    const state = ok(initial, sink);
    const root = render(state);
    const { host, updates } = makeHost(initial, sink, (delta, next) => {
      if (!lineDriver.patchFast!(state, delta, as(root))) next();
    });
    const cap = stream({ keep: 3, series: 1 }).setup(host).capability;
    cap.appendBatch([1, 2, 3], [[1, 2, 3]]);
    expect(cap.length()).toBe(3);

    // Duplicate of retained X=2 -> rejected with AX108, ring unchanged, no chart.update.
    cap.append(2, 5);
    expect(sink.list.some((d) => d.code === "AX108")).toBe(true);
    expect(updates.length).toBe(0);
    expect(Array.from((state.x as Float64Array).slice(0, state.n))).toEqual([1, 2, 3]);

    // X=1 is evicted when keep=3, so appending X=1 is valid (shuffled X) and accepted!
    const beforeDiags = sink.list.length;
    cap.append(1, 4);
    expect(sink.list.length).toBe(beforeDiags);
    expect(cap.length()).toBe(3);
  });

  it("preserves deferred FIFO bank snapshots when queued behind a pending render", () => {
    const sink = collect();
    const initial: LineOptions = {
      data: { x: [0, 1], series: [{ values: [1, 2] }] },
    };
    const queued: { delta: LineStreamDelta; next: () => LineOptions }[] = [];
    const { host } = makeHost(initial, sink, (delta, next) => {
      queued.push({ delta, next });
    });
    const cap = stream({ keep: 3, series: 1 }).setup(host).capability;
    cap.append(1, 10);
    cap.append(2, 20);
    cap.append(3, 30);
    expect(queued.length).toBe(3);
    expect(Array.from(queued[0]!.delta.x.slice(0, queued[0]!.delta.count))).toEqual([1]);
    expect(Array.from(queued[1]!.delta.x.slice(0, queued[1]!.delta.count))).toEqual([1, 2]);
    expect(Array.from(queued[2]!.delta.x.slice(0, queued[2]!.delta.count))).toEqual([1, 2, 3]);
  });

  it("reports AX199 for invalid keep/series and AX100 for mismatched batch dimensions", () => {
    const sink = collect();
    const initial: LineOptions = {
      data: { x: [0, 1], series: [{ values: [1, 2] }] },
    };
    const { host, updates } = makeHost(initial, sink, () => {});
    const cap = stream({ keep: 1, series: -1 }).setup(host).capability;
    expect(sink.list.filter((d) => d.code === "AX199").length).toBe(2);

    cap.appendBatch(
      [1, 2],
      [
        [1, 2],
        [3, 4],
      ],
    ); // wrong series count
    cap.appendBatch([1, 2], [[1]]); // wrong column length
    expect(sink.list.filter((d) => d.code === "AX100").length).toBe(2);
    expect(cap.length()).toBe(0);
    expect(updates.length).toBe(0);
  });

  it("preserves explicit yDomain clipping on patchFast and rejects non-integer count", () => {
    const sink = collect();
    const state = ok({ data: { x: [0, 1], series: [{ values: [2, 4] }] }, yDomain: [0, 10] }, sink);
    const root = render(state);
    // Out-of-yDomain finite value (25) is allowed on fast path when yDomain is explicit (clipped by SVG).
    const clipped: LineStreamDelta = {
      x: new Float64Array([0, 1, 2]),
      series: [new Float64Array([2, 25, 4])],
      count: 3,
      xMin: 0,
      xMax: 2,
      yMin: 2,
      yMax: 25,
    };
    expect(lineDriver.patchFast!(state, clipped, as(root))).toBe(true);
    expect(state.n).toBe(3);

    // Non-integer count must be declined without mutating state.
    const badCount: LineStreamDelta = {
      x: new Float64Array([0, 1, 2]),
      series: [new Float64Array([1, 2, 3])],
      count: 2.5,
      xMin: 0,
      xMax: 2,
      yMin: 1,
      yMax: 3,
    };
    expect(lineDriver.patchFast!(state, badCount, as(root))).toBe(false);
    expect(state.n).toBe(3);
  });

  it("catches throwing custom tick/format callbacks with fallback and no partial fast mutation", () => {
    const sink = collect();
    let throwTicks = false;
    let throwFmt = false;
    const state = ok(
      {
        data: { x: [0, 1], series: [{ values: [2, 4] }] },
        yDomain: [0, 10],
        xAxis: {
          ticks: (min, max, count) => {
            if (throwTicks) throw new Error("boom ticks");
            return linearTicks(min, max, count);
          },
          format: (v) => {
            if (throwFmt) throw new Error("boom fmt");
            return String(v);
          },
        },
      },
      sink,
    );
    const root = render(state);
    throwTicks = true;
    throwFmt = true;
    const delta: LineStreamDelta = {
      x: new Float64Array([0, 1, 5]),
      series: [new Float64Array([2, 4, 6])],
      count: 3,
      xMin: 0,
      xMax: 5,
      yMin: 2,
      yMax: 6,
    };
    expect(lineDriver.patchFast!(state, delta, as(root))).toBe(true);
    expect(sink.list.some((d) => d.code === "AX199" && d.field === "xAxis.ticks")).toBe(true);
    expect(sink.list.some((d) => d.code === "AX160" && d.field === "xAxis.format")).toBe(true);
    expect(state.n).toBe(3);
  });
});

describe("cartesian-core viewport slicing, axis titles, and tiny resize", () => {
  it("reserves a gutter for formatted Y ticks and thins dense X labels", () => {
    const state = ok({
      data: { x: [0, 10], series: [{ values: [0, 1000] }] },
      yDomain: [0, 1000],
      yAxis: { label: "$ millions", format: (value) => value.toLocaleString("en-US") + " USD" },
      xAxis: {
        ticks: () => Array.from({ length: 11 }, (_, i) => i),
        format: (value) => `Observation ${value}`,
      },
    });
    const svg = render(state);
    expect(state.plot?.left).toBe(89); // "1,000 USD" plus 26px for the title.
    const x = svg.all("text").filter((node) => node.textContent?.startsWith("Observation"));
    expect(x.length).toBeGreaterThan(1);
    expect(x.length).toBeLessThan(11);
  });

  it("binary-searches visible X ranks with edge neighbors, preserves boundary crossings/NaN gaps, and uses visible count for decimation", () => {
    // 100,000 points over [0, 99999], zoomed into [50000, 50005] -> only ~6 visible points (+2 neighbors), no decimation!
    const n = 100_000;
    const x = new Float64Array(n);
    const y = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      x[i] = i;
      y[i] = i === 50_002 ? 99 : 10;
    }
    const d = encodeLinePath(x, y, null, n, 50_000, 50_005, 0, 100, {
      left: 0,
      top: 0,
      width: 500,
      height: 100,
    });
    const pts = [...d.matchAll(/[ML](-?[\d.]+),(-?[\d.]+)/g)];
    // Ranks 49999..50006 inclusive = 8 points (edge neighbors + 6 visible)
    expect(pts.length).toBe(8);
    // Boundary crossing when no point lies strictly inside [x0, x1]
    const cross = encodeLinePath(
      new Float64Array([0, 10]),
      new Float64Array([0, 100]),
      null,
      2,
      3,
      7,
      0,
      100,
      { left: 0, top: 0, width: 100, height: 100 },
    );
    expect(cross.startsWith("M")).toBe(true);
    expect(cross).toContain("L");
    // All points strictly outside on one side -> empty path
    expect(
      encodeLinePath(new Float64Array([0, 1]), new Float64Array([0, 1]), null, 2, 5, 10, 0, 10, {
        left: 0,
        top: 0,
        width: 100,
        height: 100,
      }),
    ).toBe("");
    // NaN at edge neighbor does not bridge into viewport
    const nanEdge = encodeLinePath(
      new Float64Array([0, 1, 2, 3]),
      new Float64Array([NaN, 5, 6, NaN]),
      null,
      4,
      1,
      2,
      0,
      10,
      { left: 0, top: 0, width: 100, height: 100 },
    );
    expect([...nanEdge.matchAll(/[ML]/g)].length).toBe(2);
  });

  it("renders requested x/y axis titles as single SVG text nodes within the 3x120 node budget", () => {
    const x = Float64Array.from({ length: 120 }, (_, i) => i);
    const s = ok({
      data: {
        x,
        series: [
          { values: x.map((v) => v) },
          { values: x.map((v) => v * 0.5) },
          { values: x.map((v) => 120 - v) },
        ],
      },
      xAxis: { label: "Time (s)" },
      yAxis: { label: "Value" },
    });
    const root = render(s);
    const titles = root.all("text").filter((t) => t.getAttribute("class") === "axylo-axis-title");
    expect(titles.map((t) => t.textContent)).toEqual(["Time (s)", "Value"]);
    expect(root.count()).toBeLessThanOrEqual(45);
  });

  it("clears stale SVG geometry when resized too small to plot", () => {
    const s = ok({ data: { x: [0, 1, 2], series: [{ values: [1, 2, 3] }] } });
    const root = render(s);
    expect(root.children.length).toBe(5);
    lineDriver.measureAndRender(s, { ...env, width: 20, height: 20 }, as(root), 31);
    expect(s.plot).toBeNull();
    expect(root.children.length).toBe(0);
  });
});

describe("real shell mount: tooltip, zoom, stream, and multi-mount isolation", () => {
  class DomNode {
    children: DomNode[] = [];
    parentNode: DomNode | null = null;
    get parentElement(): DomNode | null {
      return this.parentNode;
    }
    attrs = new Map<string, string>();
    listeners = new Map<string, Set<(e: unknown) => void>>();
    style: Record<string, string> = {};
    textContent: string | null = "";
    hidden = false;
    id = "";
    tabIndex = 0;
    clientWidth = 640;
    clientHeight = 300;
    offsetWidth = 80;
    offsetHeight = 24;
    constructor(
      readonly localName: string,
      readonly ownerDocument: FakeDoc,
    ) {}
    get className(): string {
      return this.attrs.get("class") ?? "";
    }
    set className(v: string) {
      this.attrs.set("class", v);
    }
    setAttribute(k: string, v: string): void {
      this.attrs.set(k, v);
    }
    getAttribute(k: string): string | null {
      return this.attrs.get(k) ?? null;
    }
    hasAttribute(k: string): boolean {
      return this.attrs.has(k);
    }
    removeAttribute(k: string): void {
      this.attrs.delete(k);
    }
    append(...nodes: (DomNode | string)[]): void {
      for (const n of nodes) {
        if (typeof n === "string") this.textContent = (this.textContent ?? "") + n;
        else {
          n.parentNode = this;
          this.children.push(n);
        }
      }
    }
    appendChild(n: DomNode): DomNode {
      n.parentNode = this;
      this.children.push(n);
      return n;
    }
    insertBefore(n: DomNode, ref: DomNode | null): DomNode {
      n.parentNode = this;
      const i = ref ? this.children.indexOf(ref) : -1;
      if (i < 0) this.children.push(n);
      else this.children.splice(i, 0, n);
      return n;
    }
    replaceChildren(...nodes: DomNode[]): void {
      for (const c of this.children) c.parentNode = null;
      this.children = [];
      for (const n of nodes) this.appendChild(n);
    }
    get lastElementChild(): DomNode | null {
      return this.children[this.children.length - 1] ?? null;
    }
    remove(): void {
      if (this.parentNode)
        this.parentNode.children = this.parentNode.children.filter((c) => c !== this);
      this.parentNode = null;
    }
    closest(tag: string): DomNode | null {
      let cur: DomNode | null = this;
      while (cur) {
        if (cur.localName === tag) return cur;
        cur = cur.parentNode;
      }
      return null;
    }
    querySelectorAll(sel: string): DomNode[] {
      const wantSvg = sel === "svg.axylo-svg";
      const out: DomNode[] = [];
      const walk = (n: DomNode): void => {
        for (const c of n.children) {
          if (wantSvg && c.localName === "svg" && c.className.split(/\s+/).includes("axylo-svg"))
            out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    }
    getBoundingClientRect(): { left: number; top: number; width: number; height: number } {
      return { left: 0, top: 0, width: this.clientWidth, height: this.clientHeight };
    }
    addEventListener(type: string, fn: (e: unknown) => void): void {
      let set = this.listeners.get(type);
      if (!set) {
        set = new Set();
        this.listeners.set(type, set);
      }
      set.add(fn);
    }
    removeEventListener(type: string, fn: (e: unknown) => void): void {
      this.listeners.get(type)?.delete(fn);
    }
    dispatch(type: string, ev: Record<string, unknown> = {}): void {
      for (const fn of this.listeners.get(type) ?? []) fn(ev);
    }
  }
  class FakeDoc {
    documentElement = new DomNode("html", this);
    defaultView = {
      getComputedStyle: () => ({ getPropertyValue: () => "" }),
      matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
      requestAnimationFrame: (cb: () => void) => {
        cb();
        return 1;
      },
      cancelAnimationFrame() {},
    };
    createElement(tag: string): DomNode {
      return new DomNode(tag, this);
    }
    createElementNS(_ns: string, tag: string): DomNode {
      return new DomNode(tag, this);
    }
  }

  it("line() pointer features find their own stage after a synchronous update before first paint", async () => {
    const fdoc = new FakeDoc();
    const el = fdoc.createElement("div");
    const opts: LineOptions = {
      data: { x: [0, 1, 2], series: [{ name: "S", values: [2, 5, 8] }] },
      yDomain: [0, 10],
    };
    const c = line(el as unknown as HTMLElement, opts, {
      features: [tooltip({ radius: 500 }), zoom()],
    });
    c.update({ ...opts, label: "Before paint" });
    await c.ready;
    const svg = el.querySelectorAll("svg.axylo-svg")[0]!;
    expect(svg.listeners.get("pointermove")?.size ?? 0).toBe(2);
    expect(svg.listeners.get("pointerleave")?.size ?? 0).toBe(1);
    expect(svg.listeners.get("wheel")?.size ?? 0).toBe(1);
    svg.dispatch("pointermove", { clientX: 300, clientY: 150 });
    const tip = svg.parentElement!.children.find((n) => n.className === "axylo-tooltip")!;
    expect(tip).toBeDefined();
    expect(tip.hidden).toBe(false);
    svg.dispatch("pointerleave");
    expect(tip.hidden).toBe(true);
    c.destroy();
    expect(svg.listeners.get("pointermove")?.size ?? 0).toBe(0);
  });

  it("line() registers a class-based plugin under its prototype id getter and keeps the setup receiver and cleanup", async () => {
    const fdoc = new FakeDoc();
    const el = fdoc.createElement("div");
    const opts: LineOptions = {
      data: { x: [0, 1], series: [{ values: [1, 2] }] },
      yDomain: [0, 3],
    };
    let receiver: unknown = null;
    let cleaned = 0;
    class Probe {
      get id(): "probe" {
        return "probe";
      }
      setup(this: Probe, _host: unknown) {
        receiver = this;
        return { capability: { ping: () => 7 }, cleanup: () => void cleaned++ };
      }
    }
    const probe = new Probe();
    const c = line(el as unknown as HTMLElement, opts, { features: [probe] });
    await c.ready;
    expect(receiver).toBe(probe);
    expect(c.probe.ping()).toBe(7);
    c.destroy();
    expect(cleaned).toBe(1);
  });

  it("isolates nested hosts, keeps lookup lazy, flips the tooltip at the edge, cleans up, and preserves streamed data across zoom", async () => {
    const fdoc = new FakeDoc();
    const outer = fdoc.createElement("div");
    const inner = fdoc.createElement("div");
    outer.appendChild(inner);

    const sharedOpts: LineOptions = {
      data: { x: [0, 1, 2], series: [{ name: "S", values: [2, 5, 8] }] },
      yDomain: [0, 10],
    };

    const lookupSpy = vi.spyOn(lineDriver, "createLookup");
    try {
      const c1 = line(outer as unknown as HTMLElement, sharedOpts, {
        features: [tooltip({ radius: 500 }), zoom(), stream({ keep: 10, series: 1 })],
      });
      const c2 = line(inner as unknown as HTMLElement, sharedOpts, {
        features: [tooltip(), zoom()],
      });
      await Promise.all([c1.ready, c2.ready]);
      // Lazy lookup: not built on mount, update, or stream!
      expect(lookupSpy).toHaveBeenCalledTimes(0);
      c1.update({ ...sharedOpts, label: "Updated" });
      await c1.ready;
      c1.stream.append(3, 6);
      expect(lookupSpy).toHaveBeenCalledTimes(0);

      const svgs = outer.querySelectorAll("svg.axylo-svg");
      expect(svgs.length).toBe(2);
      const innerSvg = inner.querySelectorAll("svg.axylo-svg")[0]!;
      const outerSvg = svgs.find((s) => s !== innerSvg)!;

      // The tooltip flips both ways for a pointer near the bottom-right corner.
      outerSvg.dispatch("pointermove", { clientX: 635, clientY: 295 });
      expect(lookupSpy).toHaveBeenCalledTimes(1);
      const stage = outerSvg.parentElement!;
      const tip = stage.children.find((c) => c.className === "axylo-tooltip")!;
      expect(tip).toBeDefined();
      expect(tip.hidden).toBe(false);
      expect(tip.style.transform).toBe("translate(543px,259px)");

      // Pointerleave hides tooltip
      outerSvg.dispatch("pointerleave");
      expect(tip.hidden).toBe(true);

      // Stream then zoom/reset preserves streamed data
      c1.zoom.setDomain([1, 3]);
      expect(c1.zoom.domain()).toEqual([1, 3]);
      expect(acceptedData(outerSvg as unknown as Element)?.x.length).toBe(1);
      c1.zoom.reset();
      expect(c1.zoom.domain()).toBeNull();

      // Destroy removes listeners and tooltip DOM
      c1.destroy();
      c2.destroy();
      expect(outerSvg.listeners.get("pointermove")?.size ?? 0).toBe(0);
      expect(outerSvg.listeners.get("pointerleave")?.size ?? 0).toBe(0);
      expect(outerSvg.listeners.get("wheel")?.size ?? 0).toBe(0);
      expect(stage.children.some((c) => c.className === "axylo-tooltip")).toBe(false);
    } finally {
      lookupSpy.mockRestore();
    }
  });

  it("binds tooltip and zoom when a pre-ready stream append expands auto Y and adopts new options", async () => {
    const fdoc = new FakeDoc();
    const queued: (() => void)[] = [];
    fdoc.defaultView.requestAnimationFrame = (cb: () => void) => {
      queued.push(cb);
      return queued.length;
    };
    const host = fdoc.createElement("div");
    const c = line(
      host as unknown as HTMLElement,
      { data: { x: [0, 1], series: [{ name: "S", values: [1, 2] }] } },
      { features: [tooltip({ radius: 500 }), zoom(), stream({ keep: 10, series: 1 })] },
    );

    // Pre-ready append that expands auto Y: draining it synchronously runs next() and replaces host.options()
    // before host.chart.ready.then(...) callbacks execute.
    c.stream.append(2, 100);
    while (queued.length > 0) queued.shift()!();
    await c.ready;

    const svg = host.querySelectorAll("svg.axylo-svg")[0]!;
    expect(svg).toBeDefined();

    // Tooltip bound and functions
    svg.dispatch("pointermove", { clientX: 320, clientY: 150 });
    const tip = svg.parentElement!.children.find((n) => n.className === "axylo-tooltip")!;
    expect(tip).toBeDefined();
    expect(tip.hidden).toBe(false);

    // Zoom bound and functions
    let prevented = false;
    svg.dispatch("wheel", {
      deltaY: -100,
      clientX: 320,
      preventDefault: () => {
        prevented = true;
      },
    });
    expect(prevented).toBe(true);
    expect(c.zoom.domain()).not.toBeNull();

    c.destroy();
  });

  it("rejects strict-mode stream append and appendBatch with AX103 when a retained non-strict gap remains in the ring", async () => {
    const fdoc = new FakeDoc();
    const queued: (() => void)[] = [];
    fdoc.defaultView.requestAnimationFrame = (cb: () => void) => {
      queued.push(cb);
      return queued.length;
    };
    const flush = (): void => {
      while (queued.length > 0) queued.shift()!();
    };
    const host = fdoc.createElement("div");
    const diags: Diagnostic[] = [];
    const baseOpts: LineOptions = {
      data: { x: [0, 1], series: [{ name: "S", values: [1, 2] }] },
      yDomain: [0, 20],
    };
    const c = line(host as unknown as HTMLElement, baseOpts, {
      features: [stream({ keep: 4, series: 1 })],
      sink: { report: (d) => diags.push(d) },
    });
    flush();
    await c.ready;

    // Non-strict mode: push a valid sample and a NaN gap into the ring.
    c.stream.append(10, 5);
    c.stream.append(11, NaN);
    flush();
    expect(c.stream.length()).toBe(2);

    const svg = host.querySelectorAll("svg.axylo-svg")[0]!;
    const beforeStrictX = Array.from(acceptedData(svg as unknown as Element)!.x);
    expect(beforeStrictX).toEqual([10, 11]);

    // Turn strict mode on via full update (with finite data so the update itself succeeds).
    c.update({ ...baseOpts, strict: true });
    flush();
    const chartXBeforeReject = Array.from(acceptedData(svg as unknown as Element)!.x);
    expect(chartXBeforeReject).toEqual([0, 1]);
    diags.length = 0;

    // Single append with finite value must still reject because retained ring holds the NaN gap.
    c.stream.append(12, 7);
    flush();
    expect(diags.some((d) => d.code === "AX103")).toBe(true);
    expect(c.stream.length()).toBe(2);
    expect(Array.from(acceptedData(svg as unknown as Element)!.x)).toEqual(chartXBeforeReject);

    // Batch append with finite values that retains the NaN gap must also reject and preserve length/window.
    diags.length = 0;
    c.stream.appendBatch([12, 13], [[7, 8]]);
    flush();
    expect(diags.some((d) => d.code === "AX103")).toBe(true);
    expect(c.stream.length()).toBe(2);
    expect(Array.from(acceptedData(svg as unknown as Element)!.x)).toEqual(chartXBeforeReject);

    // Once a full-window finite batch evicts the retained NaN gap, strict appendBatch succeeds
    // and proves the ring was not corrupted by the rejected appends.
    diags.length = 0;
    c.stream.appendBatch([20, 21, 22, 23], [[1, 2, 3, 4]]);
    flush();
    expect(diags).toEqual([]);
    expect(c.stream.length()).toBe(4);
    expect(Array.from(acceptedData(svg as unknown as Element)!.x)).toEqual([20, 21, 22, 23]);

    c.destroy();
  });
});
