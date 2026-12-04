import sizeCaps from "../../../scripts/size-caps.json" with { type: "json" };
import { resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { build } from "esbuild";
import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import type { ChartDriver, Diagnostic, RenderEnv } from "../src/shell/contracts";
import { rawNumber, type TableDriver } from "../src/shell/runtime";
import { TURN, polarPoint } from "../src/charts/polar-core";
import { ribbonTop, sankeyDriver, sankeyLayout, type SankeyOptions } from "../src/charts/sankey";
import { chordDriver, type ChordOptions } from "../src/charts/chord";
import { themeRiver } from "../src/charts/area";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom";

const { gzip9Bytes } = sizeCaps;

// themeRiver must hand area's own mount the preset options; capturing the shell mount shows exactly what it passed.
const mounted: unknown[] = [];
vi.mock("../src/shell/index.js", () => ({ mount: (_el: unknown, driver: unknown, extra: unknown) => (mounted.push({ driver, extra }), {}) }));

class Node extends FakeElement {
  get lastElementChild(): FakeElement | null {
    return this.children.at(-1) ?? null;
  }
}
class Document extends FakeDocument {
  override createElementNS(ns: string, tag: string): Node {
    return new Node(this, tag, ns);
  }
}
const env: RenderEnv = { width: 640, height: 300, locale: "en-US", theme: { values: {}, forcedColors: false } };
const sink = () => {
  const list: Diagnostic[] = [];
  return { list, report: (d: Diagnostic) => void list.push(d) };
};
function prepared<O, S, P>(driver: ChartDriver<O, S, P>, options: O, notes = sink()): S {
  const result = driver.prepare(options, notes);
  if (!result.ok) throw new Error(`Fixture rejected: ${JSON.stringify(notes.list)}`);
  return result.state;
}
function render<O, S, P>(driver: ChartDriver<O, S, P>, state: S, at: RenderEnv = env): FakeElement {
  const svg = new Document().createElementNS("http://www.w3.org/2000/svg", "svg");
  driver.measureAndRender(state, at, svg as unknown as SVGSVGElement, 31);
  return svg;
}
const byClass = (svg: FakeElement, name: string) => svg.all((e) => (e.getAttribute("class") ?? "").split(" ").includes(name));
const csv = <O, S, P>(driver: ChartDriver<O, S, P>, s: S) => (driver as unknown as TableDriver<O, S, P>).table(s, 0, 1000, rawNumber).rows;
const nums = (d: string | null) => (d ?? "").match(/-?\d+(\.\d+)?(e-?\d+)?/g)!.map(Number);
type SankeyS = ReturnType<typeof sankeyDriver.prepare> extends infer R ? (R extends { ok: true; state: infer S } ? S : never) : never;
type ChordS = ReturnType<typeof chordDriver.prepare> extends infer R ? (R extends { ok: true; state: infer S } ? S : never) : never;

// A → B 3, A → C 1, B → C 2: three columns of one node each; node values 4, 3, 3; total flow 6.
const flow: SankeyOptions = { links: [{ source: "A", target: "B", value: 3 }, { source: "A", target: "C", value: 1 }, { source: "B", target: "C", value: 2 }] };

describe("sankey", () => {
  it("derives node ids in link order, conserves flow and keeps ribbon thickness value·ky at both ends", () => {
    const s = prepared(sankeyDriver, flow) as SankeyS;
    expect(s.labels).toEqual(["A", "B", "C"]);
    expect([...s.column]).toEqual([0, 1, 2]);
    expect(s.total).toBe(6);
    const svg = render(sankeyDriver, s);
    expect(byClass(svg, "axylo-node")).toHaveLength(3);
    // Share % is the share fraction times 100, as in the funnel table. The plot is 300 − 16 high and the tallest column holds 4, so ky = 284 / 4 = 71.
    const heights = byClass(svg, "axylo-node").map((e) => Number(e.getAttribute("height")));
    [284, 213, 213].forEach((h, i) => expect(heights[i]).toBeCloseTo(h, 9));
    const ribbons = byClass(svg, "axylo-ribbon").map((e) => nums(e.getAttribute("d")));
    const expected = [213, 71, 142];
    ribbons.forEach((d, i) => {
      // M xs,ys C xm,ys xm,yt xt,yt L xt,yt+t C xm,yt+t xm,ys+t xs,ys+t
      expect(d[9]! - d[7]!).toBeCloseTo(expected[i]!, 9);
      expect(d[15]! - d[1]!).toBeCloseTo(expected[i]!, 9);
      expect(d[2]).toBe((d[0]! + d[6]!) / 2);
    });
    expect(sankeyDriver.summary(s)).toContain("total flow 6");
  });

  it("resolves numeric references as indexes when nodes are given, and as ids when they are omitted", () => {
    const given = prepared(sankeyDriver, { nodes: ["x", { id: "y", label: "Why" }], links: [{ source: 0, target: "y", value: 1 }] }) as SankeyS;
    expect(given.labels).toEqual(["x", "Why"]);
    expect([...given.source, ...given.target]).toEqual([0, 1]);
    const omitted = prepared(sankeyDriver, { links: [{ source: 5, target: "x", value: 1 }] }) as SankeyS;
    expect(omitted.labels).toEqual(["5", "x"]);
    const notes = sink();
    expect(sankeyDriver.prepare({ nodes: ["x"], links: [{ source: 0, target: 3, value: 1 }] }, notes).ok).toBe(false);
    expect(notes.list.map((d) => [d.code, d.severity])).toEqual([["AX199", "error"]]);
  });

  it("rejects non-finite (AX103), negative (AX120), self-loops and cycles (AX199, error when strict)", () => {
    const codes = (o: SankeyOptions) => {
      const n = sink();
      expect(sankeyDriver.prepare(o, n).ok).toBe(false);
      return n.list.map((d) => [d.code, d.severity]);
    };
    expect(codes({ links: [{ source: "a", target: "b", value: NaN }] })).toEqual([["AX103", "error"]]);
    expect(codes({ links: [{ source: "a", target: "b", value: -1 }] })).toEqual([["AX120", "error"]]);
    expect(codes({ links: [{ source: "a", target: "a", value: 1 }] })).toEqual([["AX199", "error"]]);
    const cycle = { links: [{ source: "a", target: "b", value: 1 }, { source: "b", target: "c", value: 1 }, { source: "c", target: "a", value: 1 }] };
    expect(codes(cycle)).toEqual([["AX199", "warning"]]);
    expect(codes({ ...cycle, strict: true })).toEqual([["AX199", "error"]]);
    expect(codes({ links: [{ source: "a", target: "b", value: Number.MAX_VALUE }, { source: "a", target: "c", value: Number.MAX_VALUE }] })).toEqual([["AX103", "error"]]);
  });

  it("for any DAG: columns strictly advance, node value is max(in, out), ribbons tile each node edge", () => {
    fc.assert(
      fc.property(
        fc.array(fc.tuple(fc.nat(7), fc.nat(7), fc.integer({ min: 1, max: 100 })), { minLength: 1, maxLength: 20 }),
        fc.constantFrom("left", "right", "justify") as fc.Arbitrary<"left" | "right" | "justify">,
        (raw, align) => {
          const links = raw.filter(([a, b]) => a !== b).map(([a, b, v]) => ({ source: `n${Math.min(a, b)}`, target: `n${Math.max(a, b)}`, value: v }));
          if (!links.length) return;
          const s = prepared(sankeyDriver, { links, align }) as SankeyS;
          let total = 0;
          for (const l of links) total += l.value;
          expect(s.total).toBe(total);
          for (let i = 0; i < links.length; i++) expect(s.column[s.source[i]!]!).toBeLessThan(s.column[s.target[i]!]!);
          render(sankeyDriver, s);
          const box = s.nodeBox!,
            rb = s.ribbon!,
            ky = rb[4]! / s.weight[0]!;
          for (let v = 0; v < s.labels.length; v++) {
            expect(box[v * 4 + 3]! - box[v * 4 + 1]!).toBeCloseTo(Math.max(s.inflow[v]!, s.outflow[v]!) * ky, 6);
            let out = 0,
              inn = 0;
            for (let i = 0; i < links.length; i++) {
              if (s.source[i] === v) out += rb[i * 5 + 4]!;
              if (s.target[i] === v) inn += rb[i * 5 + 4]!;
            }
            expect(out).toBeCloseTo(s.outflow[v]! * ky, 6);
            expect(inn).toBeCloseTo(s.inflow[v]! * ky, 6);
          }
          for (let i = 0; i < links.length; i++) expect(rb[i * 5 + 2]!).toBeGreaterThan(rb[i * 5]!);
        },
      ),
      { numRuns: 60 },
    );
  });

  it("hits node boxes exactly, then the cubic ribbon interval, also after a resize; nothing before render", () => {
    const s = prepared(sankeyDriver, { links: [{ source: "A", target: "B", value: 2 }, { source: "B", target: "C", value: 2 }] }) as SankeyS;
    expect(sankeyDriver.createLookup!(s).hit(10, 10)).toBeNull();
    for (const at of [env, { ...env, width: 900, height: 500 }]) {
      render(sankeyDriver, s, at);
      const box = s.nodeBox!,
        rb = s.ribbon!;
      const look = sankeyDriver.createLookup!(s);
      expect(look.hit((box[4]! + box[6]!) / 2, (box[5]! + box[7]!) / 2)).toEqual({ index: 1, distance: 0 });
      const xm = (rb[0]! + rb[2]!) / 2,
        top = (rb[1]! + rb[3]!) / 2;
      expect(ribbonTop(rb[0]!, rb[1]!, rb[2]!, rb[3]!, xm)).toBeCloseTo(top, 9);
      expect(look.hit(xm, top + rb[4]! / 2)).toEqual({ index: 3, distance: 0 });
      expect(look.hit(xm, top - 1)).toBeNull();
      expect(look.hit(xm, top + rb[4]! + 1)).toBeNull();
    }
  });

  it("raises AX142 on a plot too small to draw and leaves no hit geometry", () => {
    const notes = sink();
    const s = prepared(sankeyDriver, flow, notes) as SankeyS;
    const svg = render(sankeyDriver, s, { ...env, width: 10, height: 10 });
    expect(byClass(svg, "axylo-node")).toHaveLength(0);
    expect(notes.list.map((d) => d.code)).toEqual(["AX142"]);
    expect(sankeyDriver.createLookup!(s).hit(5, 5)).toBeNull();
  });

  it("reads nodes then links, navigates columns and siblings, and pages the table with raw CSV numbers", () => {
    const s = prepared(sankeyDriver, flow) as SankeyS;
    expect(sankeyDriver.readPoint(s, 0)!.text).toBe("A: 4 (in 0, out 4)");
    expect(sankeyDriver.readPoint(s, 3)!.text).toBe("A → B: 3 (50%)");
    expect(sankeyDriver.readPoint(s, 6)).toBeNull();
    expect(sankeyDriver.navigate(s, 0, "ArrowRight")).toBe(1);
    expect(sankeyDriver.navigate(s, 2, "ArrowLeft")).toBe(1);
    expect(sankeyDriver.navigate(s, 3, "ArrowDown")).toBe(4);
    expect(sankeyDriver.navigate(s, 4, "ArrowDown")).toBe(4);
    expect(sankeyDriver.navigate(s, 0, "End")).toBe(5);
    expect(csv(sankeyDriver, s)).toEqual([["A", "B", "3", "50"], ["A", "C", "1", String((1 / 6) * 100)], ["B", "C", "2", String((2 / 6) * 100)]]);
    expect(sankeyDriver.table(s, 0, 10).rows[0]).toEqual(["A", "B", "3", "50%"]);
  });
});

// A → A 1 (self), A → B 2, B → A 3; C has no flow. Directed total 6; arc sizes A 6, B 5, C 0.
const matrix: ChordOptions = { labels: ["A", "B", "C"], matrix: [[1, 2, 0], [3, 0, 0], [0, 0, 0]] };
const asLinks: ChordOptions = {
  nodes: ["A", "B", "C"],
  links: [{ source: "A", target: "B", value: 2 }, { source: 1, target: 0, value: 1 }, { source: "B", target: "A", value: 2 }, { source: "A", target: "A", value: 1 }],
};

describe("chord", () => {
  it("pairs opposite directions, counts self-flow once and matches the link list form exactly", () => {
    const m = prepared(chordDriver, matrix) as ChordS,
      l = prepared(chordDriver, asLinks) as ChordS;
    expect(m.total).toBe(6);
    expect([...m.outTotal]).toEqual([3, 3, 0]);
    expect([...m.inTotal]).toEqual([4, 2, 0]);
    expect([...m.pairs]).toEqual([0, 0, 0, 1]);
    expect([...l.chordAngle]).toEqual([...m.chordAngle]);
    expect(csv(chordDriver, l)).toEqual(csv(chordDriver, m));
    expect(csv(chordDriver, m)).toEqual([["A", "A", "1", "0"], ["A", "B", "2", "3"]]);
    expect(chordDriver.readPoint(m, 0)!.text).toBe("A: outgoing 3, incoming 4");
    expect(chordDriver.readPoint(m, 4)!.text).toBe("A → B: 2, B → A: 3");
    expect(chordDriver.readPoint(m, 5)).toBeNull();
    expect(chordDriver.summary(m)).toContain("total flow 6");
  });

  it("closes the turn exactly and keeps every group's sub-arcs contiguous, for any flows including zeros and extremes", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 6 }).chain((n) =>
          fc.array(fc.array(fc.oneof(fc.constant(0), fc.double({ min: 0, max: 1e300, noNaN: true })), { minLength: n, maxLength: n }), { minLength: n, maxLength: n }),
        ),
        (rows) => {
          const n = rows.length;
          const labels = Array.from({ length: n }, (_, i) => `G${i}`);
          const result = chordDriver.prepare({ labels, matrix: rows }, sink());
          if (!result.ok) return;
          const s = result.state as ChordS;
          const pad = Math.min(0.04, TURN / (2 * n));
          let sum = 0;
          for (let i = 0; i < n; i++) sum += s.groupAngle[i * 2 + 1]! - s.groupAngle[i * 2]! + pad;
          expect(Math.abs(sum - TURN)).toBeLessThan(1e-9);
          // The partition is closed explicitly: the last arc plus the final gap ends exactly at TURN.
          expect(s.groupAngle[n * 2 - 1]! + pad).toBe(TURN);
          for (let i = 0; i < n; i++) {
            const spans: [number, number][] = [];
            for (let k = 0; k < s.pairs.length / 2; k++) {
              if (s.pairs[k * 2] === i) spans.push([s.chordAngle[k * 4]!, s.chordAngle[k * 4 + 1]!]);
              // A self-flow owns two distinct contiguous spans of its group.
              if (s.pairs[k * 2 + 1] === i) spans.push([s.chordAngle[k * 4 + 2]!, s.chordAngle[k * 4 + 3]!]);
            }
            spans.sort((a, b) => a[0] - b[0]);
            let at = s.groupAngle[i * 2]!;
            for (const [a, b] of spans) (expect(a).toBe(at), (at = b));
            expect(at).toBe(s.groupAngle[i * 2 + 1]!);
          }
        },
      ),
      { numRuns: 80 },
    );
  });

  it("rejects ragged matrices (AX100), negative (AX120), non-finite and overflowing totals (AX103), and zero total", () => {
    const code = (o: ChordOptions) => {
      const n = sink();
      expect(chordDriver.prepare(o, n).ok).toBe(false);
      return n.list.map((d) => d.code);
    };
    const ab = ["A", "B"];
    expect(code({ labels: ab, matrix: [[1, 2], [3]] })).toEqual(["AX100"]);
    expect(code({ labels: ab, matrix: [[1, -2], [3, 0]] })).toEqual(["AX120"]);
    expect(code({ labels: ab, matrix: [[1, Infinity], [3, 0]] })).toEqual(["AX103"]);
    expect(code({ labels: ab, matrix: [[Number.MAX_VALUE, Number.MAX_VALUE], [0, 0]] })).toEqual(["AX103"]);
    expect(code({ labels: ab, matrix: [[0, 0], [0, 0]] })).toEqual(["AX120"]);
  });

  it("renders evenodd group arcs and quadratic ribbons through the centre, and hits ring then chord", () => {
    const s = prepared(chordDriver, matrix) as ChordS;
    expect(chordDriver.createLookup!(s).hit(320, 150)).toBeNull();
    const svg = render(chordDriver, s);
    const arcs = byClass(svg, "axylo-arc");
    expect(arcs).toHaveLength(2);
    expect(arcs.every((a) => a.getAttribute("fill-rule") === "evenodd")).toBe(true);
    const ribbons = byClass(svg, "axylo-ribbon");
    expect(ribbons).toHaveLength(2);
    expect(ribbons.every((r) => (r.getAttribute("d")!.match(/Q320,150 /g) ?? []).length === 2)).toBe(true);
    // 640 × 300: outer radius 150 − 40 = 110, inner 0.9 · 110 = 99.
    const c = { x: 320, y: 150 },
      look = chordDriver.createLookup!(s);
    const midA = (s.groupAngle[0]! + s.groupAngle[1]!) / 2;
    expect(look.hit(...polarPoint(c, 104.5, midA))).toEqual({ index: 0, distance: 0 });
    const midAB = (s.chordAngle[4]! + s.chordAngle[5]!) / 2;
    expect(look.hit(...polarPoint(c, 50, midAB))!.index).toBe(4);
    expect(look.hit(...polarPoint(c, 111, midA))).toBeNull();
  });
});

