import type {
  AnyFeature,
  CapabilitiesOf,
  DiagnosticSink,
  FeatureIdCheck,
  KeyboardReading,
  LookupIndex,
  MountOptions,
  NavigationKey,
  RenderEnv,
  ShellChart,
  ShellHost,
  TablePage,
} from "../shell/contracts.js";
import { mount } from "../shell/index.js";
import type { NumberText, TableDriver } from "../shell/runtime.js";
import { clearSvg, color, navigateIndex, noHit, pageOf, report, svgChild, type BasicOptions } from "./basic-core.js";
import { finite, numberFormat, percentFormat } from "./polar-core.js";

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
}

const fail = (sink: DiagnosticSink, code: "AX103" | "AX120" | "AX199", index: number, message: string, severity: "error" | "warning" = "error"): null => {
  report(sink, { code, severity, field: "links", index }, message);
  return null;
};

export function prepareSankey(options: SankeyOptions, sink: DiagnosticSink): SankeyState | null {
  const links = options.links ?? [];
  const ids = new Map<string, number>();
  const labels: string[] = [];
  const colors: (string | undefined)[] = [];
  const add = (id: string, label?: string, paint?: string): void => {
    if (ids.has(id)) return;
    ids.set(id, labels.length);
    labels.push(label ?? id);
    colors.push(paint);
  };
  const given = options.nodes;
  if (given) for (const n of given) typeof n === "string" ? add(n) : add(n.id, n.label, n.color);
  else for (const l of links) (add(String(l.source)), add(String(l.target)));
  const count = labels.length;
  const resolve = (ref: string | number): number => {
    if (given && typeof ref === "number") return Number.isInteger(ref) && ref >= 0 && ref < count ? ref : -1;
    return ids.get(String(ref)) ?? -1;
  };
  const m = links.length;
  const source = new Int32Array(m),
    target = new Int32Array(m),
    weight = new Float64Array(m),
    inflow = new Float64Array(count),
    outflow = new Float64Array(count);
  let total = 0;
  for (let i = 0; i < m; i++) {
    const l = links[i]!;
    if (!finite(l.value)) return fail(sink, "AX103", i, __DEV__ ? "Sankey link values must be finite numbers." : "");
    if (!(l.value > 0)) return fail(sink, "AX120", i, __DEV__ ? "Sankey link values must be positive." : "");
    const s = resolve(l.source),
      t = resolve(l.target);
    if (s < 0 || t < 0) return fail(sink, "AX199", i, __DEV__ ? "A Sankey link names a node that does not exist." : "");
    if (s === t) return fail(sink, "AX199", i, __DEV__ ? "A Sankey link cannot flow from a node to itself." : "");
    source[i] = s;
    target[i] = t;
    weight[i] = l.value;
    outflow[s] = outflow[s]! + l.value;
    inflow[t] = inflow[t]! + l.value;
    total += l.value;
  }
  if (!Number.isFinite(total)) return fail(sink, "AX103", -1, __DEV__ ? "The total Sankey flow overflows." : "");
  // Kahn's algorithm: longest-path depth from sources gives strictly advancing columns; a leftover node means a cycle.
  const degree = new Int32Array(count),
    depth = new Int32Array(count),
    height = new Int32Array(count),
    order = new Int32Array(count);
  const outStart = new Int32Array(count + 1),
    outList = new Int32Array(m);
  for (let i = 0; i < m; i++) (degree[target[i]!] = degree[target[i]!]! + 1, outStart[source[i]! + 1] = outStart[source[i]! + 1]! + 1);
  for (let v = 0; v < count; v++) outStart[v + 1] = outStart[v + 1]! + outStart[v]!;
  const fill = outStart.slice(0, count);
  for (let i = 0; i < m; i++) (outList[fill[source[i]!]!] = i), (fill[source[i]!] = fill[source[i]!]! + 1);
  let head = 0,
    tail = 0;
  for (let v = 0; v < count; v++) if (!degree[v]) order[tail++] = v;
  while (head < tail) {
    const v = order[head++]!;
    for (let k = outStart[v]!; k < outStart[v + 1]!; k++) {
      const t = target[outList[k]!]!;
      depth[t] = Math.max(depth[t]!, depth[v]! + 1);
      degree[t] = degree[t]! - 1;
      if (!degree[t]) order[tail++] = t;
    }
  }
  if (tail < count) {
    let at = 0;
    while (at < m && !degree[target[at]!]) at++;
    return fail(sink, "AX199", at, __DEV__ ? "Sankey links form a cycle; a Sankey diagram needs flows that never return." : "", options.strict ? "error" : "warning");
  }
  let maxDepth = 0;
  for (let k = count - 1; k >= 0; k--) {
    const v = order[k]!;
    for (let j = outStart[v]!; j < outStart[v + 1]!; j++) height[v] = Math.max(height[v]!, height[target[outList[j]!]!]! + 1);
    maxDepth = Math.max(maxDepth, depth[v]!);
  }
  const column = new Int32Array(count);
  for (let v = 0; v < count; v++)
    column[v] =
      options.align === "left" ? depth[v]! : options.align === "right" ? maxDepth - height[v]! : outStart[v + 1] === outStart[v] && inflow[v]! + outflow[v]! > 0 ? maxDepth : depth[v]!;
  return {
    options,
    sink,
    labels,
    colors,
    source,
    target,
    weight,
    inflow,
    outflow,
    column,
    columns: maxDepth + 1,
    total,
    values: numberFormat(options.locale),
    percents: percentFormat(options.locale),
    nodeBox: null,
    ribbon: null,
  };
}

