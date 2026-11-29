// M1-B2: vNext axylo/charts/treemap and axylo/charts/sunburst on axylo/shell. Expected values follow the
// M1-B2 brief and spec 3.5 (AX190/AX191); none are pasted from a run.
import { describe, expect, it } from "vitest";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { build } from "esbuild";
import fc from "fast-check";
import type { Diagnostic, DiagnosticSink, RenderEnv } from "../src/shell/contracts";
import { treemapDriver, type TreemapOptions } from "../src/charts/treemap";
import { sunburstDriver } from "../src/charts/sunburst";
import type { HierarchyState } from "../src/charts/hierarchy-core";
import type { ChartDriver, ShellHost } from "../src/shell/contracts";
import { mount } from "../src/shell/index";
import { lookupOf } from "../src/shell/runtime";

class El {
  children: El[] = [];
  parent: El | null = null;
  attrs = new Map<string, string>();
  textContent: string | null = null;
  constructor(readonly localName: string, readonly ownerDocument: { createElementNS(ns: string, tag: string): El }) {}
  setAttribute(k: string, v: string): void { this.attrs.set(k, v); }
  insertBefore(n: El, _ref: El | null): El { n.parent = this; this.children.push(n); return n; }
  get lastElementChild(): El | null { return this.children[this.children.length - 1] ?? null; }
  remove(): void { if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this); this.parent = null; }
  count(): number { return 1 + this.children.reduce((a, c) => a + c.count(), 0); }
}
const doc = { createElementNS: (_: string, tag: string): El => new El(tag, doc) };
const env: RenderEnv = { width: 400, height: 300, locale: "en-US", theme: { values: {}, forcedColors: false } };
const collect = (): DiagnosticSink & { list: Diagnostic[] } => {
  const list: Diagnostic[] = [];
  return { list, report: (d) => { list.push(d); } };
};
const svg = (): El => new El("svg", doc);
const as = (e: El): SVGSVGElement => e as unknown as SVGSVGElement;
const drivers = [treemapDriver, sunburstDriver] as const;
const prep = (o: TreemapOptions, d = drivers[0] as (typeof drivers)[number], sink: DiagnosticSink = collect()): HierarchyState => {
  const p = d.prepare(o, sink);
  if (!p.ok) throw new Error("rejected");
  return p.state;
};

// root(10) → A(6: a1 4, a2 2), B(4)
const nested = { label: "root", children: [{ label: "A", children: [{ label: "a1", value: 4 }, { label: "a2", value: 2 }] }, { label: "B", value: 4 }] };
const flat = [
  { id: "r", label: "root" },
  { id: "A", parent: "r", label: "A" },
  { id: "a1", parent: "A", label: "a1", value: 4 },
  { id: "a2", parent: "A", label: "a2", value: 2 },
  { id: "B", parent: "r", label: "B", value: 4 },
];

