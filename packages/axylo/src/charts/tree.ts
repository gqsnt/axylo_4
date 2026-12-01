// axylo/charts/tree: tidy tree, dendrogram and icicle on axylo/shell; shares the typed-array hierarchy engine.
import type {
  AnyFeature, CapabilitiesOf, DiagnosticSink, FeatureIdCheck, KeyboardReading, LookupIndex, MountOptions,
  NavigationKey, NavigationResult, Prepared, ShellChart, ShellHost, TablePage,
} from "../shell/contracts.js";
import { mount } from "../shell/index.js";
import type { NumberText, TableDriver } from "../shell/runtime.js";
import { childAt, childCount, ratio } from "../hierarchy/tree.js";
import {
  SEPARATOR, colorSlots, fillForSlot, hierarchyGeometry, hierarchyKeyOf, hierarchyPoint,
  hierarchyResolveKey, hierarchySummary, isEmptyView,
  prepareHierarchy, prepareSvg, renderEmpty, svgAdd, type HierarchyOptions, type HierarchyPoint, type HierarchyState,
} from "./hierarchy-core.js";
import { color, inRange, pageOf, report } from "./basic-core.js";
import { MUTED_INK, TURN, dotFocus, finite, numberFormat, polarPoint, rectFocus } from "./polar-core.js";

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
let clipSeq = 0;

const layoutOf = (o: TreeOptions): TreeLayout => o.layout ?? "tree";
const orientationOf = (o: TreeOptions): TreeOrientation => {
  const ic = layoutOf(o) === "icicle", r = o.orientation ?? (ic ? "vertical" : "horizontal");
  return ic && r === "radial" ? "vertical" : r;
};

function prepareTree(options: TreeOptions, sink: DiagnosticSink, previous?: TreeState): Prepared<TreeState> {
  const prepared = prepareHierarchy(options, sink, previous);
  return prepared.ok ? { ok: true, state: Object.assign(prepared.state, { sink, geometry: null, rootIndex: 0 }), dirty: prepared.dirty } : prepared;
}

/** Breadth in leaf units (tidy leaf order: parents centre over their first and last child). */
function breadthOf(m: TreeState["model"]): { pos: Float64Array; leaves: number } {
  const n = m.count, pos = new Float64Array(n), stack = new Int32Array(n), order = new Int32Array(n);
  let leaves = 0, top = n ? 1 : 0, k = 0;
  while (top) {
    const i = stack[--top]!, c = childCount(m, i);
    order[k++] = i;
    if (!c) pos[i] = leaves++;
    for (let j = c - 1; j >= 0; j--) stack[top++] = childAt(m, i, j);
  }
  while (k--) {
    const i = order[k]!, c = childCount(m, i);
    if (c) pos[i] = (pos[childAt(m, i, 0)]! + pos[childAt(m, i, c - 1)]!) / 2;
  }
  return { pos, leaves };
}