const nodeValue = (s: SankeyState, v: number): number => Math.max(s.inflow[v]!, s.outflow[v]!);

/** Pure layout in plot units: fills node boxes and ribbon endpoints; returns false when the plot is unusable. */
const LABEL_GAP = 12;

export function sankeyLayout(
  s: SankeyState,
  x0: number,
  y0: number,
  W: number,
  H: number,
): boolean {
  const n = s.labels.length,
    m = s.weight.length;
  const C = s.columns;
  // Nodes must leave a positive gap between columns, or ribbons run backward and cannot be hit.
  const nw = Math.min(Math.max(0, s.options.nodeWidth ?? 12), C > 1 ? (W / C) * 0.5 : W);
  const pad = Math.max(0, s.options.nodePadding ?? 8);
  if (!(W > 0 && H > 0) || !n) return false;
  const sums = new Float64Array(C),
    sizes = new Int32Array(C);
  for (let v = 0; v < n; v++)
    ((sums[s.column[v]!] = sums[s.column[v]!]! + nodeValue(s, v)),
      (sizes[s.column[v]!] = sizes[s.column[v]!]! + 1));
  // Normalize by the largest column first so subnormal or huge totals cannot overflow the pixel scale.
  let peak = 0;
  for (let c = 0; c < C; c++) peak = Math.max(peak, sums[c]!);
  if (!(peak > 0)) return false;
  let ky = Infinity;
  for (let c = 0; c < C; c++)
    if (sums[c]! > 0) {
      const room = H - (sizes[c]! - 1) * pad;
      // Padding alone exhausting the column would collapse every ribbon: report it as too small instead.
      if (!(room > 0)) return false;
      ky = Math.min(ky, room / (sums[c]! / peak));
    }
  if (!Number.isFinite(ky)) return false;
  const k = ky,
    px = (w: number): number => (w / peak) * k;
  const box = new Float64Array(n * 4),
    y = new Float64Array(n),
    tall = new Float64Array(n);
  const byColumn: number[][] = Array.from({ length: C }, () => []);
  const step = C > 1 ? (W - nw) / (C - 1) : 0;
  const at = new Float64Array(C);
  for (let v = 0; v < n; v++) {
    const c = s.column[v]!;
    y[v] = at[c]!;
    tall[v] = px(nodeValue(s, v));
    at[c] = at[c]! + tall[v]! + pad;
    byColumn[c]!.push(v);
    box[v * 4] = x0 + c * step;
    box[v * 4 + 2] = x0 + c * step + nw;
  }
  const byY = (a: number, b: number): number => y[a]! - y[b]! || a - b;
  const settle = (list: number[]): void => {
    list.sort(byY);
    let top = 0;
    for (const v of list) ((y[v] = Math.max(y[v]!, top)), (top = y[v]! + tall[v]! + pad));
    let bottom = H;
    for (let k = list.length - 1; k >= 0; k--) {
      const v = list[k]!,
        h = tall[v]!;
      y[v] = Math.max(0, Math.min(y[v]!, bottom - h));
      bottom = y[v]! - pad;
    }
  };
  // Barycentre relaxation: each node moves to the flow-weighted centre of its neighbours, columns swept both ways.
  const iterations = Math.min(64, Math.max(0, Math.floor(s.options.iterations ?? 16)));
  const centre = new Float64Array(n),
    mass = new Float64Array(n),
    middle = new Float64Array(n);
  // Each sweep uses the same incident mass. Sum it in link order to keep the original rounding.
  for (let i = 0; i < m; i++) {
    mass[s.source[i]!]! += s.weight[i]!;
    mass[s.target[i]!]! += s.weight[i]!;
  }
  for (let it = 0; it < iterations; it++) {
    centre.fill(0);
    for (let v = 0; v < n; v++) middle[v] = y[v]! + tall[v]! / 2;
    for (let i = 0; i < m; i++) {
      const a = s.source[i]!,
        b = s.target[i]!,
        w = s.weight[i]!;
      centre[a]! += middle[b]! * w;
      centre[b]! += middle[a]! * w;
    }
    for (let v = 0; v < n; v++) if (mass[v]! > 0) y[v] = centre[v]! / mass[v]! - tall[v]! / 2;
    for (const list of byColumn) settle(list);
  }
  if (!iterations) for (const list of byColumn) settle(list);
  for (let v = 0; v < n; v++)
    ((box[v * 4 + 1] = y0 + y[v]!), (box[v * 4 + 3] = y0 + y[v]! + tall[v]!));
  // Ribbons stack along each node in the vertical order of the far end, so they cross as little as possible.
  const ribbon = new Float64Array(m * 5);
  const outs = Array.from({ length: n }, (): number[] => []),
    ins = Array.from({ length: n }, (): number[] => []);
  for (let i = 0; i < m; i++) {
    outs[s.source[i]!]!.push(i);
    ins[s.target[i]!]!.push(i);
    ribbon[i * 5 + 4] = px(s.weight[i]!);
  }
  for (let v = 0; v < n; v++) {
    outs[v]!.sort((a, b) => y[s.target[a]!]! - y[s.target[b]!]! || a - b);
    ins[v]!.sort((a, b) => y[s.source[a]!]! - y[s.source[b]!]! || a - b);
    let o = box[v * 4 + 1]!,
      p = o;
    for (const i of outs[v]!)
      ((ribbon[i * 5] = box[v * 4 + 2]!), (ribbon[i * 5 + 1] = o), (o += ribbon[i * 5 + 4]!));
    for (const i of ins[v]!)
      ((ribbon[i * 5 + 2] = box[v * 4]!), (ribbon[i * 5 + 3] = p), (p += ribbon[i * 5 + 4]!));
  }
  s.nodeBox = box;
  s.ribbon = ribbon;
  return true;
}

