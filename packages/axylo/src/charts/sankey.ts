import { adoptRootCursor } from "./cursor.js";
import type {
  AnyFeature,
  CapabilitiesOf,
  DiagnosticSink,
  FeatureIdCheck,
  KeyboardReading,
  LookupIndex,
  MountOptions,
  NavigationKey,
  PlotRect,
  RenderEnv,
  ShellChart,
  ShellHost,
  TablePage,
} from "../shell/contracts.js";
import { mountCssChart as mount } from "./basic-core.js";
import type { NumberText, TableDriver } from "../shell/runtime.js";
import { fitTick } from "./cartesian-core.js";
import { color, inRange, navigateIndex, noHit, pageOf, report, type BasicOptions } from "./basic-core.js";
import { BG_INK, clamp, dotFocus, edgeKeyOf, edgeResolveKey, finite, flowError, indexNodes, numberFormat, percentFormat, plotOf, readOf, rectFocus, wrapPrepared, cursorPass, open, put } from "./polar-core.js";

export type SankeyNode = string | { readonly id: string; readonly label?: string; readonly color?: string };
export interface SankeyLink {
  /** A string is a node id; a number is a node index. With `nodes` omitted, every reference is an id (numbers as `String(n)`). */
  readonly source: string | number;
  readonly target: string | number;
  readonly value: number;
  readonly color?: string;
}
export interface SankeyOptions extends BasicOptions {
  readonly nodes?: readonly SankeyNode[];
  readonly links: readonly SankeyLink[];
  readonly nodeWidth?: number;
  readonly nodePadding?: number;
  readonly iterations?: number;
  readonly align?: "justify" | "left" | "right";
  readonly locale?: string;
}
export interface SankeyPoint {
  readonly index: number;
  readonly kind: "node" | "link";
  readonly label: string;
  readonly value: number;
  /** Nodes: summed inflow and outflow; links: source and target labels. */
  readonly inflow?: number;
  readonly outflow?: number;
  readonly source?: string;
  readonly target?: string;
  /** Links: fraction of the total flow. */
  readonly share?: number;
}
interface SankeyState {
  readonly options: SankeyOptions;
  readonly sink: DiagnosticSink;
  readonly ids: readonly string[];
  readonly labels: readonly string[];
  readonly colors: readonly (string | undefined)[];
  readonly source: Int32Array;
  readonly target: Int32Array;
  readonly weight: Float64Array;
  readonly inflow: Float64Array;
  readonly outflow: Float64Array;
  readonly column: Int32Array;
  readonly columns: number;
  readonly byColumn: number[][];
  /** Incoming counts followed by outgoing counts so layout can size ribbon buckets without scanning links. */
  readonly degrees: Uint32Array;
  readonly mass: Float64Array;
  readonly sums: Float64Array;
  readonly peak: number;
  readonly nodeWidth: number;
  readonly nodePadding: number;
  readonly iterations: number;
  vertical?: VerticalLayout;
  previous?: VerticalLayout;
  readonly total: number;
  readonly values: { format(value: number): string };
  readonly percents: { format(value: number): string };
  /** Per node x0, y0, x1, y1; then per link xs, ys, xt, yt, thickness. Shared by rendering and hit testing. */
  nodeBox: Float64Array | null;
  ribbon: Float64Array | null;
  plot: PlotRect | null;
}

interface VerticalLayout {
  height: number;
  top: number;
  box: Float64Array;
  ribbon: Float64Array;
}

