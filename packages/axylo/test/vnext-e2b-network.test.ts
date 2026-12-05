import sizeCaps from "../../../scripts/size-caps.json" with { type: "json" };
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";
import { build, type Plugin } from "esbuild";
import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import type { ChartDriver, Diagnostic, RenderEnv } from "../src/shell/contracts";
import { rawNumber, type TableDriver } from "../src/shell/runtime";
import { treeDriver, type TreeOptions } from "../src/charts/tree";
import { graphDriver, type GraphOptions } from "../src/charts/graph";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom";

const { gzip9Bytes, sourceGzip9Bytes } = sizeCaps;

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
const PAD = 24;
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
const num = (e: FakeElement, k: string) => Number(e.getAttribute(k));
const table = <O, S, P>(driver: ChartDriver<O, S, P>, s: S, format?: (v: number) => string) =>
  (driver as unknown as TableDriver<O, S, P>).table(s, 0, 1000, format);

// R → A (a1 = 2, a2 = 3), B = 5. Preorder: R 0, A 1, a1 2, a2 3, B 4; max depth 2; leaves a1, a2, B.
const data = { label: "R", children: [{ label: "A", children: [{ label: "a1", value: 2 }, { label: "a2", value: 3 }] }, { label: "B", value: 5 }] };
const W = env.width - 2 * PAD, H = env.height - 2 * PAD;

