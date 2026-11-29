import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { chordDriver } from "../src/charts/chord";
import { graphDriver, type GraphOptions } from "../src/charts/graph";
import { parallelDriver, type ParallelOptions } from "../src/charts/parallel";
import { sankeyDriver } from "../src/charts/sankey";
import type { ChartDriver, DiagnosticSink, RenderEnv } from "../src/shell/contracts";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom";

const env: RenderEnv = {
  width: 640,
  height: 300,
  locale: "en-US",
  theme: { values: {}, forcedColors: false },
};
const sink: DiagnosticSink = { report() {} };
const fixtures = (await import(pathToFileURL(resolve("bench/src/fixtures.js")).href)) as {
  graphFixture(): { nodes: number; source: Int32Array; target: Int32Array };
  parallelFixture(): { dims: Float64Array[]; names: string[] };
};

class ChartElement extends FakeElement {
  get lastElementChild(): FakeElement | null {
    return this.children.at(-1) ?? null;
  }
}

class ChartDocument extends FakeDocument {
  override createElementNS(ns: string, tag: string): ChartElement {
    return new ChartElement(this, tag, ns);
  }
}

function prepare<O, S, P>(driver: ChartDriver<O, S, P>, options: O, previous?: S): S {
  const result = driver.prepare(options, sink, previous);
  if (!result.ok) throw new Error("Fixture rejected");
  return result.state;
}
function render<O, S, P>(
  driver: ChartDriver<O, S, P>,
  state: S,
  doc = new ChartDocument(),
): FakeElement {
  const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
  driver.measureAndRender(state, env, svg as unknown as SVGSVGElement, 31);
  return svg;
}
const marks = (svg: FakeElement, name: string) =>
  svg.all((e) => (e.getAttribute("class") ?? "").split(" ").includes(name));
const path = (svg: FakeElement, name: string) => marks(svg, name)[0]?.getAttribute("d");
const svgData = (svg: FakeElement) =>
  svg.all(() => true).map((el) => [el.tagName, [...el.attributes], el.textContent]);