describe("themeRiver", () => {
  it("delegates to area with stacked: true and baseline: wiggle, keeping the caller's extras", () => {
    mounted.length = 0;
    const data = { x: [0, 1], series: [{ name: "s", values: [1, 2] }] };
    themeRiver({} as HTMLElement, { data, stacked: false, baseline: "zero" }, { features: [] });
    const call = mounted[0] as { driver: { kind: string }; extra: { options: Record<string, unknown>; features: unknown[] } };
    expect(call.driver.kind).toBe("area");
    expect(call.extra.options).toEqual({ data, stacked: true, baseline: "wiggle" });
    expect(call.extra.features).toEqual([]);
  });
});

describe("E2-A source bundles", () => {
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
  for (const name of ["charts/sankey", "charts/chord", "flow"] as const)
    it(`${name}: bare import 0 B in both flavours, within its gzip-9 cap, no diagnostic prose in production`, async () => {
      const entry = resolve(`packages/axylo/src/${name}.ts`);
      for (const prod of [true, false]) expect((await bundle(`import '${entry}';`, prod)).outputFiles[0]!.contents.byteLength).toBe(0);
      const used = await bundle(`export * from '${entry}';`, true);
      const bytes = gzipSync(used.outputFiles[0]!.contents, { level: 9 }).byteLength;
      console.log(`${name} source production ${bytes} B gz9`);
      expect(bytes).toBeLessThanOrEqual(gzip9Bytes[`axylo/${name}`]);
      expect(used.outputFiles[0]!.text).not.toMatch(/form a cycle|cannot be negative|must be finite|does not exist|must be square|positive total/);
    });
  it("charts/line reaches none of the E2-A modules and stays within the gzip-9 cap", async () => {
    const used = await bundle(`export * from '${resolve("packages/axylo/src/charts/line.ts")}';`, true);
    expect(Object.keys(used.metafile.inputs).filter((f) => /sankey|chord|flow\.ts/.test(f))).toEqual([]);
    expect(gzipSync(used.outputFiles[0]!.contents, { level: 9 }).byteLength).toBeLessThanOrEqual(gzip9Bytes["axylo/charts/line"]);
  });
});

