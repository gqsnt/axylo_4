import sizeCaps from "../../../scripts/size-caps.json" with { type: "json" };
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";
import { build, type Plugin } from "esbuild";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Diagnostic, RenderEnv } from "../src/shell/contracts";
import { rawNumber, type TableDriver } from "../src/shell/runtime";
import { parallel, parallelDriver, type ParallelOptions } from "../src/charts/parallel";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom";

const { gzip9Bytes } = sizeCaps;

class Node extends FakeElement {
  override get id(): string {
    return super.id;
  }
  override set id(value: string) {
    this.setAttribute("id", value);
  }
  get lastElementChild(): FakeElement | null {
    return this.children.at(-1) ?? null;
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
const env: RenderEnv = { width: 640, height: 300, locale: "en-US", theme: { values: {}, forcedColors: false } };
// The leaf's plot box: left 32, top 28, width = 640 - 64, height = 300 - 52.
const PLOT = { left: 32, top: 28, width: 576, height: 248 };
const sink = () => {
  const list: Diagnostic[] = [];
  return { list, report: (d: Diagnostic) => void list.push(d) };
};
type State = Parameters<typeof parallelDriver.summary>[0];
function prepared(options: ParallelOptions, notes = sink(), previous?: State): State {
  const result = parallelDriver.prepare(options, notes, previous);
  if (!result.ok) throw new Error(`Fixture rejected: ${JSON.stringify(notes.list)}`);
  return result.state;
}
function render(state: State, at: RenderEnv = env): FakeElement {
  const svg = new Document().createElementNS("http://www.w3.org/2000/svg", "svg");
  parallelDriver.measureAndRender(state, at, svg as unknown as SVGSVGElement, 31);
  return svg;
}
const byClass = (svg: FakeElement, name: string) => svg.all((e) => (e.getAttribute("class") ?? "").split(" ").includes(name));
const allRows = (s: State, raw?: (v: number) => string) => {
  const t = (parallelDriver as unknown as TableDriver<ParallelOptions, State, unknown>).table(s, 0, 1e9, raw);
  return t;
};

const fixture: ParallelOptions = {
  label: "Cars",
  names: ["a", "b", "c", "d"],
  dimensions: [
    { label: "Power", values: [100, 200, 150, NaN] },
    { label: "Weight", values: [1.5, 2.5, 2, 1] },
    { label: "Price", values: [10, 40, 30, 20] },
  ],
};

describe("parallel: validation", () => {
  it("rejects fewer than two dimensions with AX100", () => {
    const notes = sink();
    expect(parallelDriver.prepare({ dimensions: [{ label: "A", values: [1] }] }, notes).ok).toBe(false);
    expect(notes.list.map((d) => d.code)).toEqual(["AX100"]);
  });
  it("rejects unequal column lengths, bad order, bad brush and bad maxLines with AX100", () => {
    const bad: ParallelOptions[] = [
      { dimensions: [{ label: "A", values: [1, 2] }, { label: "B", values: [1] }] },
      { ...fixture, order: [0, 0, 1] },
      { ...fixture, order: [0, 1] },
      { ...fixture, brushes: { 5: [0, 1] } },
      { ...fixture, brushes: { 0: [NaN, 1] } },
      { ...fixture, maxLines: 0 },
      { ...fixture, groups: [1, 2] },
    ];
    for (const o of bad) {
      const notes = sink();
      expect(parallelDriver.prepare(o, notes).ok).toBe(false);
      expect(notes.list.map((d) => d.code)).toEqual(["AX100"]);
    }
  });
  it("reports missing values as AX103 gaps and breaks the line there", () => {
    const notes = sink();
    const s = prepared(fixture, notes);
    expect(notes.list.map((d) => d.code)).toEqual(["AX103"]);
    expect(parallelDriver.readPoint(s, 9)!.text).toBe("d, Power: No data");
    expect(allRows(s).rows[3]).toEqual(["d", "No data", "1", "20"]);
  });
});

describe("parallel: brushing", () => {
  it("keeps exactly the rows inside every brush in table, summary and readout", () => {
    // Power 120..210 keeps a? no (100); b (200), c (150). Price 0..35 keeps c (30) only.
    const s = prepared({ ...fixture, brushes: { 0: [210, 120], 2: [0, 35] } });
    expect(allRows(s).rows).toEqual([["c", "150", "2", "30"]]);
    expect(parallelDriver.summary(s)).toBe("Cars: 1 of 4 rows across 3 dimensions, filtered by Power, Price.");
    expect(parallelDriver.readPoint(s, 0)!.point).toEqual({ row: 2, name: "c", dimensionIndex: 0, dimension: "Power", value: 150 });
    expect(parallelDriver.readPoint(s, 3)).toBeNull();
  });
  it("drops a row with a gap on a brushed axis", () => {
    const s = prepared({ ...fixture, brushes: { 0: [-1e9, 1e9] } });
    expect(allRows(s).rows.map((r) => r[0])).toEqual(["a", "b", "c"]);
  });
  it("for any data and brushes, every table row satisfies every brush and the count matches the summary", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 2, max: 4 }),
        fc.array(fc.array(fc.oneof(fc.integer({ min: -50, max: 50 }), fc.constant(NaN)), { minLength: 4, maxLength: 4 }), { minLength: 0, maxLength: 30 }),
        fc.array(fc.tuple(fc.integer({ min: 0, max: 3 }), fc.integer({ min: -60, max: 60 }), fc.integer({ min: -60, max: 60 })), { maxLength: 3 }),
        (m, data, raw) => {
          const dims = Array.from({ length: m }, (_, d) => ({ label: `D${d}`, values: Float64Array.from(data, (r) => r[d]!) }));
          const brushes: Record<number, readonly [number, number]> = {};
          for (const [d, a, b] of raw) if (d < m) brushes[d] = [a, b];
          const s = prepared({ dimensions: dims, brushes });
          const rows = allRows(s, rawNumber).rows;
          // Independent oracle: filter the row-major fixture directly.
          const expected = data
            .map((r, i) => [i, r] as const)
            .filter(([, r]) => Object.entries(brushes).every(([d, [a, b]]) => r[+d]! >= Math.min(a, b) && r[+d]! <= Math.max(a, b)));
          expect(rows.map((r) => r[0])).toEqual(expected.map(([i]) => `Row ${i + 1}`));
          for (const r of rows)
            for (const [d, [a, b]] of Object.entries(brushes)) {
              const v = Number(r[1 + +d]);
              expect(v >= Math.min(a, b) && v <= Math.max(a, b)).toBe(true);
            }
          expect(parallelDriver.summary(s)).toContain(`${expected.length} of ${data.length} rows`);
        },
      ),
    );
  });
  it("reuses prepared domains and groups on brush-only updates and borrows the columns", () => {
    const first = prepared(fixture);
    const next = prepared({ ...fixture, brushes: { 1: [2, 3] } }, sink(), first);
    expect(next.domains).toBe(first.domains);
    expect(next.group).toBe(first.group);
    expect(next.dims[0]!.values).toBe(fixture.dimensions[0]!.values);
  });
  it("keeps only the selected index bytes and preserves source rows across index growth", () => {
    const values = Float64Array.from({ length: 1_031 }, (_, row) => (row % 13 ? row % 29 : NaN));
    const opts = {
      dimensions: [
        { label: "A", values },
        { label: "B", values },
      ],
      maxLines: 17,
    };
    const expected = [...values.keys()].filter((row) => values[row]! >= 3 && values[row]! <= 20);
    const s = prepared({ ...opts, brushes: { 0: [20, 3] } });
    expect([...s.active]).toEqual(expected);
    expect(s.active).toBeInstanceOf(Uint32Array);
    expect((s.active as Uint32Array).buffer.byteLength).toBe(
      expected.length * Uint32Array.BYTES_PER_ELEMENT,
    );
    expect(allRows(s).rows.map(([name]) => name)).toEqual(expected.map((row) => `Row ${row + 1}`));
    render(s);
    expect([...s.drawn]).toEqual(
      Array.from(
        { length: opts.maxLines },
        (_, i) => expected[Math.floor((i * expected.length) / opts.maxLines)]!,
      ),
    );
    const resolve = parallelDriver.resolveKey!;
    for (let row = 0; row < values.length; row++) {
      const rank = expected.indexOf(row);
      const index = rank < 0 ? -1 : rank * opts.dimensions.length;
      expect(resolve(s, row)).toBe(index);
      expect(resolve(s, `Row ${row + 1}`)).toBe(index);
    }
    expect(resolve(s, "Row 0004")).toBe(-1);
    expect(resolve(s, "Row 4 ")).toBe(-1);
    expect(resolve(s, "row 4")).toBe(-1);
    expect(resolve(s, "Row 0")).toBe(-1);
  });
  it("preserves the first active match of duplicate names and generated fallbacks", () => {
    const named = { ...fixture, names: ["Row 4", "same", "same"] };
    const resolve = parallelDriver.resolveKey!;
    const all = prepared(named);
    expect(resolve(all, "Row 4")).toBe(0);
    expect(resolve(all, "same")).toBe(3);
    const brushed = prepared({ ...named, brushes: { 2: [19, 39] } }, sink(), all);
    expect(resolve(brushed, "Row 4")).toBe(3);
    expect(resolve(brushed, "same")).toBe(0);
    expect(resolve(brushed, 3)).toBe(3);
  });
  it("draws the brush rect and only active rows", () => {
    const s = prepared({ ...fixture, brushes: { 2: [25, 45] } });
    const svg = render(s);
    expect(byClass(svg, "axylo-brush")).toHaveLength(1);
    const d = byClass(svg, "axylo-line")[0]!.getAttribute("d")!;
    expect(d.match(/M/g)).toHaveLength(2); // rows b and c
  });
});