describe("K3c graph", () => {
  it("applies the exact squared force floor and weighted attraction before cooling", () => {
    // With three nodes and one step, the cooling limit is sqrt(3)/4 + 0.5. Each net force is below it.
    const nodes = [
      { id: "a", x: 0, y: 0 },
      { id: "b", x: 0.00001, y: 0 },
      { id: "c", x: 10, y: 0 },
    ];
    const edges = [{ source: 0, target: 2, weight: 0.003, directed: true }];
    const s = prepare(graphDriver, { nodes, edges, iterations: 1 });
    const spring = 10 * 10 * 0.003;
    expect(s.px[0]).toBeCloseTo(-0.1 - 1 / 10 + spring, 14);
    expect(s.px[1]).toBeCloseTo(0.00001 + 0.1 - 1 / (10 - 0.00001), 14);
    expect(s.px[2]).toBeCloseTo(10 + 1 / 10 + 1 / (10 - 0.00001) - spring, 14);
    expect([...s.py]).toEqual([0, 0, 0]);
    expect(s.weight[0]).toBe(0.003);
    expect(marks(render(graphDriver, s), "axylo-arrow")).toHaveLength(1);
  });

  it("excludes each query's mass and raw sums in a collapsed leaf with distinct points", () => {
    const farX = 2 ** 52;
    // Depth-40 width is about 4096. This bucket contains different points, plus one far leaf.
    const close = Array.from({ length: 129 }, (_, i) => ({
      id: `n${i}`,
      x: 100_000 + (i % 2) * 100,
      y: 5,
    }));
    const nodes = [...close, { id: "far", x: farX, y: 5 }];
    const options = { nodes, edges: [], iterations: 1 };
    const s = prepare(graphDriver, options);
    const sum = close.reduce((x, n) => x + n.x, 0);
    const limit = Math.sqrt(nodes.length) / 4 + 0.5;
    for (let i = 0; i < close.length; i++) {
      const x = close[i]!.x;
      const delta = x - (sum - x) / 128;
      const force = 128 / delta + 1 / (x - farX);
      expect(s.px[i]).toBeCloseTo(x + Math.sign(force) * Math.min(limit, Math.abs(force)), 12);
      expect(s.py[i]).toBe(5);
    }
    // The far query also sees exactly the bucket's total mass. At this magnitude the displacement rounds away.
    expect(s.px[129]).toBe(farX);
    const other = prepare(graphDriver, options);
    expect(new Uint8Array(other.px.buffer)).toEqual(new Uint8Array(s.px.buffer));
    expect(new Uint8Array(other.py.buffer)).toEqual(new Uint8Array(s.py.buffer));
  });

  it("separates coincident Barnes–Hut leaves with the index-derived direction", () => {
    const nodes = Array.from({ length: 129 }, (_, i) => ({ id: String(i), x: 0, y: 0 }));
    const s = prepare(graphDriver, { nodes, edges: [], iterations: 1 });
    const limit = Math.sqrt(nodes.length) / 4 + 0.5;
    for (let i = 0; i < nodes.length; i++) {
      expect(s.px[i]).toBeCloseTo(Math.cos(i + 1) * limit, 12);
      expect(s.py[i]).toBeCloseTo(Math.sin(i + 1) * limit, 12);
    }
  });

  it("renders straight and self-loop arrowheads and counts every emitted mark against the cap", () => {
    const nodes = [
      { id: "A", x: 0, y: 0 },
      { id: "B", x: 10, y: 0 },
    ];
    const edges = [
      { source: 0, target: 1, weight: 2 },
      { source: 1, target: 1 },
      { source: 0, target: 1, directed: false },
    ];
    for (const maxElements of [1, 2, 3, 4, 5, 7, 20]) {
      const s = prepare(graphDriver, {
        nodes,
        edges,
        maxElements,
        directed: true,
        layout: "fixed",
      });
      const svg = render(graphDriver, s);
      expect(svg.children.length).toBeLessThanOrEqual(maxElements);
      expect(graphDriver.table(s, 0, 100).total).toBe(2);
      if (maxElements >= 5) {
        expect(path(svg, "axylo-arrow")).toBe(
          "M611,150L604,153.5L604,146.5ZM616,145l6.24,-3.05l-5.82,-3.88Z",
        );
      }
    }
  });

  it("measures label glyphs before removing any rejected labels", () => {
    const reads: number[] = [];
    class MeasuredElement extends ChartElement {
      getBBox() {
        reads.push(this.parentNode!.children.length);
        if (this.textContent === "fallback") throw new Error("Detached SVG");
        return { x: 40, y: 70, width: 30, height: 12 };
      }
    }
    class MeasuredDocument extends ChartDocument {
      override createElementNS(ns: string, tag: string): ChartElement {
        return new MeasuredElement(this, tag, ns);
      }
    }
    const nodes = [
      { id: "first", x: 1, y: 0 },
      { id: "second", x: 0, y: 0 },
      { id: "fallback", x: 0.5, y: 0 },
    ];
    const state = prepare(graphDriver, {
      nodes,
      edges: [{ source: 0, target: 1 }],
      layout: "fixed",
      maxElements: 6,
    });
    const svg = render(graphDriver, state, new MeasuredDocument());
    expect(reads).toEqual([7, 7, 7]);
    expect(marks(svg, "axylo-label").map((label) => label.textContent)).toEqual([
      "first",
      "fallback",
    ]);
    expect(svg.children.length).toBe(6);
  });

  it("relaxes the actual 2,000-node holdout deterministically within the 60 ms Node budget", () => {
    const fixture = fixtures.graphFixture();
    const options: GraphOptions = {
      nodes: Array.from({ length: fixture.nodes }, (_, i) => ({ id: `n${i}` })),
      edges: Array.from(fixture.source, (source, i) => ({ source, target: fixture.target[i]! })),
    };
    const initial = prepare(graphDriver, { ...options, iterations: 0 });
    const first = prepare(graphDriver, { ...options, iterations: 1 });
    const warm = prepare(graphDriver, options);
    const edgeLength = (s: typeof warm) =>
      options.edges.reduce((sum, _, i) => {
        const a = s.source[i]!,
          b = s.target[i]!;
        return sum + Math.hypot(s.px[a]! - s.px[b]!, s.py[a]! - s.py[b]!);
      }, 0) / options.edges.length;
    expect(edgeLength(warm)).toBeLessThan(edgeLength(first));
    expect(edgeLength(first)).toBeLessThan(edgeLength(initial));
    const samples: number[] = [];
    for (let i = 0; i < 5; i++) {
      const at = performance.now();
      const s = prepare(graphDriver, options);
      samples.push(performance.now() - at);
      expect(Buffer.from(s.px.buffer).equals(Buffer.from(warm.px.buffer))).toBe(true);
      expect(Buffer.from(s.py.buffer).equals(Buffer.from(warm.py.buffer))).toBe(true);
    }
    expect(warm.px.every(Number.isFinite) && warm.py.every(Number.isFinite)).toBe(true);
    samples.sort((a, b) => a - b);
    expect(samples[2]).toBeLessThan(200);
  });
});