export function prepareSankey(options: SankeyOptions, sink: DiagnosticSink): SankeyState | null {
  const links = options.links ?? [], { ids, labels, colors, resolve } = indexNodes(options.nodes, links);
  const count = labels.length, m = links.length;
  const source = new Int32Array(m), target = new Int32Array(m), weight = new Float64Array(m);
  const inflow = new Float64Array(count), outflow = new Float64Array(count);
  const degrees = new Uint32Array(count * 2), next = new Uint32Array(m), first = new Uint32Array(count);
  const mass = new Float64Array(count), column = new Int32Array(count), order = new Int32Array(count);
  let total = 0;
  for (let i = 0; i < m; i++) {
    const l = links[i]!, w = l.value;
    if (!finite(w)) return flowError(sink, "AX103", "links", i, __DEV__ ? "Sankey link values must be finite numbers." : "");
    if (w <= 0) return flowError(sink, "AX120", "links", i, __DEV__ ? "Sankey link values must be positive." : "");
    const s = resolve(l.source), t = resolve(l.target);
    if (s < 0 || t < 0) return flowError(sink, "AX199", "links", i, __DEV__ ? "A Sankey link names a node that does not exist." : "");
    if (s === t) return flowError(sink, "AX199", "links", i, __DEV__ ? "A Sankey link cannot flow from a node to itself." : "");
    source[i] = s;
    target[i] = t;
    weight[i] = w;
    outflow[s]! += w;
    inflow[t]! += w;
    degrees[t]!++;
    degrees[count + s]!++;
    // The topological walks can visit successors in any order. One-based indices leave zero for the end.
    next[i] = first[s]!;
    first[s] = i + 1;
    mass[s]! += w;
    mass[t]! += w;
    total += w;
  }
  if (!finite(total)) return flowError(sink, "AX103", "links", -1, __DEV__ ? "The total Sankey flow overflows." : "");
  const degree = degrees.slice(0, count);
  let head = 0, tail = 0, maxDepth = 0;
  for (let v = 0; v < count; v++) if (!degree[v]) order[tail++] = v;
  while (head < tail) {
    const v = order[head++]!, depth = column[v]!;
    maxDepth = Math.max(maxDepth, depth);
    for (let i = first[v]!; i; i = next[i - 1]!) {
      const t = target[i - 1]!;
      column[t] = Math.max(column[t]!, depth + 1);
      if (!--degree[t]!) order[tail++] = t;
    }
  }
  if (tail < count) {
    let at = 0;
    while (at < m && !degree[target[at]!]) at++;
    return flowError(sink, "AX199", "links", at, __DEV__ ? "Sankey links form a cycle; a Sankey diagram needs flows that never return." : "", options.strict ? "error" : "warning");
  }
  const { align } = options;
  // Right alignment only needs the columns of already placed successors.
  if (align === "right") for (let k = count; k--; ) {
    const v = order[k]!;
    let c = maxDepth;
    for (let i = first[v]!; i; i = next[i - 1]!) c = Math.min(c, column[target[i - 1]!]! - 1);
    column[v] = c;
  }
  const byColumn: number[][] = Array.from({ length: maxDepth + 1 }, () => []);
  const sums = new Float64Array(maxDepth + 1);
  let peak = 0;
  for (let v = 0; v < count; v++) {
    if (align !== "left" && !first[v] && inflow[v]! > 0) column[v] = maxDepth;
    const c = column[v]!;
    byColumn[c]!.push(v);
    sums[c]! += Math.max(inflow[v]!, outflow[v]!);
    peak = Math.max(peak, sums[c]!);
  }
  // Layout arithmetic carries a NaN into every node and ribbon x, and a BigInt throws in the middle of a draw.
  // Negative sizes and counts have always meant zero.
  const scalars = { nodeWidth: 12, nodePadding: 8, iterations: 16 };
  let field: keyof typeof scalars;
  for (field in scalars) {
    const v = options[field] ?? scalars[field];
    if (finite(v)) scalars[field] = Math.max(0, v);
    else flowError(sink, "AX150", field, -1, __DEV__ ? "This Sankey option must be a finite number; its default is used." : "", "warning");
  }
  return {
    byColumn, degrees, sums, peak, mass,
    ...scalars,
    options, sink, ids, labels, colors, source, target, weight, inflow, outflow, column,
    columns: maxDepth + 1, total, values: numberFormat(options.locale), percents: percentFormat(options.locale),
    nodeBox: null, ribbon: null, plot: null,
  };
}

const nodeValue = (s: SankeyState, v: number): number => Math.max(s.inflow[v]!, s.outflow[v]!);
const LABEL_GAP = 12;

