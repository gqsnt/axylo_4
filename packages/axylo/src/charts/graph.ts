// axylo/charts/graph: deterministic node-link graph on axylo/shell. No randomness anywhere: same input, same pixels.
import type {
  AnyFeature, CapabilitiesOf, DiagnosticSink, FeatureIdCheck, KeyboardReading, LookupIndex, MountOptions,
  NavigationKey, NavigationResult, RenderEnv, ShellChart, ShellHost, TablePage,
} from "../shell/contracts.js";
import { mount } from "../shell/index.js";
import type { NumberText, TableDriver } from "../shell/runtime.js";
import { clearSvg, color, pageOf, report, svgChild, type BasicOptions } from "./basic-core.js";
import { finite, numberFormat } from "./polar-core.js";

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
  anchor: number;
}

const GOLDEN = 2.399963229728653;
const PAD = 24;
const RADIUS = 5;
const TOLERANCE = 3;
const EXACT_LIMIT = 128;
const THETA2 = 0.64;
const EDGE_INK = "var(--axylo-ink-muted, #555555)";
const INK = "var(--axylo-ink, #1f2937)";
const SEPARATOR = "var(--axylo-surface, #ffffff)";

function seed(px: Float64Array, py: Float64Array, i: number): void {
  const r = Math.sqrt(i + 0.5), a = i * GOLDEN;
  px[i] = r * Math.cos(a);
  py[i] = r * Math.sin(a);
}