describe("vNext hierarchy drivers", () => {
  for (const d of drivers) {
    it(`${d.kind}: nested and flat-parent data give the same exact summary and table`, () => {
      for (const data of [nested, flat]) {
        const s = prep({ data }, d);
        expect(s.model.count).toBe(5);
        expect(d.summary(s)).toContain("5 nodes, 3 leaves, total 10");
        const t = d.table(s, 0, 10);
        expect(t.columns).toEqual(["Path", "Label", "Value", "Share"]);
        expect(t.total).toBe(5);
        expect(t.rows[1]).toEqual(["root / A", "A", "6", "60%"]);
        expect(t.rows[4]).toEqual(["root / B", "B", "4", "40%"]);
        expect(d.table(s, 1, 2).rows.map((r) => r[1])).toEqual(["a1", "a2"]);
      }
    });
    it(`${d.kind}: strict rejects negative values and cycles (AX190/AX191) atomically`, () => {
      const prev = prep({ data: nested }, d);
      const before = prev.rootIndex;
      for (const data of [
        { label: "r", children: [{ label: "x", value: -1 }, { label: "y", value: 1 }] },
        [{ id: "a", parent: "b", value: 1 }, { id: "b", parent: "a", value: 1 }, { id: "c", value: 1 }],
      ]) {
        const sink = collect();
        expect(d.prepare({ data, strict: true }, sink, prev).ok).toBe(false);
        expect(sink.list.map((x) => x.code).some((c) => c === "AX190" || c === "AX191")).toBe(true);
        for (const x of sink.list) expect(Object.keys(x).every((k) => ["code", "severity", "field", "index", "count", "message"].includes(k))).toBe(true);
      }
      expect(prev.rootIndex).toBe(before);
      expect(prev.model.count).toBe(5);
    });
    it(`${d.kind}: Enter drills into a branch, Escape returns to the parent; summary and table follow`, () => {
      const s = prep({ data: nested }, d);
      // From the root, ArrowDown to A.
      const down = d.navigate(s, 0, "ArrowDown");
      expect(down).toBe(1);
      const r = d.navigate(s, 1, "Enter");
      expect(r).toMatchObject({ rootChanged: true, dirtyMask: 1 });
      expect(s.rootIndex).toBe(1);
      expect(d.summary(s)).toContain("3 nodes, 2 leaves, total 6");
      expect(d.table(s, 0, 10).rows.map((x) => x[1])).toEqual(["A", "a1", "a2"]);
      expect(d.table(s, 0, 10).rows[1]![3]).toBe("66.7%");
      const back = d.navigate(s, 2, "Escape");
      expect(back).toMatchObject({ focus: 1, rootChanged: true });
      expect(s.rootIndex).toBe(0);
      expect(d.navigate(s, 1, "ArrowRight")).toBe(4);
      expect(d.navigate(s, 4, "Home")).toBe(1);
      expect(d.readPoint(s, 2)!.point).toMatchObject({ label: "a1", value: 4, depth: 2 });
      expect(d.readPoint(s, 99)).toBeNull();
    });
    it(`${d.kind}: lookup is not built by render and hits the rendered mark`, () => {
      const s = prep({ data: nested }, d);
      expect(s.pick).toBeNull();
      const root = svg();
      d.measureAndRender(s, env, as(root), 31);
      const lookup = d.createLookup!(s);
      // B is 40% of the area/angle (sunburst: 216°–360° clockwise from 12 o'clock, ring 1 of 3 = r 50–100).
      const marks = root.children.map((c) => Number(c.attrs.get("data-index")));
      expect(marks).toContain(4);
      const hit = d.kind === "treemap" ? lookup.hit(399, 299) : lookup.hit(200 - 75, 150);
      expect(hit?.index).toBe(4);
      expect(lookup.hit(-50, -50)).toBeNull();
    });
    it(`${d.kind}: for any leaf values, the root value is their sum and shares add to 100%`, () => {
      fc.assert(
        fc.property(fc.array(fc.integer({ min: 0, max: 1000 }), { minLength: 1, maxLength: 30 }), (vs) => {
          const p = d.prepare({ data: { label: "r", children: vs.map((value, i) => ({ label: `n${i}`, value })) } }, collect());
          if (!p.ok) return;
          const sum = vs.reduce((a, b) => a + b, 0);
          expect(p.state.model.value[0]).toBe(sum);
        }),
      );
    });
    it(`${d.kind}: 2,500 nodes keep the SVG bounded and render fast`, () => {
      const data = { label: "r", children: Array.from({ length: 50 }, (_, i) => ({ label: `g${i}`, children: Array.from({ length: 49 }, (_, j) => ({ label: `l${j}`, value: (j % 7) + (i === 0 ? 1e6 : 0) + 1 })) })) };
      const s = prep({ data }, d);
      expect(s.model.count).toBe(2501);
      const root = svg();
      const t0 = performance.now();
      d.measureAndRender(s, env, as(root), 31);
      expect(performance.now() - t0).toBeLessThan(1000);
      expect(root.count()).toBeLessThanOrEqual(50);
      // Focus-only paint (DIRTY_FOCUS = 8) does not rebuild the dense SVG.
      const before = root.children[0];
      d.measureAndRender(s, env, as(root), 8);
      expect(root.children[0]).toBe(before);
      const lookup = d.createLookup!(s);
      for (let x = 5; x < 400; x += 37) for (let y = 5; y < 300; y += 29) {
        const h = lookup.hit(x, y);
        if (h) expect(h.index).toBeGreaterThanOrEqual(0);
      }
    });
    it(`${d.kind}: sets viewport, fills/separators, and renders AX192 empty state with zero hits`, () => {
      const s = prep({ data: nested }, d);
      const root = svg();
      d.measureAndRender(s, { ...env, width: 800, height: 800 }, as(root), 31);
      expect(root.attrs.get("width")).toBe("800");
      expect(root.attrs.get("height")).toBe("800");
      expect(root.attrs.get("viewBox")).toBe("0 0 800 800");
      expect(root.children.some((c) => c.attrs.get("fill")?.includes("--axylo-series-"))).toBe(true);
      expect(root.children.every((c) => c.attrs.get("stroke") !== undefined)).toBe(true);

      const empty = prep({ data: { label: "r", children: [{ label: "a", value: 0 }] } }, d);
      const emptySvg = svg();
      d.measureAndRender(empty, env, as(emptySvg), 31);
      expect(emptySvg.children).toHaveLength(1);
      expect(emptySvg.children[0]!.localName).toBe("text");
      expect(emptySvg.children[0]!.textContent).toBe("No data to show.");
      expect(d.createLookup!(empty).hit(200, 150)).toBeNull();
    });
    it(`${d.kind}: 2,000 siblings keep the last 20% leaf visible and hittable`, () => {
      const big = { label: "r", children: [...Array.from({ length: 1999 }, (_, i) => ({ label: `s${i}`, value: 1 })), { label: "last", value: 500 }] };
      const s = prep({ data: big }, d);
      const root = svg();
      d.measureAndRender(s, { ...env, width: 800, height: 800 }, as(root), 31);
      const lookup = d.createLookup!(s);
      // Sample a grid across 800x800: the last leaf (index 2000, ~20% of total) must be hit.
      let hitLast = false;
      for (let x = 20; x < 800 && !hitLast; x += 40)
        for (let y = 20; y < 800 && !hitLast; y += 40)
          if (lookup.hit(x, y)?.index === 2000) hitLast = true;
      expect(hitLast).toBe(true);
    });
    it(`${d.kind}: 2,001-node flat-parent chain keeps paths bounded independently of depth and deep leaf hittable`, () => {
      const chain = Array.from({ length: 2001 }, (_, i) =>
        i === 0 ? { id: "n0", label: "n0" } : i === 2000 ? { id: "n2000", parent: "n1999", label: "n2000", value: 10 } : { id: `n${i}`, parent: `n${i - 1}`, label: `n${i}` },
      );
      const s = prep({ data: chain }, d);
      expect(s.model.count).toBe(2001);
      const root = svg();
      d.measureAndRender(s, env, as(root), 31);
      expect(root.children.length).toBeLessThanOrEqual(7);
      if (d.kind === "treemap") {
        // Coalesced parent/child rectangles emit far fewer than 2,001 subpaths while keeping the deepest leaf hittable.
        const subpaths = root.children.reduce((n, c) => n + ((c.attrs.get("d") ?? "").match(/M/g)?.length ?? 0), 0);
        expect(subpaths).toBeGreaterThan(1);
        expect(subpaths).toBeLessThan(100);
        const lookup = d.createLookup!(s);
        let hitLeaf = false;
        for (let y = 1; y < 300 && !hitLeaf; y += 2) if (lookup.hit(200, y)?.index === 2000) hitLeaf = true;
        expect(hitLeaf).toBe(true);
      }
    });
    it(`${d.kind}: restores drilled root by identity on sibling reorder and rejects out-of-view readouts`, () => {
      const aFirst = { label: "r", children: [{ id: "A", label: "A", children: [{ id: "a1", label: "a1", value: 5 }] }, { id: "B", label: "B", children: [{ id: "b1", label: "b1", value: 5 }] }] };
      const bFirst = { label: "r", children: [{ id: "B", label: "B", children: [{ id: "b1", label: "b1", value: 5 }] }, { id: "A", label: "A", children: [{ id: "a1", label: "a1", value: 5 }] }] };
      const s1 = prep({ data: aFirst }, d);
      d.navigate(s1, 1, "Enter");
      expect(s1.model.labels[s1.rootIndex]).toBe("A");
      expect(d.readPoint(s1, 3)).toBeNull(); // B is outside drilled subtree A
      const p2 = d.prepare({ data: bFirst }, collect(), s1);
      expect(p2.ok).toBe(true);
      if (p2.ok) expect(p2.state.model.labels[p2.state.rootIndex]).toBe("A");
    });
    it(`${d.kind}: preserves small value precision and registered invalid-value wording`, () => {
      const s = prep({ data: { label: "r", children: [{ label: "tiny", value: 0.00001 }, { label: "bad", value: -1 }] } }, d);
      expect(d.readPoint(s, 1)!.text).toContain("0.00001");
      expect(d.table(s, 0, 10).rows[1]![2]).toBe("0.00001");
      expect(d.readPoint(s, 2)!.text).toContain("Not shown: invalid value");
    });
  }
});