export function sankeyLayout(s: SankeyState, x0: number, y0: number, W: number, H: number): boolean {
  if (!(W > 0 && H > 0 && s.peak > 0)) return false;
  let layout = s.vertical;
  if (layout?.height !== H || layout.top !== y0) {
    const prior = s.previous;
    layout = prior?.height === H && prior.top === y0 ? prior : verticalLayout(s, y0, H);
    if (!layout) return false;
    s.previous = s.vertical;
    s.vertical = layout;
  }
  const { box, ribbon } = layout, C = s.columns;
  const nw = Math.min(s.nodeWidth, C > 1 ? (W / C) * 0.5 : W);
  const step = C > 1 ? (W - nw) / (C - 1) : 0;
  for (let v = 0; v < s.labels.length; v++) {
    const b = v * 4;
    box[b] = x0 + s.column[v]! * step;
    box[b + 2] = box[b]! + nw;
  }
  for (let i = 0; i < s.weight.length; i++) {
    ribbon[i * 5] = box[s.source[i]! * 4 + 2]!;
    ribbon[i * 5 + 2] = box[s.target[i]! * 4]!;
  }
  s.nodeBox = box;
  s.ribbon = ribbon;
  return true;
}

// Pixel padding can change both the limiting column and the settled order at a new height.
function verticalLayout(s: SankeyState, y0: number, H: number): VerticalLayout | undefined {
  const { peak, sums, byColumn, degrees, mass, source, target } = s;
  const n = s.labels.length, m = s.weight.length, C = s.columns;
  const pad = s.nodePadding;
  let ky = Infinity;
  for (let c = 0; c < C; c++)
    if (sums[c]! > 0) {
      const room = H - (byColumn[c]!.length - 1) * pad;
      if (!(room > 0)) return;
      ky = Math.min(ky, room / (sums[c]! / peak));
    }
  if (!finite(ky)) return;
  const px = (w: number): number => (w / peak) * ky;
  const box = new Float64Array(n * 4), y = new Float64Array(n), tall = new Float64Array(n);
  const at = new Float64Array(C);
  for (let v = 0; v < n; v++) {
    const c = s.column[v]!;
    y[v] = at[c]!;
    tall[v] = px(nodeValue(s, v));
    at[c]! += tall[v]! + pad;
  }
  const byY = (a: number, b: number): number => y[a]! - y[b]! || a - b;
  const settle = (list: number[]): void => {
    list.sort(byY);
    let top = 0, bottom = H;
    for (const v of list) top = (y[v] = Math.max(y[v]!, top)) + tall[v]! + pad;
    for (let k = list.length; k--; ) {
      const v = list[k]!;
      bottom = (y[v] = clamp(y[v]!, 0, bottom - tall[v]!)) - pad;
    }
  };
  const iterations = Math.min(Math.floor(s.iterations), 64);
  // Node boxes have no screen coordinates until the bands settle.
  const centre = box.subarray(n, n * 2), middle = box.subarray(n * 2, n * 3);
  let remaining = iterations;
  do {
    if (iterations) {
      // Relaxation can alternate between two orders. Compare whole pairs so an
      // exact repeat skips only an even number of passes, also for odd budgets.
      if (remaining % 2 === 0) {
        if (remaining + 1 < iterations && y.every((v, i) => v === box[i])) break;
        box.set(y);
      }
      centre.fill(0);
      for (let v = 0; v < n; v++) middle[v] = y[v]! + tall[v]! / 2;
      for (let i = 0; i < m; i++) {
        const a = source[i]!, b = target[i]!, w = s.weight[i]!;
        centre[a]! += middle[b]! * w;
        centre[b]! += middle[a]! * w;
      }
      for (let v = 0; v < n; v++) if (mass[v]! > 0) y[v] = centre[v]! / mass[v]! - tall[v]! / 2;
    }
    byColumn.forEach(settle);
  } while (--remaining > 0);
  const ribbon = new Float64Array(m * 5);
  const targetEnds = new Uint32Array(n),
    sourceEnds = new Uint32Array(n),
    ranks = new Uint32Array(n);
  for (let v = 0; v < n; v++) targetEnds[v] = v;
  targetEnds.sort(byY);
  let bucket = 0,
    incoming = 0,
    outgoing = 0,
    previous = NaN;
  // Tied tops share a bucket across columns. A bucket can reuse the first node's slot after it is read.
  for (let j = 0; j < n; j++) {
    const v = targetEnds[j]!,
      position = y[v]!;
    if (position !== previous) bucket = j;
    previous = position;
    ranks[v] = bucket;
    targetEnds[bucket] = incoming += degrees[v]!;
    sourceEnds[bucket] = outgoing += degrees[n + v]!;
    const b = v * 4,
      top = (box[b + 1] = y0 + position);
    box[b + 3] = top + tall[v]!;
    y[v] = tall[v] = top;
  }
  // Fill each bucket backward to preserve link order on ties. The x slots are free until width is resolved.
  for (let i = m; i--;) {
    ribbon[--targetEnds[ranks[target[i]!]!]! * 5] = i;
    ribbon[--sourceEnds[ranks[source[i]!]!]! * 5 + 2] = i;
    ribbon[i * 5 + 4] = px(s.weight[i]!);
  }
  // Reuse the top and height arrays as separate cursors for the two ribbon ends.
  for (let j = 0; j < m; j++) {
    const out = ribbon[j * 5]!,
      into = ribbon[j * 5 + 2]!;
    const u = source[out]!,
      v = target[into]!;
    ribbon[out * 5 + 1] = y[u]!;
    ribbon[into * 5 + 3] = tall[v]!;
    y[u]! += ribbon[out * 5 + 4]!;
    tall[v]! += ribbon[into * 5 + 4]!;
  }
  return { height: H, top: y0, box, ribbon };
}

