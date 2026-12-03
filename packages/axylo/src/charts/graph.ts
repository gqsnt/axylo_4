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
import { mount } from "../shell/index.js";
import type { NumberText, TableDriver } from "../shell/runtime.js";
import {
  clearSvg,
  color,
  inRange,
  navigateIndex,
  pageOf,
  report,
  round,
  svgChild,
  type BasicOptions,
} from "./basic-core.js";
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
  readonly shownEdge: Uint8Array;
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
  let stackA = new Int32Array(useTree ? 1024 : 0),
    stackB = new Int32Array(useTree ? 1024 : 0);
  let used = 0;

  function build(c: number, x0: number, y0: number, width: number, depth: number): void {
    const mc = mass[c]!,
      h = width * 0.5,
      midX = x0 + h,
      midY = y0 + h;
    const base = mc > LEAF_MAX && depth < 40 && used + 4 <= cap ? used : 0;
    children[c] = base;
    widthArr[c] = width;
    afx[c] = 0;
    afy[c] = 0;
    let sumX = 0,
      sumY = 0,
      p = heads[c]!;
    if (base) {
      used += 4;
      mass[base] = mass[base + 1] = mass[base + 2] = mass[base + 3] = 0;
      for (let i = 0; i < mc; i++) {
        const x = px[p]!,
          y = py[p]!,
          next = links[p]!;
        sumX += x;
        sumY += y;
        const k = base + +(x >= midX) + 2 * +(y >= midY);
        if (mass[k]) links[tails[k]!] = p;
        else heads[k] = p;
        tails[k] = p;
        mass[k]!++;
        p = next;
      }
      mx[c] = sumX;
      my[c] = sumY;
      cxArr[c] = sumX / mc;
      cyArr[c] = sumY / mc;
      for (let q = 0; q < 4; q++) {
        if (mass[base + q]) build(base + q, q & 1 ? midX : x0, q & 2 ? midY : y0, h, depth + 1);
      }
    } else {
      for (let i = 0; i < mc; i++) {
        sumX += px[p]!;
        sumY += py[p]!;
        p = links[p]!;
      }
      mx[c] = sumX;
      my[c] = sumY;
      cxArr[c] = sumX / mc;
      cyArr[c] = sumY / mc;
    }
  }

  function solveDual(): void {
    let sp = 1;
    stackA[0] = 0;
    stackB[0] = 0;
    while (sp > 0) {
      if (sp + 10 > stackA.length) {
        const nextA = new Int32Array(stackA.length * 2),
          nextB = new Int32Array(stackB.length * 2);
        nextA.set(stackA);
        nextB.set(stackB);
        stackA = nextA;
        stackB = nextB;
      }
      sp--;
      const a = stackA[sp]!,
        b = stackB[sp]!;
      if (a === b) {
        const base = children[a]!;
        if (base > 0) {
          for (let i = 0; i < 4; i++) {
            const ci = base + i;
            if (!mass[ci]) continue;
            stackA[sp] = ci;
            stackB[sp] = ci;
            sp++;
            for (let j = i + 1; j < 4; j++) {
              const cj = base + j;
              if (mass[cj]) {
                stackA[sp] = ci;
                stackB[sp] = cj;
                sp++;
              }
            }
          }
        } else {
          const mc = mass[a]!;
          if (mc <= 1) continue;
          if (mc <= LEAF_MAX) {
            for (let p = heads[a]!, i = 0; i < mc; i++, p = links[p]!) {
              const x1 = px[p]!,
                y1 = py[p]!;
              for (let q = links[p]!, j = i + 1; j < mc; j++, q = links[q]!) {
                let dx = x1 - px[q]!,
                  dy = y1 - py[q]!;
                if (dx === 0 && dy === 0) ((dx = Math.cos(p + q)), (dy = Math.sin(p + q)));
                const d2 = dx * dx + dy * dy,
                  f = d2 > 1e-4 ? 1 / d2 : 1e4;
                fx[p]! += dx * f;
                fy[p]! += dy * f;
                fx[q]! -= dx * f;
                fy[q]! -= dy * f;
              }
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
              const d2 = dx * dx + dy * dy,
                f = w * (d2 > 1e-4 ? 1 / d2 : 1e4);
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
        const inv = d2 > 1e-4 ? 1 / d2 : 1e4;
        const fA = mass[b]! * inv,
          fB = mass[a]! * inv;
        afx[a]! += dx * fA;
        afy[a]! += dy * fA;
        afx[b]! -= dx * fB;
        afy[b]! -= dy * fB;
      } else if (baseB === 0 || (baseA > 0 && wa >= wb)) {
        for (let q = 0; q < 4; q++) {
          if (mass[baseA + q]) {
            stackA[sp] = baseA + q;
            stackB[sp] = b;
            sp++;
          }
        }
      } else {
        for (let q = 0; q < 4; q++) {
          if (mass[baseB + q]) {
            stackA[sp] = a;
            stackB[sp] = baseB + q;
            sp++;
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
          let dx = px[i]! - px[j]!,
            dy = py[i]! - py[j]!;
          // Coincident nodes separate along an index-derived direction, never a random one.
          if (dx === 0 && dy === 0) ((dx = Math.cos(i + j)), (dy = Math.sin(i + j)));
          const d2 = dx * dx + dy * dy,
            f = d2 > 1e-4 ? 1 / d2 : 1e4;
          fx[i]! += dx * f;
          fy[i]! += dy * f;
          fx[j]! -= dx * f;
          fy[j]! -= dy * f;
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
      if (!(f > 0) || !Number.isFinite(f)) continue;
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

function prepareGraph(options: GraphOptions, sink: DiagnosticSink): GraphState | null {
  const nodes = Array.isArray(options.nodes) ? options.nodes : [],
    edges = Array.isArray(options.edges) ? options.edges : [];
  const byId = new Map<string, number>(),
    fromRow = new Int32Array(nodes.length).fill(-1);
  const ids: string[] = [],
    labels: string[] = [],
    groups: string[] = [],
    paints: string[] = [],
    values: number[] = [];
  const fixedX: number[] = [],
    fixedY: number[] = [],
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
    values.push(okVal ? node.value : NaN);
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
    fixedX.push(placed ? node.x! : NaN);
    fixedY.push(placed ? node.y! : NaN);
  }
  const n = ids.length;
  const resolve = (ref: unknown): number =>
    typeof ref === "string"
      ? (byId.get(ref) ?? -1)
      : typeof ref === "number" && inRange(ref, nodes.length)
        ? fromRow[ref]!
        : -1;
  const src: number[] = [],
    tgt: number[] = [],
    dir: number[] = [],
    wts: number[] = [],
    edgeLabels: string[] = [];
  let anyDirected = false;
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
    if (d) anyDirected = true;
    src.push(s);
    tgt.push(t);
    dir.push(+d);
    wts.push(edge.weight ?? 1);
    edgeLabels.push(typeof edge.label === "string" ? edge.label : "");
  }
  if (options.strict && errors) return null;
  const source = Int32Array.from(src),
    target = Int32Array.from(tgt),
    directedEdge = Uint8Array.from(dir),
    weight = Float64Array.from(wts),
    m = source.length;
  const degree = new Int32Array(n),
    inDegree = new Int32Array(n),
    outDegree = new Int32Array(n),
    parent = new Int32Array(n),
    rawDeg = new Int32Array(n);
  for (let i = 0; i < n; i++) parent[i] = i;
  const find = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]!]!;
    return i;
  };
  for (let e = 0; e < m; e++) {
    const s = source[e]!,
      t = target[e]!;
    degree[s]!++;
    degree[t]!++;
    if (directedEdge[e]) (outDegree[s]!++, inDegree[t]!++);
    parent[find(s)] = find(t);
    if (s !== t) (rawDeg[s]!++, rawDeg[t]!++);
  }
  let components = 0;
  for (let i = 0; i < n; i++) if (find(i) === i) components++;
  const rawStart = new Int32Array(n + 1);
  for (let i = 0; i < n; i++) rawStart[i + 1] = rawStart[i]! + rawDeg[i]!;
  const cursor = rawStart.slice(0, n),
    rawAdj = new Int32Array(rawStart[n]!);
  for (let e = 0; e < m; e++) {
    const s = source[e]!,
      t = target[e]!;
    if (s !== t) ((rawAdj[cursor[s]!++] = t), (rawAdj[cursor[t]!++] = s));
  }
  const adjStart = new Int32Array(n + 1);
  let write = 0;
  for (let i = 0; i < n; i++) {
    const s0 = rawStart[i]!,
      s1 = rawStart[i + 1]!;
    if (s1 === s0 + 1) rawAdj[write++] = rawAdj[s0]!;
    else if (s1 > s0) {
      const slice = rawAdj.subarray(s0, s1).sort();
      for (let k = 0, prev = -1; k < slice.length; k++)
        if (slice[k]! !== prev) rawAdj[write++] = prev = slice[k]!;
    }
    adjStart[i + 1] = write;
  }
  const adj = rawAdj.subarray(0, write),
    px = new Float64Array(n),
    py = new Float64Array(n);
  const layout = options.layout ?? "force",
    cols = Math.ceil(Math.sqrt(n));
  for (let i = 0; i < n; i++) {
    if (layout === "circular") {
      const a = (i / n) * TURN - Math.PI / 2;
      px[i] = Math.cos(a);
      py[i] = Math.sin(a);
    } else if (layout === "grid") ((px[i] = i % cols), (py[i] = (i / cols) | 0));
    else if (fixedX[i] === fixedX[i]) ((px[i] = fixedX[i]!), (py[i] = fixedY[i]!));
    else {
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
  const shownNode = new Uint8Array(n),
    shownEdge = new Uint8Array(m);
  let shownNodes = n,
    shownEdges = m;
  if (n + m > cap) {
    shownNodes = Math.min(n, Math.max(cap - m, Math.ceil(cap / 2)));
    const order = new Int32Array(n);
    for (let i = 0; i < n; i++) order[i] = i;
    order.sort((a, b) => degree[b]! - degree[a]! || a - b);
    for (let k = 0; k < shownNodes; k++) shownNode[order[k]!] = 1;
    const budget = cap - shownNodes;
    shownEdges = 0;
    for (let e = 0; e < m && shownEdges < budget; e++)
      if (shownNode[source[e]!] && shownNode[target[e]!]) ((shownEdge[e] = 1), shownEdges++);
    report(
      sink,
      { code: "AX132", severity: "hint", count: n + m - shownNodes - shownEdges },
      __DEV__
        ? "The graph has more nodes and edges than maxElements; the busiest are drawn and the table lists every node."
        : "",
    );
  } else (shownNode.fill(1), shownEdge.fill(1));
  return {
    options,
    sink,
    ids,
    labels,
    groups,
    paints,
    value: Float64Array.from(values),
    source,
    target,
    weight,
    edgeLabels,
    directedEdge,
    maxElements: cap,
    degree,
    inDegree,
    outDegree,
    adjStart,
    adj,
    px,
    py,
    shownNode,
    shownEdge,
    shownNodes,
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
  const n = s.ids.length,
    w = env.width - 2 * PAD,
    h = env.height - 2 * PAD;
  svg.setAttribute("width", String(env.width));
  svg.setAttribute("height", String(env.height));
  svg.setAttribute("viewBox", `0 0 ${env.width} ${env.height}`);
  clearSvg(svg);
  const sx = (s.sx = new Float64Array(n).fill(NaN)),
    sy = (s.sy = new Float64Array(n).fill(NaN));
  s.plot = null;
  if (!n) return;
  if (!(w > 0 && h > 0 && finite(env.width + env.height)))
    return report(
      s.sink,
      { code: "AX142", severity: "hint" },
      __DEV__ ? "The plot is too small to draw the graph." : "",
    );
  s.plot = { left: PAD, top: PAD, width: w, height: h };
  const [minX, maxX] = extent(s.px),
    [minY, maxY] = extent(s.py),
    spanX = maxX / 2 - minX / 2,
    spanY = maxY / 2 - minY / 2;
  const map = (v: number, lo: number, span: number, size: number): number =>
    round(PAD + (span > 0 ? ((v / 2 - lo / 2) / span) * size : size / 2));
  for (let i = 0; i < n; i++)
    if (s.shownNode[i])
      ((sx[i] = map(s.px[i]!, minX, spanX, w)), (sy[i] = map(s.py[i]!, minY, spanY, h)));
  let plain = "",
    arrows = "",
    arrowHeads = "";
  for (let e = 0; e < s.source.length; e++) {
    if (!s.shownEdge[e]) continue;
    const a = s.source[e]!,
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
      (svgChild(svg, "path", {
        d,
        fill: "none",
        stroke: MUTED_INK,
        "stroke-width": 1,
        class: "axylo-edge axylo-line",
      }),
        emitted++);
  if (arrowHeads && emitted < edgeBudget)
    (svgChild(svg, "path", { d: arrowHeads, fill: MUTED_INK, class: "axylo-edge axylo-arrow" }),
      emitted++);
  for (let i = 0; i < n && emitted < cap; i++)
    if (s.shownNode[i]) {
      svgChild(svg, "circle", {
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
  if (emitted === cap) return;
  const order = new Int32Array(s.shownNodes);
  for (let i = 0, oi = 0; i < n; i++) if (s.shownNode[i]) order[oi++] = i;
  order.sort((a, b) => s.degree[b]! - s.degree[a]! || a - b);

  const maxLabels = Math.min(cap - emitted, 200),
    cellW = Math.max(48, env.width / 128),
    cellH = Math.max(16, env.height / 128),
    gCols = Math.max(1, Math.ceil(env.width / cellW)),
    gRows = Math.max(1, Math.ceil(env.height / cellH)),
    heads = new Int32Array(gCols * gRows).fill(-1),
    box = new Float32Array(maxLabels * 4),
    entryBox: number[] = [],
    entryNext: number[] = [];
  let accepted = 0;

  const tryPlace = (bx: number, by: number, right: number, bottom: number): boolean => {
    if (accepted >= maxLabels || bx < 0 || by < 0 || right > env.width || bottom > env.height)
      return false;
    const gx0 = Math.max(0, Math.floor(bx / cellW)),
      gx1 = Math.min(gCols - 1, Math.floor(right / cellW)),
      gy0 = Math.max(0, Math.floor(by / cellH)),
      gy1 = Math.min(gRows - 1, Math.floor(bottom / cellH));
    for (let gy = gy0; gy <= gy1; gy++)
      for (let gx = gx0; gx <= gx1; gx++)
        for (let e = heads[gy * gCols + gx]!; e >= 0; e = entryNext[e]!) {
          const bi = entryBox[e]! * 4;
          if (bx < box[bi + 2]! && right > box[bi]! && by < box[bi + 3]! && bottom > box[bi + 1]!)
            return false;
        }
    const id = accepted++,
      bi = id * 4;
    box[bi] = bx;
    box[bi + 1] = by;
    box[bi + 2] = right;
    box[bi + 3] = bottom;
    for (let gy = gy0; gy <= gy1; gy++)
      for (let gx = gx0; gx <= gx1; gx++) {
        const cell = gy * gCols + gx;
        entryNext.push(heads[cell]!);
        heads[cell] = entryBox.push(id) - 1;
      }
    return true;
  };

  const preCull = s.shownNodes > 64,
    texts: SVGTextElement[] = [];
  const labelAt = (text: string, x: number, y: number, cls: string): void => {
    if (!text || (preCull && !tryPlace(x, y, x + Math.max(8, text.length * 6.8), y + 12))) return;
    // Keep the anchor inside the viewBox; near the right edge the label grows leftwards instead.
    const flip = x + text.length * 6.8 > env.width - 6,
      ax = Math.min(env.width - 6, Math.max(6, x));
    texts.push(
      svgChild(
        svg,
        "text",
        {
          x: ax,
          y: Math.min(env.height - 6, Math.max(12, y + 10)),
          fill: INK,
          "font-size": 11,
          class: `${cls} axylo-text-halo`,
          "text-anchor": flip ? "end" : "start",
        },
        text,
      ) as SVGTextElement,
    );
  };
  for (let k = 0; k < order.length && (!preCull || accepted < maxLabels); k++) {
    const i = order[k]!;
    labelAt(s.labels[i]!, sx[i]! + RADIUS + 2, sy[i]! - 6, "axylo-label");
  }
  for (let e = 0; e < s.source.length && (!preCull || accepted < maxLabels); e++) {
    const label = s.edgeLabels[e]!;
    if (!label || !s.shownEdge[e]) continue;
    const a = s.source[e]!,
      b = s.target[e]!;
    labelAt(
      label,
      a === b ? sx[a]! : round((sx[a]! + sx[b]!) / 2),
      a === b ? sy[a]! - RADIUS - 24 : round((sy[a]! + sy[b]!) / 2) - 12,
      "axylo-edge-label axylo-label",
    );
  }
  if (!texts.length) return;
  const hasBBox = typeof texts[0]!.getBBox === "function";
  if (preCull && !hasBBox) return;
  heads.fill(-1);
  entryBox.length = entryNext.length = accepted = 0;
  const rejected: SVGTextElement[] = [];
  // getBBox forces a synchronous layout per label; a box is translation-invariant relative to its anchor, so it is
  // cached by text, anchor side and resolved font, and a pure resize measures nothing. A font change misses the key.
  let cache = boxCache.get(svg);
  if (!cache || cache.size > 4096) boxCache.set(svg, (cache = new Map()));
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
    let hit: number[] | undefined, c;
    if (hasBBox) {
      if (fonts[cls] == null)
        fonts[cls] = (c =
          typeof view?.getComputedStyle === "function" ? view.getComputedStyle(node) : null)
          ? c.fontFamily + c.fontSize + c.fontWeight
          : "";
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
    hit ??= [0, -10, node.textContent!.length * 7.2, 2];
    if (!tryPlace(ax + hit[0]!, ay + hit[1]!, ax + hit[2]!, ay + hit[3]!)) rejected.push(node);
  }
  for (const node of rejected) node.remove();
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
      if (!sx || !sy) return null;
      let found = -1,
        best = RADIUS + TOLERANCE;
      for (let i = 0; i < sx.length; i++) {
        if (sx[i] !== sx[i]) continue;
        const d = Math.hypot(x - sx[i]!, y - sy[i]!);
        if (d <= best) ((best = d), (found = i));
      }
      return found < 0 ? null : { index: found, distance: best };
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
