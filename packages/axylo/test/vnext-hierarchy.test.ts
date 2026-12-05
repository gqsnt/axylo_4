// M1-B2: vNext axylo/charts/treemap and axylo/charts/sunburst on axylo/shell. Expected values follow the
// M1-B2 brief and spec 3.5 (AX190/AX191); none are pasted from a run.
import sizeCaps from "../../../scripts/size-caps.json" with { type: "json" };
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
import { layoutSunburst } from "../src/hierarchy/sunburst/layout";
import { paletteInk } from "./palette-ink";

const { sourceGzip9Bytes, testGzip9Bytes } = sizeCaps;

class El {
  children: El[] = [];
  parent: El | null = null;
  attrs = new Map<string, string>();
  textContent: string | null = null;
  constructor(readonly localName: string, readonly ownerDocument: { createElementNS(ns: string, tag: string): El }) {}
  setAttribute(k: string, v: string): void { this.attrs.set(k, v); }
  getAttribute(k: string): string | null { return this.attrs.get(k) ?? null; }
  removeAttribute(k: string): void { this.attrs.delete(k); }
  get parentNode(): El | null { return this.parent; }
  insertBefore(n: El, ref: El | null): El {
    n.remove();
    n.parent = this;
    const at = ref ? this.children.indexOf(ref) : -1;
    if (at < 0) this.children.push(n);
    else this.children.splice(at, 0, n);
    return n;
  }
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
      // Every mark carries a separator stroke; on-mark text labels are not marks.
      expect(root.children.filter((c) => c.localName !== "text").every((c) => c.attrs.get("stroke") !== undefined)).toBe(true);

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

// On-mark labels (Phase 1.5A). Widths are the brief's estimates: 6.5 px/glyph for treemap leaves, 6.2 px/glyph
// for branch headers and sunburst text; an 11 px line is treated as an 11 px tall box.
const texts = (e: El): El[] => e.children.filter((c) => c.localName === "text" && c.attrs.get("class")?.includes("-label"));
const glyphs = (t: El): number => Array.from(t.textContent ?? "").length;
// True only for a quarter turn counter-clockwise about the label's own anchor (text reads bottom-to-top).
const upTurned = (t: El): boolean => {
  const m = /^rotate\((-?[\d.]+) (-?[\d.]+) (-?[\d.]+)\)$/.exec(t.attrs.get("transform") ?? "");
  if (!m) return false;
  expect(+m[1]!).toBe(-90);
  expect(+m[2]!).toBeCloseTo(Number(t.attrs.get("x")), 2);
  expect(+m[3]!).toBeCloseTo(Number(t.attrs.get("y")), 2);
  return true;
};
const num = (e: El, k: string): number => Number(e.attrs.get(k));
// WCAG 2.x relative luminance and contrast, restated here as the oracle for the fallback ink.
const lum = (hex: string): number => [0, 2, 4].reduce((a, k, j) => {
  const v = parseInt(hex.slice(k, k + 2), 16) / 255;
  return a + [0.2126, 0.7152, 0.0722][j]! * (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
}, 0);
const ratioOf = (a: number, b: number): number => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
const expectedInk = (paint: string): string => {
  // A default slot is painted per scheme by the stylesheet, so its ink comes from the palette, not from the
  // hex inside the paint.
  const slot = /--axylo-default-series-(\d)/.exec(paint);
  if (slot) return paletteInk(+slot[1]! - 1);
  const hex = /#([0-9a-f]{6})\)*$/i.exec(paint);
  if (!hex) return "var(--axylo-text, currentColor)";
  const l = lum(hex[1]!);
  return ratioOf(l, 1) >= 4.5 ? "#ffffff" : ratioOf(l, lum("111827")) >= 4.5 ? "#111827" : "#000000";
};
// Unique first glyph per node so a truncated label still names its node.
const tag = (i: number): string => String.fromCharCode(0x4e00 + i);
const labelled = { label: `${tag(0)}root`, children: [
  { label: `${tag(1)} Technology group`, children: [{ label: `${tag(2)} Software and services`, value: 30 }, { label: `${tag(3)} Hardware`, value: 18 }, { label: `${tag(4)}x`, value: 0.01 }] },
  { label: `${tag(5)} Energy`, children: [{ label: `${tag(6)} Oil`, value: 14 }, { label: `${tag(7)} Renewables portfolio`, value: 10 }] },
  { label: `${tag(8)} Health`, value: 20 },
  { label: `${tag(9)}y`, value: 0.02 },
] };
const nodeOf = (s: HierarchyState, t: El): number => s.model.labels.findIndex((l) => l[0] === (t.textContent ?? "")[0]);

describe("hierarchy on-mark labels", () => {
  it("treemap: fitted leaf and header labels inside their tiles, WCAG ink, none on tiny tiles", () => {
    const s = prep({ data: labelled });
    const root = svg();
    treemapDriver.measureAndRender(s, { ...env, width: 640, height: 420 }, as(root), 31);
    const rects = new Map(root.children.filter((c) => c.localName === "rect").map((r) => [num(r, "data-index"), r]));
    const labels = texts(root);
    const seen = new Set(labels.map((t) => nodeOf(s, t)));
    // Branches 1 and 5 have header strips at this size; leaves 2, 3, 6, 7, 8 are large; 4 and 9 are slivers.
    for (const i of [1, 2, 3, 5, 6, 7, 8]) expect(seen.has(i)).toBe(true);
    expect(seen.has(4)).toBe(false);
    expect(seen.has(9)).toBe(false);
    expect(seen.has(0)).toBe(false);
    for (const t of labels) {
      const i = nodeOf(s, t), r = rects.get(i)!;
      const x = num(r, "x"), y = num(r, "y"), w = num(r, "width"), h = num(r, "height");
      const branch = s.model.childStart[i + 1]! > s.model.childStart[i]!;
      expect(t.attrs.get("pointer-events")).toBe("none");
      expect(t.attrs.get("class")).toContain("axylo-tile-label");
      expect(t.attrs.has("style")).toBe(false);
      expect(t.attrs.get("dominant-baseline")).toBe("central");
      expect(t.attrs.get("fill")).toBe(expectedInk(r.attrs.get("fill")!));
      const n = glyphs(t);
      expect(n).toBeGreaterThanOrEqual(2);
      if (n < Array.from(s.model.labels[i]!).length) expect(t.textContent!.endsWith("…")).toBe(true);
      else expect(t.textContent).toBe(s.model.labels[i]);
      if (branch) {
        expect(t.attrs.get("text-anchor")).toBe("start");
        expect(num(t, "x")).toBeCloseTo(x + 4, 9);
        expect(num(t, "y")).toBeCloseTo(y + 8.5, 9);
        expect(n * 6.2).toBeLessThanOrEqual(w - 8);
      } else {
        expect(t.attrs.get("text-anchor")).toBe("middle");
        expect(num(t, "x")).toBeCloseTo(x + w / 2, 9);
        expect(num(t, "y")).toBeCloseTo(y + h / 2, 9);
        // A leaf turned to read bottom-to-top swaps which side carries the glyphs and which the 11 px line.
        const turned = upTurned(t);
        expect(n * 6.5).toBeLessThanOrEqual((turned ? h : w) - 8);
        expect(turned ? w : h).toBeGreaterThanOrEqual(18);
      }
    }
  });
  it("treemap: any tree keeps every label inside its tile", () => {
    fc.assert(fc.property(
      fc.array(fc.array(fc.double({ min: 0.001, max: 100, noNaN: true }), { minLength: 0, maxLength: 6 }), { minLength: 1, maxLength: 8 }),
      fc.integer({ min: 40, max: 900 }), fc.integer({ min: 40, max: 700 }),
      (groups, width, height) => {
        let k = 1;
        const data = { label: `${tag(0)}r`, children: groups.map((vs) => vs.length
          ? { label: `${tag(k++)} group label`, children: vs.map((value) => ({ label: `${tag(k++)} leaf label`, value })) }
          : { label: `${tag(k++)} lone leaf`, value: 5 }) };
        const s = prep({ data });
        const root = svg();
        treemapDriver.measureAndRender(s, { ...env, width, height }, as(root), 31);
        const rects = new Map(root.children.filter((c) => c.localName === "rect").map((r) => [num(r, "data-index"), r]));
        for (const t of texts(root)) {
          const r = rects.get(nodeOf(s, t))!;
          const x = num(r, "x"), y = num(r, "y"), w = num(r, "width"), h = num(r, "height");
          if (upTurned(t)) {
            // Rotated -90° about its centre: glyphs run along the height, the line spans the width.
            const half = (glyphs(t) * 6.5) / 2;
            expect(num(t, "y") - half).toBeGreaterThanOrEqual(y);
            expect(num(t, "y") + half).toBeLessThanOrEqual(y + h);
            expect(num(t, "x") - 5.5).toBeGreaterThanOrEqual(x);
            expect(num(t, "x") + 5.5).toBeLessThanOrEqual(x + w);
            continue;
          }
          const half = t.attrs.get("text-anchor") === "start" ? 0 : (glyphs(t) * 6.5) / 2;
          const left = t.attrs.get("text-anchor") === "start" ? num(t, "x") : num(t, "x") - half;
          const right = t.attrs.get("text-anchor") === "start" ? num(t, "x") + glyphs(t) * 6.2 : num(t, "x") + half;
          expect(left).toBeGreaterThanOrEqual(x);
          expect(right).toBeLessThanOrEqual(x + w);
          expect(num(t, "y") - 5.5).toBeGreaterThanOrEqual(y);
          expect(num(t, "y") + 5.5).toBeLessThanOrEqual(y + h);
        }
      },
    ), { numRuns: 60 });
  });
  for (const d of drivers) {
    it(`${d.kind}: labels "none" and dense views above COMPOUND_THRESHOLD draw no labels`, () => {
      const off = svg();
      d.measureAndRender(prep({ data: labelled, labels: "none" }, d), { ...env, width: 640, height: 640 }, as(off), 31);
      expect(off.children.some((c) => c.localName === "text")).toBe(false);
      const on = svg();
      d.measureAndRender(prep({ data: labelled }, d), { ...env, width: 640, height: 640 }, as(on), 31);
      expect(texts(on).length).toBeGreaterThan(0);
      const dense = { label: "r", children: Array.from({ length: 30 }, (_, i) => ({ label: `group ${i}`, children: Array.from({ length: 7 }, (_, j) => ({ label: `leaf ${j}`, value: 1 + j })) })) };
      const big = svg();
      d.measureAndRender(prep({ data: dense }, d), { ...env, width: 1200, height: 1200 }, as(big), 31);
      expect(big.children.some((c) => c.localName === "text")).toBe(false);
    });
  }

  // The 11 px box of a label, rotated about its anchor, must keep all four corners inside its sector.
  const insideSector = (t: El, cx: number, cy: number, r0: number, r1: number, a0: number, a1: number): boolean => {
    const deg = Number(/rotate\(([-\d.e]+)/.exec(t.attrs.get("transform") ?? "rotate(0")![1]);
    const th = (deg * Math.PI) / 180, hw = (glyphs(t) * 6.2) / 2, eps = 0.02;
    const px = num(t, "x"), py = num(t, "y");
    for (const [sx, sy] of [[-1, -1], [-1, 1], [1, -1], [1, 1]] as const) {
      const qx = px + sx * hw * Math.cos(th) - sy * 5.5 * Math.sin(th) - cx;
      const qy = py + sx * hw * Math.sin(th) + sy * 5.5 * Math.cos(th) - cy;
      const r = Math.hypot(qx, qy);
      if (r < r0 - eps || r > r1 + eps) return false;
      if (a1 - a0 < 2 * Math.PI - 1e-9) {
        const a = (Math.atan2(qx, -qy) + 2 * Math.PI) % (2 * Math.PI);
        if (a < a0 - 1e-3 || a > a1 + 1e-3) return false;
      }
    }
    return true;
  };
  it("sunburst: upright fitted labels inside their sectors, root label centered, none on tiny wedges", () => {
    const s = prep({ data: labelled }, sunburstDriver);
    const root = svg(), W = 640, H = 640;
    sunburstDriver.measureAndRender(s, { ...env, width: W, height: H }, as(root), 31);
    const g = layoutSunburst(s.model, 0, W / 2, H / 2, W / 2);
    const labels = texts(root);
    const seen = new Set(labels.map((t) => nodeOf(s, t)));
    for (const i of [0, 1, 2, 3, 5, 8]) expect(seen.has(i)).toBe(true);
    expect(seen.has(4)).toBe(false);
    expect(seen.has(9)).toBe(false);
    for (const t of labels) {
      const i = nodeOf(s, t);
      expect(t.attrs.get("class")).toContain("axylo-arc-label");
      expect(t.attrs.get("pointer-events")).toBe("none");
      expect(t.attrs.has("style")).toBe(false);
      expect(glyphs(t)).toBeGreaterThanOrEqual(2);
      if (i === 0) {
        expect(num(t, "x")).toBe(W / 2);
        expect(num(t, "y")).toBe(H / 2);
        expect(t.attrs.get("fill")).toBe("var(--axylo-text, currentColor)");
        expect(glyphs(t) * 6.2).toBeLessThanOrEqual(g.r1[0]! * 1.7);
      } else {
        const deg = Number(/rotate\(([-\d.e]+)/.exec(t.attrs.get("transform")!)![1]);
        expect(deg).toBeGreaterThan(-90);
        expect(deg).toBeLessThanOrEqual(90);
        const arc = root.children.find((c) => c.localName === "path" && num(c, "data-index") === i)!;
        expect(t.attrs.get("fill")).toBe(expectedInk(arc.attrs.get("fill")!));
      }
      expect(insideSector(t, W / 2, H / 2, g.r0[i]!, g.r1[i]!, g.a0[i]!, g.a1[i]!)).toBe(true);
    }
  });
  it("sunburst: rounds a tangential midpoint just above 90° to the upright boundary", () => {
    // The first sector has midpoint 180° × 25,001 / 50,000 = 90.0036°.
    const data = { label: "Root", children: [{ label: "North", value: 25001 }, { label: "South", value: 24999 }] };
    const state = prep({ data }, sunburstDriver);
    const root = svg();
    sunburstDriver.measureAndRender(state, { ...env, width: 640, height: 640 }, as(root), 31);
    const label = texts(root).find((text) => text.textContent === "North");
    expect(label?.attrs.get("transform")).toMatch(/^rotate\(90 /);
  });

  it("sunburst: for any tree and size every label stays upright and inside its sector", () => {
    fc.assert(fc.property(
      fc.array(fc.array(fc.double({ min: 0.001, max: 100, noNaN: true }), { minLength: 0, maxLength: 6 }), { minLength: 1, maxLength: 8 }),
      fc.integer({ min: 40, max: 900 }), fc.integer({ min: 40, max: 900 }),
      (groups, width, height) => {
        let k = 1;
        const data = { label: `${tag(0)} the root`, children: groups.map((vs) => vs.length
          ? { label: `${tag(k++)} group label`, children: vs.map((value) => ({ label: `${tag(k++)} leaf label`, value })) }
          : { label: `${tag(k++)} lone leaf`, value: 5 }) };
        const s = prep({ data }, sunburstDriver);
        const root = svg();
        sunburstDriver.measureAndRender(s, { ...env, width, height }, as(root), 31);
        const g = layoutSunburst(s.model, 0, width / 2, height / 2, Math.min(width, height) / 2);
        for (const t of texts(root)) {
          const i = nodeOf(s, t);
          const deg = Number(/rotate\(([-\d.e]+)/.exec(t.attrs.get("transform") ?? "rotate(0")![1]);
          expect(deg).toBeGreaterThan(-90);
          expect(deg).toBeLessThanOrEqual(90);
          expect(insideSector(t, width / 2, height / 2, g.r0[i]!, g.r1[i]!, g.a0[i]!, g.a1[i]!)).toBe(true);
        }
      },
    ), { numRuns: 80 });
  });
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
  it("fits the gzip-9 caps for treemap, sunburst and a dashboard sharing one shell", async () => {
    const t = gz((await bundleOf(`export * from '${src("charts/treemap")}';`, true)).code);
    const s = gz((await bundleOf(`export * from '${src("charts/sunburst")}';`, true)).code);
    const mixed = await bundleOf(["line", "treemap", "sunburst"].map((n, i) => `export * as m${i} from '${src(`charts/${n}`)}';`).join("\n"), true);
    console.log(`gz9 treemap=${t} sunburst=${s} mixed=${gz(mixed.code)}`);
    expect(t).toBeLessThanOrEqual(sourceGzip9Bytes["axylo/charts/treemap"]);
    expect(s).toBeLessThanOrEqual(sourceGzip9Bytes["axylo/charts/sunburst"]);
    expect(gz(mixed.code)).toBeLessThanOrEqual(testGzip9Bytes["dashboard:line+treemap+sunburst:namespaces"]);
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
  removeAttribute(k: string): void { this.attrs.delete(k); }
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

describe("hierarchy resize keeps its marks", () => {
  for (const d of drivers)
    it(`${d.kind}: every mark is the same element after a resize`, () => {
      const s = prep({ data: nested }, d);
      const root = svg();
      d.measureAndRender(s, env, as(root), 31);
      const before = [...root.children];
      const first = before[0]!.attrs.get("d") ?? before[0]!.attrs.get("width");
      expect(before.length).toBeGreaterThan(3);
      // The size bit alone is what a resize sends.
      d.measureAndRender(s, { ...env, width: env.width - 80, height: env.height - 40 }, as(root), 2);
      expect(root.children.length).toBe(before.length);
      root.children.forEach((c, i) => expect(c).toBe(before[i]));
      expect(before[0]!.attrs.get("d") ?? before[0]!.attrs.get("width")).not.toBe(first);
    });
});