/** Ribbon top edge: x follows 1.5u − 1.5u² + u³ (strictly increasing), y follows the smoothstep 3u² − 2u³. */
export function ribbonTop(xs: number, ys: number, xt: number, yt: number, x: number): number | null {
  if (!(xt > xs) || x < xs || x > xt) return null;
  const f = (x - xs) / (xt - xs);
  let lo = 0,
    hi = 1;
  for (let k = 0; k < 52; k++) {
    const u = (lo + hi) / 2;
    if (1.5 * u - 1.5 * u * u + u * u * u < f) lo = u;
    else hi = u;
  }
  const u = (lo + hi) / 2;
  return ys + (yt - ys) * (3 * u * u - 2 * u * u * u);
}

export function ribbonPath(xs: number, ys: number, xt: number, yt: number, t: number): string {
  // Keep full precision at shared endpoints, including ribbons thinner than a pixel.
  const xm = (xs + xt) / 2,
    sb = ys + t,
    tb = yt + t;
  return `M${xs},${ys}C${xm},${ys} ${xm},${yt} ${xt},${yt}L${xt},${tb}C${xm},${tb} ${xm},${sb} ${xs},${sb}Z`;
}

const BG = "var(--axylo-background, var(--axylo-default-background, #fff))";

export function sankeyRender(s: SankeyState, { width, height }: RenderEnv, svg: SVGSVGElement, dirty: number): void {
  if (!(dirty & 3) && s.nodeBox) return;
  clearSvg(svg);
  s.nodeBox = s.ribbon = null;
  if (!(width > 0 && height > 0 && Number.isFinite(width + height)) || !s.labels.length) return;
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  const inset = 8,
    label = Math.min(120, width * 0.2);
  if (!sankeyLayout(s, inset + label, inset, width - 2 * (inset + label), height - 2 * inset)) {
    report(s.sink, { code: "AX142", severity: "hint" }, __DEV__ ? "The plot is too small to draw." : "");
    return;
  }
  const box = s.nodeBox!,
    rb = s.ribbon!;
  for (let i = 0; i < s.weight.length; i++) {
    if (!(rb[i * 5 + 4]! > 0)) continue;
    const paint = s.options.links[i]!.color ?? s.colors[s.source[i]!] ?? color(s.source[i]!);
    svgChild(svg, "path", {
      d: ribbonPath(rb[i * 5]!, rb[i * 5 + 1]!, rb[i * 5 + 2]!, rb[i * 5 + 3]!, rb[i * 5 + 4]!),
      class: "axylo-ribbon axylo-area",
      "data-index": s.labels.length + i,
      fill: paint,
      "fill-opacity": 0.45,
      stroke: paint,
      "stroke-opacity": 0.6,
    });
  }
  const placed: number[][] = [];
  let hidden = false;
  for (let v = 0; v < s.labels.length; v++) {
    const a = box[v * 4]!,
      b = box[v * 4 + 1]!,
      c = box[v * 4 + 2]!,
      d = box[v * 4 + 3]!;
    svgChild(svg, "rect", {
      x: a,
      y: b,
      width: c - a,
      height: d - b,
      class: "axylo-node axylo-bar",
      "data-index": v,
      fill: s.colors[v] ?? color(v),
      stroke: BG,
    });
    const right = s.column[v] === s.columns - 1 && s.columns > 1;
    const mid = (b + d) / 2,
      col = (placed[s.column[v]!] ??= []);
    // Midpoint labels ignore text size, so a label too close to one already drawn in its column is dropped.
    if (col.some((p) => Math.abs(p - mid) < LABEL_GAP)) {
      if (!hidden) ((hidden = true), report(s.sink, { code: "AX143", severity: "hint" }, __DEV__ ? "Some Sankey node labels overlap and were hidden; the table lists every node." : ""));
      continue;
    }
    col.push(mid);
    svgChild(svg, "text", {
      x: right ? c + 4 : a - 4,
      y: mid,
      "dominant-baseline": "middle",
      "text-anchor": right ? "start" : "end",
      class: "axylo-node-label",
    }).textContent = s.labels[v]!;
  }
}