describe("E2-A review regressions", () => {
  it("sankey rejects a zero-value link with AX120", () => {
    const notes = sink();
    expect(sankeyDriver.prepare({ links: [{ source: "a", target: "b", value: 0 }] }, notes).ok).toBe(false);
    expect(notes.list.map((d) => d.code)).toContain("AX120");
  });
  it("sankey keeps a 1e-308 link visible by normalizing before scaling", () => {
    const s = prepared(sankeyDriver, { links: [{ source: "a", target: "b", value: 1e-308 }] });
    expect(sankeyLayout(s, 0, 0, 400, 284)).toBe(true);
    expect(s.ribbon![4]).toBeCloseTo(284, 6);
  });
  it("sankey fits node width so every forward span runs left to right (40-node chain at 640 px)", () => {
    const links = Array.from({ length: 39 }, (_, i) => ({ source: `n${i}`, target: `n${i + 1}`, value: 1 }));
    const s = prepared(sankeyDriver, { links });
    expect(sankeyLayout(s, 0, 0, 640, 284)).toBe(true);
    for (let i = 0; i < 39; i++) expect(s.ribbon![i * 5 + 2]!).toBeGreaterThan(s.ribbon![i * 5]!);
  });
  it("sankey reports exhausted padding as too small (37 nodes in one column, 284 px)", () => {
    const links = Array.from({ length: 37 }, (_, i) => ({ source: `s${i}`, target: "t", value: 1 }));
    const s = prepared(sankeyDriver, { links });
    expect(sankeyLayout(s, 0, 0, 400, 284)).toBe(false);
  });
  it("chord keeps a lone 1e308 flow from collapsing its arcs", () => {
    const s = prepared(chordDriver, { labels: ["A", "B"], matrix: [[0, 1e308], [0, 0]] }) as ChordS;
    expect(s.groupAngle[1]! - s.groupAngle[0]!).toBeGreaterThan(1);
    expect(s.groupAngle[3]! - s.groupAngle[2]!).toBeGreaterThan(1);
  });
  it("chord closes [[1, 0], [0, 2]] exactly at TURN with the default pad", () => {
    const s = prepared(chordDriver, { labels: ["A", "B"], matrix: [[1, 0], [0, 2]] }) as ChordS;
    expect(s.groupAngle[3]! + 0.04).toBe(TURN);
  });
  it("chord gives a self-flow two distinct contiguous spans and counts it twice in perimeter weight", () => {
    const s = prepared(chordDriver, { labels: ["A", "B"], matrix: [[1, 2], [3, 0]] }) as ChordS;
    // A: out 3, in 4 -> perimeter weight 1+1+2+3 = 7; B: 2+3 = 5.
    const a = s.groupAngle[1]! - s.groupAngle[0]!,
      b = s.groupAngle[3]! - s.groupAngle[2]!;
    expect(a / b).toBeCloseTo(7 / 5, 12);
    expect(s.chordAngle[1]).toBe(s.chordAngle[2]);
    expect(s.chordAngle[1]!).toBeGreaterThan(s.chordAngle[0]!);
  });
});