it("allows a retained update callback after a diagnostic destroys a focused chart", async () => {
  const doc = new Document();
  const host = doc.body.appendChild(doc.createElement("section"));
  let onDiagnostic = () => {};
  const chart = parallel(host as unknown as HTMLElement, fixture, {
    size: { width: env.width, height: env.height },
    sink: { report: () => onDiagnostic() },
  });
  await chart.ready;
  chart.focus(0);
  expect(chart.readout()?.point.row).toBe(0);
  const update = chart.update;
  onDiagnostic = chart.destroy;
  const next = {
    ...fixture,
    dimensions: fixture.dimensions.map((dimension) => ({ ...dimension })),
  };
  expect(() => update(next)).not.toThrow();
  expect(host.children).toHaveLength(0);
  expect(() => update(fixture)).not.toThrow();
});

describe("parallel: order", () => {
  it("moves axes and table columns together", () => {
    const s = prepared({ ...fixture, order: [2, 0, 1] });
    expect(allRows(s).columns).toEqual(["Row", "Price", "Power", "Weight"]);
    expect(allRows(s).rows[0]).toEqual(["a", "10", "100", "1.5"]);
    const svg = render(s);
    const axes = byClass(svg, "axylo-axis");
    // Display position p sits at left + p * width / (m - 1).
    expect(axes.map((a) => [a.getAttribute("data-dimension"), Number(a.getAttribute("x1"))])).toEqual([
      ["2", PLOT.left],
      ["0", PLOT.left + PLOT.width / 2],
      ["1", PLOT.left + PLOT.width],
    ]);
    expect(parallelDriver.readPoint(s, 1)!.text).toBe("a, Power: 100");
  });
});

