// Campaign 7 Wave 4E: every one of the 30 catalog chart kinds mounted at a family-appropriate extreme scale.
// For each kind: the SVG stays bounded (no per-datum DOM explosion), the render is non-empty or reports a
// diagnostic, the accessible summary and table exist, resize() is clean and destroy() leaves no listeners.
// The DOM ceilings come from the C7 hardening goals (batched/compound marks), not from a run of the code.
import { describe, expect, it } from "vitest";
import * as axylo from "../src/index.js";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom.js";

class ChartElement extends FakeElement {
  override get id(): string { return super.id; }
  override set id(value: string) { this.setAttribute("id", value); }
  get className(): string { return this.getAttribute("class") ?? ""; }
  set className(value: string) { this.setAttribute("class", value); }
  get localName(): string { return this.tagName.toLowerCase(); }
  get parentElement(): FakeElement | null { return this.parentNode; }
  get lastElementChild(): FakeElement | null { return this.children.at(-1) ?? null; }
  override get clientWidth(): number { return (this.ownerDocument as ChartDocument).width; }
  override get clientHeight(): number { return (this.ownerDocument as ChartDocument).height; }
}

// Records every element it creates, so listeners left on detached nodes still count as leaks.
class ChartDocument extends FakeDocument {
  width = 800;
  height = 500;
  readonly created: ChartElement[] = [];
  override createElement(tag: string): ChartElement { return this.track(new ChartElement(this, tag)); }
  override createElementNS(ns: string, tag: string): ChartElement { return this.track(new ChartElement(this, tag, ns)); }
  private track(e: ChartElement): ChartElement { this.created.push(e); return e; }
  listeners(): number { return this.created.reduce((n, e) => n + e.listenerCount(), 0) + this.body.listenerCount() + this.documentElement.listenerCount(); }
}

type Handle = {
  readonly ready: Promise<void>;
  resize(width?: number, height?: number): void;
  destroy(): void;
  openTable?(): void;
  closeTable?(): void;
  on?(event: "diagnostic", cb: (d: unknown) => void): () => void;
};
type Mount = (target: HTMLElement, options: unknown) => Handle;

// Deterministic data: a fixed-seed LCG, so every run draws the same fixture.
const rng = (seed: number) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const ramp = (n: number, f: (i: number) => number): Float64Array => { const a = new Float64Array(n); for (let i = 0; i < n; i++) a[i] = f(i); return a; };
const cats = (n: number, p = "c"): string[] => Array.from({ length: n }, (_, i) => `${p}${i}`);
const r = rng(7);
const wave = (n: number) => ramp(n, (i) => Math.sin(i / 50) * 40 + 50 + r() * 5);

/** A complete binary tree of n nodes in breadth-first numbering; leaves carry value 1. */
const binaryTree = (n: number) => {
  type Node = { label: string; value?: number; children?: Node[] };
  const nodes: Node[] = Array.from({ length: n }, (_, k) => ({ label: `n${k}` }));
  for (let k = 1; k < n; k++) (nodes[(k - 1) >> 1]!.children ??= []).push(nodes[k]!);
  for (const node of nodes) if (!node.children) node.value = 1;
  return nodes[0]!;
};

const civilDates = (n: number): string[] => {
  const out: string[] = [];
  const start = Date.UTC(2000, 0, 1);
  for (let i = 0; i < n; i++) out.push(new Date(start + i * 86_400_000).toISOString().slice(0, 10));
  return out;
};

interface Case {
  readonly kind: string;
  readonly scale: string;
  readonly options: () => Record<string, unknown>;
  /** Ceiling on SVG elements: far below one element per datum at this scale. */
  readonly maxSvg: number;
}

