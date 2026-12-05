// axylo/charts/graph: deterministic node-link graph on axylo/shell. No randomness anywhere: same input, same pixels.
import type {
  AnyFeature,
  CapabilitiesOf,
  DiagnosticSink,
  FeatureIdCheck,
  KeyboardReading,
  LookupIndex,
  MountOptions,
  NavigationKey,
  NavigationResult,
  PlotRect,
  RenderEnv,
  ShellChart,
  ShellHost,
  TablePage,
} from "../shell/contracts.js";
import { mountCssChart as mount } from "./basic-core.js";
import { svgNode, updateSvg, type NumberText, type TableDriver } from "../shell/runtime.js";
import {
  color,
  inRange,
  navigateIndex,
  pageOf,
  report,
  round,
  type BasicOptions,
} from "./basic-core.js";
import { adoptCursors } from "./cursor.js";
import { prepareSvg } from "./hierarchy-core.js";
import {
  INK,
  MUTED_INK,
  SURFACE_INK,
  TURN,
  clamp,
  dotFocus,
  edgeKeyOf,
  edgeResolveKey,
  finite,
  numberFormat,
  plotOf,
  wrapPrepared,
} from "./polar-core.js";

export interface GraphNode {
  readonly id: string;
  readonly label?: string;
  readonly group?: string | number;
  readonly value?: number;
  /** Used by the `fixed` layout; any finite scale, normalized to the plot. */
  readonly x?: number;
  readonly y?: number;
  readonly color?: string;
}
export interface GraphEdge {
  /** A string is a node id; a number is a position in `nodes` (the input array, duplicates included). */
  readonly source: string | number;
  readonly target: string | number;
  readonly weight?: number;
  readonly label?: string;
  readonly directed?: boolean;
}
export interface GraphOptions extends BasicOptions {
  readonly nodes: readonly GraphNode[];
  readonly edges: readonly GraphEdge[];
  readonly layout?: "force" | "circular" | "grid" | "fixed";
  /** Force relaxation steps, clamped to 0…1000; default 80. */
  readonly iterations?: number;
  /** Most SVG marks drawn (nodes plus edges); the rest stay in the table. Default 2000. */
  readonly maxElements?: number;
  /** Default direction for edges that do not set `directed`. */
  readonly directed?: boolean;
  readonly locale?: string;
}
export interface GraphPoint {
  readonly index: number;
  readonly id: string;
  readonly label: string;
  readonly group: string;
  readonly value: number;
  readonly degree: number;
  readonly inDegree: number;
  readonly outDegree: number;
}
export interface GraphState {
  readonly options: GraphOptions;
  readonly sink: DiagnosticSink;
  readonly ids: readonly string[];
  readonly labels: readonly string[];
  readonly groups: readonly string[];
  readonly paints: readonly string[];
  readonly value: Float64Array;
  readonly source: Int32Array;
  readonly target: Int32Array;
  readonly weight: Float64Array;
  readonly edgeLabels: readonly string[];
  readonly directedEdge: Uint8Array;
  readonly maxElements: number;
  readonly degree: Int32Array;
  readonly inDegree: Int32Array;
  readonly outDegree: Int32Array;
  /** Sorted unique neighbours per node, CSR. */
  readonly adjStart: Int32Array;
  readonly adj: Int32Array;
  /** Layout in unit-free space; render maps it into the plot. */
  readonly px: Float64Array;
  readonly py: Float64Array;
  readonly shownNode: Uint8Array;
  readonly visible: Int32Array;
  readonly labelOrder: Int32Array;
  readonly shownEdge: Uint8Array;
  /** The selected edge indices occupy the first shownEdges slots when the mark cap applies. */
  readonly visibleEdges?: Uint32Array;
  readonly shownNodes: number;
  readonly shownEdges: number;
  readonly components: number;
  readonly anyDirected: boolean;
  /** Rendered centres, NaN for nodes not drawn; read only by the lazy lookup. */
  sx: Float64Array | null;
  sy: Float64Array | null;
  plot: PlotRect | null;
  anchor: number;
}

const GOLDEN = 2.399963229728653;
const PAD = 24;
const RADIUS = 5;
const TOLERANCE = 3;
const EXACT_LIMIT = 128;
const DUAL_THETA2 = 2.56;
const LEAF_MAX = 4;