describe("tree / dendrogram / icicle", () => {
  it("tree: tidy leaf spacing, parents centred over first and last child, depth along x with label margin", () => {
    const s = prepared(treeDriver, { data } as TreeOptions);
    const svg = render(treeDriver, s);
    const circles = byClass(svg, "axylo-node");
    expect(circles).toHaveLength(5);
    const at = (i: number) => [num(circles[i]!, "cx"), num(circles[i]!, "cy")] as const;
    // Right pad reserves room for terminal leaf labels ("a1" -> ceil(2*6.5+14)=27); left pad = PAD (24).
    const rightPad = Math.max(PAD, Math.ceil(2 * 6.5 + 14));
    const hw = env.width - PAD - rightPad;
    // Leaves take breadth slots 0, 1, 2 of 2; A sits at 0.5, R at the midpoint of A (0.5) and B (2) = 1.25.
    expect(at(2)).toEqual([PAD + hw, PAD]);
    expect(at(3)).toEqual([PAD + hw, PAD + H / 2]);
    expect(at(4)).toEqual([PAD + hw / 2, PAD + H]);
    expect(at(1)).toEqual([PAD + hw / 2, PAD + H / 4]);
    expect(at(0)).toEqual([PAD, PAD + (1.25 / 2) * H]);
    expect(byClass(svg, "axylo-edge")).toHaveLength(1);
    // Long terminal leaf labels get ample horizontal room so they stay inside the SVG viewport.
    const wide = prepared(treeDriver, { data: { label: "Root", children: [{ label: "LongTerminalLeafLabel", value: 1 }] } } as TreeOptions);
    const wideCircles = byClass(render(treeDriver, wide), "axylo-node");
    expect(env.width - num(wideCircles[1]!, "cx")).toBeGreaterThanOrEqual(140);
  });
  it("dendrogram: every leaf sits exactly on the terminal depth axis, with radial curves/arcs", () => {
    for (const orientation of ["horizontal", "vertical"] as const) {
      const s = prepared(treeDriver, { data, layout: "dendrogram", orientation } as TreeOptions);
      const c = byClass(render(treeDriver, s), "axylo-node");
      const k = orientation === "horizontal" ? "cx" : "cy";
      const rightPad = Math.max(PAD, Math.ceil(2 * 6.5 + 14));
      const end = orientation === "horizontal" ? env.width - rightPad : PAD + H;
      for (const leaf of [2, 3, 4]) expect(num(c[leaf]!, k)).toBe(end);
    }
    const radialDend = prepared(treeDriver, { data, layout: "dendrogram", orientation: "radial" } as TreeOptions);
    const dendSvg = render(treeDriver, radialDend);
    const c = byClass(dendSvg, "axylo-node"), r = Math.min(W, H) / 2;
    for (const leaf of [2, 3, 4]) expect(Math.hypot(num(c[leaf]!, "cx") - (PAD + W / 2), num(c[leaf]!, "cy") - (PAD + H / 2))).toBeCloseTo(r, 9);
    expect(byClass(dendSvg, "axylo-edge")[0]!.getAttribute("d")).toMatch(/A/);
    const radialTree = prepared(treeDriver, { data, layout: "tree", orientation: "radial" } as TreeOptions);
    expect(byClass(render(treeDriver, radialTree), "axylo-edge")[0]!.getAttribute("d")).toMatch(/C/);
  });
  it("icicle: tile labels take contour-free contrast-color() ink where CSS resolves it, the halo only where it cannot", () => {
    const s = prepared(treeDriver, { data, layout: "icicle" } as TreeOptions);
    const tile = (svg: FakeElement) => byClass(svg, "axylo-tile-label");
    const saved = Object.getOwnPropertyDescriptor(globalThis, "CSS");
    try {
      Object.defineProperty(globalThis, "CSS", { configurable: true, value: { supports: () => true } });
      const live = tile(render(treeDriver, s));
      expect(live.length).toBeGreaterThan(0);
      for (const t of live) {
        expect(t.getAttribute("class")).not.toMatch(/axylo-text-halo/);
        expect(t.getAttribute("fill")).toMatch(/^contrast-color\(var\(--axylo-/);
        expect(t.getAttribute("stroke")).toBeNull();
      }
      Object.defineProperty(globalThis, "CSS", { configurable: true, value: { supports: () => false } });
      for (const t of tile(render(treeDriver, s))) expect(t.getAttribute("class")).toMatch(/axylo-text-halo/);
    } finally {
      if (saved) Object.defineProperty(globalThis, "CSS", saved);
      else delete (globalThis as { CSS?: unknown }).CSS;
    }
  });
  it("icicle: uniform depth bands, breadth proportional to value, and tile-clipped labels", () => {
    const s = prepared(treeDriver, { data, layout: "icicle" } as TreeOptions);
    const svg = render(treeDriver, s);
    const tiles = byClass(svg, "axylo-tile");
    expect(tiles).toHaveLength(5);
    const box = (i: number) => ["x", "y", "width", "height"].map((k) => num(tiles[i]!, k));
    expect(box(0)).toEqual([PAD, PAD, W, H / 3]);
    expect(box(1)).toEqual([PAD, PAD + H / 3, W / 2, H / 3]);
    expect(box(2)[2]).toBeCloseTo(W * 0.2, 9);
    expect(box(3)[0]).toBeCloseTo(PAD + W * 0.2, 9);
    expect(box(4)).toEqual([PAD + W / 2, PAD + H / 3, W / 2, H / 3]);
    expect(tiles[1]!.getAttribute("fill")).toMatch(/^var\(--axylo-series-/);
    const labels = byClass(svg, "axylo-label");
    expect(labels.length).toBeGreaterThan(0);
    for (const lbl of labels) expect(lbl.getAttribute("clip-path")).toMatch(/^url\(#axylo-ic-/);
  });
  it("icicle: zero-valued nodes get no tile; an all-zero tree renders the empty state with no marks", () => {
    const zero = { label: "R", children: [{ label: "A", value: 4 }, { label: "B", value: 0 }] };
    expect(byClass(render(treeDriver, prepared(treeDriver, { data: zero, layout: "icicle" } as TreeOptions)), "axylo-tile")).toHaveLength(2);
    const none = { label: "R", children: [{ label: "A", value: 0 }] };
    const svg = render(treeDriver, prepared(treeDriver, { data: none, layout: "icicle" } as TreeOptions));
    expect(byClass(svg, "axylo-tile")).toHaveLength(0);
    expect(byClass(svg, "axylo-empty")).toHaveLength(1);
    // Topology without values still draws as a tree.
    const bare = { label: "R", children: [{ label: "A" }, { label: "B" }] };
    expect(byClass(render(treeDriver, prepared(treeDriver, { data: bare } as TreeOptions)), "axylo-node")).toHaveLength(3);
  });
  it("property: icicle child breadths sum to the parent breadth for any positive tree", () => {
    fc.assert(
      fc.property(fc.array(fc.array(fc.integer({ min: 1, max: 1e6 }), { minLength: 1, maxLength: 5 }), { minLength: 1, maxLength: 6 }), (groups) => {
        const d = { label: "R", children: groups.map((g, i) => ({ label: `g${i}`, children: g.map((v, j) => ({ label: `g${i}l${j}`, value: v })) })) };
        const s = prepared(treeDriver, { data: d, layout: "icicle", orientation: "horizontal" } as TreeOptions);
        const tiles = byClass(render(treeDriver, s), "axylo-tile");
        const h = new Map(tiles.map((t) => [Number(t.getAttribute("data-index")), num(t, "height")]));
        const m = s.model;
        for (let i = 0; i < m.count; i++) {
          let sum = 0, kids = 0;
          for (let k = m.childStart[i]!; k < m.childStart[i + 1]!; k++) ((sum += h.get(m.childList[k]!)!), kids++);
          if (kids) expect(sum).toBeCloseTo(h.get(i)!, 6);
        }
      }),
    );
  });
  it("keyboard: Right/Down into first child or next sibling, Left/Up to parent or previous sibling, Home/End", () => {
    const s = prepared(treeDriver, { data } as TreeOptions);
    const nav = (i: number, k: Parameters<typeof treeDriver.navigate>[2]) => treeDriver.navigate(s, i, k);
    expect(nav(0, "ArrowRight")).toBe(1);
    expect(nav(1, "ArrowRight")).toBe(2);
    expect(nav(2, "ArrowDown")).toBe(3);
    expect(nav(3, "ArrowRight")).toBe(3);
    expect(nav(3, "ArrowUp")).toBe(2);
    expect(nav(2, "ArrowUp")).toBe(1);
    expect(nav(3, "ArrowLeft")).toBe(1);
    expect(nav(1, "ArrowDown")).toBe(4);
    expect(nav(4, "ArrowUp")).toBe(1);
    expect(nav(4, "Home")).toBe(0);
    expect(nav(0, "End")).toBe(4);
    const r = treeDriver.readPoint(s, 2)!;
    expect(r.point.label).toBe("a1");
    expect(r.text).toMatch(/a1: .*, depth 2, 0 children\.$/);
    expect(treeDriver.summary(s)).toMatch(/^Tree: 5 nodes, 3 leaves/);
  });
  it("hit-testing uses rendered geometry: circle radius for nodes, boxes for tiles, nothing outside marks", () => {
    const s = prepared(treeDriver, { data } as TreeOptions);
    render(treeDriver, s);
    const look = treeDriver.createLookup!(s);
    const leafX = s.geometry!.a[2]!;
    expect(look.hit(leafX, PAD)?.index).toBe(2);
    expect(look.hit(leafX - 3.9, PAD)?.index).toBe(2);
    expect(look.hit(leafX - 4.1, PAD)).toBeNull();
    const ice = prepared(treeDriver, { data, layout: "icicle" } as TreeOptions);
    render(treeDriver, ice);
    const li = treeDriver.createLookup!(ice);
    expect(li.hit(PAD + 10, PAD + 10)?.index).toBe(0);
    expect(li.hit(PAD + 10, PAD + H / 3 + 10)?.index).toBe(1);
    expect(li.hit(PAD + 10, PAD + (2 * H) / 3 + 10)?.index).toBe(2);
    expect(li.hit(5, 5)).toBeNull();
  });
  it("table and CSV list every node with the same rows (Node, Parent, Depth, Value)", () => {
    const s = prepared(treeDriver, { data } as TreeOptions);
    const shown = table(treeDriver, s), raw = table(treeDriver, s, rawNumber);
    expect(shown.columns).toEqual(["Node", "Parent", "Depth", "Value"]);
    expect(raw.rows).toEqual([["R", "", "0", "10"], ["A", "R", "1", "5"], ["a1", "A", "2", "2"], ["a2", "A", "2", "3"], ["B", "R", "1", "5"]]);
    expect(shown.rows.map((r) => r[0])).toEqual(raw.rows.map((r) => r[0]));
  });
  it("AX142 on a plot with no usable area, flat parent tables accepted, AX191-style parser errors preserved", () => {
    const notes = sink();
    const s = prepared(treeDriver, { data } as TreeOptions, notes);
    const svg = render(treeDriver, s, { ...env, width: 40 });
    expect(byClass(svg, "axylo-node")).toHaveLength(0);
    expect(notes.list.map((d) => d.code)).toEqual(["AX142"]);
    const flat = [{ id: "r", label: "Root" }, { id: "x", parent: "r", value: 1 }, { id: "y", parent: "r", value: 2 }];
    expect(prepared(treeDriver, { data: flat } as TreeOptions).model.count).toBe(3);
    const bad = sink();
    treeDriver.prepare({ data: [{ id: "a", parent: "b" }, { id: "b", parent: "a" }] }, bad);
    expect(bad.list.some((d) => /AX19[0-2]/.test(d.code))).toBe(true);
  });
});

// a–b–c–a cycle (undirected), a → d directed, d self-loop, e isolated.
const g: GraphOptions = {
  nodes: [{ id: "a", group: "g1", value: 1 }, { id: "b", group: "g1" }, { id: "c", group: "g2" }, { id: "d" }, { id: "e", label: "E" }],
  edges: [{ source: "a", target: "b" }, { source: "b", target: "c" }, { source: "c", target: "a" }, { source: "a", target: "d", directed: true }, { source: 3, target: 3 }],
};
const coords = (svg: FakeElement) => byClass(svg, "axylo-node").map((c) => [num(c, "cx"), num(c, "cy")] as const);
const serial = (svg: FakeElement): string => svg.all(() => true).map((e) => `${e.tagName}${[...e.attributes].join(";")}`).join("\n");

describe("graph", () => {
  it("determinism: two independent runs produce byte-identical SVG, for every layout", () => {
    for (const layout of ["force", "circular", "grid", "fixed"] as const) {
      const a = serial(render(graphDriver, prepared(graphDriver, { ...g, layout })));
      const b = serial(render(graphDriver, prepared(graphDriver, { ...g, layout })));
      expect(a).toBe(b);
      expect(a.length).toBeGreaterThan(0);
    }
  });
  it("cycles, a self-loop, a directed edge and an isolated node give finite in-bounds coordinates", () => {
    const svg = render(graphDriver, prepared(graphDriver, g));
    const c = coords(svg);
    expect(c).toHaveLength(5);
    for (const [x, y] of c) {
      expect(x).toBeGreaterThanOrEqual(PAD); expect(x).toBeLessThanOrEqual(env.width - PAD);
      expect(y).toBeGreaterThanOrEqual(PAD); expect(y).toBeLessThanOrEqual(env.height - PAD);
    }
    expect(byClass(svg, "axylo-arrow")).toHaveLength(1);
    for (const p of byClass(svg, "axylo-edge")) expect(p.getAttribute("d")).not.toMatch(/NaN|Infinity/);
  });
  it("property: any graph (components, loops, duplicates edges) lays out finite and inside the plot", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 40 }), fc.array(fc.tuple(fc.nat(), fc.nat()), { maxLength: 80 }), fc.integer({ min: 0, max: 200 }), (n, pairs, iterations) => {
        const nodes = Array.from({ length: n }, (_, i) => ({ id: `n${i}` }));
        const edges = pairs.map(([s, t]) => ({ source: s % n, target: t % n }));
        for (const [x, y] of coords(render(graphDriver, prepared(graphDriver, { nodes, edges, iterations })))) {
          expect(Number.isFinite(x) && Number.isFinite(y)).toBe(true);
          expect(x).toBeGreaterThanOrEqual(PAD); expect(x).toBeLessThanOrEqual(env.width - PAD);
          expect(y).toBeGreaterThanOrEqual(PAD); expect(y).toBeLessThanOrEqual(env.height - PAD);
        }
      }),
      { numRuns: 40 },
    );
  });
  it("exact repulsion at 128 nodes and Barnes–Hut at 129+ (including coincident seeds and bucket self-exclusion)", () => {
    for (const n of [128, 129, 400]) {
      const nodes = Array.from({ length: n }, (_, i) => ({ id: `n${i}` }));
      const edges = Array.from({ length: n - 1 }, (_, i) => ({ source: i, target: i + 1 }));
      const one = coords(render(graphDriver, prepared(graphDriver, { nodes, edges })));
      expect(one.flat().every(Number.isFinite)).toBe(true);
      expect(coords(render(graphDriver, prepared(graphDriver, { nodes, edges })))).toEqual(one);
    }
    // Bucket-aggregation self-exclusion regression: 129 nodes at (0,0) share a terminal leaf at depth 40,
    // plus 1 outlier at (1000, 0). Every member of the coincident bucket must exclude itself from both mass
    // and centroid, while the outlier repels them in -x and is repelled in +x with exact mass 129.
    const bucketNodes = Array.from({ length: 130 }, (_, i) => (i === 129 ? { id: "far", x: 1000, y: 0 } : { id: `c${i}`, x: 0, y: 0 }));
    const s = prepared(graphDriver, { nodes: bucketNodes, edges: [], layout: "force", iterations: 1 });
    expect(s.px[129]!).toBeGreaterThan(1000);
    expect(s.py[129]!).toBeCloseTo(0, 9);
    // All 129 bucket members separate deterministically (nonzero finite displacements) rather than freezing at (0,0).
    for (let i = 0; i < 129; i++) {
      expect(Number.isFinite(s.px[i]!) && Number.isFinite(s.py[i]!)).toBe(true);
      expect(Math.hypot(s.px[i]!, s.py[i]!)).toBeGreaterThan(0);
    }
    // Reference force check on the outlier: exact repulsion from 129 unit masses at (0,0) is fx = 129 / 1000 = 0.129 < limit.
    expect(s.px[129]! - 1000).toBeCloseTo(129 / 1000, 6);
  });
  it("edge weight affects force spring tension and edge labels render without violating maxElements", () => {
    const base = {
      nodes: [{ id: "a", x: 0, y: 0 }, { id: "b", x: 10, y: 0 }],
      layout: "force" as const,
      iterations: 20,
    };
    const weak = prepared(graphDriver, { ...base, edges: [{ source: "a", target: "b", weight: 0.1 }] });
    const strong = prepared(graphDriver, { ...base, edges: [{ source: "a", target: "b", weight: 5, label: "link" }] });
    const distWeak = Math.hypot(weak.px[1]! - weak.px[0]!, weak.py[1]! - weak.py[0]!);
    const distStrong = Math.hypot(strong.px[1]! - strong.px[0]!, strong.py[1]! - strong.py[0]!);
    expect(distStrong).toBeLessThan(distWeak);
    const svg = render(graphDriver, strong);
    expect(byClass(svg, "axylo-edge-label").map((el) => el.textContent)).toContain("link");
    // Strict SVG element cap: maxElements: 1 emits at most 1 SVG child (no extra label or arrowhead).
    const capped = render(graphDriver, prepared(graphDriver, {
      nodes: [{ id: "a" }, { id: "b" }],
      edges: [{ source: "a", target: "b", directed: true, label: "e1" }],
      maxElements: 1,
    }));
    expect(capped.children.length).toBeLessThanOrEqual(1);
    expect(byClass(capped, "axylo-node")).toHaveLength(1);
    expect(byClass(capped, "axylo-label")).toHaveLength(0);
  });
  it("extreme fixed coordinates stay finite; non-finite coordinates fall back with AX103", () => {
    const notes = sink();
    const s = prepared(graphDriver, { layout: "fixed", nodes: [{ id: "a", x: -1.7e308, y: 0 }, { id: "b", x: 1.7e308, y: 1e308 }, { id: "c", x: NaN, y: 1 }], edges: [] }, notes);
    const c = coords(render(graphDriver, s));
    expect(c[0]![0]).toBe(PAD);
    expect(c[1]![0]).toBe(env.width - PAD);
    expect(c.flat().every(Number.isFinite)).toBe(true);
    expect(notes.list.map((d) => d.code)).toEqual(["AX103"]);
  });
  it("validation: AX108 duplicate ids, AX199 unknown endpoints, AX103 non-finite weights; strict rejects", () => {
    const opts: GraphOptions = {
      nodes: [{ id: "a" }, { id: "a" }, { id: "b" }],
      edges: [{ source: "a", target: "b" }, { source: 1, target: 2 }, { source: 0, target: 2 }, { source: "a", target: "zz" }, { source: "a", target: "b", weight: Infinity }],
    };
    const notes = sink();
    const s = prepared(graphDriver, opts, notes);
    expect(notes.list.map((d) => [d.code, d.index])).toEqual([["AX108", 1], ["AX199", 1], ["AX199", 3], ["AX103", 4]]);
    // Numeric endpoints are positions in the input nodes array: 0 → "a", 2 → "b"; 1 is the dropped duplicate.
    expect([...s.source]).toEqual([0, 0]);
    expect([...s.target]).toEqual([1, 1]);
    expect(graphDriver.prepare({ ...opts, strict: true }, sink()).ok).toBe(false);
  });
  it("element cap: top-degree nodes and edges between them are drawn, AX132 counts the rest, table keeps all", () => {
    const nodes = Array.from({ length: 30 }, (_, i) => ({ id: `n${i}` }));
    const edges = Array.from({ length: 100 }, (_, i) => ({ source: i % 30, target: (i * 7 + 1) % 30 }));
    const notes = sink();
    const s = prepared(graphDriver, { nodes, edges, maxElements: 50 }, notes);
    // 130 elements > 50: nodes get max(50 − 100, ⌈50 / 2⌉) = 25, edges the remaining 25.
    expect(s.shownNodes).toBe(25);
    expect(s.shownEdges).toBe(25);
    const ax = notes.list.filter((d) => d.code === "AX132");
    expect(ax).toHaveLength(1);
    expect(ax[0]!.count).toBe(130 - 50);
    const svg = render(graphDriver, s);
    expect(byClass(svg, "axylo-node")).toHaveLength(25);
    expect((byClass(svg, "axylo-edge")[0]!.getAttribute("d") ?? "").match(/M/g)).toHaveLength(25);
    const order = Array.from({ length: 30 }, (_, i) => i).sort((a, b) => s.degree[b]! - s.degree[a]! || a - b);
    for (let k = 0; k < 30; k++) expect(s.shownNode[order[k]!]).toBe(k < 25 ? 1 : 0);
    expect(table(graphDriver, s).total).toBe(30);
    expect(graphDriver.readPoint(s, order[29]!)).not.toBeNull();
    // Edges i and i + 30 coincide (7 · 30 ≡ 0), so the edges are s → 7s + 1 mod 30, a permutation with cycles of 12, 12 and 6 nodes.
    expect(graphDriver.summary(s)).toBe("Graph: 30 nodes, 100 edges, 3 components. Showing 25 nodes and 25 edges; the table lists every node.");
  });
  it("undirected edges batch into a single path", () => {
    const svg = render(graphDriver, prepared(graphDriver, { nodes: g.nodes, edges: g.edges.slice(0, 3) }));
    expect(byClass(svg, "axylo-edge")).toHaveLength(1);
  });
  it("keyboard: Left/Right walk nodes, Down/Up cycle the anchor's sorted neighbours, Escape returns to the anchor", () => {
    const s = prepared(graphDriver, g);
    const nav = (i: number, k: Parameters<typeof graphDriver.navigate>[2]) => graphDriver.navigate(s, i, k);
    expect(nav(0, "ArrowRight")).toBe(1);
    expect(nav(1, "ArrowLeft")).toBe(0);
    // a's neighbours sorted by index: b 1, c 2, d 3.
    expect(nav(0, "ArrowDown")).toBe(1);
    expect(nav(1, "ArrowDown")).toBe(2);
    expect(nav(2, "ArrowDown")).toBe(3);
    expect(nav(3, "ArrowDown")).toBe(1);
    expect(nav(1, "ArrowUp")).toBe(3);
    expect(nav(3, "Escape")).toBe(0);
    expect(nav(4, "ArrowRight")).toBe(4);
    expect(nav(4, "ArrowDown")).toBe(4);
    expect(nav(2, "End")).toBe(4);
    expect(graphDriver.readPoint(s, 0)!.text).toBe("a: degree 3 (0 in, 1 out), group g1, value 1.");
    expect(graphDriver.readPoint(s, 3)!.text).toBe("d: degree 3 (1 in, 0 out).");
    expect(graphDriver.readPoint(s, 4)!.text).toBe("E: degree 0 (0 in, 0 out).");
    expect(graphDriver.summary(s)).toBe("Graph: 5 nodes, 5 edges, 2 components.");
  });
  it("draws the first eligible edges in input order without building the keyboard index", () => {
    const nodes = [
      { id: "a", x: 0, y: 0 },
      { id: "b", x: 10, y: 0 },
      { id: "c", x: 0, y: 10 },
      { id: "d", x: 10, y: 10 },
    ];
    const edges = [
      { source: "d", target: "c" },
      { source: "a", target: "c" },
      { source: "b", target: "a" },
      { source: "c", target: "b" },
      { source: "a", target: "b" },
      { source: "c", target: "a" },
    ];
    const s = prepared(graphDriver, { nodes, edges, layout: "fixed", maxElements: 5 });
    const adjacency = vi.spyOn(s, "adj", "get");
    const svg = render(graphDriver, s);
    expect(byClass(svg, "axylo-edge")[0]?.getAttribute("d")).toBe("M24,24L24,276M616,24L24,24");
    graphDriver.measureAndRender(
      s,
      { ...env, width: 768, height: 420 },
      svg as unknown as SVGSVGElement,
      2,
    );
    expect(byClass(svg, "axylo-edge")[0]?.getAttribute("d")).toBe("M24,24L24,396M744,24L24,24");
    expect(adjacency).not.toHaveBeenCalled();
    // The undrawn edge to d remains in c's keyboard cycle.
    expect(graphDriver.navigate(s, 2, "ArrowUp")).toBe(3);
    expect(adjacency).toHaveBeenCalled();
  });
  it("cycles sorted, distinct neighbours regardless of edge direction, duplicates or the draw cap", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 16 }),
        fc.array(fc.tuple(fc.nat(), fc.nat(), fc.boolean()), { maxLength: 40 }),
        (count, pairs) => {
          const nodes = Array.from({ length: count }, (_, i) => ({ id: String(i) }));
          const edges = pairs.map(([a, b, directed]) => ({
            source: a % count,
            target: b % count,
            directed,
          }));
          const s = prepared(graphDriver, { nodes, edges, layout: "grid", maxElements: 1 });
          for (let anchor = 0; anchor < count; anchor++) {
            const expected = new Set<number>();
            for (const { source, target } of edges) {
              if (source === target) continue;
              if (source === anchor) expected.add(target);
              if (target === anchor) expected.add(source);
            }
            const sorted = [...expected].sort((a, b) => a - b);
            graphDriver.navigate(s, anchor, "Home");
            let current = anchor;
            for (const next of sorted) {
              const moved = graphDriver.navigate(s, current, "ArrowDown");
              expect(moved).toBe(next);
              current = next;
            }
            expect(graphDriver.navigate(s, current, "ArrowDown")).toBe(sorted[0] ?? anchor);
            expect(graphDriver.navigate(s, current, "Escape")).toBe(anchor);
          }
        },
      ),
      { numRuns: 1000 },
    );
  });
  it("hit-testing: radius plus 3 px tolerance on rendered centres; undrawn nodes and empty space miss", () => {
    const s = prepared(graphDriver, { layout: "fixed", nodes: [{ id: "a", x: 0, y: 0 }, { id: "b", x: 10, y: 10 }], edges: [] });
    render(graphDriver, s);
    const look = graphDriver.createLookup!(s);
    expect(look.hit(PAD - 8, PAD)?.index).toBe(0);
    expect(look.hit(PAD - 8.1, PAD)).toBeNull();
    expect(look.hit(env.width - PAD, env.height - PAD)?.index).toBe(1);
    expect(look.hit(env.width / 2, env.height / 2)).toBeNull();
  });
  it("table and CSV parity (Node, Group, Degree, Value)", () => {
    const s = prepared(graphDriver, g);
    const raw = table(graphDriver, s, rawNumber), shown = table(graphDriver, s);
    expect(raw.columns).toEqual(["Node", "Group", "Degree", "Value"]);
    expect(raw.rows).toEqual([["a", "g1", "3", "1"], ["b", "g1", "2", ""], ["c", "g2", "2", ""], ["d", "", "3", ""], ["E", "", "0", ""]]);
    expect(shown.rows.map((r) => r.slice(0, 3))).toEqual(raw.rows.map((r) => r.slice(0, 3)));
    expect(shown.rows[1]![3]).toBe("—");
  });
  it("a directed self-loop gets an arrowhead; an undirected one does not", () => {
    const heads = (directed: boolean) =>
      byClass(render(graphDriver, prepared(graphDriver, { nodes: [{ id: "a" }], edges: [{ source: "a", target: "a", directed }] } as GraphOptions), env), "axylo-arrow").length;
    expect(heads(true)).toBe(1);
    expect(heads(false)).toBe(0);
  });
  it("AX103 names the offending supplied coordinate and strict mode rejects it", () => {
    const loose = sink(), strict = sink();
    const input = { nodes: [{ id: "p", x: 1, y: Number.NaN }, { id: "q", x: Infinity, y: 2 }], edges: [] } as GraphOptions;
    prepared(graphDriver, input, loose);
    expect(loose.list.map((d) => [d.code, d.field, d.index, d.severity])).toEqual([["AX103", "nodes.y", 0, "warning"], ["AX103", "nodes.x", 1, "warning"]]);
    expect(graphDriver.prepare({ ...input, strict: true } as GraphOptions, strict).ok).toBe(false);
    expect(strict.list.map((d) => d.severity)).toEqual(["error", "error"]);
  });
  it("AX142 when the plot has no usable area", () => {
    const notes = sink();
    const svg = render(graphDriver, prepared(graphDriver, g, notes), { ...env, height: 30 });
    expect(byClass(svg, "axylo-node")).toHaveLength(0);
    expect(notes.list.map((d) => d.code)).toEqual(["AX142"]);
  });
});

