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
import { mount } from "../shell/index.js";
import type { NumberText, TableDriver } from "../shell/runtime.js";
import { fitTick } from "./cartesian-core.js";
import { color, inRange, navigateIndex, noHit, pageOf, report, type BasicOptions } from "./basic-core.js";
import { BG_INK, clamp, dotFocus, edgeKeyOf, edgeResolveKey, finite, indexNodes, numberFormat, percentFormat, plotOf, readOf, rectFocus, wrapPrepared, cursorPass, open, put } from "./polar-core.js";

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
  readonly total: number;
  readonly values: { format(value: number): string };
  readonly percents: { format(value: number): string };
  /** Per node x0, y0, x1, y1; then per link xs, ys, xt, yt, thickness. Shared by rendering and hit testing. */
  nodeBox: Float64Array | null;
  ribbon: Float64Array | null;
  plot: PlotRect | null;
}

const fail = (sink: DiagnosticSink, code: "AX103" | "AX120" | "AX199", index: number, message: string, severity: "error" | "warning" = "error"): null => {
  report(sink, { code, severity, field: "links", index }, message);
  return null;
};

export function prepareSankey(options: SankeyOptions, sink: DiagnosticSink): SankeyState | null {
  const links = options.links ?? [], { ids, labels, colors, resolve } = indexNodes(options.nodes, links);
  const count = labels.length, m = links.length;
  const source = new Int32Array(m), target = new Int32Array(m), weight = new Float64Array(m);
  const inflow = new Float64Array(count), outflow = new Float64Array(count);
  const degree = new Int32Array(count), outs: number[][] = Array.from({ length: count }, () => []);
  let total = 0;
  for (let i = 0; i < m; i++) {
    const l = links[i]!;
    if (!finite(l.value)) return fail(sink, "AX103", i, __DEV__ ? "Sankey link values must be finite numbers." : "");
    if (!(l.value > 0)) return fail(sink, "AX120", i, __DEV__ ? "Sankey link values must be positive." : "");
    const s = resolve(l.source), t = resolve(l.target);
    if (s < 0 || t < 0) return fail(sink, "AX199", i, __DEV__ ? "A Sankey link names a node that does not exist." : "");
    if (s === t) return fail(sink, "AX199", i, __DEV__ ? "A Sankey link cannot flow from a node to itself." : "");
    source[i] = s;
    target[i] = t;
    weight[i] = l.value;
    outflow[s]! += l.value;
    inflow[t]! += l.value;
    degree[t]!++;
    outs[s]!.push(t);
    total += l.value;
  }
  if (!finite(total)) return fail(sink, "AX103", -1, __DEV__ ? "The total Sankey flow overflows." : "");
  const depth = new Int32Array(count), height = new Int32Array(count), order = new Int32Array(count);
  let head = 0, tail = 0;
  for (let v = 0; v < count; v++) if (!degree[v]) order[tail++] = v;
  while (head < tail) {
    const v = order[head++]!;
    for (const t of outs[v]!) {
      depth[t] = Math.max(depth[t]!, depth[v]! + 1);
      if (!--degree[t]!) order[tail++] = t;
    }
  }
  if (tail < count) {
    let at = 0;
    while (at < m && !degree[target[at]!]) at++;
    return fail(sink, "AX199", at, __DEV__ ? "Sankey links form a cycle; a Sankey diagram needs flows that never return." : "", options.strict ? "error" : "warning");
  }
  let maxDepth = 0;
  for (let k = count; k--; ) {
    const v = order[k]!;
    for (const t of outs[v]!) height[v] = Math.max(height[v]!, height[t]! + 1);
    maxDepth = Math.max(maxDepth, depth[v]!);
  }
  const column = new Int32Array(count);
  for (let v = 0; v < count; v++)
    column[v] =
      options.align === "left" ? depth[v]! : options.align === "right" ? maxDepth - height[v]! : !outs[v]!.length && inflow[v]! + outflow[v]! > 0 ? maxDepth : depth[v]!;
  return {
    options, sink, ids, labels, colors, source, target, weight, inflow, outflow, column,
    columns: maxDepth + 1, total, values: numberFormat(options.locale), percents: percentFormat(options.locale),
    nodeBox: null, ribbon: null, plot: null,
  };
}