function extent(values: Float64Array): [number, number] {
  let lo = Infinity,
    hi = -Infinity;
  for (let i = 0; i < values.length; i++) {
    const v = values[i]!;
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  return [lo, hi];
}

function force(
  px: Float64Array,
  py: Float64Array,
  source: Int32Array,
  target: Int32Array,
  weight: Float64Array,
  iterations: number,
): void {
  const n = px.length;
  const fx = new Float64Array(n),
    fy = new Float64Array(n);
  const useTree = n > EXACT_LIMIT,
    cap = useTree ? 4 * n + 16 : 0;
  const widthArr = new Float64Array(cap),
    mx = new Float64Array(cap),
    my = new Float64Array(cap),
    cxArr = new Float64Array(cap),
    cyArr = new Float64Array(cap),
    afx = new Float64Array(cap),
    afy = new Float64Array(cap);
  const mass = new Int32Array(cap),
    children = new Int32Array(cap);
  const links = new Int32Array(useTree ? n : 0),
    heads = new Int32Array(cap),
    tails = new Int32Array(cap);
  // Each descent of at most 80 levels adds at most nine sibling pairs to the DFS.
  const stack = new Int32Array(useTree ? 2048 : 0);
  let used = 0;
  const inverse = (d2: number): number => (d2 > 1e-4 ? 1 / d2 : 1e4);

  function build(c: number, x0: number, y0: number, width: number, depth: number): void {
    const mc = mass[c]!,
      h = width * 0.5,
      midX = x0 + h,
      midY = y0 + h;
    const base = mc > LEAF_MAX && depth < 40 && used + 4 <= cap ? used : 0;
    children[c] = base;
    widthArr[c] = width;
    afx[c] = afy[c] = 0;
    let sumX = 0,
      sumY = 0,
      p = heads[c]!;
    if (base) {
      used += 4;
      mass.fill(0, base, base + 4);
    }
    for (let i = 0; i < mc; i++) {
      const x = px[p]!,
        y = py[p]!,
        next = links[p]!;
      sumX += x;
      sumY += y;
      if (base) {
        const k = base + +(x >= midX) + 2 * +(y >= midY);
        if (mass[k]) links[tails[k]!] = p;
        else heads[k] = p;
        tails[k] = p;
        mass[k]!++;
      }
      p = next;
    }
    mx[c] = sumX;
    my[c] = sumY;
    cxArr[c] = sumX / mc;
    cyArr[c] = sumY / mc;
    if (base)
      for (let q = 0; q < 4; q++) {
        if (mass[base + q]) build(base + q, q & 1 ? midX : x0, q & 2 ? midY : y0, h, depth + 1);
      }
  }

  function repel(p: number, q: number): void {
    let dx = px[p]! - px[q]!,
      dy = py[p]! - py[q]!;
    if (dx === 0 && dy === 0) ((dx = Math.cos(p + q)), (dy = Math.sin(p + q)));
    const f = inverse(dx * dx + dy * dy);
    fx[p]! += dx * f;
    fy[p]! += dy * f;
    fx[q]! -= dx * f;
    fy[q]! -= dy * f;
  }

  function solveDual(): void {
    let sp = 2;
    stack[0] = stack[1] = 0;
    while (sp > 0) {
      const b = stack[--sp]!,
        a = stack[--sp]!;
      if (a === b) {
        const base = children[a]!;
        if (base > 0) {
          for (let i = 0; i < 4; i++) {
            const ci = base + i;
            if (!mass[ci]) continue;
            stack[sp++] = ci;
            stack[sp++] = ci;
            for (let j = i + 1; j < 4; j++) {
              const cj = base + j;
              if (mass[cj]) {
                stack[sp++] = ci;
                stack[sp++] = cj;
              }
            }
          }
        } else {
          const mc = mass[a]!;
          if (mc <= 1) continue;
          if (mc <= LEAF_MAX) {
            for (let p = heads[a]!, i = 0; i < mc; i++, p = links[p]!) {
              for (let q = links[p]!, j = i + 1; j < mc; j++, q = links[q]!) repel(p, q);
            }
          } else {
            const w = mc - 1,
              sumX = mx[a]!,
              sumY = my[a]!;
            let p = heads[a]!;
            for (let i = 0; i < mc; i++) {
              const x = px[p]!,
                y = py[p]!;
              let dx = x - (sumX - x) / w,
                dy = y - (sumY - y) / w;
              if (dx === 0 && dy === 0) {
                const stamp = p + 1;
                dx = Math.cos(stamp);
                dy = Math.sin(stamp);
              }
              const f = w * inverse(dx * dx + dy * dy);
              fx[p]! += dx * f;
              fy[p]! += dy * f;
              p = links[p]!;
            }
          }
        }
        continue;
      }
      const dx = cxArr[a]! - cxArr[b]!,
        dy = cyArr[a]! - cyArr[b]!;
      const d2 = dx * dx + dy * dy;
      const wa = widthArr[a]!,
        wb = widthArr[b]!;
      const wsum = wa + wb;
      const baseA = children[a]!,
        baseB = children[b]!;
      if ((baseA === 0 && baseB === 0) || wsum * wsum < DUAL_THETA2 * d2) {
        const inv = inverse(d2);
        const fA = mass[b]! * inv,
          fB = mass[a]! * inv;
        afx[a]! += dx * fA;
        afy[a]! += dy * fA;
        afx[b]! -= dx * fB;
        afy[b]! -= dy * fB;
      } else {
        const splitA = baseB === 0 || (baseA > 0 && wa >= wb),
          base = splitA ? baseA : baseB;
        for (let q = 0; q < 4; q++) {
          if (mass[base + q]) {
            stack[sp++] = splitA ? base + q : a;
            stack[sp++] = splitA ? b : base + q;
          }
        }
      }
    }
  }

  function pushDown(c: number, accX: number, accY: number): void {
    accX += afx[c]!;
    accY += afy[c]!;
    const base = children[c]!;
    if (base > 0) {
      for (let q = 0; q < 4; q++) if (mass[base + q]) pushDown(base + q, accX, accY);
    } else {
      const mc = mass[c]!;
      let p = heads[c]!;
      for (let i = 0; i < mc; i++) {
        fx[p]! += accX;
        fy[p]! += accY;
        p = links[p]!;
      }
    }
  }

  const start = Math.sqrt(n) / 4 + 0.5;
  for (let it = 0; it < iterations; it++) {
    fx.fill(0);
    fy.fill(0);
    if (useTree) {
      const [minX, maxX] = extent(px),
        [minY, maxY] = extent(py);
      for (let i = 0; i < n; i++) links[i] = i + 1;
      used = 1;
      heads[0] = 0;
      mass[0] = n;
      build(0, minX, minY, Math.max(maxX - minX, maxY - minY, 1e-9), 0);
      solveDual();
      pushDown(0, 0, 0);
    } else {
      for (let i = 0; i < n; i++) {
        for (let j = i + 1; j < n; j++) {
          repel(i, j);
        }
      }
    }
    for (let e = 0; e < source.length; e++) {
      const s = source[e]!,
        t = target[e]!,
        w = weight[e]!;
      if (s === t || !(w > 0)) continue;
      const dx = px[t]! - px[s]!,
        dy = py[t]! - py[s]!,
        d = norm(dx, dy) * w;
      fx[s]! += dx * d;
      fy[s]! += dy * d;
      fx[t]! -= dx * d;
      fy[t]! -= dy * d;
    }
    // Linear cooling with a clamped step keeps every iteration bounded, so the layout cannot diverge.
    const limit = start * (1 - it / iterations);
    for (let i = 0; i < n; i++) {
      const dx = fx[i]!,
        dy = fy[i]!,
        f = norm(dx, dy);
      if (!(f > 0 && f < Infinity)) continue;
      const step = Math.min(f, limit) / f;
      px[i]! += dx * step;
      py[i]! += dy * step;
    }
  }
}

function norm(x: number, y: number): number {
  const d2 = x * x + y * y;
  return d2 === Infinity || (d2 < 1e-300 && (x !== 0 || y !== 0))
    ? Math.hypot(x, y)
    : Math.sqrt(d2);
}

function graphAdjacency(start: Int32Array, source: Int32Array, target: Int32Array): Int32Array {
  const n = start.length - 1,
    next = start.slice(0, n),
    adj = new Int32Array(start[n]!);
  for (let e = 0; e < source.length; e++) {
    const s = source[e]!,
      t = target[e]!;
    if (s !== t) ((adj[next[s]!++] = t), (adj[next[t]!++] = s));
  }
  let write = 0;
  // The unvisited ranges still use their original offsets while this prefix compacts.
  for (let i = 0; i < n; i++) {
    const from = start[i]!,
      to = next[i]!;
    start[i] = write;
    if (to - from > 1) adj.subarray(from, to).sort();
    for (let k = from, prev = -1; k < to; k++) if (adj[k]! !== prev) adj[write++] = prev = adj[k]!;
  }
  start[n] = write;
  return adj.subarray(0, write);
}

// Invalid input rows can leave spare capacity in the staging columns.
const trim = <T extends { length: number; slice(start: number, end: number): T }>(
  a: T,
  n: number,
): T => (n === a.length ? a : a.slice(0, n));

function prepareGraph(options: GraphOptions, sink: DiagnosticSink): GraphState | null {
  const nodes = Array.isArray(options.nodes) ? options.nodes : [],
    edges = Array.isArray(options.edges) ? options.edges : [];
  const byId = new Map<string, number>(),
    fromRow = new Int32Array(nodes.length).fill(-1);
  const ids: string[] = [],
    labels: string[] = [],
    groups: string[] = [],
    paints: string[] = [];
  const values = new Float64Array(nodes.length),
    x = new Float64Array(nodes.length),
    y = new Float64Array(nodes.length),
    groupSlot = new Map<string, number>();
  let errors = 0;
  const rep = (
    code: "AX108" | "AX103" | "AX199",
    severity: "error" | "warning",
    field: string,
    index: number,
    msg: string,
  ): void => {
    if (severity === "error") errors++;
    report(sink, { code, severity, field, index }, msg);
  };
  for (let r = 0; r < nodes.length; r++) {
    const node = nodes[r]!,
      id = node && typeof node.id === "string" ? node.id : null;
    if (id === null || byId.has(id)) {
      rep(
        "AX108",
        "error",
        "nodes",
        r,
        __DEV__ ? "Graph node ids must be unique strings; this node was skipped." : "",
      );
      continue;
    }
    const i = ids.length;
    byId.set(id, i);
    fromRow[r] = i;
    ids.push(id);
    labels.push(typeof node.label === "string" ? node.label : id);
    const group = node.group === undefined ? "" : String(node.group);
    groups.push(group);
    let slot = groupSlot.get(group);
    if (slot === undefined) groupSlot.set(group, (slot = groupSlot.size));
    paints.push(typeof node.color === "string" && node.color ? node.color : color(slot));
    const okVal = finite(node.value);
    if (node.value !== undefined && !okVal)
      rep(
        "AX103",
        "warning",
        "nodes.value",
        r,
        __DEV__ ? "A graph node value is not a finite number; it is shown as missing." : "",
      );
    values[i] = okVal ? node.value : NaN;
    const fx = finite(node.x),
      placed = fx && finite(node.y);
    if ((node.x !== undefined || node.y !== undefined) && !placed)
      rep(
        "AX103",
        options.strict ? "error" : "warning",
        fx ? "nodes.y" : "nodes.x",
        r,
        __DEV__
          ? "Graph node coordinates must both be finite numbers; this node is placed automatically."
          : "",
      );
    x[i] = placed ? node.x! : NaN;
    y[i] = placed ? node.y! : NaN;
  }
  const n = ids.length;
  const resolve = (ref: unknown): number =>
    typeof ref === "string"
      ? (byId.get(ref) ?? -1)
      : typeof ref === "number" && inRange(ref, nodes.length)
        ? fromRow[ref]!
        : -1;
  const src = new Int32Array(edges.length),
    tgt = new Int32Array(edges.length),
    dir = new Uint8Array(edges.length),
    wts = new Float64Array(edges.length),
    edgeLabels: string[] = [];
  const degree = new Int32Array(n),
    inDegree = new Int32Array(n),
    outDegree = new Int32Array(n),
    parent = new Int32Array(n),
    rawStart = new Int32Array(n + 1);
  for (let i = 0; i < n; i++) parent[i] = i;
  const find = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]!]!;
    return i;
  };
  let anyDirected = false,
    m = 0;
  for (let e = 0; e < edges.length; e++) {
    const edge = edges[e]!,
      s = edge ? resolve(edge.source) : -1,
      t = edge ? resolve(edge.target) : -1;
    if (s < 0 || t < 0) {
      rep(
        "AX199",
        "error",
        "edges",
        e,
        __DEV__ ? "A graph edge names a node that does not exist; the edge was skipped." : "",
      );
      continue;
    }
    if (edge.weight !== undefined && !finite(edge.weight)) {
      rep(
        "AX103",
        "error",
        "edges.weight",
        e,
        __DEV__ ? "Graph edge weights must be finite numbers; the edge was skipped." : "",
      );
      continue;
    }
    const d = !!(edge.directed ?? options.directed);
    if (d) {
      anyDirected = true;
      outDegree[s]!++;
      inDegree[t]!++;
    }
    src[m] = s;
    tgt[m] = t;
    dir[m] = +d;
    wts[m++] = edge.weight ?? 1;
    edgeLabels.push(typeof edge.label === "string" ? edge.label : "");
    degree[s]!++;
    degree[t]!++;
    // Loops count twice toward degree but do not add a keyboard neighbour.
    if (s === t) rawStart[s + 1]! -= 2;
    else parent[find(s)] = find(t);
  }
  if (options.strict && errors) return null;
  const source = trim(src, m),
    target = trim(tgt, m),
    directedEdge = trim(dir, m),
    weight = trim(wts, m);
  let components = 0;
  for (let i = 0; i < n; i++) {
    // Each connected component has exactly one union-find root.
    if (parent[i] === i) components++;
    rawStart[i + 1]! += rawStart[i]! + degree[i]!;
    parent[i] = i;
  }
  // The adjacency index is only needed when the reader navigates to a neighbour.
  let adjacency: Int32Array | undefined;
  const neighbors = (): Int32Array => (adjacency ??= graphAdjacency(rawStart, source, target));
  const px = trim(x, n),
    py = trim(y, n);
  const layout = options.layout ?? "force",
    cols = Math.ceil(Math.sqrt(n));
  for (let i = 0; i < n; i++) {
    if (layout === "circular") {
      const a = (i / n) * TURN - Math.PI / 2;
      px[i] = Math.cos(a);
      py[i] = Math.sin(a);
    } else if (layout === "grid") ((px[i] = i % cols), (py[i] = (i / cols) | 0));
    else if (px[i] !== px[i]) {
      const r = Math.sqrt(i + 0.5),
        a = i * GOLDEN;
      px[i] = r * Math.cos(a);
      py[i] = r * Math.sin(a);
    }
  }
  if (layout === "force" && n > 1) {
    const iterations = finite(options.iterations)
      ? clamp(Math.floor(options.iterations), 0, 1000)
      : 80;
    if (iterations) force(px, py, source, target, weight, iterations);
  }
  const cap = finite(options.maxElements) ? Math.max(1, Math.floor(options.maxElements)) : 2000;
  const shownNodes = Math.min(n, Math.max(cap - m, Math.ceil(cap / 2)));
  const labelOrder = parent
    .sort((a, b) => degree[b]! - degree[a]! || a - b)
    .subarray(0, shownNodes);
  const shownNode = new Uint8Array(n),
    shownEdge = new Uint8Array(m);
  for (const i of labelOrder) shownNode[i] = 1;
  let shownEdges = m,
    visibleEdges: Uint32Array | undefined;
  if (n + m > cap) {
    const budget = cap - shownNodes;
    visibleEdges = new Uint32Array(budget);
    shownEdges = 0;
    for (let e = 0; e < m && shownEdges < budget; e++)
      if (shownNode[source[e]!] && shownNode[target[e]!]) {
        shownEdge[e] = 1;
        visibleEdges[shownEdges++] = e;
      }
    report(
      sink,
      { code: "AX132", severity: "hint", count: n + m - shownNodes - shownEdges },
      __DEV__
        ? "The graph has more nodes and edges than maxElements; the busiest are drawn and the table lists every node."
        : "",
    );
  } else shownEdge.fill(1);
  return {
    options,
    sink,
    ids,
    labels,
    groups,
    paints,
    value: trim(values, n),
    source,
    target,
    weight,
    edgeLabels,
    directedEdge,
    maxElements: cap,
    degree,
    inDegree,
    outDegree,
    get adjStart() {
      neighbors();
      return rawStart;
    },
    get adj() {
      return neighbors();
    },
    px,
    py,
    shownNode,
    shownEdge,
    visibleEdges,
    shownNodes,
    visible: labelOrder.slice().sort(),
    labelOrder,
    shownEdges,
    components,
    anyDirected,
    sx: null,
    sy: null,
    plot: null,
    anchor: -1,
  };
}