function renderTree(state: TreeState, env: { readonly width: number; readonly height: number }, svg: SVGSVGElement, dirtyMask: number): void {
  if (!(dirtyMask & 3) && state.geometry) return;
  const m = state.model, n = m.count, layout = layoutOf(state.options), orient = orientationOf(state.options);
  prepareSvg(svg, env.width, env.height);
  const a = new Float64Array(n).fill(NaN), b = new Float64Array(n).fill(NaN), c = new Float64Array(n), d = new Float64Array(n);
  state.geometry = { a, b, c, d };
  state.plot = null;
  const w = env.width - 2 * PAD, h = env.height - 2 * PAD;
  if (!n || (layout === "icicle" && isEmptyView(m, 0))) return renderEmpty(svg, env.width, env.height);
  if (!(w > 0 && h > 0 && finite(env.width + env.height)))
    return report(state.sink, { code: "AX142", severity: "hint" }, __DEV__ ? "The plot is too small to draw the tree." : "");
  state.plot = { left: PAD, top: PAD, width: w, height: h };
  const slots = colorSlots(m, 0, n), labels = n <= LABEL_LIMIT;
  if (layout === "icicle") {
    const start = new Float64Array(n), size = new Float64Array(n);
    size[0] = 1;
    const vertical = orient === "vertical", breadthSpan = vertical ? w : h, depthSpan = (vertical ? h : w) / (m.maxDepth + 1);
    const clipPrefix = `axylo-ic-${++clipSeq}-`;
    let defs: SVGElement | null = null;
    for (let i = 0; i < n; i++) {
      let at = start[i]!;
      for (let j = 0, cc = childCount(m, i); j < cc; j++) {
        const ch = childAt(m, i, j), r = ratio(m, ch, 0) ?? 0;
        start[ch] = at;
        at += size[ch] = r > 0 ? r : 0;
      }
      if (!(size[i]! > 0)) continue;
      const x0 = start[i]! * breadthSpan, len = size[i]! * breadthSpan, y0 = m.depth[i]! * depthSpan;
      const x = PAD + (vertical ? x0 : y0), y = PAD + (vertical ? y0 : x0);
      const bw = vertical ? len : depthSpan, bh = vertical ? depthSpan : len;
      a[i] = x; b[i] = y; c[i] = bw; d[i] = bh;
      svgAdd(svg, "rect", {
        x, y, width: bw, height: bh, fill: fillForSlot(slots[i]!), stroke: SEPARATOR, "stroke-width": 1,
        "data-index": i, class: "axylo-tile axylo-bar",
      });
      const label = m.labels[i]!;
      if (labels && bw > label.length * 7 + 8 && bh >= 16) {
        if (!defs) defs = svgAdd(svg, "defs", {}, undefined, svg.firstChild);
        const cid = `${clipPrefix}${i}`;
        svgAdd(svgAdd(defs, "clipPath", { id: cid }), "rect", { x, y, width: bw, height: bh });
        // A solid tile takes contour-free WCAG ink like donut slices; live CSS tokens resolve in CSS so a page
        // palette change also changes the ink. Only a paint that cannot be resolved at all keeps the halo.
        // Every tile paint is a live token, so CSS resolves the ink and a palette change also changes it. The
        // JS contrast fallback (inkOn) does not fit the network bundle budget, so older browsers keep the halo.
        const live = `contrast-color(${fillForSlot(slots[i]!)})`;
        const ink = globalThis.CSS?.supports("color", live) && live;
        svgAdd(svg, "text", {
          x: x + 4, y: y + 12, fill: ink || "var(--axylo-text, currentColor)", "font-size": 12,
          "clip-path": `url(#${cid})`, class: "axylo-label axylo-tile-label" + (ink ? "" : " axylo-text-halo"),
        }, label);
      }
    }
    return;
  }
  const { pos, leaves } = breadthOf(m), depthMax = Math.max(1, m.maxDepth), radial = orient === "radial";
  let leftPad = PAD, rightPad = PAD;
  if (orient === "horizontal" && labels) {
    let maxLeaf = 0;
    for (let i = 0; i < n; i++) if (!childCount(m, i)) maxLeaf = Math.max(maxLeaf, m.labels[i]!.length);
    rightPad = Math.max(PAD, Math.min(Math.floor(env.width * 0.35), Math.ceil(maxLeaf * 6.5 + 14)));
    leftPad = Math.max(PAD, Math.min(Math.floor(env.width * 0.25), Math.ceil((layout === "dendrogram" ? 0 : m.labels[0]!.length) * 6.5 + 14)));
    if (env.width - leftPad - rightPad <= 0) leftPad = rightPad = PAD;
  }
  const hw = env.width - leftPad - rightPad, ctr = { x: PAD + w / 2, y: PAD + h / 2 }, rMax = Math.min(w, h) / 2;
  const rad = radial ? new Float64Array(n) : null, ang = radial ? new Float64Array(n) : null;
  for (let i = 0; i < n; i++) {
    const dep = (layout === "dendrogram" && !childCount(m, i) ? m.maxDepth : m.depth[i]!) / depthMax;
    const br = leaves > 1 ? pos[i]! / (leaves - 1) : 0.5;
    if (radial) {
      const r = dep * rMax, th = br * TURN * (leaves > 1 ? (leaves - 1) / leaves : 1);
      rad![i] = r; ang![i] = th;
      [a[i], b[i]] = polarPoint(ctr, r, th);
    } else if (orient === "vertical") ((a[i] = PAD + br * w), (b[i] = PAD + dep * h));
    else ((a[i] = leftPad + dep * hw), (b[i] = PAD + br * h));
    c[i] = RADIUS;
  }
  let path = "";
  for (let i = 1; i < n; i++) {
    const p = m.parent[i]!, px = a[p]!, py = b[p]!, x = a[i]!, y = b[i]!;
    path += `M${px},${py}`;
    if (radial) {
      const rp = rad![p]!, rc = rad![i]!, ap = ang![p]!, ac = ang![i]!;
      if (layout === "dendrogram") {
        if (rp > 0) {
          const [ax, ay] = polarPoint(ctr, rp, ac), diff = ac - ap;
          path += `A${rp},${rp} 0 ${+(Math.abs(diff) > Math.PI)} ${+(diff >= 0)} ${ax},${ay}L${x},${y}`;
        } else path += `L${x},${y}`;
      } else {
        const rm = (rp + rc) / 2, [c1x, c1y] = polarPoint(ctr, rm, ap), [c2x, c2y] = polarPoint(ctr, rm, ac);
        path += `C${c1x},${c1y} ${c2x},${c2y} ${x},${y}`;
      }
    } else if (layout === "dendrogram") path += orient === "vertical" ? `H${x}V${y}` : `V${y}H${x}`;
    else if (orient === "vertical") { const my = (py + y) / 2; path += `C${px},${my} ${x},${my} ${x},${y}`; }
    else { const mx = (px + x) / 2; path += `C${mx},${py} ${mx},${y} ${x},${y}`; }
  }
  if (path) svgAdd(svg, "path", { d: path, fill: "none", stroke: MUTED_INK, "stroke-width": 1, class: "axylo-edge axylo-line" });
  for (let i = 0; i < n; i++) {
    svgAdd(svg, "circle", {
      cx: a[i]!, cy: b[i]!, r: RADIUS, fill: i ? fillForSlot(slots[i]!) : color(0), stroke: SEPARATOR,
      "data-index": i, class: "axylo-node axylo-point",
    });
    const leaf = !childCount(m, i);
    if (!labels || (layout === "dendrogram" && !leaf)) continue;
    svgAdd(svg, "text", {
      x: a[i]! + (orient === "horizontal" ? (leaf ? 7 : -7) : 0),
      y: b[i]! + (orient === "horizontal" ? 4 : leaf ? 16 : -8),
      "text-anchor": orient === "horizontal" ? (leaf ? "start" : "end") : "middle",
      fill: "var(--axylo-text, currentColor)", "font-size": 12, class: "axylo-label axylo-text-halo",
    }, m.labels[i]!);
  }
}