const nodeValue = (s: SankeyState, v: number): number => Math.max(s.inflow[v]!, s.outflow[v]!);
const LABEL_GAP = 12;

export function sankeyLayout(s: SankeyState, x0: number, y0: number, W: number, H: number): boolean {
  const n = s.labels.length, m = s.weight.length, C = s.columns;
  const nw = Math.min(Math.max(0, s.options.nodeWidth ?? 12), C > 1 ? (W / C) * 0.5 : W);
  const pad = Math.max(0, s.options.nodePadding ?? 8);
  if (!(W > 0 && H > 0) || !n) return false;
  const sums = new Float64Array(C), sizes = new Int32Array(C);
  for (let v = 0; v < n; v++) (sums[s.column[v]!]! += nodeValue(s, v), sizes[s.column[v]!]!++);
  let peak = 0, ky = Infinity;
  for (let c = 0; c < C; c++) peak = Math.max(peak, sums[c]!);
  if (!(peak > 0)) return false;
  for (let c = 0; c < C; c++)
    if (sums[c]! > 0) {
      const room = H - (sizes[c]! - 1) * pad;
      if (!(room > 0)) return false;
      ky = Math.min(ky, room / (sums[c]! / peak));
    }
  if (!finite(ky)) return false;
  const px = (w: number): number => (w / peak) * ky, lists = (k: number): number[][] => Array.from({ length: k }, () => []);
  const box = new Float64Array(n * 4), y = new Float64Array(n), tall = new Float64Array(n), byColumn = lists(C);
  const step = C > 1 ? (W - nw) / (C - 1) : 0, at = new Float64Array(C);
  for (let v = 0; v < n; v++) {
    const c = s.column[v]!, b = v * 4;
    y[v] = at[c]!;
    tall[v] = px(nodeValue(s, v));
    at[c]! += tall[v]! + pad;
    byColumn[c]!.push(v);
    box[b] = x0 + c * step;
    box[b + 2] = box[b]! + nw;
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
  const iterations = clamp(Math.floor(s.options.iterations ?? 16), 0, 64);
  const centre = new Float64Array(n), mass = new Float64Array(n), middle = new Float64Array(n);
  for (let i = 0; i < m; i++) (mass[s.source[i]!]! += s.weight[i]!, mass[s.target[i]!]! += s.weight[i]!);
  let it = 0;
  do {
    if (iterations) {
      centre.fill(0);
      for (let v = 0; v < n; v++) middle[v] = y[v]! + tall[v]! / 2;
      for (let i = 0; i < m; i++) {
        const a = s.source[i]!, b = s.target[i]!, w = s.weight[i]!;
        centre[a]! += middle[b]! * w;
        centre[b]! += middle[a]! * w;
      }
      for (let v = 0; v < n; v++) if (mass[v]! > 0) y[v] = centre[v]! / mass[v]! - tall[v]! / 2;
    }
    byColumn.forEach(settle);
  } while (++it < iterations);
  const ribbon = new Float64Array(m * 5), outs = lists(n), ins = lists(n);
  for (let i = 0; i < m; i++) (outs[s.source[i]!]!.push(i), ins[s.target[i]!]!.push(i), (ribbon[i * 5 + 4] = px(s.weight[i]!)));
  for (let v = 0; v < n; v++) {
    const b = v * 4, top = (box[b + 1] = y0 + y[v]!);
    box[b + 3] = top + tall[v]!;
    outs[v]!.sort((a, b) => y[s.target[a]!]! - y[s.target[b]!]! || a - b);
    ins[v]!.sort((a, b) => y[s.source[a]!]! - y[s.source[b]!]! || a - b);
    let o = top, p = top;
    for (const i of outs[v]!) ((ribbon[i * 5] = box[b + 2]!), (ribbon[i * 5 + 1] = o), (o += ribbon[i * 5 + 4]!));
    for (const i of ins[v]!) ((ribbon[i * 5 + 2] = box[b]!), (ribbon[i * 5 + 3] = p), (p += ribbon[i * 5 + 4]!));
  }
  s.nodeBox = box;
  s.ribbon = ribbon;
  return true;
}

export function ribbonTop(xs: number, ys: number, xt: number, yt: number, x: number): number | null {
  if (!(xt > xs) || x < xs || x > xt) return null;
  const f = (x - xs) / (xt - xs);
  let lo = 0, hi = 1;
  for (let k = 0; k < 52; k++) {
    const u = (lo + hi) / 2;
    if (1.5 * u - 1.5 * u * u + u * u * u < f) lo = u;
    else hi = u;
  }
  const u = (lo + hi) / 2;
  return ys + (yt - ys) * (3 * u * u - 2 * u * u * u);
}

export function ribbonPath(xs: number, ys: number, xt: number, yt: number, t: number): string {
  const xm = (xs + xt) / 2, sb = ys + t, tb = yt + t;
  return `M${xs},${ys}C${xm},${ys} ${xm},${yt} ${xt},${yt}L${xt},${tb}C${xm},${tb} ${xm},${sb} ${xs},${sb}Z`;
}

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
      d: ribbonPath(rb[o]!, rb[o + 1]!, rb[o + 2]!, rb[o + 3]!, rb[o + 4]!),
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
    const right = s.column[v] === s.columns - 1 && s.columns > 1, mid = (b + d) / 2, col = (placed[s.column[v]!] ??= new Map<number, number>());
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
    }, fitTick(s.labels[v]!, Math.floor((right ? width - c - 8 : a - 8) * 0.9)));
  }
}