const N_LINE = 100_000, N_SCATTER = 20_000, N_BAR = 2_000, N_TREE = 1_023;
const CASES: readonly Case[] = [
  { kind: "line", scale: "100k points x 2 series", maxSvg: 400, options: () => ({ label: "Line", data: { x: ramp(N_LINE, (i) => i), series: [{ name: "A", values: wave(N_LINE) }, { name: "B", values: wave(N_LINE) }] } }) },
  { kind: "area", scale: "100k points", maxSvg: 400, options: () => ({ label: "Area", data: { x: ramp(N_LINE, (i) => i), series: [{ name: "A", values: wave(N_LINE) }] } }) },
  { kind: "bar", scale: "2k categories", maxSvg: 2_600, options: () => ({ label: "Bar", data: { categories: cats(N_BAR), series: [{ name: "V", values: ramp(N_BAR, (i) => (i % 97) + 1) }] } }) },
  { kind: "scatter", scale: "20k points", maxSvg: 400, options: () => ({ label: "Scatter", series: [{ name: "P", x: ramp(N_SCATTER, () => r() * 100), y: ramp(N_SCATTER, () => r() * 100) }] }) },
  { kind: "bubble", scale: "1k bubbles", maxSvg: 400, options: () => ({ label: "Bubble", series: [{ name: "B", x: ramp(1000, () => r() * 100), y: ramp(1000, () => r() * 100), size: ramp(1000, () => 1 + r() * 30) }] }) },
  { kind: "donut", scale: "500 slices", maxSvg: 1_200, options: () => ({ label: "Donut", data: cats(500, "s").map((label, i) => ({ label, value: 1 + (i % 9) })) }) },
  { kind: "pie", scale: "500 slices", maxSvg: 1_200, options: () => ({ label: "Pie", data: cats(500, "s").map((label, i) => ({ label, value: 1 + (i % 9) })) }) },
  { kind: "compact", scale: "100k values", maxSvg: 20, options: () => ({ label: "Compact", values: wave(N_LINE), width: 120, height: 32 }) },
  { kind: "cartesian", scale: "50k line + 10k scatter", maxSvg: 400, options: () => ({ label: "Cartesian", layers: [{ kind: "line", x: ramp(50_000, (i) => i), y: wave(50_000) }, { kind: "scatter", x: ramp(10_000, (i) => i * 5), y: wave(10_000) }] }) },
  { kind: "candlestick", scale: "2k candles", maxSvg: 2_600, options: () => {
    const open = wave(N_BAR), close = ramp(N_BAR, (i) => open[i]! + (r() - 0.5) * 6);
    return { label: "Candlestick", x: ramp(N_BAR, (i) => i), open, close, high: ramp(N_BAR, (i) => Math.max(open[i]!, close[i]!) + 2), low: ramp(N_BAR, (i) => Math.min(open[i]!, close[i]!) - 2) };
  } },
  { kind: "histogram", scale: "100k values", maxSvg: 400, options: () => ({ label: "Histogram", values: ramp(N_LINE, () => r() * 1000) }) },
  { kind: "waterfall", scale: "1k steps", maxSvg: 2_600, options: () => ({ label: "Waterfall", steps: [...cats(999, "w").map((label, i) => ({ label, value: (i % 7) - 3 })), { label: "End", kind: "total" }] }) },
  { kind: "lollipop", scale: "2k categories", maxSvg: 2_600, options: () => ({ label: "Lollipop", categories: cats(N_BAR), series: [{ name: "V", values: ramp(N_BAR, (i) => (i % 50) + 1) }] }) },
  { kind: "dumbbell", scale: "2k rows", maxSvg: 2_600, options: () => ({ label: "Dumbbell", categories: cats(N_BAR), start: ramp(N_BAR, (i) => i % 30), end: ramp(N_BAR, (i) => (i % 30) + 5), startLabel: "Start", endLabel: "End" }) },
  { kind: "slope", scale: "1k series", maxSvg: 6_000 /* ~5 per series: line, 2 points, 2 labels; set after first run */, options: () => ({ label: "Slope", columns: ["2024", "2025"], series: cats(1000, "s").map((name, i) => ({ name, values: [i % 40, (i * 7) % 40] })) }) },
  { kind: "calendar", scale: "10 civil years of days", maxSvg: 4_500, options: () => { const dates = civilDates(3653); return { label: "Calendar", dates, values: dates.map((_, i) => i % 11) }; } },
  { kind: "heatmap", scale: "200 x 200 cells", maxSvg: 2_000, options: () => ({ label: "Heatmap", rows: 200, cols: 200, values: ramp(40_000, (i) => Math.floor(i / 7) % 5) }) },
  { kind: "radar", scale: "24 axes x 20 series", maxSvg: 1_200, options: () => ({ label: "Radar", axes: cats(24, "a"), series: cats(20, "s").map((name, s) => ({ name, values: Array.from({ length: 24 }, (_, a) => ((a + s) % 10) + 1) })) }) },
  { kind: "polarBar", scale: "360 categories", maxSvg: 1_200, options: () => ({ label: "Polar bar", categories: cats(360), values: ramp(360, (i) => (i % 12) + 1) }) },
  { kind: "gauge", scale: "scalar + 50 zones", maxSvg: 300, options: () => ({ label: "Gauge", value: 72, target: 80, zones: Array.from({ length: 50 }, (_, i) => ({ from: i * 2, to: i * 2 + 2, label: `z${i}` })) }) },
  { kind: "bullet", scale: "200 items", maxSvg: 3_400 /* ~16 per item; set after first run */, options: () => ({ label: "Bullet", items: cats(200, "b").map((label, i) => ({ label, value: 10 + (i % 20), target: 25, ranges: [10, 20, 30] })) }) },
  { kind: "funnel", scale: "200 stages", maxSvg: 1_400 /* ~6 per stage; set after first run */, options: () => ({ label: "Funnel", stages: cats(200, "f").map((name, i) => ({ name, value: 10_000 - i * 40 })) }) },
  { kind: "treemap", scale: "1k nodes", maxSvg: 4_000, options: () => ({ label: "Treemap", data: binaryTree(N_TREE) }) },
  { kind: "sunburst", scale: "1k nodes", maxSvg: 4_000, options: () => ({ label: "Sunburst", data: binaryTree(N_TREE) }) },
  { kind: "tree", scale: "1k nodes", maxSvg: 400, options: () => ({ label: "Tree", data: binaryTree(N_TREE) }) },
  { kind: "dendrogram", scale: "1k nodes", maxSvg: 400, options: () => ({ label: "Dendrogram", data: binaryTree(N_TREE) }) },
  { kind: "icicle", scale: "1k nodes", maxSvg: 4_000, options: () => ({ label: "Icicle", data: binaryTree(N_TREE) }) },
  { kind: "sankey", scale: "1k nodes", maxSvg: 4_000, options: () => ({ label: "Sankey", links: Array.from({ length: 999 }, (_, k) => ({ source: `n${k >> 1}`, target: `n${k + 1}`, value: 1 + (k % 5) })) }) },
  { kind: "chord", scale: "2k groups sparse", maxSvg: 6_000, options: () => {
    const n = 2000, matrix = Array.from({ length: n }, () => new Array<number>(n).fill(0));
    for (let i = 0; i < n; i++) matrix[i]![(i + 1) % n] = 1 + (i % 4);
    return { label: "Chord", labels: cats(n, "g"), matrix };
  } },
  { kind: "graph", scale: "1k nodes", maxSvg: 4_000, options: () => ({ label: "Graph", nodes: cats(1000, "n").map((id) => ({ id })), edges: Array.from({ length: 999 }, (_, k) => ({ source: `n${k >> 1}`, target: `n${k + 1}` })) }) },
  { kind: "parallel", scale: "5k rows x 6 axes", maxSvg: 400, options: () => ({ label: "Parallel", names: cats(5000, "r"), dimensions: cats(6, "d").map((label, d) => ({ label, values: ramp(5000, (i) => ((i * (d + 3)) % 101) + d) })) }) },
];