const boxCache = new WeakMap<
  SVGSVGElement,
  { boxes: Map<string, number[]>; texts: SVGTextElement[] }
>();

function renderGraph(s: GraphState, env: RenderEnv, svg: SVGSVGElement, dirtyMask: number): void {
  if (!(dirtyMask & 3) && s.sx) return;
  // Labels participate in the measurement batch, so their removals stay outside the retained mark cursor.
  let labels = boxCache.get(svg);
  if (!labels) boxCache.set(svg, (labels = { boxes: new Map(), texts: [] }));
  const out = prepareSvg(svg, env.width, env.height);
  const remaining = drawGraph(s, env, out.write);
  out.finish();
  drawLabels(s, env, svg, clamp(remaining, 0, 200), labels.boxes, labels.texts);
}

function drawGraph(
  s: GraphState,
  env: RenderEnv,
  write: ReturnType<typeof prepareSvg>["write"],
): number {
  const n = s.ids.length,
    w = env.width - 2 * PAD,
    h = env.height - 2 * PAD;
  const sx = (s.sx ??= new Float64Array(n).fill(NaN)),
    sy = (s.sy ??= new Float64Array(n).fill(NaN));
  s.plot = null;
  if (!n) return 0;
  if (!(w > 0 && h > 0 && finite(env.width + env.height))) {
    sx.fill(NaN);
    sy.fill(NaN);
    report(
      s.sink,
      { code: "AX142", severity: "hint" },
      __DEV__ ? "The plot is too small to draw the graph." : "",
    );
    return 0;
  }
  s.plot = { left: PAD, top: PAD, width: w, height: h };
  const [minX, maxX] = extent(s.px),
    [minY, maxY] = extent(s.py),
    spanX = maxX / 2 - minX / 2,
    spanY = maxY / 2 - minY / 2;
  const map = (v: number, lo: number, span: number, size: number): number =>
    round(PAD + (span > 0 ? ((v / 2 - lo / 2) / span) * size : size / 2));
  for (const i of s.visible) {
    sx[i] = map(s.px[i]!, minX, spanX, w);
    sy[i] = map(s.py[i]!, minY, spanY, h);
  }
  let plain = "",
    arrows = "",
    arrowHeads = "";
  const { visibleEdges, shownEdges } = s;
  for (let rank = 0; rank < shownEdges; rank++) {
    const e = visibleEdges ? visibleEdges[rank]! : rank,
      a = s.source[e]!,
      b = s.target[e]!,
      x1 = sx[a]!,
      y1 = sy[a]!,
      x2 = sx[b]!,
      y2 = sy[b]!,
      directed = s.directedEdge[e] === 1;
    if (a === b) {
      const loop = `M${x1},${y1 - RADIUS}c-12,-18 12,-18 0,0`;
      if (directed)
        ((arrows += loop), (arrowHeads += `M${x1},${y1 - RADIUS}l6.24,-3.05l-5.82,-3.88Z`));
      else plain += loop;
      continue;
    }
    if (!directed) {
      plain += `M${x1},${y1}L${x2},${y2}`;
      continue;
    }
    const dx = x2 - x1,
      dy = y2 - y1,
      d = Math.hypot(dx, dy) || 1,
      ux = dx / d,
      uy = dy / d;
    const tx = round(x2 - ux * RADIUS),
      ty = round(y2 - uy * RADIUS),
      bx = tx - ux * 7,
      by = ty - uy * 7;
    arrows += `M${x1},${y1}L${tx},${ty}`;
    arrowHeads += `M${tx},${ty}L${round(bx - uy * 3.5)},${round(by + ux * 3.5)}L${round(bx + uy * 3.5)},${round(by - ux * 3.5)}Z`;
  }
  const cap = s.maxElements,
    edgeBudget = cap - s.shownNodes;
  let emitted = 0;
  for (const d of [plain, arrows])
    if (d && emitted < edgeBudget)
      (write("path", {
        d,
        fill: "none",
        stroke: MUTED_INK,
        "stroke-width": 1,
        class: "axylo-edge axylo-line",
      }),
        emitted++);
  if (arrowHeads && emitted < edgeBudget)
    (write("path", { d: arrowHeads, fill: MUTED_INK, class: "axylo-edge axylo-arrow" }), emitted++);
  for (const i of s.visible) {
    write("circle", {
      cx: sx[i]!,
      cy: sy[i]!,
      r: RADIUS,
      fill: s.paints[i]!,
      stroke: SURFACE_INK,
      "data-index": i,
      class: "axylo-node axylo-point",
    });
    emitted++;
  }
  return cap - emitted;
}

