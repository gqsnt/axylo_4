import sizeCaps from "../../../scripts/size-caps.json" with { type: "json" };
import { resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { build } from "esbuild";
import fc from "fast-check";
import { expect, it, vi } from "vitest";
import {
  cartesian,
  cartesianDriver,
  type CartesianHost,
  type CartesianOptions,
} from "../src/charts/cartesian";
import type { AnyFeature, Diagnostic, RenderEnv } from "../src/shell/contracts";
import { lookupOf } from "../src/shell/runtime";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom";

const { sourceGzip9Bytes } = sizeCaps;

class Node extends FakeElement {
  get localName(): string {
    return this.tagName;
  }
  get parentElement(): FakeElement | null {
    return this.parentNode;
  }
  override get id(): string {
    return super.id;
  }
  override set id(value: string) {
    this.setAttribute("id", value);
  }
  get lastElementChild(): FakeElement | null {
    return this.children.at(-1) ?? null;
  }
  override get clientWidth(): number {
    return 640;
  }
  override get clientHeight(): number {
    return 300;
  }
}
class Document extends FakeDocument {
  override createElement(tag: string): Node {
    return new Node(this, tag);
  }
  override createElementNS(ns: string, tag: string): Node {
    return new Node(this, tag, ns);
  }
}
const env: RenderEnv = {
  width: 640,
  height: 300,
  locale: "en-US",
  theme: { values: {}, forcedColors: false },
};
const sink = () => {
  const list: Diagnostic[] = [];
  return {
    list,
    report: (d: Diagnostic) => {
      list.push(d);
    },
  };
};
const d = cartesianDriver;
function prepare(options: CartesianOptions, notes = sink()) {
  const result = d.prepare(options, notes);
  if (!result.ok) throw new Error("Fixture rejected");
  return result.state;
}
function render(
  state: ReturnType<typeof prepare>,
  ratio = 1,
  svg = new Document().createElement("svg"),
) {
  if (ratio !== 1)
    Object.defineProperty(svg.ownerDocument, "defaultView", { value: { devicePixelRatio: ratio } });
  d.measureAndRender(state, env, svg as unknown as SVGSVGElement, 31);
  return svg;
}
const cls = (el: FakeElement, name: string): FakeElement[] =>
  el.all((e) => e.getAttribute("class")?.split(" ").includes(name) ?? false);
const paths = (el: FakeElement, name: string): string[] =>
  cls(el, name).map((e) => e.getAttribute("d")!);
const commands = (path: string, command: string): number => path.split(command).length - 1;
const x = Float64Array.of(2, 0, 1);

it("picks the exact nearest center on a dense Cartesian layer", () => {
  const xs = new Float64Array(4_100).fill(200),
    ys = new Float64Array(xs.length).fill(0.5);
  xs.set([10, 10 + 1e-8]);
  const state = prepare({
    xDomain: [0, 100],
    yDomain: [0, 1],
    layers: [{ kind: "scatter", x: xs, y: ys }],
  });
  render(state);
  const { left, top, width, height } = state.plot!;
  const px = left + 0.1 * width;
  expect(Math.fround(px)).toBe(Math.fround(left + (xs[1]! / 100) * width));
  expect(d.createLookup!(state).hit(px, top + height / 2)).toEqual({ index: 0, distance: 0 });
});

it("draws six mixed layers in authored order and uses independent projections", () => {
  const opts: CartesianOptions = {
    xDomain: [0, 2],
    yDomain: [0, 10],
    yRightDomain: [0, 1000],
    yRightAxis: { label: "Requests", unit: "req" },
    layers: [
      { kind: "line", name: "rate", x, y: [1, 5, 8] },
      { kind: "bar", x, y: [2, 3, 4] },
      { kind: "area", x, y: [1, 3, 8] },
      { kind: "scatter", x, y: [800, 250, 800], yAxis: "right" },
      { kind: "band", x, low: [1, 8, 3], high: [2, 5, 5] },
      {
        kind: "errorBar",
        x,
        y: [920, 20, 200],
        low: [900, 8, 400],
        high: [960, 35, 180],
        yAxis: "right",
      },
    ],
  };
  const notes = sink(),
    state = prepare(opts, notes),
    svg = render(state);
  expect(state.layers[0]!.x).toBe(x);
  expect(state.layers[0]!.y).toBe("y" in opts.layers[0]! && opts.layers[0]!.y);
  expect(cls(svg, "axylo-cartesian-layer").map((e) => e.getAttribute("data-kind"))).toEqual([
    "line",
    "bar",
    "area",
    "scatter",
    "band",
    "errorBar",
  ]);
  for (const kind of ["line", "bar", "area", "scatter", "band", "errorBar"])
    expect(paths(svg, "axylo-" + kind)[0]).toMatch(/^M-?\d/);
  expect(cls(svg, "axylo-y-right")[0]?.textContent).toContain("Requests (req)");
  expect(notes.list.map((n) => [n.code, n.count])).toEqual([
    ["AX176", 1],
    ["AX176", 1],
  ]);
  expect(d.table(state, 4, 3).rows[0]).toEqual(["0", "Series 5", "left", "—", "8", "5", ""]);
  expect(d.table(state, 5, 3).rows[1]).toEqual([
    "1",
    "Series 6",
    "right",
    "200 req",
    "400 req",
    "180 req",
    "",
  ]);
  const plot = state.plot!;
  const px = plot.left + plot.width;
  const py = plot.top + plot.height * 0.08;
  expect(d.createLookup!(state).hit(px, py)).toMatchObject({
    index: 17,
    distance: expect.closeTo(0, 7),
  });
  expect(d.readPoint(state, 0)?.point).toMatchObject({ x: 0, y: 5, pointIndex: 1, plotted: true });
  expect(d.summary(state)).toContain("rate (line, left): 3 points, minimum 1, maximum 8, last 1.");
});

it("keeps device-pixel extrema and gaps while reading every original sample", () => {
  const n = 4000;
  const xs = Float64Array.from({ length: n }, (_, i) => (i < n - 1 ? i / 10000 : 500));
  const ys = new Float64Array(n).fill(5);
  ys.set([1, 9, NaN, 2, 8], 40);
  // These points are in one CSS pixel and in different device pixels at DPR 2.
  xs[3980] = 0.46;
  for (let i = 3981; i < n - 1; i++) xs[i] = 0.46 + (i - 3980) * 0.001;
  ys[3980] = 10;
  const state = prepare({
    xDomain: [0, 500],
    yDomain: [0, 10],
    layers: [{ kind: "line", x: xs, y: ys }],
  });
  const root = render(state, 2);
  const [path] = paths(root, "axylo-line"),
    plot = state.plot!;
  expect(commands(path!, "M")).toBe(2);
  for (const value of [1, 9, 2, 8, 10]) {
    const y = Math.round((plot.top + (1 - value / 10) * plot.height) * 100) / 100;
    expect(path).toMatch(new RegExp(`,${y}(?:[LM]|$)`));
  }
  expect(commands(path!, "L")).toBeLessThan(20);
  expect(d.readPoint(state, 42)?.point).toMatchObject({ y: NaN, plotted: false });
  expect(d.readPoint(state, 2000)?.point.y).toBe(5);
});

it("never joins finite runs over a missing sample", () => {
  fc.assert(
    fc.property(
      fc.array(fc.option(fc.integer({ min: -10, max: 10 }), { nil: NaN }), {
        minLength: 1,
        maxLength: 28,
      }),
      (y) => {
        const x = Float64Array.from({ length: y.length }, (_, i) => i);
        const state = prepare({ layers: [{ kind: "line", x, y }] });
        const path = paths(render(state), "axylo-line")[0] ?? "";
        const runs = y.filter(
          (v, i) => Number.isFinite(v) && (i === 0 || !Number.isFinite(y[i - 1])),
        ).length;
        expect(commands(path, "M")).toBe(runs);
        expect(path).not.toMatch(/NaN|Infinity/);
      },
    ),
    { numRuns: 1000 },
  );
});

it("batches bars and only culls geometrically identical opaque points", () => {
  const n = 3000,
    values = new Float64Array(n).fill(4);
  const bars = Float64Array.from({ length: n }, (_, i) => i / (n - 1));
  const state = prepare({
    layers: [
      { kind: "bar", x: bars, y: values },
      { kind: "scatter", x: values, y: values, color: "#336699" },
      { kind: "scatter", x: [4, 4], y: [4, 4], opacity: 0.4 },
      { kind: "scatter", x: [4, 4], y: [4, 4], color: "var(--paint)" },
    ],
  });
  const svg = render(state);
  expect(paths(svg, "axylo-bar").map((p) => commands(p, "M"))).toEqual([n]);
  expect(paths(svg, "axylo-scatter").map((p) => commands(p, "M"))).toEqual([1, 1, 1, 1, 1]);
  expect(d.table(state, 0, 100).total).toBe(2 * n + 4);
});

it("keeps raw omissions, rejects strict updates and diagnoses unsupported log data", () => {
  const opt: CartesianOptions = {
    yRightScale: "log",
    yRightDomain: [1, 1000],
    layers: [
      { kind: "bar", x: [0, 1, 2], y: [1, 2, 3] },
      { kind: "line", x: [0, 1, 2], y: [10, 0, 100], yAxis: "right" },
      { kind: "band", x: [0, 1, 2], low: [2, -1, 2], high: [8, 0, 100], yAxis: "right" },
    ],
  };
  const notes = sink(),
    state = prepare(opt, notes),
    svg = render(state);
  expect(notes.list.map((n) => [n.code, n.field, n.count])).toEqual([
    ["AX171", "layers[1].y", 1],
    ["AX171", "layers[2].low", 1],
    ["AX171", "layers[2].high", 1],
  ]);
  expect(commands(paths(svg, "axylo-line")[0]!, "M")).toBe(2);
  expect(d.readPoint(state, 4)).toMatchObject({
    point: { y: 0, plotted: false },
    text: expect.stringContaining("not plotted"),
  });
  expect(d.table(state, 1, 4).rows[0]).toEqual([
    "1",
    "Series 2",
    "right",
    "0",
    "—",
    "—",
    "Not plotted",
  ]);
  expect(d.summary(state)).toContain("Values not shown: 3. See table.");
  expect(d.prepare({ ...opt, strict: true }, sink(), state)).toEqual({ ok: false });
  const none = sink();
  const invalid = prepare({ yScale: "log", layers: [{ kind: "line", x: [1], y: [-3] }] }, none);
  expect(none.list.map((n) => n.code)).toEqual(["AX171", "AX172"]);
  expect(render(invalid).textContent).toContain("could not be plotted");
  const pinned = sink();
  prepare({ yScale: "log", yDomain: [1, 10], layers: [{ kind: "line", x: [1], y: [-3] }] }, pinned);
  expect(pinned.list.map((n) => n.code)).toEqual(["AX171"]);
  const runtime = sink();
  const illegal = {
    yScale: "log",
    layers: [{ kind: "area", x: [1], y: [3] }],
  } as unknown as CartesianOptions;
  expect(prepare(illegal, runtime).error).toBe(true);
  expect(runtime.list.map((n) => n.code)).toContain("AX173");
});

it("renders exact R-7 boxes, Tukey whiskers and outliers, with shared group ordinals", () => {
  const sample = Float64Array.of(100, 0, 4, 3, 1, 2, 2, 3);
  const state = prepare({
    layers: [
      {
        kind: "boxplot",
        groups: [
          { label: "Alpha", values: sample },
          { label: "Beta", values: [2] },
        ],
      },
      {
        kind: "violin",
        groups: [
          { label: "Beta", values: [2, 3, 4] },
          { label: "Alpha", values: [0, 1, 2] },
        ],
      },
    ],
  });
  const box = d.readPoint(state, 0)?.point.box;
  expect(box).toEqual({
    q1: 1.75,
    median: 2.5,
    q3: 3.25,
    low: 0,
    high: 4,
    outliers: Float64Array.of(100),
  });
  expect(d.readPoint(state, 0)?.point.values).toBe(sample);
  expect([...sample]).toEqual([100, 0, 4, 3, 1, 2, 2, 3]);
  expect(d.readPoint(state, 2)?.point).toMatchObject({ x: 0, label: "Alpha", y: 1 });
  expect(d.table(state, 0, 1).rows[0]).toEqual(["Alpha", "Series 1", "left", "100", "—", "—", ""]);
  const svg = render(state);
  expect(commands(paths(svg, "axylo-boxplot-point")[0]!, "M")).toBe(1);
  const violin = paths(svg, "axylo-violin")[0]!.split("Z")[0]!;
  const coords = [...violin.matchAll(/[ML]([^,]+),([^ML]+)/g)].map((m) => [
    Number(m[1]),
    Number(m[2]),
  ]);
  const center = state.plot!.left + state.plot!.width / 4;
  for (let i = 0; i < coords.length / 2; i++) {
    const first = coords[i]!,
      second = coords[coords.length - 1 - i]!;
    expect(first[1]).toBe(second[1]);
    expect((first[0]! + second[0]!) / 2).toBeCloseTo(center, 1);
  }
});

it("matches direct Gaussian KDE at 10,000 samples and draws a 50,000-sample violin in under 20 ms", () => {
  const sample = (n: number) =>
    Float64Array.from({ length: n }, (_, i) => (i % 3) * 2 + Math.sin(i * 2.193));
  const opts = (values: Float64Array): CartesianOptions => ({
    layers: [{ kind: "violin", groups: [{ label: "Sample", values }] }],
  });
  const values = sample(10_000),
    state = prepare(opts(values));
  const { grid, density } = state.layers[0]!.groups![0]!.violin!;
  let sum = 0;
  for (const value of values) sum += value;
  const mean = sum / values.length;
  let squares = 0;
  for (const value of values) squares += (value - mean) ** 2;
  const h = 0.9 * Math.sqrt(squares / (values.length - 1)) * values.length ** -0.2;
  let maxError = 0;
  for (const [k, at] of grid.entries()) {
    let direct = 0;
    for (const v of values) direct += Math.exp(-0.5 * ((at - v) / h) ** 2);
    maxError = Math.max(maxError, Math.abs(density[k]! - direct / values.length));
  }
  expect(maxError).toBeLessThan(2e-6);
  const large = opts(sample(50_000));
  render(prepare(large));
  const times = [];
  for (let i = 0; i < 3; i++) {
    const start = performance.now();
    render(prepare(large));
    times.push(performance.now() - start);
  }
  console.log(
    `Cartesian violin 10k max absolute kernel error ${maxError.toExponential(4)}; 50k prepare + render ${times.map((t) => t.toFixed(2)).join(", ")} ms`,
  );
  expect(Math.min(...times)).toBeLessThan(20);
});

it("mounts Frame-1 navigation, creates no lookup until intent, rolls back strict updates and pages the HTML table", async () => {
  const root = new Document().createElement("div");
  let host!: CartesianHost;
  const spy = vi.spyOn(d, "createLookup");
  const x = Float64Array.from({ length: 120 }, (_, i) => i);
  const chart = cartesian(
    root as unknown as HTMLElement,
    {
      label: "Metrics",
      layers: [
        { kind: "line", name: "first", x, y: x },
        { kind: "scatter", name: "second", x: [0, 1], y: [1, 2] },
      ],
    },
    {
      features: [
        {
          id: "probe",
          setup(h: CartesianHost) {
            host = h;
          },
        },
      ],
    },
  );
  try {
    await chart.ready;
    const svg = root.find((e) => e.tagName === "svg")!;
    expect(root.find((e) => e.tagName === "figure")?.getAttribute("aria-label")).toBe("Metrics");
    expect(root.find((e) => e.tagName === "table")).toBeNull();
    expect(spy).toHaveBeenCalledTimes(0);
    const key = (name: string, index: number) => {
      expect(svg.dispatch("keydown", { key: name }).defaultPrevented).toBe(true);
      expect(chart.readout()?.index).toBe(index);
    };
    key("ArrowRight", 0);
    key("PageDown", 12);
    key("End", 119);
    key("ArrowDown", 121);
    key("ArrowLeft", 120);
    key("ArrowUp", 0);
    key("PageDown", 12);
    key("PageUp", 0);
    key("End", 119);
    key("Home", 0);
    expect(spy).toHaveBeenCalledTimes(0);
    const lookup = lookupOf(host);
    expect(lookupOf(host)).toBe(lookup);
    expect(spy).toHaveBeenCalledTimes(1);
    const accepted = host.options();
    chart.update({ strict: true, yScale: "log", layers: [{ kind: "line", x: [0], y: [0] }] });
    expect(host.options()).toBe(accepted);
    expect(lookupOf(host)).toBe(lookup);
    expect(chart.readout()?.point.y).toBe(0);
    root
      .find((e) => e.tagName === "button" && e.textContent === "View as table")!
      .dispatch("click", {});
    expect(root.find((e) => e.tagName === "tbody")!.children).toHaveLength(100);
    chart.openTable(1);
    expect(root.find((e) => e.tagName === "tbody")!.children).toHaveLength(22);
    chart.closeTable();
    expect(root.find((e) => e.tagName === "table")).toBeNull();
  } finally {
    chart.destroy();
    spy.mockRestore();
  }
});

it("tree-shakes bare imports, uses only vNext modules and meets the production budget", async () => {
  const entry = resolve("packages/axylo/src/charts/cartesian.ts");
  const bundle = (src: string, prod: boolean) =>
    build({
      stdin: { contents: src, resolveDir: process.cwd() },
      bundle: true,
      write: false,
      format: "esm",
      minify: prod,
      treeShaking: true,
      ignoreAnnotations: true,
      metafile: true,
      define: { __DEV__: String(!prod), __BENCH__: "false" },
      logLevel: "silent",
    });
  for (const prod of [true, false])
    expect((await bundle(`import '${entry}';`, prod)).outputFiles[0]!.contents.byteLength).toBe(0);
  const used = await bundle(`export * from '${entry}';`, true);
  const files = Object.keys(used.metafile.inputs);
  expect(files).toContain("packages/axylo/src/shell/runtime.ts");
  expect(
    files.filter((name) => /src\/(?:core|dom|data|kinds|hierarchy|theme)\//.test(name)),
  ).toEqual([]);
  const bytes = gzipSync(used.outputFiles[0]!.contents, { level: 9 }).byteLength;
  console.log(`Cartesian source production ${bytes} B gz9, bare 0 B in both conditions`);
  expect(bytes).toBeLessThanOrEqual(sourceGzip9Bytes["axylo/charts/cartesian"]);
});

const tools = { id: "tools", setup: () => ({ capability: { answer: 42 } }) } as const;
function typecheck(
  element: HTMLElement,
  maybe: readonly [typeof tools] | undefined,
  list: readonly AnyFeature<CartesianHost>[],
) {
  const opts = { layers: [] };
  cartesian(element, opts, { features: [tools] }).tools.answer satisfies number;
  // @ts-expect-error An optional list cannot guarantee a capability.
  cartesian(element, opts, { features: maybe }).tools;
  // @ts-expect-error A dynamically sized list cannot guarantee a capability.
  cartesian(element, opts, { features: list }).tools;
  // @ts-expect-error Fixed lists reject duplicate feature IDs.
  cartesian(element, opts, { features: [tools, tools] });
  // @ts-expect-error A feature cannot replace a base method.
  cartesian(element, opts, { features: [{ ...tools, id: "update" }] });
  // @ts-expect-error A feature cannot assume an incompatible host.
  cartesian(element, opts, { features: [{ id: "other", setup(_host: { other: true }) {} }] });
  // @ts-expect-error A zero-baseline layer cannot use a log axis.
  cartesian(element, {
    yRightScale: "log",
    layers: [{ kind: "bar", x: [], y: [], yAxis: "right" }],
  });
}
void typecheck;

it("culls coincident scatter points only for a literal opaque paint", () => {
  const n = 50,
    at = new Float64Array(n).fill(4);
  const drawn = (values: Record<string, string>, color?: string) => {
    const state = prepare({
      layers: [{ kind: "scatter", x: at, y: at, ...(color ? { color } : {}) }],
    });
    const svg = new Document().createElement("svg");
    d.measureAndRender(
      state,
      { ...env, theme: { values, forcedColors: false } },
      svg as unknown as SVGSVGElement,
      31,
    );
    return paths(svg, "axylo-scatter").reduce((sum, p) => sum + commands(p, "M"), 0);
  };
  // Translucent or unresolvable host-scoped variables keep every coincident mark.
  expect(drawn({ "--axylo-series-1": "#ff000080" })).toBe(n);
  expect(drawn({ "--axylo-series-1": "var(--host-paint)" })).toBe(n);
  expect(drawn({ "--host-paint": "#ff000080" }, "var(--host-paint)")).toBe(n);
  expect(drawn({ "--host-paint": "var(--host-paint)" }, "var(--host-paint)")).toBe(n);
  expect(drawn({}, "var(--host-paint, #ff0000)")).toBe(n);
  expect(drawn({}, "#ff00008")).toBe(n);
  // A variable resolves at the mark, where a host ancestor may override the theme root's value.
  expect(drawn({ "--host-paint": "#ff0000" }, "var(--host-paint)")).toBe(n);
  expect(drawn({})).toBe(n);
  // Only a literal opaque hex (given or read from the theme root into the drawn attribute) culls.
  expect(drawn({ "--axylo-series-1": "#ff0000" })).toBe(1);
  expect(drawn({}, "#ff0000")).toBe(1);
});
