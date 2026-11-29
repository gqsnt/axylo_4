import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { bubbleDriver } from "../src/charts/bubble";
import { graphDriver, type GraphOptions } from "../src/charts/graph";
import { scatterDriver } from "../src/charts/scatter";
import type { ChartDriver, DiagnosticSink, RenderEnv } from "../src/shell/contracts";
import { rawNumber } from "../src/shell/runtime";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom";

const sink: DiagnosticSink = { report() {} };
const env: RenderEnv = {
  width: 640,
  height: 300,
  locale: "en-US",
  theme: { values: {}, forcedColors: false },
  dpr: 1,
};

const fixtures = (await import(pathToFileURL(resolve("bench/src/fixtures.js")).href)) as {
  graphFixture(): { nodes: number; source: Int32Array; target: Int32Array };
  scatterFixture(opts: { points: number; clustered?: boolean; seed?: number }): {
    x: Float64Array;
    ys: Float64Array[];
  };
};

class ChartElement extends FakeElement {
  override get id(): string {
    return super.id;
  }
  override set id(value: string) {
    this.setAttribute("id", value);
  }
  get lastElementChild(): FakeElement | null {
    return this.children.at(-1) ?? null;
  }
  get localName(): string {
    return this.tagName;
  }
}

class ChartDocument extends FakeDocument {
  override createElement(tag: string): ChartElement {
    return new ChartElement(this, tag);
  }
  override createElementNS(ns: string, tag: string): ChartElement {
    return new ChartElement(this, tag, ns);
  }
}

function prep<O, S, P>(driver: ChartDriver<O, S, P>, options: NoInfer<O>): S {
  const result = driver.prepare(options, sink);
  if (!result.ok) throw new Error(`${driver.kind} rejected fixture`);
  return result.state;
}

function makeSvg(doc = new ChartDocument()) {
  const node = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
  return { node, svg: node as unknown as SVGSVGElement };
}

describe("P1-B dense scatter performance & memory", () => {
  it("defers O(n log n) order sorting until readPoint/table/createLookup on unsorted input", () => {
    const sf = fixtures.scatterFixture({ points: 10_000 });
    const x = Float64Array.from(sf.x).reverse();
    const y = Float64Array.from(sf.ys[0]!).reverse();
    const state = prep(scatterDriver, { series: [{ x, y, color: "#357" }] });
    expect(state.order).toBeNull();
    expect(state.seriesAt).toBeNull();
    expect(state.rowAt).toBeNull();

    const { svg } = makeSvg();
    scatterDriver.measureAndRender(state, env, svg, 31);
    // Cold render must never materialize or sort state.order.
    expect(state.order).toBeNull();

    // First interactive read/table/lookup lazily materializes sorted order.
    const first = scatterDriver.readPoint(state, 0)!;
    const last = scatterDriver.readPoint(state, 9_999)!;
    expect(state.order).toBeInstanceOf(Uint32Array);
    expect(first.point.x).toBe(sf.x[0]);
    expect(first.point.pointIndex).toBe(9_999);
    expect(last.point.x).toBe(sf.x[9_999]);
    expect(last.point.pointIndex).toBe(0);
    expect(scatterDriver.table(state, 0, 1, rawNumber).rows[0]).toEqual([
      "Series 1",
      String(sf.x[0]),
      String(sf.ys[0]![0]),
    ]);
  });

  it("does not retain temporary cells scratch after dense non-opaque render", () => {
    const count = 4_000;
    const x = Float64Array.from({ length: count }, (_, i) => i % 200);
    const y = Float64Array.from({ length: count }, (_, i) => Math.floor(i / 200));
    const state = prep(scatterDriver, {
      series: [{ x, y, color: "#336699", opacity: 0.4 }],
    });
    const { svg } = makeSvg();
    scatterDriver.measureAndRender(state, env, svg, 31);
    expect((state as unknown as { cells?: unknown }).cells).toBeUndefined();
  });

  it("uses integer spatial grid lookup with exact hits, tie-breaks, boundary & NaN safety, and env.dpr", () => {
    const state = prep(scatterDriver, {
      xDomain: [0, 340],
      yDomain: [0, 260],
      series: [
        { name: "A", x: [340, 0, 100, 110], y: [260, 0, 100, 100], color: "#357" },
        { name: "B", x: [100], y: [100], color: "#852" },
      ],
    });
    const { svg } = makeSvg();
    const smallEnv: RenderEnv = { ...env, width: 400, height: 300, dpr: 2 };
    scatterDriver.measureAndRender(state, smallEnv, svg, 31);
    const lookup = scatterDriver.createLookup!(state);
    // Boundary points: plot is left=48, top=12, width=340, height=260.
    expect(lookup.hit(48, 272)?.index).toBe(0);
    expect(lookup.hit(388, 12)?.index).toBe(4);
    // Coincident (100, 100) picks later source series B (rank 2).
    expect(lookup.hit(148, 172)?.index).toBe(2);
    // Equidistant between (100, 100) [source 4] and (110, 100) [source 3] picks higher source index -> rank 2.
    expect(lookup.hit(153, 172)?.index).toBe(2);
    // Out-of-bounds & NaN queries safely return null.
    expect(lookup.hit(0, 0)).toBeNull();
    expect(lookup.hit(NaN, 172)).toBeNull();
    expect(lookup.hit(148, NaN)).toBeNull();
  });
});