function drawLabels(
  s: GraphState,
  env: RenderEnv,
  svg: SVGSVGElement,
  maxLabels: number,
  cache: Map<string, number[]>,
  texts: SVGTextElement[],
): void {
  const sx = s.sx!,
    sy = s.sy!,
    box = new Float32Array(maxLabels * 4);
  let used = 0;
  let accepted = 0;

  // With at most 200 winners, both passes can reuse the same bounded rectangle buffer.
  const tryPlace = (bx: number, by: number, right: number, bottom: number): boolean => {
    if (accepted >= maxLabels || bx < 0 || by < 0 || right > env.width || bottom > env.height)
      return false;
    const bi = accepted * 4;
    for (let i = 0; i < bi; i += 4)
      if (bx < box[i + 2]! && right > box[i]! && by < box[i + 3]! && bottom > box[i + 1]!)
        return false;
    box[bi] = bx;
    box[bi + 1] = by;
    box[bi + 2] = right;
    box[bi + 3] = bottom;
    accepted++;
    return true;
  };

  const preCull = s.shownNodes > 64;
  const labelAt = (text: string, x: number, y: number, cls: string, back = x): void => {
    const w = text.length * 6.8,
      // Near the right edge the label ends at `back`, the node's far side, so it never covers its own dot;
      // the cull box shifts with it so those labels are not dropped as out of bounds. Anchors stay in
      // [PAD - 7, width - 6] (nodes are mapped inside the padding), so x needs no clamp.
      shift = x + w > env.width - 6 ? ((x = back), w) : 0;
    if (!text || (preCull && !tryPlace(x - shift, y, x - shift + Math.max(8, w), y + 12))) return;
    const attrs = {
      x, y: clamp(y + 10, 12, env.height - 6),
      fill: INK, "font-size": 11, class: cls + " axylo-text-halo",
      "text-anchor": shift ? "end" : "start",
    };
    const node = texts[used] ??= svg.appendChild(svgNode(svg.ownerDocument, "text", {}));
    used++;
    updateSvg(node, attrs, text);
  };
  for (const i of s.labelOrder) {
    // Outside the pre-cull nothing is accepted yet, so this only stops a full pre-cull or a zero budget.
    if (accepted >= maxLabels) break;
    labelAt(s.labels[i]!, sx[i]! + RADIUS + 2, sy[i]! - 6, "axylo-label", sx[i]! - RADIUS - 2);
  }
  const { visibleEdges, shownEdges } = s;
  for (let rank = 0; rank < shownEdges && accepted < maxLabels; rank++) {
    const e = visibleEdges ? visibleEdges[rank]! : rank,
      label = s.edgeLabels[e]!;
    if (!label) continue;
    const a = s.source[e]!,
      b = s.target[e]!;
    labelAt(
      label,
      a === b ? sx[a]! : round((sx[a]! + sx[b]!) / 2),
      a === b ? sy[a]! - RADIUS - 24 : round((sy[a]! + sy[b]!) / 2) - 12,
      "axylo-edge-label axylo-label",
    );
  }
  while (texts.length > used) texts.pop()!.remove();
  if (!used) return;
  const hasBBox = typeof texts[0]!.getBBox === "function";
  if (preCull && !hasBBox) return;
  accepted = 0;
  const rejected: SVGTextElement[] = [];
  // Anchor-relative boxes survive resize while the text, anchor side and resolved font stay the same.
  if (cache.size > 4096) cache.clear();
  const view = svg.ownerDocument.defaultView,
    fonts: Record<string, string> = {};
  for (const node of texts) {
    if (accepted >= maxLabels) {
      rejected.push(node);
      continue;
    }
    const ax = Number(node.getAttribute("x")),
      ay = Number(node.getAttribute("y")),
      cls = node.getAttribute("class")!;
    let hit: number[] | undefined;
    if (hasBBox) {
      if (fonts[cls] == null) {
        const font = view?.getComputedStyle?.(node);
        fonts[cls] = font ? font.fontFamily + font.fontSize + font.fontWeight : "";
      }
      const key = node.textContent + "\0" + node.getAttribute("text-anchor") + fonts[cls];
      if (!(hit = cache.get(key)))
        try {
          const bb = node.getBBox(),
            x = bb.x - ax,
            y = bb.y - ay;
          if (bb.width > 0 && bb.height > 0)
            cache.set(key, (hit = [x, y, x + bb.width, y + bb.height]));
        } catch {}
    }
    const w = node.textContent!.length * 7.2,
      shift = node.getAttribute("text-anchor")! < "s" ? w : 0;
    hit ??= [-shift, -10, w - shift, 2];
    if (tryPlace(ax + hit[0]!, ay + hit[1]!, ax + hit[2]!, ay + hit[3]!))
      texts[accepted - 1] = node;
    else rejected.push(node);
  }
  for (const node of rejected) node.remove();
  texts.length = accepted;
}

