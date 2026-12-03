// Campaign 7 Wave 3F: dense tree batching (H4), stable collision-free clip ids (M7) and the subtree key map (H7).
// Expected values come from the fixture shapes built here (node counts, parents, depths), never from a run.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DiagnosticSink, RenderEnv } from "../src/shell/contracts";
import { treeDriver, type TreeOptions, type TreeState } from "../src/charts/tree";
import { treemapDriver } from "../src/charts/treemap";
import { sunburstDriver } from "../src/charts/sunburst";
import { COMPOUND_THRESHOLD, PALETTE, fillForSlot, hierarchyResolveKey, type HierarchyState } from "../src/charts/hierarchy-core";
import { color } from "../src/charts/basic-core";

// A runtime specifier keeps @axylo/ssr sources out of this package's tsc program (rootDir is packages/axylo).
type Render = (driver: unknown, options: unknown, opts?: { idPrefix?: string }) => { html: string; svg: string };
const ssrPath = "../../ssr/src/index";
const { renderToString } = (await import(/* @vite-ignore */ ssrPath)) as { renderToString: Render };

class El {
  children: El[] = [];
  parent: El | null = null;
  attrs = new Map<string, string>();
  textContent: string | null = null;
  constructor(readonly localName: string, readonly ownerDocument: FakeDoc) {}
  setAttribute(k: string, v: string): void { this.attrs.set(k, v); }
  getAttribute(k: string): string | null { return this.attrs.get(k) ?? null; }
  get firstChild(): El | null { return this.children[0] ?? null; }
  get lastElementChild(): El | null { return this.children[this.children.length - 1] ?? null; }
  insertBefore(n: El, ref: El | null): El {
    n.parent = this;
    const at = ref ? this.children.indexOf(ref) : -1;
    if (at < 0) this.children.push(n);
    else this.children.splice(at, 0, n);
    return n;
  }
  remove(): void { if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this); this.parent = null; }
  all(): El[] { return [this, ...this.children.flatMap((c) => c.all())]; }
}
class FakeDoc {
  readonly body = new El("body", this);
  createElementNS(_: string, tag: string): El { return new El(tag, this); }
  getElementById(id: string): El | null { return this.body.all().find((e) => e.attrs.get("id") === id) ?? null; }
}
const as = (e: El): SVGSVGElement => e as unknown as SVGSVGElement;
const env: RenderEnv = { width: 800, height: 600, locale: "en-US", theme: { values: {}, forcedColors: false } };
const sink: DiagnosticSink = { report: () => {} };
const prep = (o: TreeOptions, previous?: TreeState): TreeState => {
  const p = treeDriver.prepare(o, sink, previous);
  if (!p.ok) throw new Error("rejected");
  return p.state;
};
const draw = (o: TreeOptions, doc = new FakeDoc()): { state: TreeState; svg: El } => {
  const svg = doc.createElementNS("", "svg");
  doc.body.insertBefore(svg, null);
  const state = prep(o);
  treeDriver.measureAndRender(state, env, as(svg), 31);
  return { state, svg };
};

interface Row { id: string; parent?: string; label: string; value?: number }
/** Complete binary tree in breadth-first numbering: node k's parent is (k - 1) >> 1. */
const balanced = (n: number): { rows: Row[]; parentOf: (k: number) => number } => ({
  rows: Array.from({ length: n }, (_, k) => ({ id: `n${k}`, label: `n${k}`, ...(k ? { parent: `n${(k - 1) >> 1}` } : {}), ...(2 * k + 1 >= n ? { value: 1 } : {}) })),
  parentOf: (k) => (k ? (k - 1) >> 1 : -1),
});
/** A caterpillar: a spine of n/2 nodes, each spine node also carrying one leaf. */
const skewed = (n: number): { rows: Row[]; parentOf: (k: number) => number } => {
  const half = n / 2;
  // Spine k (0..half-1) has id k; its leaf has id half + k. Spine k's parent is k - 1.
  const parentOf = (k: number): number => (k === 0 ? -1 : k < half ? k - 1 : k - half);
  const rows: Row[] = [];
  for (let k = 0; k < n; k++) {
    const p = parentOf(k), leaf = k >= half || k === half - 1;
    rows.push({ id: `n${k}`, label: `n${k}`, ...(p >= 0 ? { parent: `n${p}` } : {}), ...(leaf ? { value: 1 } : {}) });
  }
  return { rows, parentOf };
};
const depthOf = (parentOf: (k: number) => number, k: number): number => { let d = 0; while ((k = parentOf(k)) >= 0) d++; return d; };

const tags = (svg: El, tag: string): El[] => svg.all().filter((e) => e.localName === tag);
const allowedFills = new Set([...Array.from({ length: PALETTE.length + 1 }, (_, s) => fillForSlot(s)), color(0)]);

afterEach(() => { vi.unstubAllGlobals(); });