function ribbonFraction(f: number): number {
  let lo = 0, hi = 1;
  for (let k = 0; k < 52; k++) {
    const u = (lo + hi) / 2;
    if (1.5 * u - 1.5 * u * u + u * u * u < f) lo = u;
    else hi = u;
  }
  const u = (lo + hi) / 2;
  return 3 * u * u - 2 * u * u * u;
}

export function ribbonTop(xs: number, ys: number, xt: number, yt: number, x: number): number | null {
  if (!(xt > xs) || x < xs || x > xt) return null;
  return ys + (yt - ys) * ribbonFraction((x - xs) / (xt - xs));
}

export function ribbonPath(xs: number, ys: number, xt: number, yt: number, t: number): string {
  const xm = (xs + xt) / 2, sb = ys + t, tb = yt + t;
  return `M${xs},${ys}C${xm},${ys} ${xm},${yt} ${xt},${yt}L${xt},${tb}C${xm},${tb} ${xm},${sb} ${xs},${sb}Z`;
}

const linkPath = (rb: Float64Array, o: number) =>
  ribbonPath(rb[o]!, rb[o + 1]!, rb[o + 2]!, rb[o + 3]!, rb[o + 4]!);

export function sankeyRender(s: SankeyState, env: RenderEnv, svg: SVGSVGElement, dirty: number): void {
  cursorPass(sankeyDraw, s, env, svg, dirty);
}

function sankeyDraw(s: SankeyState, { width, height }: RenderEnv, svg: SVGSVGElement, dirty: number): void {
  if (!(dirty & 3) && s.nodeBox) return;
  s.nodeBox = s.ribbon = s.plot = null;
  if (!open(svg, width, height) || !s.labels.length) return;
  const inset = 8, px0 = inset + Math.min(120, width * 0.2), pw = width - 2 * px0, ph = height - 2 * inset;
  if (!sankeyLayout(s, px0, inset, pw, ph))
    return report(s.sink, { code: "AX142", severity: "hint" }, __DEV__ ? "The plot is too small to draw." : "");
  s.plot = { left: px0, top: inset, width: pw, height: ph };
  const box = s.nodeBox!, rb = s.ribbon!;
  for (let i = 0; i < s.weight.length; i++) {
    const o = i * 5;
    if (!(rb[o + 4]! > 0)) continue;
    const paint = s.options.links[i]!.color ?? s.colors[s.source[i]!] ?? color(s.source[i]!);
    put("path", {
      d: linkPath(rb, o),
      class: "axylo-ribbon axylo-area", "data-index": s.labels.length + i, "data-source": s.source[i]!, "data-target": s.target[i]!,
      fill: paint, "fill-opacity": 0.45, stroke: paint, "stroke-opacity": 0.6,
    });
  }
  const placed: Map<number, number>[] = [];
  let hidden = false;
  for (let v = 0; v < s.labels.length; v++) {
    const o = v * 4, a = box[o]!, b = box[o + 1]!, c = box[o + 2]!, d = box[o + 3]!;
    put("rect", {
      x: a, y: b, width: c - a, height: d - b, class: "axylo-node axylo-bar",
      "data-index": v, fill: s.colors[v] ?? color(v), stroke: BG_INK,
    });
    // A middle label reads leftward over the incoming ribbons, so it may use only the gutter back to the
    // previous column's nodes; the full span to the edge would print it across them and their labels.
    const k = s.column[v]!, right = k === s.columns - 1 && s.columns > 1, mid = (b + d) / 2, col = (placed[k] ??= new Map<number, number>());
    // A gap-wide bucket holds at most one winner; keep visiting candidates in source order.
    const bucket = Math.floor(mid / LABEL_GAP);
    let overlaps = false;
    for (let offset = -1; offset <= 1; offset++) {
      const prior = col.get(bucket + offset);
      if (prior !== undefined && Math.abs(prior - mid) < LABEL_GAP) {
        overlaps = true;
        break;
      }
    }
    if (overlaps) {
      if (!hidden) ((hidden = true), report(s.sink, { code: "AX143", severity: "hint" }, __DEV__ ? "Some Sankey node labels overlap and were hidden; the table lists every node." : ""));
      continue;
    }
    col.set(bucket, mid);
    put("text", {
      x: right ? c + 4 : a - 4, y: mid, "dominant-baseline": "middle", "font-size": 12,
      "text-anchor": right ? "start" : "end", class: "axylo-node-label axylo-text-halo",
    }, fitTick(s.labels[v]!, Math.floor(((right ? width - c : k ? (a - px0) / k - (c - a) : a) - 8) * 0.9)));
  }
}