function readGraph(s: GraphState, i: number): KeyboardReading<GraphPoint> | null {
  if (!inRange(i, s.ids.length)) return null;
  const v = s.value[i]!,
    group = s.groups[i]!;
  const point: GraphPoint = {
    index: i,
    id: s.ids[i]!,
    label: s.labels[i]!,
    group,
    value: v,
    degree: s.degree[i]!,
    inDegree: s.inDegree[i]!,
    outDegree: s.outDegree[i]!,
  };
  return {
    index: i,
    point,
    text: `${point.label}: degree ${point.degree}${s.anyDirected ? ` (${point.inDegree} in, ${point.outDegree} out)` : ""}${group ? `, group ${group}` : ""}${finite(v) ? `, value ${numberFormat(s.options.locale).format(v)}` : ""}.`,
  };
}

function navigateGraph(s: GraphState, current: number, key: NavigationKey): NavigationResult {
  const n = s.ids.length;
  if (!n) return -1;
  const i = inRange(current, n) ? current : 0;
  const nb = (v: number) => s.adj.subarray(s.adjStart[v]!, s.adjStart[v + 1]!);
  if (key === "ArrowDown" || key === "ArrowUp") {
    const a = inRange(s.anchor, n) && i !== s.anchor && nb(s.anchor).includes(i) ? s.anchor : i;
    const list = nb(a),
      count = list.length;
    if (!count) return i;
    s.anchor = a;
    const down = key === "ArrowDown";
    return list[
      a === i ? (down ? 0 : count - 1) : (list.indexOf(i) + (down ? 1 : count - 1)) % count
    ]!;
  }
  if (key === "Escape") return inRange(s.anchor, n) ? s.anchor : i;
  s.anchor = -1;
  return key === "Enter" || key === " " ? { focus: i, select: true } : navigateIndex(n, i, key);
}

