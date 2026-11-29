// axylo/charts/tree: tidy tree, dendrogram and icicle on axylo/shell; shares the typed-array hierarchy engine.
import type {
  AnyFeature, CapabilitiesOf, DiagnosticSink, FeatureIdCheck, KeyboardReading, LookupIndex, MountOptions,
  NavigationKey, NavigationResult, Prepared, ShellChart, ShellHost, TablePage,
} from "../shell/contracts.js";
import { mount } from "../shell/index.js";
import type { NumberText, TableDriver } from "../shell/runtime.js";
import { childAt, childCount, ratio } from "../hierarchy/tree.js";
import {
  DIRTY_PAINT, SEPARATOR, colorSlots, fillForSlot, hierarchyPoint, hierarchySummary, isEmptyView,
  prepareHierarchy, prepareSvg, renderEmpty, type HierarchyOptions, type HierarchyPoint, type HierarchyState,
} from "./hierarchy-core.js";
import { pageOf, report } from "./basic-core.js";
import { finite, numberFormat } from "./polar-core.js";

export type TreeLayout = "tree" | "dendrogram" | "icicle";
export type TreeOrientation = "horizontal" | "vertical" | "radial";
export interface TreeOptions extends HierarchyOptions {
  readonly layout?: TreeLayout;
  /** Defaults to horizontal; icicle accepts horizontal or vertical (radial falls back to vertical). */
  readonly orientation?: TreeOrientation;
}
export type TreePoint = HierarchyPoint;
export interface TreeState extends HierarchyState<TreeOptions> {
  readonly sink: DiagnosticSink;
  /** Rendered marks, read only by the lazy lookup: circle centres or tile boxes, NaN where nothing was drawn. */
  geometry: { readonly a: Float64Array; readonly b: Float64Array; readonly c: Float64Array; readonly d: Float64Array } | null;
}

const PAD = 24;
const RADIUS = 4;
const LABEL_LIMIT = 300;
const EDGE_INK = "var(--axylo-ink-muted, #555555)";
const INK = "var(--axylo-ink, #1f2937)";
const NODE_FILL = "var(--axylo-series-1, var(--axylo-default-series-1, #1f77b4))";
const TURN = 6.283185307179586;
let clipSeq = 0;

const layoutOf = (o: TreeOptions): TreeLayout => o.layout ?? "tree";
const orientationOf = (o: TreeOptions): TreeOrientation => {
  const r = o.orientation ?? (layoutOf(o) === "icicle" ? "vertical" : "horizontal");
  return layoutOf(o) === "icicle" && r === "radial" ? "vertical" : r;
};

function prepareTree(options: TreeOptions, sink: DiagnosticSink, previous?: TreeState): Prepared<TreeState> {
  const prepared = prepareHierarchy(options, sink, previous);
  if (!prepared.ok) return prepared;
  // Every mode draws the whole tree; drilling is not part of these layouts, so the root stays at 0.
  const state: TreeState = Object.assign(prepared.state, { sink, geometry: null, rootIndex: 0 });
  return { ok: true, state, dirty: prepared.dirty };
}

/** Breadth in leaf units (tidy leaf order: parents centre over their first and last child). */
function breadthOf(m: TreeState["model"]): { pos: Float64Array; leaves: number } {
  const n = m.count, pos = new Float64Array(n);
  let leaves = 0;
  const stack = new Int32Array(n);
  let top = 0;
  const order = new Int32Array(n);
  let k = 0;
  if (n) stack[top++] = 0;
  while (top) {
    const i = stack[--top]!;
    order[k++] = i;
    const c = childCount(m, i);
    if (!c) pos[i] = leaves++;
    for (let j = c - 1; j >= 0; j--) stack[top++] = childAt(m, i, j);
  }
  for (let q = k - 1; q >= 0; q--) {
    const i = order[q]!, c = childCount(m, i);
    if (c) pos[i] = (pos[childAt(m, i, 0)]! + pos[childAt(m, i, c - 1)]!) / 2;
  }
  return { pos, leaves };
}