describe("E2-A chord input shape", () => {
  it("rejects mixed matrix + links and missing input with AX100", () => {
    for (const o of [{ matrix: [[1]], labels: ["a"], links: [{ source: 0, target: 0, value: 1 }] }, {}] as unknown as ChordOptions[]) {
      const notes = sink();
      expect(chordDriver.prepare(o, notes).ok).toBe(false);
      expect(notes.list.map((d) => d.code)).toContain("AX100");
    }
  });
});

describe("flow hover outlines", () => {
  it("sankey outlines a hovered link with its drawn ribbon and leaves nodes to the box focus", () => {
    const s = prepared(sankeyDriver, flow) as SankeyS;
    const svg = render(sankeyDriver, s);
    const ribbons = byClass(svg, "axylo-ribbon");
    expect(ribbons).toHaveLength(3);
    for (const r of ribbons) expect(sankeyDriver.hoverPath!(s, Number(r.getAttribute("data-index")))).toBe(r.getAttribute("d"));
    for (let node = 0; node < 3; node++) expect(sankeyDriver.hoverPath!(s, node)).toBeNull();
    expect(sankeyDriver.hoverPath!(s, 6)).toBeNull();
  });
  it("chord outlines a hovered chord with its drawn ribbon and leaves groups to the arc focus", () => {
    const s = prepared(chordDriver, matrix) as ChordS;
    const svg = render(chordDriver, s);
    const ribbons = byClass(svg, "axylo-ribbon");
    expect(ribbons.length).toBeGreaterThan(0);
    for (const r of ribbons) expect(chordDriver.hoverPath!(s, Number(r.getAttribute("data-index")))).toBe(r.getAttribute("d"));
    expect(chordDriver.hoverPath!(s, 0)).toBeNull();
  });
});