function graphTable(s: GraphState, page: number, pageSize: number, format?: NumberText): TablePage {
  const f = numberFormat(s.options.locale);
  return pageOf(["Node", "Group", "Degree", "Value"], s.ids.length, page, pageSize, (i) => {
    const v = s.value[i]!;
    return [
      s.labels[i]!,
      s.groups[i]!,
      format ? format(s.degree[i]!) : String(s.degree[i]!),
      format ? format(v) : finite(v) ? f.format(v) : "—",
    ];
  });
}

function graphLookup(s: GraphState): LookupIndex {
  return {
    hit(x, y) {
      const sx = s.sx,
        sy = s.sy;
      if (!s.plot || !sx || !sy) return null;
      let found = -1,
        best = (RADIUS + TOLERANCE) ** 2;
      for (const i of s.visible) {
        const d = (x - sx[i]!) ** 2 + (y - sy[i]!) ** 2;
        if (d <= best) ((best = d), (found = i));
      }
      return found < 0 ? null : { index: found, distance: Math.sqrt(best) };
    },
  };
}

function graphSummary(s: GraphState): string {
  const n = s.ids.length,
    m = s.source.length,
    pl = (k: number, w: string) => `${k} ${w}${k === 1 ? "" : "s"}`;
  return `Graph: ${pl(n, "node")}, ${pl(m, "edge")}, ${pl(s.components, "component")}.${s.shownNodes < n || s.shownEdges < m ? ` Showing ${s.shownNodes} nodes and ${s.shownEdges} edges; the table lists every node.` : ""}`;
}

