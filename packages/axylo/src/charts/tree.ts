// axylo/charts/tree: tidy tree, dendrogram and icicle on axylo/shell; shares the typed-array hierarchy engine.
import type {
  AnyFeature, CapabilitiesOf, DiagnosticSink, FeatureIdCheck, KeyboardReading, LookupIndex, MountOptions,
  NavigationKey, NavigationResult, Prepared, ShellChart, ShellHost, TablePage,
} from "../shell/contracts.js";
import { mountCssChart as mount } from "./basic-core.js";
import type { NumberText, TableDriver } from "../shell/runtime.js";
import { childAt, childCount, ratio } from "../hierarchy/tree.js";
import {
  COMPOUND_THRESHOLD, ROOT_FILL, SEPARATOR, clipPrefixFor, colorSlots, fillForSlot, fitLabel, hierarchyGeometry, hierarchyKeyOf, hierarchyPoint,
  hierarchyResolveKey, hierarchySummary, isEmptyView,
  prepareHierarchy, prepareSvg, renderEmpty, type HierarchyOptions, type HierarchyPoint, type HierarchyState,
} from "./hierarchy-core.js";
import { adoptRootCursor, beginCursor, type SvgCursor } from "./cursor.js";
import { boxPath, color, explainPreset, inRange, pageOf, report } from "./basic-core.js";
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
  slots?: Uint8Array;
  breadth?: ReturnType<typeof breadthOf>;
  partition?: ReturnType<typeof partitionOf>;
  /** Rendered marks, read only by the lazy lookup: circle centres or tile boxes, NaN where nothing was drawn. */
  geometry: { readonly a: Float64Array; readonly b: Float64Array; readonly c: Float64Array; readonly d: Float64Array } | null;
}

const PAD = 24;
const RADIUS = 4;

// `||`, not `??`: an empty layout from an untyped caller (an unset select) is the default, not a fourth layout.
const layoutOf = (o: TreeOptions): TreeLayout => o.layout || "tree";
const orientationOf = (o: TreeOptions): TreeOrientation => {
  const ic = layoutOf(o) === "icicle", r = o.orientation ?? (ic ? "vertical" : "horizontal");
  return ic && r === "radial" ? "vertical" : r;
};

function prepareTree(options: TreeOptions, sink: DiagnosticSink, previous?: TreeState): Prepared<TreeState> {
  const prepared = prepareHierarchy(options, sink, previous);
  return prepared.ok ? { ok: true, state: Object.assign(prepared.state, { sink, geometry: null, rootIndex: 0 }), dirty: prepared.dirty } : prepared;
}

/** Breadth in leaf units (tidy leaf order: parents centre over their first and last child). */
function breadthOf(m: TreeState["model"]) {
  const n = m.count, pos = new Float64Array(n);
  let leaves = 0, maxLeaf = 0;
  // The model is already in preorder, so leaves are in paint order and children follow their parent.
  for (let i = 0; i < n; i++) if (!childCount(m, i)) {
    pos[i] = leaves++;
    maxLeaf = Math.max(maxLeaf, m.labels[i]!.length);
  }
  for (let i = n - 1; i >= 0; i--) {
    const c = childCount(m, i);
    if (c) pos[i] = (pos[childAt(m, i, 0)]! + pos[childAt(m, i, c - 1)]!) / 2;
  }
  return { pos, leaves, maxLeaf };
}

function partitionOf(m: TreeState["model"]) {
  const start = new Float64Array(m.count), size = new Float64Array(m.count);
  size[0] = 1;
  for (let i = 0; i < m.count; i++) {
    let at = start[i]!;
    for (let j = 0, cc = childCount(m, i); j < cc; j++) {
      const ch = childAt(m, i, j);
      start[ch] = at;
      at += size[ch] = Math.max(0, ratio(m, ch, 0) ?? 0);
    }
  }
  return { start, size };
}

/** One compound path per paint, in first-use order, so a dense view adds at most one element per palette slot. */
function emitBatched(out: SvgCursor, paths: Record<string, string>, cls: string): void {
  for (const fill in paths) out.write("path", { d: paths[fill]!, fill, stroke: SEPARATOR, class: cls });
}

