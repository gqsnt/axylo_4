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
import type { NumberText, TableDriver } from "../shell/runtime.js";
import {
  color,
  inRange,
  navigateIndex,
  pageOf,
  report,
  round,
  type BasicOptions,
} from "./basic-core.js";
import { doubles } from "../stats/numeric.js";
import { adoptRootCursor, cursorSlots, type SvgCursor } from "./cursor.js";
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
  const fx = doubles(n),
    fy = doubles(n);
  const useTree = n > EXACT_LIMIT,
    cap = useTree ? 4 * n + 16 : 0;
  const widthArr = doubles(cap),
    cxArr = doubles(cap),
    cyArr = doubles(cap),
    afx = doubles(cap),
    afy = doubles(cap);
  const mass = new Int32Array(cap),
    children = new Int32Array(cap);
  const links = new Int32Array(useTree ? n : 0),
    tails = new Int32Array(cap);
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
    let sumX = 0, sumY = 0;
    if (base) {
      used += 4;
      mass.fill(0, base, base + 4);
    }
    // A circular bucket needs only its tail to append in stable input order.
    const tail = tails[c]!, first = links[tail]!;
    links[tail] = n;
    for (let p = first; p < n;) {
      const x = px[p]!,
        y = py[p]!,
        next = links[p]!;
      sumX += x;
      sumY += y;
      if (base) {
        const k = base + +(x >= midX) + 2 * +(y >= midY);
        if (mass[k]!++) {
          const last = tails[k]!;
          links[p] = links[last]!;
          links[last] = p;
        } else links[p] = p;
        tails[k] = p;
      }
      p = next;
    }
    cxArr[c] = sumX / mc;
    cyArr[c] = sumY / mc;
    if (base) {
      for (let q = 0; q < 4; q++) {
        if (mass[base + q]) build(base + q, q & 1 ? midX : x0, q & 2 ? midY : y0, h, depth + 1);
        tails[base + q] = c;
      }
    } else {
      // Each point belongs to one leaf. Its cell-to-cell forces are added after the pair traversal.
      for (let p = first; p < n;) {
        const next = links[p]!;
        if (mc <= LEAF_MAX) {
          for (let q = next; q < n; q = links[q]!) repel(p, q);
        } else {
          // A depth- or capacity-limited leaf still needs a bounded approximation for coincident points.
          const w = mc - 1, x = px[p]!, y = py[p]!;
          repel(p, -1, x - (sumX - x) / w, y - (sumY - y) / w, w);
        }
        links[p] = c;
        p = next;
      }
    }
  }

  function addForce(ax: Float64Array, ay: Float64Array, p: number, dx: number, dy: number, strength: number): void {
    ax[p]! += dx * strength;
    ay[p]! += dy * strength;
  }

  function repel(p: number, q: number, dx = px[p]! - px[q]!, dy = py[p]! - py[q]!, weight = 1): void {
    if (dx === 0 && dy === 0) {
      const stamp = p + (q < 0 ? 1 : q);
      dx = Math.cos(stamp);
      dy = Math.sin(stamp);
    }
    const f = weight * inverse(dx * dx + dy * dy);
    addForce(fx, fy, p, dx, dy, f);
    if (q >= 0) addForce(fx, fy, q, dx, dy, -f);
  }

  // Each recursive step descends one of two trees of depth at most 40. Reversed child order
  // preserves the floating-point accumulation order of a last-in-first-out pair traversal.
  function siblings(base: number): void {
    for (let i = base + 3; i >= base; i--) {
      if (!mass[i]) continue;
      for (let j = base + 3; j > i; j--) if (mass[j]) solveDual(i, j);
      if (children[i]) siblings(children[i]!);
    }
  }

  function solveDual(a: number, b: number): void {
    const baseA = children[a]!, baseB = children[b]!;
    const dx = cxArr[a]! - cxArr[b]!, dy = cyArr[a]! - cyArr[b]!;
    const d2 = dx * dx + dy * dy;
    const wa = widthArr[a]!, wb = widthArr[b]!, wsum = wa + wb;
    if ((!baseA && !baseB) || wsum * wsum < DUAL_THETA2 * d2) {
      const inv = inverse(d2), fA = mass[b]! * inv, fB = mass[a]! * inv;
      addForce(afx, afy, a, dx, dy, fA);
      addForce(afx, afy, b, dx, dy, -fB);
    } else {
      const splitA = !baseB || (baseA > 0 && wa >= wb), base = splitA ? baseA : baseB;
      for (let q = base + 3; q >= base; q--)
        if (mass[q]) solveDual(splitA ? q : a, splitA ? b : q);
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
      links[n - 1] = 0;
      tails[0] = n - 1;
      mass[0] = n;
      build(0, minX, minY, Math.max(maxX - minX, maxY - minY, 1e-9), 0);
      siblings(children[0]!);
      // After partitioning, the links lead upward: a cell to its parent, a point to its leaf.
      for (let c = 1; c < used; c++) {
        const parent = tails[c]!;
        afx[c]! += afx[parent]!;
        afy[c]! += afy[parent]!;
      }
      for (let p = 0; p < n; p++) {
        const leaf = links[p]!;
        fx[p]! += afx[leaf]!;
        fy[p]! += afy[leaf]!;
      }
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
      addForce(fx, fy, s, dx, dy, d);
      addForce(fx, fy, t, dx, dy, -d);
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
  const values = doubles(nodes.length),
    x = doubles(nodes.length),
    y = doubles(nodes.length),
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
    wts = doubles(edges.length),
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
  const circular = layout === "circular";
  for (let i = 0; i < n; i++) {
    if (layout === "grid") {
      px[i] = i % cols;
      py[i] = (i / cols) | 0;
    } else if (circular || px[i] !== px[i]) {
      const r = circular ? 1 : Math.sqrt(i + 0.5);
      const a = circular ? (i / n) * TURN - Math.PI / 2 : i * GOLDEN;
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

const boxCache = new WeakMap<SVGSVGElement, Map<string, number[]>>();

function renderGraph(s: GraphState, env: RenderEnv, svg: SVGSVGElement, dirtyMask: number): void {
  if (!(dirtyMask & 3) && s.sx) return;
  let cache = boxCache.get(svg);
  if (!cache) boxCache.set(svg, (cache = new Map()));
  const out = prepareSvg(svg, env.width, env.height);
  const remaining = drawGraph(s, env, out.write);
  drawLabels(s, env, svg, Math.min(remaining, 200), cache, out);
}

function drawGraph(
  s: GraphState,
  env: RenderEnv,
  write: ReturnType<typeof prepareSvg>["write"],
): number {
  const n = s.ids.length,
    w = env.width - 2 * PAD,
    h = env.height - 2 * PAD;
  const sx = (s.sx ??= doubles(n).fill(NaN)),
    sy = (s.sy ??= doubles(n).fill(NaN));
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
  const project = (values: Float64Array, pixels: Float64Array, size: number) => {
    const [lo, hi] = extent(values), span = hi / 2 - lo / 2;
    for (const i of s.visible)
      pixels[i] = round(PAD + (span > 0 ? ((values[i]! / 2 - lo / 2) / span) * size : size / 2));
  };
  project(s.px, sx, w);
  project(s.py, sy, h);
  const strokes = ["", ""];
  let heads = "";
  const { visibleEdges, shownEdges } = s;
  for (let rank = 0; rank < shownEdges; rank++) {
    const e = visibleEdges?.[rank] ?? rank, a = s.source[e]!, b = s.target[e]!;
    const x = sx[a]!, y = sy[a]!, directed = s.directedEdge[e]!;
    let path: string;
    if (a === b) {
      const start = `M${x},${y - RADIUS}`;
      path = start + "c-12,-18 12,-18 0,0";
      if (directed) heads += start + "l6.24,-3.05l-5.82,-3.88Z";
    } else {
      let tx = sx[b]!, ty = sy[b]!;
      if (directed) {
        const dx = tx - x, dy = ty - y, length = Math.hypot(dx, dy) || 1;
        const ux = dx / length, uy = dy / length;
        tx = round(tx - ux * RADIUS);
        ty = round(ty - uy * RADIUS);
        const bx = tx - ux * 7, by = ty - uy * 7;
        heads += `M${tx},${ty}L${round(bx - uy * 3.5)},${round(by + ux * 3.5)}L${round(bx + uy * 3.5)},${round(by - ux * 3.5)}Z`;
      }
      path = `M${x},${y}L${tx},${ty}`;
    }
    strokes[directed] += path;
  }
  let remaining = s.maxElements - s.shownNodes;
  for (const d of strokes) {
    if (!d || !remaining) continue;
    write("path", { d, fill: "none", stroke: MUTED_INK, "stroke-width": 1, class: "axylo-edge axylo-line" });
    remaining--;
  }
  if (heads && remaining) {
    write("path", { d: heads, fill: MUTED_INK, class: "axylo-edge axylo-arrow" });
    remaining--;
  }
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
  }
  return remaining;
}

/** Boxes touch at their boundaries. Only a positive area of overlap displaces a later label. */
function labelPlacement(env: RenderEnv, limit: number) {
  const box = new Float32Array(limit * 4);
  let used = 0;
  return (left: number, top: number, right: number, bottom: number): boolean => {
    if (used === box.length || left < 0 || top < 0 || right > env.width || bottom > env.height)
      return false;
    for (let i = 0; i < used; i += 4)
      if (left < box[i + 2]! && right > box[i]! && top < box[i + 3]! && bottom > box[i + 1]!)
        return false;
    box[used++] = left;
    box[used++] = top;
    box[used++] = right;
    box[used++] = bottom;
    return true;
  };
}

function drawLabels(
  s: GraphState,
  env: RenderEnv,
  svg: SVGSVGElement,
  maxLabels: number,
  cache: Map<string, number[]>,
  out: SvgCursor,
): void {
  const { shownNodes, shownEdges, labelOrder, visibleEdges, sx, sy } = s;
  const dense = shownNodes > 64;
  const preCull = dense && labelPlacement(env, maxLabels);
  const candidates = new Uint32Array(dense ? maxLabels : shownNodes + shownEdges);
  let count = 0;
  let x = 0, y = 0;
  let text = "", cls = "", anchor = "";
  // Reproject from a rank instead of allocating geometry records for rejected labels.
  const locate = (rank: number, cull = false) => {
    const node = rank < shownNodes;
    if (node) {
      const i = labelOrder[rank]!;
      text = s.labels[i]!;
      x = sx![i]! + RADIUS + 2;
      y = sy![i]! - 6;
    } else {
      const e = visibleEdges?.[rank - shownNodes] ?? rank - shownNodes;
      text = s.edgeLabels[e]!;
      if (!text) return false;
      const a = s.source[e]!, b = s.target[e]!;
      x = a === b ? sx![a]! : round((sx![a]! + sx![b]!) / 2);
      y = a === b ? sy![a]! - RADIUS - 24 : round((sy![a]! + sy![b]!) / 2) - 12;
    }
    const width = text.length * 6.8, end = x + width > env.width - 6;
    if (end && node) x = sx![labelOrder[rank]!]! - RADIUS - 2;
    const left = end ? x - width : x;
    if (!text || (cull && preCull && !preCull(left, y, left + Math.max(8, width), y + 12)))
      return false;
    y = clamp(y + 10, 12, env.height - 6);
    cls = (node ? "" : "axylo-edge-label ") + "axylo-label axylo-text-halo";
    anchor = end ? "end" : "start";
    return true;
  };
  const write = () =>
    out.write("text", {
      x, y, fill: INK, "font-size": 11, class: cls, "text-anchor": anchor,
    }, text) as SVGTextElement;
  const fonts: Record<string, string> = {};
  const sample = (el: SVGTextElement) => {
    const name = el.getAttribute("class")!;
    if (fonts[name] !== undefined || !el.getBBox) return;
    const font = svg.ownerDocument.defaultView?.getComputedStyle?.(el);
    fonts[name] = font ? font.fontFamily + font.fontSize + font.fontWeight : "";
  };
  for (const el of cursorSlots.get(svg)![0])
    if (el.tagName === "text") sample(el as SVGTextElement);
  if (cache.size > 4096) cache.clear();
  const key = () => text + "\0" + anchor + fonts[cls];
  let hasBBox = true;
  const pending: SVGTextElement[] = [];
  // Attach all cache misses before the first glyph read. Subsequent frames usually need none.
  for (let rank = 0; rank < shownNodes + shownEdges && maxLabels; rank++) {
    if (!locate(rank, true)) continue;
    candidates[count++] = rank;
    if (hasBBox && (fonts[cls] === undefined || !cache.has(key()))) {
      const el = write();
      pending[count - 1] = el;
      hasBBox = typeof el.getBBox === "function";
      if (cache.size) sample(el);
    }
    if (preCull && count === maxLabels) break;
  }
  const place = labelPlacement(env, maxLabels);
  let kept = 0;
  for (let i = 0; i < count; i++) {
    const rank = candidates[i]!;
    locate(rank);
    const el = pending[i];
    if (el) sample(el);
    const k = key();
    let hit = cache.get(k);
    if (!hit && hasBBox && el)
      try {
        const bb = el.getBBox(), left = bb.x - x, top = bb.y - y;
        if (bb.width > 0 && bb.height > 0) {
          hit = [left, top, left + bb.width, top + bb.height];
          cache.set(k, hit);
        }
      } catch {}
    const w = text.length * 7.2, left = anchor === "end" ? -w : 0;
    if ((dense && !hasBBox) || (hit
      ? place(x + hit[0]!, y + hit[1]!, x + hit[2]!, y + hit[3]!)
      : place(x + left, y - 10, x + (w + left), y + 2))) {
      candidates[kept++] = rank;
      if (kept === maxLabels) break;
    }
  }
  if (pending.length) {
    // The cursor advanced over provisional text. Replay the geometry prefix before committing winners.
    out = prepareSvg(svg, env.width, env.height);
    drawGraph(s, env, out.write);
  }
  for (let i = 0; i < kept; i++) {
    locate(candidates[i]!);
    write();
  }
  out.finish();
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
  adoptSvg: adoptRootCursor,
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