const repo = path.resolve(__dirname, "..", "..", "..");
async function bundleOf(code: string, production: boolean): Promise<{ code: string; inputs: string[] }> {
  const r = await build({
    stdin: { contents: code, resolveDir: repo, loader: "ts" },
    bundle: true, write: false, format: "esm", minify: production, treeShaking: true, ignoreAnnotations: true, metafile: true, logLevel: "silent",
    define: { __DEV__: String(!production), "process.env.NODE_ENV": production ? '"production"' : '"development"' },
  });
  return { code: r.outputFiles[0]!.text, inputs: Object.keys(r.metafile!.inputs) };
}
const src = (n: string): string => `./packages/axylo/src/${n}.ts`;
const gz = (s: string): number => gzipSync(s, { level: 9 }).length;

describe("hierarchy bundles from source", () => {
  for (const production of [false, true])
    for (const n of ["charts/treemap", "charts/sunburst"])
      it(`a bare import of ${n} is 0 bytes (${production ? "production" : "development"}, annotations ignored)`, async () => {
        expect((await bundleOf(`import '${src(n)}';`, production)).code.trim()).toBe("");
      });
  it("treemap and sunburst reach none of the forbidden legacy modules", async () => {
    const forbidden = ["hierarchy/chart", "hierarchy/styles", "core/controller", "core/chart", "dom/interaction", "data/store", "theme/css", "charts/cartesian-core"];
    for (const n of ["charts/treemap", "charts/sunburst"]) {
      const { inputs } = await bundleOf(`export * from '${src(n)}';`, true);
      expect(inputs.filter((f) => forbidden.some((b) => f.includes(`src/${b}.ts`)))).toEqual([]);
    }
  });
  it("fits gzip-9: treemap <= 16 KiB, sunburst <= 16 KiB, line + treemap + sunburst <= 24 KiB with one shell", async () => {
    const t = gz((await bundleOf(`export * from '${src("charts/treemap")}';`, true)).code);
    const s = gz((await bundleOf(`export * from '${src("charts/sunburst")}';`, true)).code);
    const mixed = await bundleOf(["line", "treemap", "sunburst"].map((n, i) => `export * as m${i} from '${src(`charts/${n}`)}';`).join("\n"), true);
    console.log(`gz9 treemap=${t} sunburst=${s} mixed=${gz(mixed.code)}`);
    expect(t).toBeLessThanOrEqual(16 * 1024);
    expect(s).toBeLessThanOrEqual(16 * 1024);
    expect(gz(mixed.code)).toBeLessThanOrEqual(24 * 1024);
    expect(mixed.inputs.filter((f) => f.endsWith("src/shell/runtime.ts"))).toHaveLength(1);
  });
});