describe("parallel: keyboard", () => {
  const s = prepared(fixture);
  it("walks rows with Up/Down and display axes with Left/Right, changing index on the same row", () => {
    expect(parallelDriver.navigate(s, -1, "Home")).toBe(0);
    expect(parallelDriver.navigate(s, 0, "ArrowRight")).toBe(1);
    expect(parallelDriver.navigate(s, 2, "ArrowRight")).toBe(2);
    expect(parallelDriver.navigate(s, 1, "ArrowDown")).toBe(4);
    expect(parallelDriver.navigate(s, 4, "ArrowUp")).toBe(1);
    expect(parallelDriver.navigate(s, 1, "End")).toBe(10);
    expect(parallelDriver.readPoint(s, 4)!.text).toBe("b, Weight: 2.5");
  });
  it("recovers a stale focus index after a brush shrinks the rows", () => {
    const b = prepared({ ...fixture, brushes: { 2: [25, 45] } });
    expect(parallelDriver.readPoint(b, 10)).toBeNull();
    expect(parallelDriver.navigate(b, 10, "ArrowDown")).toBe(0);
    const none = prepared({ ...fixture, brushes: { 2: [1000, 2000] } });
    expect(parallelDriver.navigate(none, 0, "ArrowDown")).toBe(-1);
    expect(parallelDriver.summary(none)).toContain("0 of 4 rows");
  });
});