function pointOf(s: SankeyState, index: number): SankeyPoint {
  const n = s.labels.length;
  if (index < n)
    return { index, kind: "node", label: s.labels[index]!, value: nodeValue(s, index), inflow: s.inflow[index]!, outflow: s.outflow[index]! };
  const i = index - n, source = s.labels[s.source[i]!]!, target = s.labels[s.target[i]!]!, value = s.weight[i]!;
  return { index, kind: "link", label: `${source} → ${target}`, value, source, target, share: value / s.total };
}
const text = (s: SankeyState, p: SankeyPoint): string =>
  p.kind === "node"
    ? `${p.label}: ${s.values.format(p.value)} (in ${s.values.format(p.inflow!)}, out ${s.values.format(p.outflow!)})`
    : `${p.label}: ${s.values.format(p.value)} (${s.percents.format(p.share!)})`;

export function sankeySummary(s: SankeyState): string {
  const label = s.options.label ?? "Sankey diagram";
  return s.labels.length
    ? `${label}: ${s.labels.length} nodes in ${s.columns} columns, ${s.weight.length} links, total flow ${s.values.format(s.total)}.`
    : `${label}: no nodes.`;
}
export const sankeyRead = (s: SankeyState, index: number): KeyboardReading<SankeyPoint> | null =>
  readOf(s.labels.length + s.weight.length, index, s, pointOf, text);
export function sankeyNavigate(s: SankeyState, index: number, key: NavigationKey): number {
  const n = s.labels.length, total = n + s.weight.length;
  const horizontal = key === "ArrowLeft" || key === "ArrowRight";
  if (index < 0 || index >= total || (key !== "ArrowUp" && key !== "ArrowDown" && !(index < n && horizontal)))
    return navigateIndex(total, index, key);
  const dir = key === "ArrowUp" || key === "ArrowLeft" ? -1 : 1;
  const groups = index < n ? s.column : s.source, row = index < n ? index : index - n;
  if (horizontal) {
    // A longest path spans every column under all three alignments.
    const next = s.column.indexOf(groups[row]! + dir);
    return next >= 0 ? next : index;
  }
  for (let i = row + dir; i >= 0 && i < groups.length; i += dir)
    if (groups[i] === groups[row]) return index + (i - row);
  return index;
}
export function sankeyTable(s: SankeyState, page: number, size: number, format?: NumberText): TablePage {
  return pageOf(["Source", "Target", "Value", "Share %"], s.weight.length, page, size, (i) => {
    const p = pointOf(s, s.labels.length + i);
    return [p.source!, p.target!, format ? format(p.value) : s.values.format(p.value), format ? format(p.share! * 100) : s.percents.format(p.share!)];
  });
}
export function sankeyLookup(s: SankeyState): LookupIndex {
  const box = s.nodeBox, rb = s.ribbon;
  if (!box || !rb) return { hit: noHit };
  const fractions = new Map<number, number>();
  return {
    hit(x, y) {
      for (let v = 0; v < s.labels.length; v++) {
        const o = v * 4;
        if (box[o + 3]! > box[o + 1]! && x >= box[o]! && x <= box[o + 2]! && y >= box[o + 1]! && y <= box[o + 3]!)
          return { index: v, distance: 0 };
      }
      fractions.clear();
      for (let i = s.weight.length; i--; ) {
        const o = i * 5, t = rb[o + 4]!;
        const xs = rb[o]!, xt = rb[o + 2]!, ys = rb[o + 1]!, yt = rb[o + 3]!;
        if (!(t > 0 && xt > xs) || x < xs || x > xt) continue;
        // Allow roundoff in the cubic and the endpoint subtraction before testing the exact half-open band.
        const slack = 8 * Number.EPSILON * Math.max(Math.abs(ys), Math.abs(yt));
        if (y < Math.min(ys, yt) - slack || y > Math.max(ys, yt) + slack + t) continue;
        const f = (x - xs) / (xt - xs);
        let u = fractions.get(f);
        if (u === undefined) fractions.set(f, u = ribbonFraction(f));
        const top = ys + (yt - ys) * u;
        if (y >= top && y < top + t) return { index: s.labels.length + i, distance: 0 };
      }
      return null;
    },
  };
}