function renderTree(state: TreeState, env: { readonly width: number; readonly height: number }, svg: SVGSVGElement, dirtyMask: number): void {
  if ((dirtyMask & DIRTY_PAINT) === 0 && state.geometry !== null) return;
  const m = state.model, n = m.count, layout = layoutOf(state.options), orient = orientationOf(state.options);
  const el = prepareSvg(svg, env.width, env.height);
  const a = new Float64Array(n).fill(NaN), b = new Float64Array(n).fill(NaN), c = new Float64Array(n), d = new Float64Array(n);
  state.geometry = { a, b, c, d };
  const w = env.width - 2 * PAD, h = env.height - 2 * PAD;
  if (n === 0 || (layout === "icicle" && isEmptyView(m, 0))) return renderEmpty(svg, env.width, env.height, el);
  if (!(w > 0 && h > 0)) {
    report(state.sink, { code: "AX142", severity: "hint" }, __DEV__ ? "The plot is too small to draw the tree." : "");
    return;
  }
  const slots = colorSlots(m, 0, n);
  const labels = n <= LABEL_LIMIT;
  if (layout === "icicle") {
    // Partition by the parser's scaled ratio so totals beyond the float range still split exactly.
    const start = new Float64Array(n), size = new Float64Array(n);
    size[0] = 1;
    const bands = m.maxDepth + 1;
    const vertical = orient === "vertical";
    const breadthSpan = vertical ? w : h, depthSpan = (vertical ? h : w) / bands;
    const clipPrefix = `axylo-ic-${++clipSeq}-`;
    let defs: SVGElement | null = null;
    for (let i = 0; i < n; i++) {
      let at = start[i]!;
      for (let j = 0, cc = childCount(m, i); j < cc; j++) {
        const ch = childAt(m, i, j), r = ratio(m, ch, 0) ?? 0;
        start[ch] = at;
        size[ch] = r > 0 ? r : 0;
        at += size[ch]!;
      }
      if (!(size[i]! > 0)) continue;
      const x0 = start[i]! * breadthSpan, len = size[i]! * breadthSpan, y0 = m.depth[i]! * depthSpan;
      const x = PAD + (vertical ? x0 : y0), y = PAD + (vertical ? y0 : x0);
      const bw = vertical ? len : depthSpan, bh = vertical ? depthSpan : len;
      a[i] = x; b[i] = y; c[i] = bw; d[i] = bh;
      svg.insertBefore(el("rect", {
        x, y, width: bw, height: bh, fill: fillForSlot(slots[i]!), stroke: SEPARATOR, "stroke-width": 1,
        "data-index": i, class: "axylo-tile axylo-bar",
      }), null);
      const label = m.labels[i]!;
      // Fit-gated and clipped to its exact tile box so proportional fonts can never spill across tiles.
      if (labels && bw > label.length * 6.5 + 6 && bh >= 14) {
        if (!defs) { defs = el("defs", {}); svg.insertBefore(defs, svg.firstChild); }
        const cid = `${clipPrefix}${i}`;
        const cp = el("clipPath", { id: cid });
        cp.insertBefore(el("rect", { x, y, width: bw, height: bh }), null);
        defs.insertBefore(cp, null);
        const t = el("text", { x: x + 3, y: y + 11, fill: INK, "font-size": 11, "clip-path": `url(#${cid})`, class: "axylo-label" });
        t.textContent = label;
        svg.insertBefore(t, null);
      }
    }
    return;
  }
  const { pos, leaves } = breadthOf(m);
  const depthMax = Math.max(1, m.maxDepth);
  const radial = orient === "radial";
  let leftPad = PAD, rightPad = PAD;
  if (orient === "horizontal" && labels) {
    let maxLeaf = 0;
    for (let i = 0; i < n; i++) if (childCount(m, i) === 0) maxLeaf = Math.max(maxLeaf, m.labels[i]!.length);
    const rootLen = layout === "dendrogram" ? 0 : m.labels[0]!.length;
    rightPad = Math.max(PAD, Math.min(Math.floor(env.width * 0.35), Math.ceil(maxLeaf * 6.5 + 14)));
    leftPad = Math.max(PAD, Math.min(Math.floor(env.width * 0.25), Math.ceil(rootLen * 6.5 + 14)));
    if (env.width - leftPad - rightPad <= 0) ((leftPad = PAD), (rightPad = PAD));
  }
  const hw = env.width - leftPad - rightPad;
  const cx = PAD + w / 2, cy = PAD + h / 2, rMax = Math.min(w, h) / 2;
  const rad = radial ? new Float64Array(n) : null;
  const ang = radial ? new Float64Array(n) : null;
  for (let i = 0; i < n; i++) {
    const leaf = childCount(m, i) === 0;
    const dep = (layout === "dendrogram" && leaf ? m.maxDepth : m.depth[i]!) / depthMax;
    const br = leaves > 1 ? pos[i]! / (leaves - 1) : 0.5;
    if (radial) {
      const r = dep * rMax;
      const th = br * TURN * (leaves > 1 ? (leaves - 1) / leaves : 1);
      rad![i] = r; ang![i] = th;
      a[i] = cx + r * Math.sin(th);
      b[i] = cy - r * Math.cos(th);
    } else if (orient === "vertical") {
      a[i] = PAD + br * w; b[i] = PAD + dep * h;
    } else {
      a[i] = leftPad + dep * hw; b[i] = PAD + br * h;
    }
    c[i] = RADIUS;
  }
  let path = "";
  for (let i = 1; i < n; i++) {
    const p = m.parent[i]!;
    const px = a[p]!, py = b[p]!, x = a[i]!, y = b[i]!;
    if (radial) {
      const rp = rad![p]!, rc = rad![i]!, ap = ang![p]!, ac = ang![i]!;
      if (layout === "dendrogram") {
        if (rp > 0) {
          const ax = cx + rp * Math.sin(ac), ay = cy - rp * Math.cos(ac);
          const diff = ac - ap;
          const large = Math.abs(diff) > Math.PI ? 1 : 0, sweep = diff >= 0 ? 1 : 0;
          path += `M${px},${py}A${rp},${rp} 0 ${large} ${sweep} ${ax},${ay}L${x},${y}`;
        } else path += `M${px},${py}L${x},${y}`;
      } else {
        const rm = (rp + rc) / 2;
        const c1x = cx + rm * Math.sin(ap), c1y = cy - rm * Math.cos(ap);
        const c2x = cx + rm * Math.sin(ac), c2y = cy - rm * Math.cos(ac);
        path += `M${px},${py}C${c1x},${c1y} ${c2x},${c2y} ${x},${y}`;
      }
    }
    else if (layout === "dendrogram") path += orient === "vertical" ? `M${px},${py}H${x}V${y}` : `M${px},${py}V${y}H${x}`;
    else if (orient === "vertical") { const my = (py + y) / 2; path += `M${px},${py}C${px},${my} ${x},${my} ${x},${y}`; }
    else { const mx = (px + x) / 2; path += `M${px},${py}C${mx},${py} ${mx},${y} ${x},${y}`; }
  }
  if (path) svg.insertBefore(el("path", { d: path, fill: "none", stroke: EDGE_INK, "stroke-width": 1, class: "axylo-edge axylo-line" }), null);
  for (let i = 0; i < n; i++) {
    svg.insertBefore(el("circle", {
      cx: a[i]!, cy: b[i]!, r: RADIUS, fill: i ? fillForSlot(slots[i]!) : NODE_FILL, stroke: SEPARATOR,
      "data-index": i, class: "axylo-node axylo-point",
    }), null);
    const leaf = childCount(m, i) === 0;
    if (!labels || (layout === "dendrogram" && !leaf)) continue;
    const t = el("text", {
      x: a[i]! + (orient === "horizontal" ? (leaf ? 7 : -7) : 0),
      y: b[i]! + (orient === "horizontal" ? 4 : leaf ? 16 : -8),
      "text-anchor": orient === "horizontal" ? (leaf ? "start" : "end") : "middle",
      fill: INK, "font-size": 11, class: "axylo-label",
    });
    t.textContent = m.labels[i]!;
    svg.insertBefore(t, null);
  }
}