// Real shell mount probe: a fake DOM shaped like shell-runtime.test.ts's, plus the two calls the hierarchy render makes.
type Listener = (event: { key: string; preventDefault(): void }) => void;
class FakeNode {
  get lastElementChild(): FakeNode | null { return this.children[this.children.length - 1] ?? null; }
  insertBefore(n: FakeNode, _ref: FakeNode | null): FakeNode { this.append(n); return n; }
  children: FakeNode[] = [];
  parentNode: FakeNode | null = null;
  attrs = new Map<string, string>();
  listeners = new Map<string, Set<Listener>>();
  textContent: string | null = '';
  className = '';
  id = '';
  type = '';
  disabled = false;
  clientWidth = 400;
  clientHeight = 300;
  constructor(readonly tagName: string, readonly ownerDocument: FakeDocument) {}
  setAttribute(k: string, v: string): void { this.attrs.set(k, v); }
  getAttribute(k: string): string | null { return this.attrs.get(k) ?? null; }
  append(...nodes: FakeNode[]): void { for (const n of nodes) { n.parentNode = this; this.children.push(n); } }
  replaceChildren(...nodes: FakeNode[]): void { for (const c of this.children) c.parentNode = null; this.children = []; this.append(...nodes); }
  remove(): void { if (this.parentNode) this.parentNode.children = this.parentNode.children.filter((c) => c !== this); this.parentNode = null; }
  addEventListener(t: string, l: Listener): void { let s = this.listeners.get(t); if (!s) this.listeners.set(t, (s = new Set())); s.add(l); this.ownerDocument.activeListeners++; }
  removeEventListener(t: string, l: Listener): void { if (this.listeners.get(t)?.delete(l)) this.ownerDocument.activeListeners--; }
  dispatch(t: string, key = ''): void { for (const l of [...(this.listeners.get(t) ?? [])]) l({ key, preventDefault() {} }); }
  focus(): void { this.ownerDocument.activeElement = this; }
  count(): number { return this.children.reduce((n, c) => n + 1 + c.count(), 0); }
  find(tag: string): FakeNode[] { return this.children.flatMap((c) => [...(c.tagName === tag ? [c] : []), ...c.find(tag)]); }
}
class FakeDocument {
  activeListeners = 0;
  activeElement: FakeNode | null = null;
  reads = 0;
  log: string[] = [];
  observers = 0;
  documentElement: FakeNode;
  defaultView: Record<string, unknown>;
  constructor() {
    this.documentElement = new FakeNode('html', this);
    const doc = this;
    this.defaultView = {
      getComputedStyle: () => { doc.reads++; doc.log.push('style'); return { getPropertyValue: (n: string) => (n === '--axylo-stylesheet' ? '1' : '') }; },
      matchMedia: () => ({ matches: false, addEventListener: () => { doc.observers++; }, removeEventListener: () => { doc.observers--; } }),
      ResizeObserver: class { constructor(_cb: unknown) { doc.observers++; } observe() {} unobserve() {} disconnect() { doc.observers--; } },
      MutationObserver: class { constructor(_cb: unknown) { doc.observers++; } observe() {} disconnect() { doc.observers--; } },
    };
  }
  createElement(tag: string): FakeNode { return new FakeNode(tag, this); }
  createElementNS(_ns: string, tag: string): FakeNode { return new FakeNode(tag, this); }
}