describe("H4 dense tree batching", () => {
  const shapes = [["balanced", balanced(1000)], ["skewed", skewed(1000)]] as const;
  const layouts: readonly TreeOptions[] = [
    { data: [], layout: "tree" },
    { data: [], layout: "tree", orientation: "radial" },
    { data: [], layout: "dendrogram", orientation: "vertical" },
    { data: [], layout: "icicle" },
  ];
  for (const [name, shape] of shapes)
    for (const base of layouts)
      it(`${name} 1,000-node ${base.layout}/${base.orientation ?? "default"} draws bounded compound paths with exact focus and table`, () => {
        const supports = vi.fn(() => true);
        vi.stubGlobal("CSS", { supports });
        const { state, svg } = draw({ ...base, data: shape.rows, label: "Org" });
        const m = state.model, n = m.count, icicle = base.layout === "icicle";
        expect(n).toBe(1000);
        expect(n).toBeGreaterThan(COMPOUND_THRESHOLD);
        // No per-node marks: at most one path per palette slot plus the single edge path.
        expect(tags(svg, "circle")).toHaveLength(0);
        expect(tags(svg, "rect").filter((r) => r.parent?.localName !== "clipPath")).toHaveLength(0);
        const marks = tags(svg, "path").filter((p) => !p.attrs.get("class")!.includes("axylo-edge"));
        expect(marks.length).toBeGreaterThan(0);
        expect(marks.length).toBeLessThanOrEqual(PALETTE.length + 1);
        expect(tags(svg, "path").length - marks.length).toBe(icicle ? 0 : 1);
        for (const p of marks) expect(allowedFills.has(p.attrs.get("fill")!)).toBe(true);
        expect(svg.all().some((e) => e.attrs.has("data-index"))).toBe(false);
        // Every node is still painted: one closed sub-path per node in the compound marks.
        const subpaths = marks.reduce((s, p) => s + (p.attrs.get("d")!.match(/Z/g)?.length ?? 0), 0);
        expect(subpaths).toBe(n);
        // Dense views stay label-free (HierarchyOptions.labels), like treemap and sunburst.
        expect(tags(svg, "text")).toHaveLength(0);
        // The contrast-color feature check runs at most once per render, never once per node.
        expect(supports.mock.calls.length).toBeLessThanOrEqual(1);

        // Focus, hit-testing and the table keep one entry per node.
        const lookup = treeDriver.createLookup!(state);
        const byLabel = new Map<string, number>();
        for (let i = 0; i < n; i++) byLabel.set(m.labels[i]!, i);
        for (let i = 0; i < n; i++) {
          const f = treeDriver.focusCoords!(state, i);
          expect(f).not.toBeNull();
          if (!icicle) expect(lookup.hit(f!.x, f!.y)?.index).toBe(i);
        }
        const table = treeDriver.table(state, 0, n);
        expect(table.rows).toHaveLength(n);
        for (const row of table.rows) {
          const k = Number(String(row[0]).slice(1)), p = shape.parentOf(k);
          expect(row[1]).toBe(p >= 0 ? `n${p}` : "");
          expect(row[2]).toBe(String(depthOf(shape.parentOf, k)));
        }
        // Keyboard traversal walks the model: from the root, ArrowRight enters the first child.
        const first = treeDriver.navigate(state, 0, "ArrowRight");
        expect(m.labels[first as number]).toBe("n1");
      });

  it("an icicle with many fitting tiles checks CSS.supports exactly once", () => {
    const supports = vi.fn(() => true);
    vi.stubGlobal("CSS", { supports });
    const { svg } = draw({ data: balanced(COMPOUND_THRESHOLD).rows, label: "Org", layout: "icicle", orientation: "vertical" });
    const texts = tags(svg, "text");
    // 200 nodes span 8 depth bands of 552 / 8 px; the shallow tiles are wide enough for their 2-4 glyph names.
    expect(texts.length).toBeGreaterThan(10);
    expect(supports).toHaveBeenCalledTimes(1);
    expect(texts.every((t) => t.attrs.get("fill")!.startsWith("contrast-color("))).toBe(true);
  });

  it("small trees keep one element per node", () => {
    const { svg } = draw({ data: balanced(COMPOUND_THRESHOLD).rows, label: "Org" });
    expect(tags(svg, "circle")).toHaveLength(COMPOUND_THRESHOLD);
  });
});

const MINI = { label: "root", children: [{ label: "Alpha", children: [{ label: "a1", value: 4 }, { label: "a2", value: 2 }] }, { label: "Beta", value: 4 }] };
const icicleOpts: TreeOptions = { label: "Icicle", data: MINI, layout: "icicle", orientation: "vertical" };
const ids = (svg: El): string[] => svg.all().map((e) => e.attrs.get("id")).filter((v): v is string => !!v);
const refs = (svg: El): string[] => svg.all().map((e) => e.attrs.get("clip-path")).filter((v): v is string => !!v);