function renderTree(state: TreeState, env: { readonly width: number; readonly height: number }, svg: SVGSVGElement, dirtyMask: number): void {
  if (!(dirtyMask & 3) && state.geometry) return;
  const out = prepareSvg(svg, env.width, env.height);
  drawTree(state, env, out);
  out.finish();
}

function drawTree(state: TreeState, env: { readonly width: number; readonly height: number }, out: SvgCursor): void {
  const m = state.model, n = m.count, layout = layoutOf(state.options), orient = orientationOf(state.options);
  const { a, b, c, d } = state.geometry ??= {
    a: new Float64Array(n), b: new Float64Array(n), c: new Float64Array(n), d: new Float64Array(n),
  };
  a.fill(NaN);
  b.fill(NaN);
  state.plot = null;
  const w = env.width - 2 * PAD, h = env.height - 2 * PAD;
  if (!n || (layout === "icicle" && isEmptyView(m, 0))) return renderEmpty(out.write, env.width, env.height);
  if (!(w > 0 && h > 0 && finite(env.width + env.height)))
    return report(state.sink, { code: "AX142", severity: "hint" }, __DEV__ ? "The plot is too small to draw the tree." : "");
  state.plot = { left: PAD, top: PAD, width: w, height: h };
  // Dense trees batch marks per palette slot like treemap and sunburst; focus, hit-testing and the table read
  // the typed geometry and the model, never the DOM, so they keep one entry per node.
  // Dense views stay label-free like treemap and sunburst: their marks sit too close for labels not to collide.
  const paths: Record<string, string> | null = n > COMPOUND_THRESHOLD ? {} : null, slots = state.slots ??= colorSlots(m, 0, n);
  if (layout === "icicle") {
    const { start, size } = state.partition ??= partitionOf(m);
    const vertical = orient === "vertical", breadthSpan = vertical ? w : h, depthSpan = (vertical ? h : w) / (m.maxDepth + 1);
    // Every tile paint is the same live-token form, so one feature check per render answers for all of them.
    // Live tokens resolve the ink in CSS, so a palette change also changes it. The JS contrast fallback (inkOn)
    // does not fit the network bundle budget, so older browsers keep the halo.
    const live = globalThis.CSS?.supports("color", `contrast-color(${ROOT_FILL})`);
    // A name too long for its tile is cut with an ellipsis rather than dropped, so a narrow tile still says
    // which node it is; the clip stays as a guard for glyphs wider than the 7 px estimate.
    const fit = (i: number, len: number) => (vertical ? depthSpan : len) < 16 ? "" : fitLabel(m.labels[i]!, (vertical ? len : depthSpan) - 8, 7);
    // Clip definitions precede painted tiles; dense views never need them.
    const defs = !paths && size.some((v, i) => v > 0 && fit(i, v * breadthSpan))
      ? beginCursor(out.write("defs", {})) : null;
    for (let i = 0; i < n; i++) {
      if (!(size[i]! > 0)) continue;
      const x0 = start[i]! * breadthSpan, len = size[i]! * breadthSpan, y0 = m.depth[i]! * depthSpan;
      const x = PAD + (vertical ? x0 : y0), y = PAD + (vertical ? y0 : x0);
      const bw = vertical ? len : depthSpan, bh = vertical ? depthSpan : len, fill = fillForSlot(slots[i]!);
      a[i] = x; b[i] = y; c[i] = bw; d[i] = bh;
      if (paths) {
        paths[fill] = (paths[fill] ?? "") + boxPath(x, y, bw, bh);
        continue;
      }
      out.write("rect", {
        x, y, width: bw, height: bh, fill, stroke: SEPARATOR, "stroke-width": 1,
        "data-index": i, class: "axylo-tile axylo-bar",
      });
      const label = fit(i, len);
      // Tiles never overlap and each label is clipped to its tile, so fitted labels never collide.
      if (label) {
        const cid = `${clipPrefixFor(state)}-${i}`;
        const clip = beginCursor(defs!.write("clipPath", { id: cid }));
        clip.write("rect", { x, y, width: bw, height: bh });
        clip.finish();
        out.write("text", {
          x: x + 4, y: y + 12, fill: live ? `contrast-color(${fill})` : "var(--axylo-text, currentColor)", "font-size": 12,
          "clip-path": `url(#${cid})`, class: "axylo-label axylo-tile-label" + (live ? "" : " axylo-text-halo"),
        }, label);
      }
    }
    if (paths) emitBatched(out, paths, "axylo-tile axylo-bar");
    defs?.finish();
    return;
  }
  const { pos, leaves, maxLeaf } = state.breadth ??= breadthOf(m), depthMax = Math.max(1, m.maxDepth), radial = orient === "radial", hz = orient === "horizontal";
  let leftPad = PAD, rightPad = PAD;
  const margin = (chars: number, fraction: number) => Math.max(PAD, Math.min(Math.floor(env.width * fraction), Math.ceil(chars * 6.5 + 14)));
  if (hz && !paths) {
    rightPad = margin(maxLeaf, 0.35);
    leftPad = margin(layout === "dendrogram" ? 0 : m.labels[0]!.length, 0.25);
    if (env.width - leftPad - rightPad <= 0) leftPad = rightPad = PAD;
  }
  // Radial leaf labels run outward past the ring, so the ring gives up whatever the longest one needs beyond PAD
  // (6.5 px a character plus 7, less PAD 24: an integer, so ceil(x + 7) - 24 is exactly ceil(x - 17)),
  // capped so labels never squeeze the tree itself below two thirds of its radius.
  const half = Math.min(w, h) / 2, ring = radial && !paths ? Math.max(0, Math.min(Math.ceil(maxLeaf * 6.5 - 17), Math.floor(half * 0.35))) : 0;
  const hw = env.width - leftPad - rightPad, ctr = { x: PAD + w / 2, y: PAD + h / 2 }, rMax = half - ring;
  // Circle hit radius is constant, leaving the other two geometry columns for radial links.
  for (let i = 0; i < n; i++) {
    const dep = (layout === "dendrogram" && !childCount(m, i) ? m.maxDepth : m.depth[i]!) / depthMax;
    const br = leaves > 1 ? pos[i]! / (leaves - 1) : 0.5;
    if (radial) {
      const r = dep * rMax, th = br * TURN * (leaves > 1 ? (leaves - 1) / leaves : 1);
      c[i] = r; d[i] = th;
      [a[i], b[i]] = polarPoint(ctr, r, th);
    } else if (hz) ((a[i] = leftPad + dep * hw), (b[i] = PAD + br * h));
    else ((a[i] = PAD + br * w), (b[i] = PAD + dep * h));
  }
  let path = "";
  for (let i = 1; i < n; i++) {
    const p = m.parent[i]!, px = a[p]!, py = b[p]!, x = a[i]!, y = b[i]!;
    path += `M${px},${py}`;
    if (radial) {
      const rp = c[p]!, rc = c[i]!, ap = d[p]!, ac = d[i]!;
      if (layout === "dendrogram") {
        if (rp > 0) {
          const [ax, ay] = polarPoint(ctr, rp, ac), diff = ac - ap;
          path += `A${rp},${rp} 0 ${+(Math.abs(diff) > Math.PI)} ${+(diff >= 0)} ${ax},${ay}L${x},${y}`;
        } else path += `L${x},${y}`;
      } else {
        const rm = (rp + rc) / 2, [c1x, c1y] = polarPoint(ctr, rm, ap), [c2x, c2y] = polarPoint(ctr, rm, ac);
        path += `C${c1x},${c1y} ${c2x},${c2y} ${x},${y}`;
      }
    } else if (layout === "dendrogram") path += hz ? `V${y}H${x}` : `H${x}V${y}`;
    else if (hz) { const mx = (px + x) / 2; path += `C${mx},${py} ${mx},${y} ${x},${y}`; }
    else { const my = (py + y) / 2; path += `C${px},${my} ${x},${my} ${x},${y}`; }
  }
  if (path) out.write("path", { d: path, fill: "none", stroke: MUTED_INK, "stroke-width": 1, class: "axylo-edge axylo-line" });
  for (let i = 0; i < n; i++) {
    const fill = i ? fillForSlot(slots[i]!) : color(0);
    if (paths) {
      paths[fill] = (paths[fill] ?? "") + `M${a[i]! - RADIUS},${b[i]!}a4,4 0 1 0 8,0a4,4 0 1 0-8,0Z`;
      continue;
    }
    out.write("circle", {
      cx: a[i]!, cy: b[i]!, r: RADIUS, fill, stroke: SEPARATOR,
      "data-index": i, class: "axylo-node axylo-point",
    });
    const leaf = !childCount(m, i);
    if (layout === "dendrogram" && !leaf) continue;
    let x = a[i]! + (hz ? (leaf ? 7 : -7) : 0), y = b[i]! + (hz ? 4 : leaf ? 16 : -8),
      anchor = hz ? (leaf ? "start" : "end") : "middle", turn: string | null = null;
    if (radial && leaf && c[i]! > 0) {
      // Flat labels centred under ring leaves stack on their neighbours; along the spoke each one owns its angle.
      // Leaves read outward and the left half turns half a turn so text stays upright. Parents keep the flat
      // label: turned inward they would all converge on the root.
      const th = d[i]!, left = th > Math.PI;
      [x, y] = polarPoint(ctr, c[i]! + 7, th);
      x = +x.toFixed(2); y = +y.toFixed(2);
      anchor = left ? "end" : "start";
      turn = `rotate(${+((th * 180) / Math.PI - (left ? 270 : 90)).toFixed(2)} ${x} ${y})`;
      y = +(y + 4).toFixed(2);
    }
    out.write("text", {
      x, y, "text-anchor": anchor, transform: turn,
      fill: "var(--axylo-text, currentColor)", "font-size": 12, class: "axylo-label axylo-text-halo",
    }, m.labels[i]!);
  }
  if (paths) emitBatched(out, paths, "axylo-node axylo-point");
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
  const i = inRange(current, n) ? current : 0, p = m.parent[i]!, place = m.sibling[i]!;
  switch (key) {
    case "Home": return 0;
    case "End": return n - 1;
    case "ArrowRight":
    case "ArrowDown": {
      const child = childCount(m, i) ? childAt(m, i, 0) : i;
      // Right prefers the child; down prefers the next sibling.
      if (key === "ArrowRight" && child !== i) return child;
      return p >= 0 && place + 1 < childCount(m, p) ? childAt(m, p, place + 1) : child;
    }
    case "ArrowUp":
      if (p >= 0 && place > 0) return childAt(m, p, place - 1);
      return p >= 0 ? p : i;
    case "ArrowLeft": return p >= 0 ? p : i;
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
          const dist = (x - gx) ** 2 + (y - gy) ** 2;
          if (dist <= RADIUS ** 2 && dist < best) ((best = dist), (found = i));
        }
      }
      return found < 0 ? null : { index: found, distance: icicle ? 0 : Math.sqrt(best) };
    },
  };
}