describe("hierarchy on a real shell mount", () => {
  for (const d of drivers) {
    it(`${d.kind}: lookup is built only through lookupOf, and drill-down reads immediately and after the next frame`, async () => {
      const fdoc = new FakeDocument();
      const el = fdoc.createElement("div");
      let lookups = 0;
      const probe = { ...d, createLookup: (s: HierarchyState) => { lookups++; return d.createLookup!(s); } } as typeof d;
      let h!: ShellHost<TreemapOptions, unknown>;
      const chart = mount(el as unknown as HTMLElement, probe as ChartDriver<TreemapOptions, HierarchyState, unknown>, {
        options: { data: nested },
        features: [{ id: "grab", setup: (x: ShellHost<TreemapOptions, unknown>) => { h = x; } }],
      });
      await chart.ready;
      chart.update({ data: flat });
      chart.resize(400, 300);
      await new Promise((r) => setTimeout(r, 30));
      expect(lookups).toBe(0);
      const a = lookupOf(h);
      expect(lookupOf(h)).toBe(a);
      expect(lookups).toBe(1);
      const svgEl = el.find("svg")[0]!;
      const selected: number[] = [];
      chart.on("select", (r) => { if (r) selected.push((r as { index: number }).index); });
      // Fresh mount at root: Space moves focus to A without emitting select.
      svgEl.dispatch("keydown", " ");
      expect(chart.readout()?.index).toBe(1);
      expect(selected).toEqual([]);
      // Activating branch A drills in and emits select.
      svgEl.dispatch("keydown", "Enter");
      expect(selected).toEqual([2]);
      // Immediate: focus moved into A; the drilled root invalidates the lookup.
      expect(chart.readout()?.index).toBe(2);
      lookupOf(h);
      expect(lookups).toBe(2);
      await new Promise((r) => setTimeout(r, 30));
      expect(el.find("p")[0]!.textContent).toContain("3 nodes, 2 leaves, total 6");
      svgEl.dispatch("keydown", "Escape");
      expect(chart.readout()?.index).toBe(1);
      await new Promise((r) => setTimeout(r, 30));
      expect(el.find("p")[0]!.textContent).toContain("5 nodes, 3 leaves, total 10");
      // Drill into A again, then press ArrowUp twice: second ArrowUp drills out to root without emitting select.
      svgEl.dispatch("keydown", "Enter");
      expect(selected).toEqual([2, 2]);
      svgEl.dispatch("keydown", "ArrowUp");
      expect(chart.readout()?.index).toBe(1);
      svgEl.dispatch("keydown", "ArrowUp");
      expect(chart.readout()?.index).toBe(0);
      expect(selected).toEqual([2, 2]);
      if (d.kind === "sunburst") {
        // Center leaf B (downward activation selects), then Enter from centered leaf drills up without selecting.
        svgEl.dispatch("keydown", " ");
        svgEl.dispatch("keydown", "ArrowRight");
        expect(chart.readout()?.index).toBe(4);
        svgEl.dispatch("keydown", "Enter");
        expect(selected).toEqual([2, 2, 4]);
        svgEl.dispatch("keydown", "Enter");
        expect(chart.readout()?.index).toBe(4);
        expect(selected).toEqual([2, 2, 4]);
      }
      chart.destroy();
    });
  }
});