describe("P1-B dense bubble performance & memory", () => {
  it.each([10_000, 100_000])(
    "elides seriesAt, rowAt, and order on clean sorted single-series %i-bubble data (saves 12 B/pt)",
    (count) => {
      const x = Float64Array.from({ length: count }, (_, i) => i);
      const y = new Float64Array(count).fill(130);
      const size = new Float64Array(count).fill(4);
      const state = prep(bubbleDriver, {
        xDomain: [0, count - 1],
        yDomain: [0, 260],
        series: [{ x, y, size, color: "#357" }],
      });
      const bytes = [state.seriesAt, state.rowAt, state.order].reduce(
        (sum, arr) => sum + (arr?.byteLength ?? 0),
        0,
      );
      expect(bytes).toBe(0);
      expect(3 * count * Uint32Array.BYTES_PER_ELEMENT - bytes).toBe(count * 12);
      expect(bubbleDriver.readPoint(state, count - 1)?.point).toMatchObject({
        pointIndex: count - 1,
        x: count - 1,
        y: 130,
        size: 4,
      });

      const { svg } = makeSvg();
      bubbleDriver.measureAndRender(state, { ...env, width: 400, height: 300, dpr: 1 }, svg, 31);
      expect(bubbleDriver.createLookup!(state).hit(388, 142)).toEqual({
        index: count - 1,
        distance: 0,
      });
      expect(bubbleDriver.createLookup!(state).hit(NaN, 142)).toBeNull();
    },
  );

  it("defers order sorting on dense unsorted bubble render and builds lazily on interaction", () => {
    const count = 2_500;
    const x = Float64Array.from({ length: count }, (_, i) => count - 1 - i);
    const y = Float64Array.from({ length: count }, (_, i) => i % 100);
    const size = Float64Array.from({ length: count }, (_, i) => (i % 10) + 1);
    const state = prep(bubbleDriver, {
      series: [{ x, y, size, color: "#357" }],
    });
    expect(state.seriesAt).toBeNull();
    expect(state.rowAt).toBeNull();
    expect(state.order).toBeNull();

    const { svg } = makeSvg();
    bubbleDriver.measureAndRender(state, env, svg, 31);
    // Dense render iterates series directly and never allocates or sorts order.
    expect(state.order).toBeNull();

    const first = bubbleDriver.readPoint(state, 0)!;
    expect(state.order).toBeInstanceOf(Uint32Array);
    expect(first.point.x).toBe(0);
    expect(first.point.pointIndex).toBe(count - 1);
  });
});