function readTree(state: TreeState, i: number): KeyboardReading<TreePoint> | null {
  const r = hierarchyPoint(state, i);
  if (!r) return null;
  const kids = childCount(state.model, i);
  return { ...r, text: `${r.text.slice(0, -1)}, depth ${r.point.depth}, ${kids} ${kids === 1 ? "child" : "children"}.` };
}

/** Right/Down go into the first child or on to the next sibling; Left/Up go to the parent or previous sibling. */
function navigateTreeNodes(state: TreeState, current: number, key: NavigationKey): NavigationResult {
  const m = state.model, n = m.count;
  if (!n) return -1;
  const i = Number.isInteger(current) && current >= 0 && current < n ? current : 0;
  const p = m.parent[i]!, s = m.sibling[i]!, kids = childCount(m, i);
  const next = p >= 0 && s + 1 < childCount(m, p) ? childAt(m, p, s + 1) : -1;
  const prev = p >= 0 && s > 0 ? childAt(m, p, s - 1) : -1;
  switch (key) {
    case "Home": return 0;
    case "End": return n - 1;
    case "ArrowRight": return kids ? childAt(m, i, 0) : next >= 0 ? next : i;
    case "ArrowDown": return next >= 0 ? next : kids ? childAt(m, i, 0) : i;
    case "ArrowLeft": return p >= 0 ? p : i;
    case "ArrowUp": return prev >= 0 ? prev : p >= 0 ? p : i;
    case "Enter":
    case " ": return { focus: i, select: true };
    default: return i;
  }
}

function treeTable(state: TreeState, page: number, pageSize: number, format?: NumberText): TablePage {
  const m = state.model, f = numberFormat(state.options.locale);
  return pageOf(["Node", "Parent", "Depth", "Value"], m.count, page, pageSize, (i) => {
    const p = m.parent[i]!, v = m.value[i]!;
    return [m.labels[i]!, p >= 0 ? m.labels[p]! : "", format ? format(m.depth[i]!) : String(m.depth[i]!), format ? format(v) : finite(v) ? f.format(v) : "—"];
  });
}