describe("parallel: lookup", () => {
  it("hits the nearest drawn line within tolerance and misses elsewhere", () => {
    const s = prepared({ dimensions: [{ label: "A", values: [0, 10] }, { label: "B", values: [0, 10] }] });
    render(s);
    const look = parallelDriver.createLookup!(s);
    // Row 2 (value 10) lies on the top edge; a quarter across, near the left axis.
    const hit = look.hit(PLOT.left + PLOT.width / 4, PLOT.top + 2);
    expect(hit?.index).toBe(2);
    expect(look.hit(PLOT.left + PLOT.width / 2, PLOT.top + PLOT.height / 2)).toBeNull();
    expect(look.hit(5, 5)).toBeNull();
  });
});

describe("parallel: CSV", () => {
  it("uses the raw formatter over the per-axis format", () => {
    const s = prepared({ dimensions: [{ label: "A", values: [0.5], format: (v) => `${v * 100}%` }, { label: "B", values: [NaN] }] });
    expect(allRows(s).rows[0]).toEqual(["Row 1", "50%", "No data"]);
    expect(allRows(s, rawNumber).rows[0]).toEqual(["Row 1", "0.5", ""]);
  });
});

describe("parallel: dense rendering", () => {
  const N = 10_000;
  const a = new Float64Array(N),
    b = new Float64Array(N),
    c = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    a[i] = (i * 7919) % 1000;
    b[i] = i % 17 === 0 ? NaN : (i * 104729) % 500;
    c[i] = i;
  }
  const options: ParallelOptions = { dimensions: [{ label: "A", values: a }, { label: "B", values: b }, { label: "C", values: c }] };
  it("renders 10,000 rows in under 20 ms with AX132, a capped DOM and the exact min-max envelope", () => {
    const notes = sink();
    const s = prepared(options, notes);
    render(s); // warm-up
    const t0 = performance.now();
    const svg = render(s);
    const ms = performance.now() - t0;
    expect(ms).toBeLessThan(20);
    expect(notes.list.map((d) => d.code)).toContain("AX132");
    expect(svg.all(() => true).length).toBeLessThan(40);
    const band = byClass(svg, "axylo-band")[0]!.getAttribute("d")!;
    // Oracle: per pair, the min and max of rows with both ends finite, mapped to the axis y.
    const y = (v: number, lo: number, hi: number) => Math.round((PLOT.top + PLOT.height * (1 - (v - lo) / (hi - lo))) * 100) / 100;
    let minA = Infinity, maxA = -Infinity, minB = Infinity, maxB = -Infinity;
    for (let i = 0; i < N; i++)
      if (Number.isFinite(b[i]!)) {
        minA = Math.min(minA, a[i]!); maxA = Math.max(maxA, a[i]!);
        minB = Math.min(minB, b[i]!); maxB = Math.max(maxB, b[i]!);
      }
    const [loA, hiA] = [Math.min(...a), Math.max(...a)];
    const finiteB = Array.from(b).filter(Number.isFinite);
    const [loB, hiB] = [Math.min(...finiteB), Math.max(...finiteB)];
    const first = band.split("Z")[0]!;
    const xL = PLOT.left, xR = PLOT.left + PLOT.width / 2;
    expect(first).toBe(`M${xL},${y(minA, loA, hiA)}L${xR},${y(minB, loB, hiB)}L${xR},${y(maxB, loB, hiB)}L${xL},${y(maxA, loA, hiA)}`);
    expect(byClass(svg, "axylo-median")).toHaveLength(1);
    const lines = byClass(svg, "axylo-line")[0]!.getAttribute("d")!;
    expect(lines.match(/M/g)!.length).toBeLessThanOrEqual(1500 * 2);
    // The table still lists every row.
    expect(allRows(s).total).toBe(N);
  });
  it("draws one line path per group when sparse", () => {
    const s = prepared({ ...fixture, groups: ["x", "y", "x", "y"] });
    const lines = byClass(render(s), "axylo-line");
    expect(lines).toHaveLength(2);
    expect(lines[0]!.getAttribute("stroke")).toMatch(/^var\(--axylo-series-1,/);
    expect(lines[0]!.getAttribute("fill")).toBe("none");
  });
  it("guards a tiny plot with AX142", () => {
    const notes = sink();
    const s = prepared(fixture, notes);
    const svg = render(s, { ...env, width: 40, height: 40 });
    expect(byClass(svg, "axylo-line")).toHaveLength(0);
    expect(notes.list.map((d) => d.code)).toContain("AX142");
  });
});