export const treeDriver: TableDriver<TreeOptions, TreeState, TreePoint> = {
  cssTheme: true,
  adoptSvg: adoptRootCursor,
  kind: "tree",
  defaultLookupMode: "nearest",
  prepare: prepareTree,
  measureAndRender: renderTree,
  summary: (state) => {
    const l = layoutOf(state.options);
    return hierarchySummary(l[0]!.toUpperCase() + l.slice(1), state);
  },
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
  const chart = mount(element, treeDriver, { ...extra, options: { ...options, layout: "dendrogram" } });
  if (__DEV__) explainPreset(chart, "dendrogram", { layout: "dendrogram" });
  return chart;
}

/** A partition: one band per depth, each node's breadth proportional to its subtree value. */
export function icicle<const Features extends readonly TreeFeature[]>(
  element: HTMLElement, options: TreeOptions, extra: TreeExtra<Features & FeatureIdCheck<Features>> & { readonly features: Features & FeatureIdCheck<Features> },
): ShellChart<TreeOptions, TreePoint, CapabilitiesOf<Features>>;
export function icicle<const Features extends readonly TreeFeature[] | undefined = undefined>(
  element: HTMLElement, options: TreeOptions, extra?: TreeExtra<Features & FeatureIdCheck<NonNullable<Features>>>,
): ShellChart<TreeOptions, TreePoint>;
export function icicle(element: HTMLElement, options: TreeOptions, extra?: TreeExtra<readonly TreeFeature[] | undefined>): ShellChart<TreeOptions, TreePoint> {
  const chart = mount(element, treeDriver, { ...extra, options: { ...options, layout: "icicle" } });
  if (__DEV__) explainPreset(chart, "icicle", { layout: "icicle" });
  return chart;
}