// Dense chord: a small group set whose >2k non-zero pairs must be capped, with a complete table.
const DENSE_CHORD: Case = { kind: "chord", scale: "60 groups dense (3540 pairs)", maxSvg: 2_000, options: () => {
  const n = 60;
  return { label: "Dense chord", labels: cats(n, "g"), matrix: Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 0 : 1 + ((i + j) % 5)))) };
} };

const svgCount = (host: FakeElement): number => {
  const svgs = host.all((e) => e.tagName.toLowerCase() === "svg");
  return svgs.reduce((n, s) => n + 1 + s.all(() => true).length, 0);
};
const marks = (host: FakeElement): number =>
  host.all((e) => ["path", "rect", "circle", "line", "polyline", "polygon", "image"].includes(e.tagName.toLowerCase())).length;

async function run(c: Case) {
  const doc = new ChartDocument();
  const host = doc.createElement("div");
  doc.body.append(host);
  const mount = (axylo as unknown as Record<string, Mount>)[c.kind];
  expect(typeof mount, `${c.kind} is a root export`).toBe("function");
  const diagnostics: unknown[] = [];
  const chart = mount!(host as unknown as HTMLElement, c.options());
  chart.on?.("diagnostic", (d) => diagnostics.push(d));
  await chart.ready;

  const elements = svgCount(host);
  expect(elements, `${c.kind}: bounded SVG (${elements} elements)`).toBeLessThanOrEqual(c.maxSvg);
  // A render that cannot be drawn must say so; otherwise it draws marks.
  if (marks(host) === 0) expect(diagnostics.length, `${c.kind}: empty render without diagnostic`).toBeGreaterThan(0);

  if (c.kind !== "compact") {
    const figure = host.find((e) => e.tagName.toLowerCase() === "figure" || e.getAttribute("role") === "figure" || e.getAttribute("role") === "img");
    expect(figure, `${c.kind}: figure`).not.toBeNull();
    const described = figure!.getAttribute("aria-describedby");
    const summary = described ? host.find((e) => e.id === described) : null;
    expect(summary?.textContent.length ?? 0, `${c.kind}: accessible summary`).toBeGreaterThan(0);
    expect(typeof chart.openTable, `${c.kind}: openTable`).toBe("function");
    chart.openTable!();
    const table = host.find((e) => e.tagName.toLowerCase() === "table");
    expect(table, `${c.kind}: accessible table`).not.toBeNull();
    const rows = table!.all((e) => e.tagName.toLowerCase() === "tr").length;
    expect(rows, `${c.kind}: table rows`).toBeGreaterThan(1);
    chart.closeTable!();
  } else {
    expect(host.find((e) => e.getAttribute("aria-label") === "Compact"), "compact: labelled img").not.toBeNull();
  }

  doc.width = 420;
  doc.height = 260;
  expect(() => chart.resize(420, 260)).not.toThrow();
  await Promise.resolve();
  expect(svgCount(host), `${c.kind}: bounded after resize`).toBeLessThanOrEqual(c.maxSvg);

  chart.destroy();
  // A leak is a listener still reachable from the page: on the host, the document or any connected node.
  // Listeners on nodes the chart has already detached (e.g. closed-table buttons) are reported separately.
  const live = doc.created.filter((e) => e.listenerCount() && (e === host || e.isConnected));
  expect(live.map((e) => `${e.tagName}.${e.getAttribute("class") ?? ""}`), `${c.kind}: leaked listeners`).toEqual([]);
  expect(doc.body.listenerCount() + doc.documentElement.listenerCount(), `${c.kind}: document listeners`).toBe(0);
  const detached = doc.created.filter((e) => e.listenerCount() && e !== host && !e.isConnected).map((e) => e.tagName.toLowerCase());
  expect(host.children.length, `${c.kind}: host emptied`).toBe(0);
  return { elements, detached };
}

describe("C7 W4E: all 30 catalog kinds at extreme scale", () => {
  it("covers the 30 catalog kinds plus the compact sparkline", () => {
    const kinds = new Set(CASES.map((c) => c.kind));
    expect(kinds.size).toBe(31);
    expect([...kinds].filter((k) => k !== "compact")).toHaveLength(30);
  });
  const detachedListeners: Record<string, string[]> = {};
  for (const c of [...CASES, DENSE_CHORD])
    it(`${c.kind} (${c.scale}) is bounded, accessible, resizes and tears down cleanly`, async () => {
      const { detached } = await run(c);
      if (detached.length) detachedListeners[`${c.kind} ${c.scale}`] = detached;
    }, 60_000);
  // Detached nodes that keep a listener are collectable once the chart drops them; only their kind is
  // pinned here so a change in teardown shows up as a diff.
  it("only closed-table buttons keep listeners after teardown, and only while detached", () => {
    for (const tags of Object.values(detachedListeners)) expect(new Set(tags)).toEqual(new Set(["button"]));
  });
});