describe("P1-B dense graph-2k speedup & pre-DOM spatial-hash label culling", () => {
  it("culls dense graph labels pre-DOM so <text> creations and getBBox calls stay bounded with zero overlap", () => {
    const fixture = fixtures.graphFixture();
    const options: GraphOptions = {
      nodes: Array.from({ length: fixture.nodes }, (_, i) => ({ id: `n${i}` })),
      edges: Array.from(fixture.source, (source, i) => ({ source, target: fixture.target[i]! })),
    };
    const state = prep(graphDriver, options);

    let textCreated = 0;
    let bboxCalls = 0;
    const childCountsDuringBBox: number[] = [];

    class MeasuredElement extends ChartElement {
      getBBox() {
        bboxCalls++;
        childCountsDuringBBox.push(this.parentNode!.children.length);
        const x = Number(this.getAttribute("x"));
        const y = Number(this.getAttribute("y")) - 10;
        const w = (this.textContent ?? "").length * 7.2;
        return { x, y, width: w, height: 12 };
      }
    }
    class MeasuredDocument extends ChartDocument {
      override createElementNS(ns: string, tag: string): ChartElement {
        if (tag === "text") textCreated++;
        return new MeasuredElement(this, tag, ns);
      }
    }

    const { node, svg } = makeSvg(new MeasuredDocument());
    graphDriver.measureAndRender(state, env, svg, 31);

    // Pre-DOM spatial-hash culling rejects ~85-95% of 1,000 candidate labels before touching DOM!
    expect(textCreated).toBeGreaterThan(20);
    expect(textCreated).toBeLessThan(220);
    expect(bboxCalls).toBe(textCreated);
    // All getBBox reads happened in one batch before any post-measurement removal.
    expect(new Set(childCountsDuringBBox).size).toBe(1);

    // Verify every surviving label is in-bounds and mutually non-overlapping.
    const labels = node.all((e) => (e.getAttribute("class") ?? "").split(" ").includes("axylo-label"));
    expect(labels.length).toBeGreaterThan(20);
    const rects = labels.map((el) => {
      const bx = Number(el.getAttribute("x"));
      const by = Number(el.getAttribute("y")) - 10;
      const bw = (el.textContent ?? "").length * 7.2;
      const bh = 12;
      expect(bx).toBeGreaterThanOrEqual(0);
      expect(by).toBeGreaterThanOrEqual(0);
      expect(bx + bw).toBeLessThanOrEqual(env.width);
      expect(by + bh).toBeLessThanOrEqual(env.height);
      return [bx, by, bx + bw, by + bh] as const;
    });
    for (let i = 0; i < rects.length; i++) {
      const [ax0, ay0, ax1, ay1] = rects[i]!;
      for (let j = i + 1; j < rects.length; j++) {
        const [bx0, by0, bx1, by1] = rects[j]!;
        const overlap = ax0 < bx1 && ax1 > bx0 && ay0 < by1 && ay1 > by0;
        expect(overlap).toBe(false);
      }
    }
  });

  it("relaxes the 2,000-node holdout deterministically with dual-tree Barnes–Hut well under budget", () => {
    const fixture = fixtures.graphFixture();
    const options: GraphOptions = {
      nodes: Array.from({ length: fixture.nodes }, (_, i) => ({ id: `n${i}` })),
      edges: Array.from(fixture.source, (source, i) => ({ source, target: fixture.target[i]! })),
    };
    const warm = prep(graphDriver, options);
    const times: number[] = [];
    for (let r = 0; r < 5; r++) {
      const t0 = performance.now();
      const s = prep(graphDriver, options);
      const { svg } = makeSvg();
      graphDriver.measureAndRender(s, env, svg, 31);
      times.push(performance.now() - t0);
      expect(Buffer.from(s.px.buffer).equals(Buffer.from(warm.px.buffer))).toBe(true);
      expect(Buffer.from(s.py.buffer).equals(Buffer.from(warm.py.buffer))).toBe(true);
    }
    times.sort((a, b) => a - b);
    expect(times[2]).toBeLessThan(100);
  });

  it("separates coincident pairs inside small dual-tree leaves deterministically", () => {
    // 130 nodes triggers Barnes–Hut; nodes 0 and 1 coincide at (0, 0) while the rest sit on a ring.
    const nodes = Array.from({ length: 130 }, (_, i) =>
      i < 2
        ? { id: `c${i}`, x: 0, y: 0 }
        : { id: `r${i}`, x: 100 * Math.cos(i), y: 100 * Math.sin(i) },
    );
    const a = prep(graphDriver, { nodes, edges: [], iterations: 1 });
    const b = prep(graphDriver, { nodes, edges: [], iterations: 1 });
    expect(a.px[0]).not.toBe(a.px[1]);
    expect(a.py[0]).not.toBe(a.py[1]);
    expect(a.px.every(Number.isFinite) && a.py.every(Number.isFinite)).toBe(true);
    expect(Buffer.from(a.px.buffer).equals(Buffer.from(b.px.buffer))).toBe(true);
    expect(Buffer.from(a.py.buffer).equals(Buffer.from(b.py.buffer))).toBe(true);
  });
});