function extent(values: Float64Array): [number, number] {
  let lo = Infinity, hi = -Infinity;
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
    cap = useTree ? 16 * n + 1 : 0;
  const size = new Float64Array(cap),
    mx = new Float64Array(cap),
    my = new Float64Array(cap);
  const mass = new Int32Array(cap),
    children = new Int32Array(cap);
  const links = new Int32Array(n),
    heads = new Int32Array(cap),
    tails = new Int32Array(cap);
  const queries = new Int32Array(useTree ? 41 * n : 0),
    order = new Int32Array(n);
  const xy = new Float64Array(useTree ? 4 * n : 0);
  let used = 0,
    count = 0;
  // Stable quadrant lists retain input order for the centroid sums. Visiting quadrants
  // in descending order gives every ancestor a contiguous interval of query ranks.
  function build(c: number, x0: number, y0: number, width: number, depth: number): void {
    const m = mass[c]!,
      h = width / 2,
      midX = x0 + h,
      midY = y0 + h;
    const base = m > 1 && depth < 40 && used + 4 <= cap ? used : 0;
    children[c] = base;
    size[c] = width * width;
    if (base) {
      used += 4;
      mass.fill(0, base, base + 4);
    }
    let sumX = 0,
      sumY = 0,
      p = heads[c]!;
    for (let i = 0; i < m; i++) {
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
      } else order[count++] = p;
      p = next;
    }
    mx[c] = sumX;
    my[c] = sumY;
    if (base)
      for (let q = 3; q >= 0; q--) {
        if (mass[base + q]) build(base + q, q & 1 ? midX : x0, q & 2 ? midY : y0, h, depth + 1);
      }
  }
  // In this order a cell's descendants are one contiguous span of query ranks.
  // That span marks exactly the queries whose own mass must be excluded.
  function spread(c: number, start: number, end: number, lo: number): void {
    const m = mass[c]!,
      base = children[c]!,
      cx = mx[c]! / m,
      cy = my[c]! / m;
    const next = start + n,
      first = lo * 4,
      span = m * 4;
    let to = next;
    if (base > 0) {
      const size2 = size[c]!;
      for (let k = start; k < end; k++) {
        const p = queries[k]!;
        const dx = xy[p]! - cx,
          dy = xy[p + 1]! - cy;
        const d2 = dx * dx + dy * dy;
        if (size2 < THETA2 * d2 && (p - first) >>> 0 >= span) {
          const f = m * (d2 > 1e-4 ? 1 / d2 : 1e4);
          xy[p + 2]! += dx * f;
          xy[p + 3]! += dy * f;
        } else queries[to++] = p;
      }
      if (to === next) return;
      // Match the original stack pop order so each query sums forces in the same order.
      for (let j = base + 3; j >= base; j--) {
        if (!mass[j]) continue;
        const top = lo + mass[j]!;
        spread(j, next, to, lo);
        lo = top;
      }
    } else {
      for (let k = start; k < end; k++) {
        const p = queries[k]!;
        let dx = xy[p]! - cx,
          dy = xy[p + 1]! - cy,
          weight = m;
        if ((p - first) >>> 0 < span) {
          if (m === 1) continue;
          weight--;
          const x = xy[p]!,
            y = xy[p + 1]!;
          dx = x - (mx[c]! - x) / weight;
          dy = y - (my[c]! - y) / weight;
          if (dx === 0 && dy === 0) {
            const stamp = order[p >> 2]! + 1;
            dx = Math.cos(stamp);
            dy = Math.sin(stamp);
          }
        }
        const d2 = dx * dx + dy * dy,
          f = weight * (d2 > 1e-4 ? 1 / d2 : 1e4);
        xy[p + 2]! += dx * f;
        xy[p + 3]! += dy * f;
      }
    }
  }
  const start = Math.sqrt(n) / 4 + 0.5;
  for (let it = 0; it < iterations; it++) {
    if (useTree) {
      const [minX, maxX] = extent(px), [minY, maxY] = extent(py);
      for (let i = 0; i < n; i++) links[i] = i + 1;
      used = 1;
      count = 0;
      heads[0] = 0;
      mass[0] = n;

      build(0, minX, minY, Math.max(maxX - minX, maxY - minY, 1e-9), 0);
      for (let i = 0; i < n; i++) {
        queries[i] = i * 4;
        const p = order[i]!;
        xy[i * 4] = px[p]!;
        xy[i * 4 + 2] = 0;
        xy[i * 4 + 3] = 0;
        xy[i * 4 + 1] = py[p]!;
      }
      const base = children[0]!;
      let begin = 0;
      for (let j = base + 3; j >= base; j--) {
        if (!mass[j]) continue;
        spread(j, 0, n, begin);
        begin += mass[j]!;
      }
      for (let i = 0; i < n; i++) {
        const p = order[i]!;
        fx[p] = xy[i * 4 + 2]!;
        fy[p] = xy[i * 4 + 3]!;
      }
    } else {
      fx.fill(0);
      fy.fill(0);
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
  return d2 === Infinity || (d2 < 1e-300 && (x !== 0 || y !== 0)) ? Math.hypot(x, y) : Math.sqrt(d2);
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
    fixedY: number[] = [];
  const groupSlot = new Map<string, number>();
  let errors = 0;
  for (let r = 0; r < nodes.length; r++) {
    const node = nodes[r]!;
    const id = node && typeof node.id === "string" ? node.id : null;
    if (id === null || byId.has(id)) {
      errors++;
      report(
        sink,
        { code: "AX108", severity: "error", field: "nodes", index: r },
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
    if (!groupSlot.has(group)) groupSlot.set(group, groupSlot.size);
    paints.push(
      typeof node.color === "string" && node.color ? node.color : color(groupSlot.get(group)!),
    );
    let v = node.value === undefined ? NaN : node.value;
    if (node.value !== undefined && !finite(node.value)) {
      v = NaN;
      report(
        sink,
        { code: "AX103", severity: "warning", field: "nodes.value", index: r },
        __DEV__ ? "A graph node value is not a finite number; it is shown as missing." : "",
      );
    }
    values.push(v);
    const placed = finite(node.x) && finite(node.y);
    const hasX = node.x !== undefined || node.y !== undefined;
    if (hasX && !placed) {
      // Strict callers asked for exact placement, so a bad supplied coordinate must fail rather than be re-laid out.
      if (options.strict) errors++;
      report(
        sink,
        {
          code: "AX103",
          severity: options.strict ? "error" : "warning",
          field: finite(node.x) ? "nodes.y" : "nodes.x",
          index: r,
        },
        __DEV__
          ? "Graph node coordinates must both be finite numbers; this node is placed automatically."
          : "",
      );
    }
    fixedX.push(placed ? node.x : NaN);
    fixedY.push(placed ? node.y : NaN);
  }
  const n = ids.length;
  const resolve = (ref: unknown): number =>
    typeof ref === "string"
      ? (byId.get(ref) ?? -1)
      : typeof ref === "number" && Number.isInteger(ref) && ref >= 0 && ref < nodes.length
        ? fromRow[ref]!
        : -1;
  const src: number[] = [],
    tgt: number[] = [],
    dir: number[] = [],
    wts: number[] = [],
    edgeLabels: string[] = [];
  for (let e = 0; e < edges.length; e++) {
    const edge = edges[e]!;
    const s = edge ? resolve(edge.source) : -1,
      t = edge ? resolve(edge.target) : -1;
    if (s < 0 || t < 0) {
      errors++;
      report(
        sink,
        { code: "AX199", severity: "error", field: "edges", index: e },
        __DEV__ ? "A graph edge names a node that does not exist; the edge was skipped." : "",
      );
      continue;
    }
    if (edge.weight !== undefined && !finite(edge.weight)) {
      errors++;
      report(
        sink,
        { code: "AX103", severity: "error", field: "edges.weight", index: e },
        __DEV__ ? "Graph edge weights must be finite numbers; the edge was skipped." : "",
      );
      continue;
    }
    src.push(s);
    tgt.push(t);
    dir.push((edge.directed ?? options.directed) ? 1 : 0);
    wts.push(edge.weight === undefined ? 1 : edge.weight);
    edgeLabels.push(typeof edge.label === "string" ? edge.label : "");
  }
  if (options.strict && errors) return null;
  const source = Int32Array.from(src),
    target = Int32Array.from(tgt),
    directedEdge = Uint8Array.from(dir),
    weight = Float64Array.from(wts);
  const m = source.length;
  const degree = new Int32Array(n),
    inDegree = new Int32Array(n),
    outDegree = new Int32Array(n);
  const parent = new Int32Array(n),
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
  // Typed CSR construction: prefix offsets, direct scatter, in-place typed sort and deduplication.
  const rawStart = new Int32Array(n + 1);
  for (let i = 0; i < n; i++) rawStart[i + 1] = rawStart[i]! + rawDeg[i]!;
  const cursor = rawStart.slice(0, n),
    rawAdj = new Int32Array(rawStart[n]!);
  for (let e = 0; e < m; e++) {
    const s = source[e]!,
      t = target[e]!;
    if (s !== t) {
      rawAdj[cursor[s]!++] = t;
      rawAdj[cursor[t]!++] = s;
    }
  }
  const adjStart = new Int32Array(n + 1);
  let write = 0;
  for (let i = 0; i < n; i++) {
    const s0 = rawStart[i]!,
      s1 = rawStart[i + 1]!;
    if (s1 === s0 + 1) rawAdj[write++] = rawAdj[s0]!;
    else if (s1 > s0) {
      const slice = rawAdj.subarray(s0, s1);
      slice.sort();
      let prev = -1;
      for (let k = 0; k < slice.length; k++) {
        const v = slice[k]!;
        if (v !== prev) ((rawAdj[write++] = v), (prev = v));
      }
    }
    adjStart[i + 1] = write;
  }
  const adj = rawAdj.subarray(0, write);
  const px = new Float64Array(n),
    py = new Float64Array(n);
  const layout = options.layout ?? "force";
  const cols = Math.ceil(Math.sqrt(n));
  for (let i = 0; i < n; i++) {
    if (layout === "circular")
      ((px[i] = Math.cos((i / n) * 6.283185307179586 - Math.PI / 2)),
        (py[i] = Math.sin((i / n) * 6.283185307179586 - Math.PI / 2)));
    else if (layout === "grid") ((px[i] = i % cols), (py[i] = Math.floor(i / cols)));
    else if (fixedX[i] === fixedX[i]) ((px[i] = fixedX[i]!), (py[i] = fixedY[i]!));
    else seed(px, py, i);
  }
  if (layout === "force" && n > 1) {
    const iterations = finite(options.iterations)
      ? Math.max(0, Math.min(1000, Math.floor(options.iterations)))
      : 80;
    if (iterations) force(px, py, source, target, weight, iterations);
  }
  // Render cap: highest-degree nodes first (ties by index), then edges between shown nodes in input order.
  const cap = finite(options.maxElements) ? Math.max(1, Math.floor(options.maxElements)) : 2000;
  const shownNode = new Uint8Array(n),
    shownEdge = new Uint8Array(m);
  let shownNodes = n,
    shownEdges = m;
  if (n + m > cap) {
    shownNodes = Math.min(n, Math.max(cap - m, Math.ceil(cap / 2)));
    const order = Array.from({ length: n }, (_, i) => i).sort(
      (a, b) => degree[b]! - degree[a]! || a - b,
    );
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
  } else {
    shownNode.fill(1);
    shownEdge.fill(1);
  }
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
    anyDirected: dir.includes(1),
    sx: null,
    sy: null,
    anchor: -1,
  };
}

function renderGraph(s: GraphState, env: RenderEnv, svg: SVGSVGElement, dirtyMask: number): void {
  if ((dirtyMask & 3) === 0 && s.sx !== null) return;
  const n = s.ids.length,
    w = env.width - 2 * PAD,
    h = env.height - 2 * PAD;
  svg.setAttribute("width", String(env.width));
  svg.setAttribute("height", String(env.height));
  svg.setAttribute("viewBox", `0 0 ${env.width} ${env.height}`);
  clearSvg(svg);
  const sx = new Float64Array(n).fill(NaN),
    sy = new Float64Array(n).fill(NaN);
  s.sx = sx;
  s.sy = sy;
  if (!n) return;
  if (!(w > 0 && h > 0)) {
    report(
      s.sink,
      { code: "AX142", severity: "hint" },
      __DEV__ ? "The plot is too small to draw the graph." : "",
    );
    return;
  }
  const [minX, maxX] = extent(s.px), [minY, maxY] = extent(s.py);
  // Halving before subtracting keeps the span finite even for coordinates near ±Number.MAX_VALUE.
  const spanX = maxX / 2 - minX / 2,
    spanY = maxY / 2 - minY / 2;
  const round = (v: number): number => Math.round(v * 100) / 100;
  for (let i = 0; i < n; i++) {
    if (!s.shownNode[i]) continue;
    sx[i] = round(PAD + (spanX > 0 ? ((s.px[i]! / 2 - minX / 2) / spanX) * w : w / 2));
    sy[i] = round(PAD + (spanY > 0 ? ((s.py[i]! / 2 - minY / 2) / spanY) * h : h / 2));
  }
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
      y2 = sy[b]!;
    const directed = s.directedEdge[e] === 1;
    if (a === b) {
      const loop = `M${x1},${y1 - RADIUS}c-12,-18 12,-18 0,0`;
      if (directed) {
        arrows += loop;
        // The loop re-enters the node along (-12, 18); the head is that direction scaled to the 6-long, 3.5-wide straight-edge head.
        arrowHeads += `M${x1},${y1 - RADIUS}l6.24,-3.05l-5.82,-3.88Z`;
      } else plain += loop;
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
      ty = round(y2 - uy * RADIUS);
    arrows += `M${x1},${y1}L${tx},${ty}`;
    const bx = tx - ux * 7,
      by = ty - uy * 7;
    arrowHeads += `M${tx},${ty}L${round(bx - uy * 3.5)},${round(by + ux * 3.5)}L${round(bx + uy * 3.5)},${round(by - ux * 3.5)}Z`;
  }
  // Enforce maxElements strictly across all emitted SVG marks (edges, arrowheads, circles, and labels).
  const cap = s.maxElements;
  const edgeBudget = cap - s.shownNodes;
  let emitted = 0;
  for (const d of [plain, arrows]) {
    if (d && emitted < edgeBudget) {
      svgChild(svg, "path", { d, fill: "none", stroke: EDGE_INK, "stroke-width": 1, class: "axylo-edge axylo-line" });
      emitted++;
    }
  }
  if (arrowHeads && emitted < edgeBudget)
    (svgChild(svg, "path", { d: arrowHeads, fill: EDGE_INK, class: "axylo-edge axylo-arrow" }),
      emitted++);
  for (let i = 0; i < n && emitted < cap; i++) {
    if (!s.shownNode[i]) continue;
    svgChild(svg, "circle", {
      cx: sx[i]!,
      cy: sy[i]!,
      r: RADIUS,
      fill: s.paints[i]!,
      stroke: SEPARATOR,
      "data-index": i,
      class: "axylo-node axylo-point",
    });
    emitted++;
  }
  if (emitted === cap) return;
  const order = Array.from({ length: n }, (_, i) => i)
    .filter((i) => s.shownNode[i])
    .sort((a, b) => s.degree[b]! - s.degree[a]! || a - b);
  const texts: SVGTextElement[] = [];
  const labelAt = (text: string, x: number, y: number, cls: string): void => {
    if (!text) return;
    const node = svgChild(svg, "text", {
      x,
      y: y + 10,
      fill: INK,
      "font-size": 11,
      class: cls,
    }) as SVGTextElement;
    node.textContent = text;
    texts.push(node);
  };
  for (const i of order) labelAt(s.labels[i]!, sx[i]! + RADIUS + 2, sy[i]! - 6, "axylo-label");
  for (let e = 0; e < s.source.length; e++) {
    const label = s.edgeLabels[e]!;
    if (!label || !s.shownEdge[e]) continue;
    const a = s.source[e]!,
      b = s.target[e]!;
    const mx = a === b ? sx[a]! : round((sx[a]! + sx[b]!) / 2);
    const my = a === b ? sy[a]! - RADIUS - 24 : round((sy[a]! + sy[b]!) / 2) - 12;
    labelAt(label, mx, my, "axylo-edge-label axylo-label");
  }
  // Read real glyph bounds as a batch before any removals, while keeping the greedy priority.
  const boxes: number[] = [],
    rejected: SVGTextElement[] = [];
  for (const node of texts) {
    if (emitted >= cap || boxes.length >= 800) {
      rejected.push(node);
      continue;
    }
    let bx = Number(node.getAttribute("x")),
      by = Number(node.getAttribute("y")) - 10;
    let bw = node.textContent!.length * 7.2,
      bh = 12;
    if (typeof node.getBBox === "function") {
      try {
        const bb = node.getBBox();
        if (bb.width > 0 && bb.height > 0)
          ((bx = bb.x), (by = bb.y), (bw = bb.width), (bh = bb.height));
      } catch {
        /* disconnected SVG fallback */
      }
    }
    const right = bx + bw,
      bottom = by + bh;
    let clash = bx < 0 || by < 0 || right > env.width || bottom > env.height;
    for (let b = 0; b < boxes.length && !clash; b += 4)
      clash =
        bx < boxes[b + 2]! && right > boxes[b]! && by < boxes[b + 3]! && bottom > boxes[b + 1]!;
    if (clash) rejected.push(node);
    else {
      boxes.push(bx, by, right, bottom);
      emitted++;
    }
  }
  for (const node of rejected) node.remove();
}

function readGraph(s: GraphState, i: number): KeyboardReading<GraphPoint> | null {
  if (!Number.isInteger(i) || i < 0 || i >= s.ids.length) return null;
  const point: GraphPoint = {
    index: i, id: s.ids[i]!, label: s.labels[i]!, group: s.groups[i]!, value: s.value[i]!,
    degree: s.degree[i]!, inDegree: s.inDegree[i]!, outDegree: s.outDegree[i]!,
  };
  const v = point.value;
  let text = `${point.label}: degree ${point.degree}`;
  if (s.anyDirected) text += ` (${point.inDegree} in, ${point.outDegree} out)`;
  if (point.group) text += `, group ${point.group}`;
  if (finite(v)) text += `, value ${numberFormat(s.options.locale).format(v)}`;
  return { index: i, point, text: `${text}.` };
}

/** Left/Right walk nodes in input order; Down/Up cycle the anchor node's neighbours; Escape returns to the anchor. */
function navigateGraph(s: GraphState, current: number, key: NavigationKey): NavigationResult {
  const n = s.ids.length;
  if (!n) return -1;
  const i = Number.isInteger(current) && current >= 0 && current < n ? current : 0;
  if (key === "ArrowDown" || key === "ArrowUp") {
    const a = s.anchor >= 0 && s.anchor < n && i !== s.anchor && hasNeighbour(s, s.anchor, i) ? s.anchor : i;
    const from = s.adjStart[a]!, count = s.adjStart[a + 1]! - from;
    if (!count) return i;
    s.anchor = a;
    if (a === i) return s.adj[key === "ArrowDown" ? from : from + count - 1]!;
    let at = from;
    while (s.adj[at] !== i) at++;
    const k = (at - from + (key === "ArrowDown" ? 1 : count - 1)) % count;
    return s.adj[from + k]!;
  }
  if (key === "Escape") return s.anchor >= 0 && s.anchor < n ? s.anchor : i;
  s.anchor = -1;
  switch (key) {
    case "Home": return 0;
    case "End": return n - 1;
    case "ArrowRight": return Math.min(n - 1, i + 1);
    case "ArrowLeft": return Math.max(0, i - 1);
    case "PageDown": return Math.min(n - 1, i + Math.max(1, Math.floor(n / 10)));
    case "PageUp": return Math.max(0, i - Math.max(1, Math.floor(n / 10)));
    case "Enter":
    case " ": return { focus: i, select: true };
    default: return i;
  }
}

function hasNeighbour(s: GraphState, a: number, b: number): boolean {
  for (let k = s.adjStart[a]!; k < s.adjStart[a + 1]!; k++) if (s.adj[k] === b) return true;
  return false;
}

function graphTable(s: GraphState, page: number, pageSize: number, format?: NumberText): TablePage {
  const f = numberFormat(s.options.locale);
  return pageOf(["Node", "Group", "Degree", "Value"], s.ids.length, page, pageSize, (i) => {
    const v = s.value[i]!;
    return [s.labels[i]!, s.groups[i]!, format ? format(s.degree[i]!) : String(s.degree[i]!), format ? format(v) : finite(v) ? f.format(v) : "—"];
  });
}

function graphLookup(s: GraphState): LookupIndex {
  return {
    hit(x, y) {
      const sx = s.sx, sy = s.sy;
      if (!sx || !sy) return null;
      let found = -1, best = RADIUS + TOLERANCE;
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
  const n = s.ids.length, m = s.source.length;
  let text = `Graph: ${n} ${n === 1 ? "node" : "nodes"}, ${m} ${m === 1 ? "edge" : "edges"}, ${s.components} ${s.components === 1 ? "component" : "components"}.`;
  if (s.shownNodes < n || s.shownEdges < m) text += ` Showing ${s.shownNodes} nodes and ${s.shownEdges} edges; the table lists every node.`;
  return text;
}

export const graphDriver: TableDriver<GraphOptions, GraphState, GraphPoint> = {
  cssTheme: true,
  kind: "graph",
  prepare(options, sink) {
    const state = prepareGraph(options, sink);
    return state ? { ok: true, dirty: 31, state } : { ok: false };
  },
  measureAndRender: renderGraph,
  summary: graphSummary,
  readPoint: readGraph,
  navigate: navigateGraph,
  table: graphTable,
  createLookup: graphLookup,
};

export type GraphHost = ShellHost<GraphOptions, GraphPoint>;
type GraphFeature = AnyFeature<GraphHost>;

/** Mounts a node-link graph; the same two overloads as `line()`, so capabilities are promised only for fixed lists. */
export function graph<const Features extends readonly GraphFeature[]>(
  element: HTMLElement,
  options: GraphOptions,
  extra: Omit<MountOptions<GraphOptions, Features & FeatureIdCheck<Features>>, "options"> & { readonly features: Features & FeatureIdCheck<Features> },
): ShellChart<GraphOptions, GraphPoint, CapabilitiesOf<Features>>;
export function graph<const Features extends readonly GraphFeature[] | undefined = undefined>(
  element: HTMLElement,
  options: GraphOptions,
  extra?: Omit<MountOptions<GraphOptions, Features & FeatureIdCheck<NonNullable<Features>>>, "options">,
): ShellChart<GraphOptions, GraphPoint>;
export function graph(
  element: HTMLElement,
  options: GraphOptions,
  extra?: Omit<MountOptions<GraphOptions, readonly GraphFeature[] | undefined>, "options">,
): ShellChart<GraphOptions, GraphPoint> {
  return mount(element, graphDriver, { ...extra, options: { ...options } });
}