function treeLookup(state: TreeState): LookupIndex {
  return {
    hit(x, y) {
      const g = state.geometry;
      if (!g) return null;
      const icicle = layoutOf(state.options) === "icicle";
      // Preorder puts descendants after ancestors, so the last match is the deepest mark under the pointer.
      let found = -1, best = Infinity;
      for (let i = 0; i < g.a.length; i++) {
        const gx = g.a[i]!, gy = g.b[i]!;
        if (gx !== gx) continue;
        if (icicle) {
          if (x >= gx && x <= gx + g.c[i]! && y >= gy && y <= gy + g.d[i]!) found = i;
        } else {
          const dist = Math.hypot(x - gx, y - gy);
          if (dist <= g.c[i]! && dist < best) ((best = dist), (found = i));
        }
      }
      return found < 0 ? null : { index: found, distance: icicle ? 0 : best };
    },
  };
}

export const treeDriver: TableDriver<TreeOptions, TreeState, TreePoint> = {
  kind: "tree",
  prepare: prepareTree,
  measureAndRender: renderTree,
  summary: (state) => hierarchySummary(({ tree: "Tree", dendrogram: "Dendrogram", icicle: "Icicle" } as const)[layoutOf(state.options)], state),
  readPoint: readTree,
  navigate: navigateTreeNodes,
  table: treeTable,
  createLookup: treeLookup,
};

export type TreeHost = ShellHost<TreeOptions, TreePoint>;
type TreeFeature = AnyFeature<TreeHost>;
type TreeExtra<F extends readonly unknown[] | undefined> = Omit<MountOptions<TreeOptions, F>, "options">;

/** Mounts a tidy tree; the same two overloads as `line()`, so capabilities are promised only for fixed lists. */
export function tree<const Features extends readonly TreeFeature[]>(
  element: HTMLElement, options: TreeOptions, extra: TreeExtra<Features & FeatureIdCheck<Features>> & { readonly features: Features & FeatureIdCheck<Features> },
): ShellChart<TreeOptions, TreePoint, CapabilitiesOf<Features>>;
export function tree<const Features extends readonly TreeFeature[] | undefined = undefined>(
  element: HTMLElement, options: TreeOptions, extra?: TreeExtra<Features & FeatureIdCheck<NonNullable<Features>>>,
): ShellChart<TreeOptions, TreePoint>;
export function tree(element: HTMLElement, options: TreeOptions, extra?: TreeExtra<readonly TreeFeature[] | undefined>): ShellChart<TreeOptions, TreePoint> {
  return mount(element, treeDriver, { ...extra, options: { ...options } });
}

/** A tree with every leaf on the deepest level. */
export function dendrogram<const Features extends readonly TreeFeature[]>(
  element: HTMLElement, options: TreeOptions, extra: TreeExtra<Features & FeatureIdCheck<Features>> & { readonly features: Features & FeatureIdCheck<Features> },
): ShellChart<TreeOptions, TreePoint, CapabilitiesOf<Features>>;
export function dendrogram<const Features extends readonly TreeFeature[] | undefined = undefined>(
  element: HTMLElement, options: TreeOptions, extra?: TreeExtra<Features & FeatureIdCheck<NonNullable<Features>>>,
): ShellChart<TreeOptions, TreePoint>;
export function dendrogram(element: HTMLElement, options: TreeOptions, extra?: TreeExtra<readonly TreeFeature[] | undefined>): ShellChart<TreeOptions, TreePoint> {
  return mount(element, treeDriver, { ...extra, options: { ...options, layout: "dendrogram" } });
}

/** A partition: one band per depth, each node's breadth proportional to its subtree value. */
export function icicle<const Features extends readonly TreeFeature[]>(
  element: HTMLElement, options: TreeOptions, extra: TreeExtra<Features & FeatureIdCheck<Features>> & { readonly features: Features & FeatureIdCheck<Features> },
): ShellChart<TreeOptions, TreePoint, CapabilitiesOf<Features>>;
export function icicle<const Features extends readonly TreeFeature[] | undefined = undefined>(
  element: HTMLElement, options: TreeOptions, extra?: TreeExtra<Features & FeatureIdCheck<NonNullable<Features>>>,
): ShellChart<TreeOptions, TreePoint>;
export function icicle(element: HTMLElement, options: TreeOptions, extra?: TreeExtra<readonly TreeFeature[] | undefined>): ShellChart<TreeOptions, TreePoint> {
  return mount(element, treeDriver, { ...extra, options: { ...options, layout: "icicle" } });
}