describe("M7 clip ids", () => {
  it("two unprefixed charts in one document never share an id, and each keeps its ids across repaints", () => {
    const doc = new FakeDoc();
    const a = draw(icicleOpts, doc), b = draw(icicleOpts, doc);
    const idsA = ids(a.svg), idsB = ids(b.svg);
    expect(idsA.length).toBeGreaterThan(1);
    expect(idsA.filter((id) => idsB.includes(id))).toEqual([]);
    for (const r of refs(a.svg)) expect(idsA).toContain(r.slice(5, -1));
    treeDriver.measureAndRender(a.state, env, as(a.svg), 31);
    expect(ids(a.svg)).toEqual(idsA);
    // A data update may take a fresh prefix, but it still never collides with the other chart.
    const next = prep({ ...icicleOpts, data: { ...MINI, label: "root2" } }, a.state);
    treeDriver.measureAndRender(next, env, as(a.svg), 31);
    expect(ids(a.svg).filter((id) => idsB.includes(id))).toEqual([]);
  });

  it("SSR with a caller idPrefix is byte-identical across A/B/A request order", () => {
    const other: TreeOptions = { label: "Other", data: balanced(30).rows, layout: "icicle" };
    for (const [driver, a, b] of [
      [treeDriver, icicleOpts, other],
      [treemapDriver, { label: "T", data: MINI }, { label: "T2", data: balanced(30).rows }],
      [sunburstDriver, { label: "S", data: MINI }, { label: "S2", data: balanced(30).rows }],
    ] as const) {
      const first = renderToString(driver, a, { idPrefix: "req" });
      renderToString(driver, b, { idPrefix: "req" });
      renderToString(driver, a);
      const again = renderToString(driver, a, { idPrefix: "req" });
      expect(again.html).toBe(first.html);
      expect(again.svg).toBe(first.svg);
    }
    expect(renderToString(treeDriver, icicleOpts, { idPrefix: "req" }).svg).toContain('clip-path="url(#req-id-');
  });
});

describe("H7 subtree key map", () => {
  const rows: Row[] = [
    { id: "r", label: "root" },
    { id: "A", parent: "r", label: "dup" },
    { id: "a1", parent: "A", label: "B", value: 1 },
    { id: "a2", parent: "A", label: "dup", value: 2 },
    { id: "B", parent: "r", label: "beta" },
    { id: "b1", parent: "B", label: "leaf", value: 3 },
  ];
  const prepMap = (data: unknown): HierarchyState => {
    const p = treemapDriver.prepare({ data, label: "K" }, sink);
    if (!p.ok) throw new Error("rejected");
    return p.state;
  };
  const indexOfId = (s: HierarchyState, id: string): number => s.model.ids.indexOf(id);

  it("ids win over labels, labels resolve to their first preorder match, unknown keys give -1", () => {
    const s = prepMap(rows);
    // Label "B" (a1) collides with id "B": the id wins.
    expect(hierarchyResolveKey(s, "B")).toBe(indexOfId(s, "B"));
    expect(hierarchyResolveKey(s, "dup")).toBe(indexOfId(s, "A"));
    expect(hierarchyResolveKey(s, "leaf")).toBe(indexOfId(s, "b1"));
    expect(hierarchyResolveKey(s, "nope")).toBe(-1);
    expect(hierarchyResolveKey(s, 3)).toBe(-1);
  });

  it("after the first lookup, resolving every key of a 1,000-node tree reads no model entries", () => {
    const s = prepMap(balanced(1000).rows);
    expect(hierarchyResolveKey(s, "n0")).toBe(0);
    let reads = 0;
    const count = <T extends object>(arr: T): T => new Proxy(arr, { get: (t, k, r) => (typeof k === "string" && /^\d+$/.test(k) && reads++, Reflect.get(t, k, r)) });
    const model = s.model as { ids: readonly string[]; labels: readonly string[] };
    const realIds = model.ids;
    model.ids = count(model.ids as string[]);
    model.labels = count(model.labels as string[]);
    for (let k = 0; k < 1000; k++) expect(hierarchyResolveKey(s, `n${k}`)).toBe(realIds.indexOf(`n${k}`));
    expect(reads).toBe(0);
  });

  it("drill-down rebuilds the map for the new subtree; a data update starts fresh", () => {
    const s = prepMap(rows);
    expect(hierarchyResolveKey(s, "b1")).toBe(indexOfId(s, "b1"));
    const before = s.keyMap;
    const r = treemapDriver.navigate(s, indexOfId(s, "A"), "Enter");
    expect(typeof r === "object" && r.rootChanged).toBe(true);
    expect(s.rootIndex).toBe(indexOfId(s, "A"));
    expect(hierarchyResolveKey(s, "b1")).toBe(-1);
    expect(hierarchyResolveKey(s, "a2")).toBe(indexOfId(s, "a2"));
    expect(hierarchyResolveKey(s, "dup")).toBe(indexOfId(s, "A"));
    expect(s.keyMap).not.toBe(before);
    expect(s.keyMap!.root).toBe(indexOfId(s, "A"));
    const p = treemapDriver.prepare({ data: [...rows, { id: "a3", parent: "A", label: "new", value: 1 }], label: "K" }, sink, s);
    if (!p.ok) throw new Error("rejected");
    expect(p.state.keyMap).toBeUndefined();
    expect(hierarchyResolveKey(p.state, "new")).toBe(p.state.model.ids.indexOf("a3"));
  });
});