function pointOf(s: SankeyState, index: number): SankeyPoint {
  const n = s.labels.length;
  if (index < n)
    return { index, kind: "node", label: s.labels[index]!, value: nodeValue(s, index), inflow: s.inflow[index]!, outflow: s.outflow[index]! };
  const i = index - n, source = s.labels[s.source[i]!]!, target = s.labels[s.target[i]!]!, value = s.weight[i]!;
  return { index, kind: "link", label: `${source} → ${target}`, value, source, target, share: s.total > 0 ? value / s.total : 0 };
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
  if (index < 0 || index >= total || (key !== "ArrowUp" && key !== "ArrowDown" && !(index < n && (key === "ArrowLeft" || key === "ArrowRight"))))
    return navigateIndex(total, index, key);
  const dir = key === "ArrowUp" || key === "ArrowLeft" ? -1 : 1;
  if (index < n) {
    const c = s.column[index]!;
    if (key === "ArrowUp" || key === "ArrowDown") {
      for (let v = index + dir; v >= 0 && v < n; v += dir) if (s.column[v] === c) return v;
      return index;
    }
    for (let k = c + dir; k >= 0 && k < s.columns; k += dir) for (let v = 0; v < n; v++) if (s.column[v] === k) return v;
    return index;
  }
  const src = s.source[index - n]!;
  for (let i = index - n + dir; i >= 0 && i < s.weight.length; i += dir) if (s.source[i] === src) return n + i;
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
  return {
    hit(x, y) {
      for (let v = 0; v < s.labels.length; v++) {
        const o = v * 4;
        if (box[o + 3]! > box[o + 1]! && x >= box[o]! && x <= box[o + 2]! && y >= box[o + 1]! && y <= box[o + 3]!)
          return { index: v, distance: 0 };
      }
      for (let i = s.weight.length; i--; ) {
        const o = i * 5, t = rb[o + 4]!;
        if (!(t > 0)) continue;
        const top = ribbonTop(rb[o]!, rb[o + 1]!, rb[o + 2]!, rb[o + 3]!, x);
        if (top !== null && y >= top && y < top + t) return { index: s.labels.length + i, distance: 0 };
      }
      return null;
    },
  };
}

export const sankeyDriver: TableDriver<SankeyOptions, SankeyState, SankeyPoint> = {
  cssTheme: true,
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
      ? ribbonPath(...(rb.subarray(o, o + 5) as unknown as [number, number, number, number, number]))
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