describe("E2-B source bundles", () => {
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
  for (const name of ["charts/tree", "charts/graph", "network"] as const)
    it(`${name}: bare import 0 B in both flavours, within its gzip-9 cap, no diagnostic prose in production`, async () => {
      const entry = resolve(`packages/axylo/src/${name}.ts`);
      for (const prod of [true, false]) expect((await bundle(`import '${entry}';`, prod)).outputFiles[0]!.contents.byteLength).toBe(0);
      const used = await bundle(`export * from '${entry}';`, true);
      const bytes = gzipSync(used.outputFiles[0]!.contents, { level: 9 }).byteLength;
      console.log(`${name} source production ${bytes} B gz9`);
      expect(bytes).toBeLessThanOrEqual(name === "network" ? gzip9Bytes["axylo/network"] : sourceGzip9Bytes[`axylo/${name}`]);
      expect(used.outputFiles[0]!.text).not.toMatch(/too small to draw|must be unique|does not exist|finite number|than maxElements|The hierarchy has|was skipped/);
    });
  it("charts/line reaches none of the E2-B modules and stays within the gzip-9 cap", async () => {
    const used = await bundle(`export * from '${resolve("packages/axylo/src/charts/line.ts")}';`, true);
    expect(Object.keys(used.metafile.inputs).filter((f) => /charts[\\/](tree|graph)\.ts|network\.ts/.test(f))).toEqual([]);
    expect(gzipSync(used.outputFiles[0]!.contents, { level: 9 }).byteLength).toBeLessThanOrEqual(gzip9Bytes["axylo/charts/line"]);
  });
});