export const graphDriver: TableDriver<GraphOptions, GraphState, GraphPoint> = {
  cssTheme: true,
  adoptSvg(svg, _state, seeds) {
    // Font measurement can select different labels in the browser. Seed only the geometry cursor.
    const texts = seeds.graphTexts(svg);
    adoptCursors(svg, seeds, 0, svg.children.length - texts.length);
    boxCache.set(svg, { boxes: new Map(), texts });
  },
  kind: "graph",
  defaultLookupMode: "nearest",
  prepare: (options, sink) => wrapPrepared(prepareGraph(options, sink)),
  measureAndRender: renderGraph,
  summary: graphSummary,
  readPoint: readGraph,
  navigate: navigateGraph,
  table: graphTable,
  createLookup: graphLookup,
  geometry: plotOf,
  focusCoords(s, index) {
    const sx = s.sx,
      sy = s.sy,
      n = s.ids.length;
    if (!s.plot || !sx || !sy || !inRange(index, n + s.source.length)) return null;
    if (index < n) return s.shownNode[index] ? dotFocus(sx[index]!, sy[index]!, RADIUS + 3) : null;
    const e = index - n;
    if (!s.shownEdge[e]) return null;
    const a = s.source[e]!,
      b = s.target[e]!;
    return dotFocus(
      a === b ? sx[a]! : (sx[a]! + sx[b]!) / 2,
      a === b ? sy[a]! - RADIUS - 13.5 : (sy[a]! + sy[b]!) / 2,
    );
  },
  keyOf: edgeKeyOf,
  resolveKey: edgeResolveKey,
};