function readTree(state: TreeState, i: number): KeyboardReading<TreePoint> | null {
  const r = hierarchyPoint(state, i);
  if (!r) return null;
  const kids = childCount(state.model, i);
  return { ...r, text: `${r.text.slice(0, -1)}, depth ${r.point.depth}, ${kids} ${kids === 1 ? "child" : "children"}.` };
}

function navigateTreeNodes(state: TreeState, current: number, key: NavigationKey): NavigationResult {
  const m = state.model, n = m.count;
  if (!n) return -1;
  const i = inRange(current, n) ? current : 0, p = m.parent[i]!, s = m.sibling[i]!, kids = childCount(m, i);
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
  cssTheme: true,
  kind: "tree",
  defaultLookupMode: "nearest",
  prepare: prepareTree,
  measureAndRender: renderTree,
  summary: (state) => hierarchySummary(({ tree: "Tree", dendrogram: "Dendrogram", icicle: "Icicle" } as const)[layoutOf(state.options)], state),
  readPoint: readTree,
  navigate: navigateTreeNodes,
  table: treeTable,
  createLookup: treeLookup,
  geometry: hierarchyGeometry,
  focusCoords(state, index) {
    const g = state.geometry;
    if (!state.plot || !g || !inRange(index, state.model.count)) return null;
    return layoutOf(state.options) === "icicle"
      ? rectFocus(g.a[index]!, g.b[index]!, g.c[index]!, g.d[index]!)
      : dotFocus(g.a[index]!, g.b[index]!, RADIUS + 2);
  },
  keyOf: hierarchyKeyOf,
  resolveKey: hierarchyResolveKey,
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