describe("E2-C source bundles", () => {
  const plugins = async (): Promise<Plugin[]> => {
    const mod = (await import(pathToFileURL(resolve("scripts/build.mjs")).href)) as { vnextTreeProdPlugin: () => Plugin };
    return [mod.vnextTreeProdPlugin()];
  };
  const bundle = async (src: string, prod: boolean, root = process.cwd()) =>
    build({
      stdin: { contents: src, resolveDir: root },
      bundle: true, write: false, format: "esm", minify: prod, treeShaking: true, ignoreAnnotations: true, metafile: true,
      define: { __DEV__: String(!prod), __BENCH__: "false" }, logLevel: "silent", plugins: prod ? await plugins() : [],
    });
  for (const name of ["charts/parallel", "parallel"] as const)
    it(`${name}: bare import 0 B in both flavours, within its gzip-9 cap, no diagnostic prose in production`, async () => {
      const entry = resolve(`packages/axylo/src/${name}.ts`);
      for (const prod of [true, false]) expect((await bundle(`import '${entry}';`, prod)).outputFiles[0]!.contents.byteLength).toBe(0);
      const used = await bundle(`export * from '${entry}';`, true);
      const bytes = gzipSync(used.outputFiles[0]!.contents, { level: 9 }).byteLength;
      console.log(`${name} source production ${bytes} B gz9`);
      expect(bytes).toBeLessThanOrEqual(gzip9Bytes[`axylo/${name}`]);
      expect(used.outputFiles[0]!.text).not.toMatch(/too small to draw|at least two dimensions|than maxLines|every dimension index|two finite numbers/);
    });
  it("charts/line reaches no E2-C module and stays within the gzip-9 cap", async () => {
    const used = await bundle(`export * from '${resolve("packages/axylo/src/charts/line.ts")}';`, true);
    expect(Object.keys(used.metafile.inputs).filter((f) => /parallel\.ts/.test(f))).toEqual([]);
    expect(gzipSync(used.outputFiles[0]!.contents, { level: 9 }).byteLength).toBeLessThanOrEqual(gzip9Bytes["axylo/charts/line"]);
  });
});