function pointOf(s: SankeyState, index: number): SankeyPoint {
  const n = s.labels.length;
  if (index < n)
    return { index, kind: "node", label: s.labels[index]!, value: nodeValue(s, index), inflow: s.inflow[index]!, outflow: s.outflow[index]! };
  const i = index - n,
    source = s.labels[s.source[i]!]!,
    target = s.labels[s.target[i]!]!,
    value = s.weight[i]!;
  return { index, kind: "link", label: `${source} → ${target}`, value, source, target, share: s.total > 0 ? value / s.total : 0 };
}
const text = (s: SankeyState, p: SankeyPoint): string =>
  p.kind === "node"
    ? `${p.label}: ${s.values.format(p.value)} (in ${s.values.format(p.inflow!)}, out ${s.values.format(p.outflow!)})`
    : `${p.label}: ${s.values.format(p.value)} (${s.percents.format(p.share!)})`;

export function sankeySummary(s: SankeyState): string {
  const label = s.options.label ?? "Sankey diagram";
  if (!s.labels.length) return `${label}: no nodes.`;
  return `${label}: ${s.labels.length} nodes in ${s.columns} columns, ${s.weight.length} links, total flow ${s.values.format(s.total)}.`;
}
export function sankeyRead(s: SankeyState, index: number): KeyboardReading<SankeyPoint> | null {
  if (!Number.isInteger(index) || index < 0 || index >= s.labels.length + s.weight.length) return null;
  const point = pointOf(s, index);
  return { index, point, text: text(s, point) };
}
/** Nodes: left/right change column, up/down walk the column. Links: up/down walk links sharing the source. */
export function sankeyNavigate(s: SankeyState, index: number, key: NavigationKey): number {
  const n = s.labels.length,
    total = n + s.weight.length;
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
    return format ? [p.source!, p.target!, format(p.value), format(p.share! * 100)] : [p.source!, p.target!, s.values.format(p.value), s.percents.format(p.share!)];
  });
}
export function sankeyLookup(s: SankeyState): LookupIndex {
  const box = s.nodeBox,
    rb = s.ribbon;
  if (!box || !rb) return { hit: noHit };
  return {
    hit(x, y) {
      for (let v = 0; v < s.labels.length; v++)
        if (box[v * 4 + 3]! > box[v * 4 + 1]! && x >= box[v * 4]! && x <= box[v * 4 + 2]! && y >= box[v * 4 + 1]! && y <= box[v * 4 + 3]!)
          return { index: v, distance: 0 };
      for (let i = s.weight.length - 1; i >= 0; i--) {
        const t = rb[i * 5 + 4]!;
        if (!(t > 0)) continue;
        const top = ribbonTop(rb[i * 5]!, rb[i * 5 + 1]!, rb[i * 5 + 2]!, rb[i * 5 + 3]!, x);
        if (top !== null && y >= top && y < top + t) return { index: s.labels.length + i, distance: 0 };
      }
      return null;
    },
  };
}

export const sankeyDriver: TableDriver<SankeyOptions, SankeyState, SankeyPoint> = {
  cssTheme: true,
  kind: "sankey",
  prepare(options, sink) {
    const state = prepareSankey(options, sink);
    return state ? { ok: true, dirty: 31, state } : { ok: false };
  },
  measureAndRender: sankeyRender,
  summary: sankeySummary,
  readPoint: sankeyRead,
  navigate: sankeyNavigate,
  table: sankeyTable,
  createLookup: sankeyLookup,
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