describe("flow resize keeps its marks", () => {
  // A resize re-renders with the size bit set; the cursor must update the same nodes rather than rebuild them.
  it.each([
    ["sankey", () => render(sankeyDriver, prepared(sankeyDriver, flow)), sankeyDriver, () => prepared(sankeyDriver, flow)],
    ["chord", () => render(chordDriver, prepared(chordDriver, matrix)), chordDriver, () => prepared(chordDriver, matrix)],
  ] as const)("%s: every mark is the same element after a resize", (_name, _r, driver, make) => {
    const s = make() as never;
    const svg = new Document().createElementNS("http://www.w3.org/2000/svg", "svg");
    (driver as ChartDriver<unknown, unknown, unknown>).measureAndRender(s, env, svg as unknown as SVGSVGElement, 31);
    const before = [...svg.children];
    const firstD = before[0]!.getAttribute("d");
    expect(before.length).toBeGreaterThan(3);
    (driver as ChartDriver<unknown, unknown, unknown>).measureAndRender(s, { ...env, width: 520, height: 260 }, svg as unknown as SVGSVGElement, 2);
    expect(svg.children.length).toBe(before.length);
    svg.children.forEach((c, i) => expect(c).toBe(before[i]));
    expect(before[0]!.getAttribute("d")).not.toBe(firstD);
  });
});