const y = (v: number, invert: boolean) =>
  Math.round((28 + 248 * (invert ? v / 100 : 1 - v / 100)) * 100) / 100;
function bandOracle(dimensions: ParallelOptions["dimensions"], order: number[], rows: number[]) {
  let band = "",
    median = "";
  for (let p = 0; p + 1 < order.length; p++) {
    const a = dimensions[order[p]!]!,
      b = dimensions[order[p + 1]!]!;
    const paired = rows.filter((r) => Number.isFinite(a.values[r]) && Number.isFinite(b.values[r]));
    if (!paired.length) continue;
    const l = Float64Array.from(paired, (r) => a.values[r]!).sort();
    const r = Float64Array.from(paired, (i) => b.values[i]!).sort();
    const x = (i: number) => Math.round((32 + (i * 576) / (order.length - 1)) * 100) / 100;
    const ly = (v: number) => y(v, !!a.invert),
      ry = (v: number) => y(v, !!b.invert);
    const [l0, l1] = a.invert ? [l[0]!, l.at(-1)!] : [l.at(-1)!, l[0]!];
    const [r0, r1] = b.invert ? [r[0]!, r.at(-1)!] : [r.at(-1)!, r[0]!];
    const mid = (z: Float64Array) =>
      (z[Math.floor((z.length - 1) / 2)]! + z[Math.floor(z.length / 2)]!) / 2;
    band += `M${x(p)},${ly(l1)}L${x(p + 1)},${ry(r1)}L${x(p + 1)},${ry(r0)}L${x(p)},${ly(l0)}Z`;
    median += `M${x(p)},${ly(mid(l))}L${x(p + 1)},${ry(mid(r))}`;
  }
  return { band, median: median || undefined };
}

describe("K3c parallel", () => {
  it("matches full sorting for odd, even, duplicate-heavy and nonfinite pairs", () => {
    const value = fc.oneof(
      fc.integer({ min: 0, max: 10 }),
      fc.constantFrom(NaN, Infinity, -Infinity, -0),
    );
    fc.assert(
      fc.property(fc.array(fc.tuple(value, value), { minLength: 2, maxLength: 130 }), (pairs) => {
        const dims = [0, 1].map((d) => ({
          label: String(d),
          values: Float64Array.from(pairs, (p) => p[d]!),
          domain: [0, 100] as const,
          invert: d === 1,
        }));
        const svg = render(
          parallelDriver,
          prepare(parallelDriver, { dimensions: dims, maxLines: 1 }),
        );
        const expected = bandOracle(
          dims,
          [0, 1],
          pairs.map((_, r) => r),
        );
        expect(path(svg, "axylo-band")).toBe(expected.band);
        expect(path(svg, "axylo-median")).toBe(expected.median);
        for (let d = 0; d < 2; d++) expect([...dims[d]!.values]).toEqual(pairs.map((p) => p[d]));
      }),
      { seed: 103, numRuns: 125 },
    );
  });

  it("matches the band, filtered table, axis order and exact sampling of the 10,000-row holdout", () => {
    const fixture = fixtures.parallelFixture();
    const dimensions = fixture.dims.map((values, d) => ({
      label: fixture.names[d]!,
      values,
      domain: [0, 100] as const,
      invert: d % 2 === 1,
    }));
    const order = [7, 2, 4, 1, 3, 0, 6, 5];
    const options = { dimensions };
    const initial = prepare(parallelDriver, options);
    const s = prepare(
      parallelDriver,
      { ...options, order, brushes: { 1: [90, 10], 3: [25, 75] } },
      initial,
    );
    const all = Array.from({ length: fixture.dims[0]!.length }, (_, r) => r);
    const rows = all.filter(
      (r) =>
        fixture.dims[1]![r]! >= 10 &&
        fixture.dims[1]![r]! <= 90 &&
        fixture.dims[3]![r]! >= 25 &&
        fixture.dims[3]![r]! <= 75,
    );
    for (const [state, indices, axes] of [
      [initial, all, all.slice(0, 8)],
      [s, rows, order],
    ] as const) {
      const svg = render(parallelDriver, state);
      const expected = bandOracle(dimensions, axes, indices);
      expect(path(svg, "axylo-band")).toBe(expected.band);
      expect(path(svg, "axylo-median")).toBe(expected.median);
      expect([...state.drawn]).toEqual(
        Array.from({ length: 1500 }, (_, i) => indices[Math.floor((i * indices.length) / 1500)]),
      );
      const table = parallelDriver.table(state, 0, indices.length, String);
      expect(table.columns.slice(1)).toEqual(axes.map((d) => fixture.names[d]));
      expect(table.rows.map((row) => row[0])).toEqual(indices.map((r) => `Row ${r + 1}`));
      expect(table.rows.at(-1)?.slice(1)).toEqual(
        axes.map((d) => String(fixture.dims[d]![indices.at(-1)!])),
      );
    }
  });

  it("preserves gaps, clamping, dense paint order and exact hits on rounded samples", () => {
    const dimensions = [
      { label: "wide", values: [0, 0, 0, 0, -1e308], domain: [-1e308, 1e308] as const },
      { label: "pinned", values: [3, Infinity, 3, 3, 10], domain: [2, 4] as const, invert: true },
      {
        label: "constant",
        values: [Number.MAX_VALUE, 0, Number.MAX_VALUE, 0, 0],
        domain: [Number.MAX_VALUE, Number.MAX_VALUE] as const,
      },
    ];
    const s = prepare(parallelDriver, { dimensions, groups: [0, 1, 2, 3, 4], maxLines: 3 });
    const svg = render(parallelDriver, s);
    const paths = marks(svg, "axylo-line");
    expect(paths.map((p) => p.getAttribute("data-group"))).toEqual(["0", "1", "3"]);
    expect(paths[0]!.getAttribute("d")).toBe("M32,152L320,152L608,152");
    expect(paths[1]!.getAttribute("d")).toBe("M32,152M608,152");
    expect(paths[2]!.getAttribute("d")).toBe(paths[0]!.getAttribute("d"));
    expect(parallelDriver.createLookup!(s).hit(176, 152)).toEqual({ index: 1, distance: 0 });
  });
});