export type GraphHost = ShellHost<GraphOptions, GraphPoint>;
type GraphFeature = AnyFeature<GraphHost>;

/** Mounts a node-link graph; the same two overloads as `line()`, so capabilities are promised only for fixed lists. */
export function graph<const Features extends readonly GraphFeature[]>(
  element: HTMLElement,
  options: GraphOptions,
  extra: Omit<MountOptions<GraphOptions, Features & FeatureIdCheck<Features>>, "options"> & {
    readonly features: Features & FeatureIdCheck<Features>;
  },
): ShellChart<GraphOptions, GraphPoint, CapabilitiesOf<Features>>;
export function graph<const Features extends readonly GraphFeature[] | undefined = undefined>(
  element: HTMLElement,
  options: GraphOptions,
  extra?: Omit<
    MountOptions<GraphOptions, Features & FeatureIdCheck<NonNullable<Features>>>,
    "options"
  >,
): ShellChart<GraphOptions, GraphPoint>;
export function graph(
  element: HTMLElement,
  options: GraphOptions,
  extra?: Omit<MountOptions<GraphOptions, readonly GraphFeature[] | undefined>, "options">,
): ShellChart<GraphOptions, GraphPoint> {
  return mount(element, graphDriver, { ...extra, options: { ...options } });
}