export const sankeyDriver: TableDriver<SankeyOptions, SankeyState, SankeyPoint> = {
  cssTheme: true,
  adoptSvg: adoptRootCursor,
  kind: "sankey",
  defaultLookupMode: "nearest",
  prepare: (options, sink) => wrapPrepared(prepareSankey(options, sink)),
  measureAndRender: sankeyRender,
  summary: sankeySummary,
  readPoint: sankeyRead,
  navigate: sankeyNavigate,
  table: sankeyTable,
  createLookup: sankeyLookup,
  geometry: plotOf,
  focusCoords(s, index) {
    const box = s.nodeBox, rb = s.ribbon, n = s.labels.length;
    if (!box || !rb || !inRange(index, n + s.weight.length)) return null;
    if (index < n) {
      const b = index * 4;
      return rectFocus(box[b]!, box[b + 1]!, box[b + 2]! - box[b]!, box[b + 3]! - box[b + 1]!);
    }
    const i = (index - n) * 5, xs = rb[i]!, xt = rb[i + 2]!, t = rb[i + 4]!;
    return t > 0 && xt > xs ? dotFocus((xs + xt) / 2, (rb[i + 1]! + rb[i + 3]! + t) / 2) : null;
  },
  // A hovered link outlines its whole ribbon; nodes keep their box focus.
  hoverPath(s, index) {
    const rb = s.ribbon, o = (index - s.labels.length) * 5;
    // A node or out-of-range index reads undefined and fails the width test.
    return rb && rb[o + 4]! > 0
      ? linkPath(rb, o)
      : null;
  },
  keyOf: edgeKeyOf,
  resolveKey: edgeResolveKey,
};

export type SankeyHost = ShellHost<SankeyOptions, SankeyPoint>;
type SankeyFeature = AnyFeature<SankeyHost>;

export function sankey<const Features extends readonly SankeyFeature[]>(
  element: HTMLElement,
  options: SankeyOptions,
  extra: Omit<MountOptions<SankeyOptions, Features & FeatureIdCheck<Features>>, "options"> & {
    readonly features: Features & FeatureIdCheck<Features>;
  },
): ShellChart<SankeyOptions, SankeyPoint, CapabilitiesOf<Features>>;
export function sankey<const Features extends readonly SankeyFeature[] | undefined = undefined>(
  element: HTMLElement,
  options: SankeyOptions,
  extra?: Omit<MountOptions<SankeyOptions, Features & FeatureIdCheck<NonNullable<Features>>>, "options">,
): ShellChart<SankeyOptions, SankeyPoint>;
export function sankey(
  element: HTMLElement,
  options: SankeyOptions,
  extra?: Omit<MountOptions<SankeyOptions, readonly SankeyFeature[] | undefined>, "options">,
): ShellChart<SankeyOptions, SankeyPoint> {
  return mount(element, sankeyDriver, { ...extra, options });
}