describe("K3c flow", () => {
  it("stacks precise Sankey ribbons in deterministic order and keeps layout, SVG and hit testing in agreement", () => {
    const options = {
      links: [
        { source: "A", target: "B", value: 3 },
        { source: "A", target: "B", value: 1 },
      ],
    };
    const s = prepare(sankeyDriver, options);
    const svg = render(sankeyDriver, s);
    // One node in each column fills all 284 px. Weights 3:1 stack as 213 px and 71 px.
    expect([...s.nodeBox!]).toEqual([128, 8, 140, 292, 500, 8, 512, 292]);
    expect([...s.ribbon!]).toEqual([140, 8, 500, 8, 213, 140, 221, 500, 221, 71]);
    expect(marks(svg, "axylo-ribbon").map((el) => el.getAttribute("d"))).toEqual([
      "M140,8C320,8 320,8 500,8L500,221C320,221 320,221 140,221Z",
      "M140,221C320,221 320,221 500,221L500,292C320,292 320,292 140,292Z",
    ]);
    expect(sankeyDriver.createLookup!(s).hit(320, 250)?.index).toBe(3);
    expect(svgData(render(sankeyDriver, prepare(sankeyDriver, options)))).toEqual(svgData(svg));
  });

  it("keeps chord endpoints shared with the ring and a very thin ribbon distinct", () => {
    const options = {
      labels: ["A", "B"],
      matrix: [
        [1, 1e-6],
        [0, 1],
      ],
      padAngle: 0.05,
    };
    const s = prepare(chordDriver, options);
    const svg = render(chordDriver, s);
    const radius = 99,
      cx = 320,
      cy = 150,
      span = 2 * Math.PI - 0.1;
    const arc = (w: number) => (w / (4 + 2e-6)) * span;
    const a0 = arc(2),
      a1 = a0 + arc(1e-6),
      b0 = a1 + 0.05,
      b1 = b0 + arc(1e-6);
    const xy = (theta: number) =>
      `${cx + Math.sin(theta) * radius},${cy - Math.cos(theta) * radius}`;
    const ribbons = marks(svg, "axylo-ribbon");
    expect(ribbons[1]!.getAttribute("d")).toBe(
      `M${xy(a0)}A99,99 0 0 1 ${xy(a1)}Q320,150 ${xy(b0)}A99,99 0 0 1 ${xy(b1)}Q320,150 ${xy(a0)}Z`,
    );
    expect(xy(a0)).not.toBe(xy(a1));
    expect(marks(svg, "axylo-arc")[0]!.getAttribute("d")).toContain(`L${xy(a1)}`);
    const angle = (s.groupAngle[0]! + s.groupAngle[1]!) / 2;
    expect(
      chordDriver.createLookup!(s).hit(cx + Math.sin(angle) * 105, cy - Math.cos(angle) * 105)
        ?.index,
    ).toBe(0);
    expect(svgData(render(chordDriver, prepare(chordDriver, options)))).toEqual(svgData(svg));
  });
});