describe("parallel: domains, formatting and mixed inversion (repair regressions)", () => {
  it("auto domains ignore infinite values, so the axis spans the finite data", () => {
    const s = prepared({ dimensions: [{ label: "A", values: [0, Infinity, 10, -Infinity] }, { label: "B", values: [1, 2, 3, 4] }] });
    const ticks = byClass(render(s), "axylo-tick").map((t) => t.textContent);
    expect(ticks.slice(0, 3)).toEqual(["0", "5", "10"]);
  });
  it("rejects an invalid explicit domain with AX100 and falls back to the data extent", () => {
    for (const domain of [[5, 1], [NaN, 1], [0, Infinity]] as const) {
      const notes = sink();
      const s = prepared({ dimensions: [{ label: "A", values: [2, 4], domain }, { label: "B", values: [1, 2] }] }, notes);
      expect(notes.list.map((d) => d.code)).toContain("AX100");
      expect(byClass(render(s), "axylo-tick").map((t) => t.textContent).slice(0, 3)).toEqual(["2", "3", "4"]);
    }
  });
  it("a throwing formatter reports AX160 once and the default text is used", () => {
    const notes = sink();
    const s = prepared(
      { dimensions: [{ label: "A", values: [1, 2], format: () => { throw new Error("x"); } }, { label: "B", values: [3, 4] }] },
      notes,
    );
    expect(allRows(s).rows).toEqual([["Row 1", "1", "3"], ["Row 2", "2", "4"]]);
    expect(notes.list.filter((d) => d.code === "AX160")).toHaveLength(1);
  });
  it("honours the locale option for number text", () => {
    const s = prepared({ locale: "de-DE", dimensions: [{ label: "A", values: [1.5] }, { label: "B", values: [1234.5] }] });
    expect(allRows(s).rows[0]).toEqual(["Row 1", "1,5", "1.234,5"]);
  });
  it("dense band over one normal and one inverted axis is a non-crossing trapezoid covering both extremes", () => {
    // A: domain [0, 10], y(0) = bottom 276, y(10) = top 28. B inverted: y(0) = 28, y(10) = 276.
    const s = prepared({ maxLines: 1, dimensions: [{ label: "A", values: [0, 5, 10] }, { label: "B", values: [0, 5, 10], invert: true }] });
    const band = byClass(render(s), "axylo-band")[0]!.getAttribute("d");
    expect(band).toBe("M32,276L608,276L608,28L32,28Z");
  });
  it("dense band skips rows with a non-finite end and keeps the finite extremes", () => {
    const s = prepared({ maxLines: 1, dimensions: [{ label: "A", values: [0, NaN, 10, 4] }, { label: "B", values: [0, 100, 10, Infinity] }] });
    // Contributing pairs are (0,0) and (10,10); B's auto domain is [0, 100] (Infinity excluded): y(10) = 276 - 24.8 = 251.2.
    const band = byClass(render(s), "axylo-band")[0]!.getAttribute("d");
    expect(band).toBe("M32,276L608,276L608,251.2L32,28Z");
  });
});

describe("parallel: lookup geometry (repair regressions)", () => {
  // Two axes at x = 32 and x = 608; domain [0, 10] puts 0 at y = 276 and 10 at y = 28.
  const two = (b: number[]) => prepared({ dimensions: [{ label: "A", values: [0, 10] }, { label: "B", values: b }] });
  it("is strictly bounded to the plot", () => {
    const s = two([0, 10]);
    render(s);
    const lookup = parallelDriver.createLookup!(s);
    expect(lookup.hit(31, 276)).toBeNull();
    expect(lookup.hit(32, 277)).toBeNull();
    expect(lookup.hit(32, 276)).toEqual({ index: 0, distance: 0 });
  });
  it("uses perpendicular distance, not vertical distance, to a sloped segment", () => {
    const s = two([10, 0]);
    render(s);
    // Row 1 runs from (32, 28) to (608, 276); a pointer 5 px straight below its midpoint (320, 152) is
    // 5 * 576 / hypot(576, 248) ≈ 4.59 px from the segment.
    const hit = parallelDriver.createLookup!(s).hit(320, 157)!;
    expect(hit.distance).toBeCloseTo((5 * 576) / Math.hypot(576, 248), 6);
  });
  it("never hits a gap segment", () => {
    const s = prepared({ dimensions: [{ label: "A", values: [0, 10] }, { label: "B", values: [NaN, 10] }] });
    render(s);
    expect(parallelDriver.createLookup!(s).hit(32, 276)).toBeNull();
  });
});
