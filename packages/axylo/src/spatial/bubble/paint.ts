/**
 * The painted picture of a bubble geometry as one SVG path per series: the exact visible parts of every disc.
 *
 * Why not one path of whole circles per series: SVG paints a path in one colour, all at once, so paths of whole
 * circles cannot follow a painter's order that interleaves series (A ⊃ B ⊃ A ⊃ B …). Instead the picture the
 * painter's order would produce is computed as a planar map and each series receives the boundary of the region
 * it owns. Every point of the plot is owned by the topmost shape containing it (painter's order: largest first,
 * equal radii by source row, so the smallest and then the latest is on top), and painted with that shape's band.
 *
 * Shapes (all opaque, so ownership is well defined):
 *  - a positive size: its disc of radius r in the series colour, ringed by a GAP px band painted with nothing, so
 *    a bubble over another of the same series keeps a visible edge (the plot shows through the ring);
 *  - a zero size: a 1 px ring (ZERO_RADIUS ± 0.5) in the series colour, with a GAP px band of nothing on each
 *    side; the hole shows what is beneath.
 *
 * Every band edge is a circle. For bounded solid discs vertices.ts enumerates exposed intersections.
 * For annuli, unbounded layouts or ambiguous intersections: the angles covered by a higher shape's occupied annulus
 * are removed (a coincident or tangent higher boundary counts as covering, so equal discs are drawn once); the
 * visible angles are split where a circle of a lower shape crosses, when the side away from this shape's bands
 * shows lower shapes; each piece then has an owner on either side. A piece whose two owners differ is added to
 * the inner owner's path traversed with increasing angle and to the outer owner's reversed, so every series'
 * pieces form closed boundaries with its region on the same side (nonzero fill). Pieces are joined into closed
 * contours at shared end points (written at 0.01 px, as every coordinate here).
 */
import type { BubbleGeometry } from "./geometry";
import { sortRun, ZERO_RADIUS } from "./geometry";
import { Arcs, BELOW, EPS, GAP, NONE, OFF, TAU, TOUCH, crossing, norm } from "./angles";
import { Paths, type PaintedSeries } from "./contours";
import { makeTiles, solidMap } from "./vertices";
export { GAP } from "./angles";
export type { PaintedSeries } from "./contours";

export interface PaintedMap {
  readonly series: readonly PaintedSeries[];
  /** Bubbles painted after exact duplicates (same centre and radius) were collapsed onto the topmost one. */
  readonly painted: number;
  /** Neighbour pairs enumerated (the work of the candidate step), for complexity tests. */
  readonly pairs: number;
  /** Circles whose boundary was entirely covered by higher shapes, of all circles considered. */
  readonly culled: number;
  readonly circles: number;
}

const SELF = -3;

// The three/five bands include BELOW on the unoccupied side of each marker.
const DISC = [SELF, NONE, BELOW];
const RING = [BELOW, NONE, SELF, NONE, BELOW];
// Radius of each boundary of the hollow marker, from the hole to the outer gap.
let ringEdges: number[] | undefined;
function ringEdge(i: number): number {
  const inner = ZERO_RADIUS - 0.5, outer = ZERO_RADIUS + 0.5;
  return (ringEdges ??= [inner - GAP, inner, outer, outer + GAP])[i]!;
}
const bands = (r: number) => (r ? DISC : RING);
const edge = (r: number, i: number) => (r ? r + i * GAP : ringEdge(i));

let maps: WeakMap<BubbleGeometry, PaintedMap> | undefined;

/**
 * The visible map of a geometry: per frame series index, the path of what it shows. Cost: per bubble, the
 * shapes whose occupied area can meet its own (a uniform grid of centres); per circle, the higher of those until
 * the circle is covered, and only for its visible angles the lower ones.
 */
export function paintedMap(g: BubbleGeometry, seriesCount: number): PaintedMap {
  const cache = maps ??= new WeakMap();
  const known = cache.get(g);
  if (known && known.series.length === seriesCount) return known;
  const map = paint(g, seriesCount);
  cache.set(g, map);
  return map;
}

function paint(g: BubbleGeometry, seriesCount: number): PaintedMap {
  const S = Math.max(0, seriesCount);
  const { rank, order } = g;
  const gx = g.x,
    gy = g.y;
  const outer = new Float64Array(g.count);
  let solidDiscs = true, reach = 0;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < g.count; i++) {
    const r = g.r[i]!;
    const radius = r ? r + GAP : ringEdge(3);
    outer[i] = radius;
    const x = gx[i]!, y = gy[i]!;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (radius > reach) reach = radius;
    if (r < 1) solidDiscs = false;
  }
  // Exact duplicates paint the same shape: only the topmost (highest rank) can show, so the others are left out
  // of painting before any neighbour is enumerated (n coincident bubbles would otherwise cost n² pairs). Rows,
  // picking and the table keep every one of them; only the picture is shared.
  const paintedList = distinctShapes(g);
  const pn = paintedList.length;
  const concentric = pn > 2 ? concentricMap(g, outer, paintedList, S) : null;
  if (concentric) return concentric;
  let pairs = 0;
  const left = Math.floor(minX - reach),
    top = Math.floor(minY - reach);
  const width = Math.floor(maxX + reach - left) + 1,
    height = Math.floor(maxY + reach - top) + 1;
  const bounded =
    pn > 64 && width <= 2048 && height <= 2048 && Math.abs(left) < 1e7 && Math.abs(top) < 1e7;
  const tiles = bounded
    ? makeTiles(g, paintedList, outer, left - 1, top - 1, width + 2, height + 2)
    : null;
  if (tiles && solidDiscs) {
    const solid = solidMap(g, paintedList, outer, S, tiles);
    if (solid) return solid;
  }
  // Sparse centres can be far apart even when all radii are small.
  const cell = Math.max(4, reach / 2, (maxX - minX) / 1024, (maxY - minY) / 1024);
  const cols = pn ? Math.floor((maxX - minX) / cell) + 1 : 1,
    rowsN = pn ? Math.floor((maxY - minY) / cell) + 1 : 1;
  const heads = new Int32Array(cols * rowsN).fill(-1),
    links = new Int32Array(g.count);
  for (const j of paintedList) {
    const c = Math.floor((gy[j]! - minY) / cell) * cols + Math.floor((gx[j]! - minX) / cell);
    links[j] = heads[c]!;
    heads[c] = j;
  }
  const paths = new Paths(S);
  const distance = new Float64Array(g.count);
  const cuts = new LowerCuts();
  const vis = new Arcs();
  let culled = 0,
    circles = 0;

  // Only visible edges need the lower neighbours in painter order.
  const higher = new Int32Array(pn),
    ranks = new Int32Array(pn),
    lower = new Int32Array(pn);
  for (let q = 0; q < pn; q++) {
    const b = paintedList[q]!;
    const cx = gx[b]!,
      cy = gy[b]!,
      rb = rank[b]!,
      s = g.series[b]!;
    const own = outer[b]!,
      radius = g.r[b]!,
      codes = bands(radius);
    if (tiles && !tiles.active[b]) {
      const edges = codes.length - 1;
      circles += edges;
      culled += edges;
      continue;
    }
    // The cell range includes the current bubble.
    pairs--;
    const span = own + reach;
    const c0 = Math.max(0, Math.floor((cx - span - minX) / cell)),
      c1 = Math.min(cols - 1, Math.floor((cx + span - minX) / cell));
    const r0 = Math.max(0, Math.floor((cy - span - minY) / cell)),
      r1 = Math.min(rowsN - 1, Math.floor((cy + span - minY) / cell));
    let higherCount = 0,
      lowerRanks = 0;
    for (let ry = r0; ry <= r1; ry++)
      for (let c = ry * cols + c0; c <= ry * cols + c1; c++) {
        for (let id = heads[c]!; id >= 0; id = links[id]!) {
          pairs++;
          const dx = gx[id]! - cx,
            dy = gy[id]! - cy,
            sum = own + outer[id]!;
          const d2 = dx * dx + dy * dy;
          if (d2 >= sum * sum) continue;
          if (id === b) continue;
          distance[id] = Math.sqrt(d2);
          if (rank[id]! < rb) ranks[lowerRanks++] = rank[id]!;
          else higher[higherCount++] = id;
        }
      }
    const stride = Math.ceil(higherCount / 8);
    for (let ci = 0; ci + 1 < codes.length; ci++) {
      const rho = edge(radius, ci);
      if (rho <= 0) continue;
      circles++;
      const innerOwner = codes[ci] === SELF ? s : codes[ci]!;
      const outerOwner = codes[ci + 1] === SELF ? s : codes[ci + 1]!;
      // 1. Remove what higher shapes cover, until nothing is left.
      vis.reset();
      // Interleave eight sections of the spatial list. Dense circles often close after a few neighbours
      // from different sides. Each index belongs to exactly one starting offset.
      for (let start = 0; start < stride && vis.length; start++) {
        for (let k = start; k < higherCount && vis.length; k += stride) {
          const j = higher[k]!;
          const dx = gx[j]! - cx,
            dy = gy[j]! - cy;
          const R = outer[j]!,
            h = g.r[j] ? -1 : ringEdge(0);
          if (h <= 0 && R > rho && R < 1e7 && dx * dx + dy * dy <= (R - rho) ** 2) {
            vis.length = 0;
            break;
          }
          const d = distance[j]!;
          // The hole of an annulus meets the circle only when it crosses it.
          const holeCrosses =
            h > 0 && !(d + rho <= h - EPS) && !(d >= rho + h + EPS) && !(d + h <= rho - EPS);
          if (d + rho <= R + EPS) {
            if (h <= 0) {
              vis.length = 0;
              break;
            }
            if (d + rho <= h - EPS) continue;
            if (!holeCrosses) {
              vis.length = 0;
              break;
            }
            vis.cutAround(Math.atan2(dy, dx) + Math.PI, Math.PI - crossing(rho, d, h));
            continue;
          }
          if (d >= rho + R - EPS || d + R <= rho + EPS) continue;
          const om = Math.atan2(dy, dx),
            oh = crossing(rho, d, R);
          if (!holeCrosses) {
            vis.cutAround(om, oh);
            continue;
          }
          const hh = crossing(rho, d, h);
          // Concentric bands: the hole's interval is centred on the same direction, inside the outer one.
          vis.cutAround(om - (oh + hh) / 2, (oh - hh) / 2);
          vis.cutAround(om + (oh + hh) / 2, (oh - hh) / 2);
        }
      }
      if (!vis.length) {
        culled++;
        continue;
      }
      const visible = vis.list;
      const needsBelow = innerOwner === BELOW || outerOwner === BELOW;
      if (!needsBelow) {
        const wraps = vis.length >= 4 && visible[0] === 0 && visible[vis.length - 1] === TAU;
        for (let v = wraps ? 2 : 0; v < vis.length; v += 2) {
          const end = wraps && v + 2 === vis.length ? visible[1]! + TAU : visible[v + 1]!;
          paths.emit(cx, cy, rho, visible[v]!, end, innerOwner, outerOwner);
        }
        continue;
      }
      // 2. Split the visible angles where lower circles cross or touch, and find the lower owner of each piece.
      ranks.subarray(0, lowerRanks).sort();
      let lowerCount = 0;
      for (let i = 0; i < lowerRanks; i++) {
        const j = order[ranks[i]!]!,
          d = distance[j]!;
        if (d <= rho + outer[j]! + TOUCH && d + outer[j]! >= rho - TOUCH) lower[lowerCount++] = j;
      }
      cuts.emit(g, outer, b, rho, innerOwner, outerOwner, vis, lower, lowerCount, distance, paths);
    }
  }
  const series = paths.finish();
  return { series, culled, circles, painted: pn, pairs };
}

/** Exact lower cuts, including isolated touches and the offset sample used for
 * collapsed edges. Shared by the annulus path and ambiguous solid vertices. */
class LowerCuts {
  cuts = new Float64Array(64);
  emit(
    g: BubbleGeometry,
    outer: Float64Array,
    b: number,
    rho: number,
    innerOwner: number,
    outerOwner: number,
    vis: Arcs,
    lower: Int32Array,
    lowerCount: number,
    distance: Float64Array,
    paths: Paths,
  ): void {
    const gx = g.x,
      gy = g.y,
      cx = gx[b]!,
      cy = gy[b]!;
    const visible = vis.list,
      stop = vis.length;
    const offset = rho + (innerOwner === BELOW ? -OFF : OFF);
    /**
     * Painted owner at a point among the lower shapes of the circle: the first (highest) that contains it, its
     * band there, and below it again when that band is a hole. Dense data puts most of them over any point, so the
     * scan stops after a few.
     */
    const ownerAt = (px: number, py: number): number => {
      const reachB = outer[b]!;
      for (let k = lowerCount - 1; k >= 0; k--) {
        const j = lower[k]!;
        const dx = px - gx[j]!,
          dy = py - gy[j]!,
          d = Math.sqrt(dx * dx + dy * dy);
        const r = g.r[j]!,
          codes = bands(r);
        if (!(d < outer[j]!) || (!r && d <= ringEdge(0))) continue;
        // On the outward sample, a lower edge collapsed by the same EPS predicate
        // as step 1 is already behind the sample. A collapsed outer edge reveals
        // the next lower shape. The strict hole test above handles BELOW on rings.
        for (let c = 0; c + 1 < codes.length; c++) {
          const R = edge(r, c);
          if (d < R && !(outerOwner === BELOW && distance[j]! + R <= reachB + EPS)) {
            return codes[c] === SELF ? g.series[j]! : NONE;
          }
        }
      }
      return NONE;
    };

    let m = 0;
    const push = (t: number) => {
      if (m === this.cuts.length) {
        const grown = new Float64Array(m * 2);
        grown.set(this.cuts);
        this.cuts = grown;
      }
      this.cuts[m++] = t;
    };
    for (let v = 0; v < stop; v++) push(visible[v]!);
    for (let k = lowerCount - 1; k >= 0; k--) {
      const j = lower[k]!,
        dx = gx[j]! - cx,
        dy = gy[j]! - cy,
        d = distance[j]!;
      if (d < TOUCH) continue;
      let toward: number | undefined;
      for (let c = 0; c < (g.r[j] ? 2 : 4); c++) {
        const R = edge(g.r[j]!, c);
        if (R <= 0 || d > rho + R + TOUCH || d < Math.abs(rho - R) - TOUCH) continue;
        toward ??= Math.atan2(dy, dx);
        let t0: number,
          t1 = NaN;
        if (Math.abs(d - (rho + R)) <= TOUCH) t0 = toward;
        else if (Math.abs(d - Math.abs(rho - R)) <= TOUCH) t0 = rho > R ? toward : toward + Math.PI;
        else {
          const half = crossing(rho, d, R);
          t0 = toward - half;
          t1 = toward + half;
        }
        for (let q = 0; q < 2; q++) {
          const t = norm(q ? t1 : t0);
          for (let v = 0; v < stop; v += 2)
            if (t > visible[v]! && t < visible[v + 1]!) {
              push(t);
              break;
            }
        }
      }
    }
    const sorted = this.cuts.subarray(0, m).sort();
    let cursor = 0;
    for (let v = 0; v < stop; v += 2) {
      const end = visible[v + 1]!;
      let runStart = sorted[cursor]!,
        runOwner = Number.NaN;
      const flush = (end: number) => {
        if (Number.isNaN(runOwner) || end <= runStart) return;
        const i = innerOwner === BELOW ? runOwner : innerOwner,
          o = outerOwner === BELOW ? runOwner : outerOwner;
        if (i !== o) paths.emit(cx, cy, rho, runStart, end, i, o);
      };
      for (; cursor + 1 < m && sorted[cursor]! < end; cursor++) {
        const p = sorted[cursor]!,
          q = sorted[cursor + 1]!;
        if (q - p <= 1e-12) continue;
        const mid = (p + q) / 2;
        const owner = ownerAt(cx + offset * Math.cos(mid), cy + offset * Math.sin(mid));
        if (owner !== runOwner) {
          flush(p);
          runStart = p;
          runOwner = owner;
        }
      }
      flush(end);
      cursor++;
    }
  }
}

/**
 * The exact picture when every painted shape shares one centre (a concentric cluster, the worst case of the
 * general step: every pair of shapes meets). Ownership then depends on the radius alone: along the sorted band
 * edges, each radial band is owned by the topmost shape (highest rank) whose occupied annulus covers it, painted
 * with that shape's band there (a zero ring's hole is outside its annulus, so what is under it shows). A sweep
 * over the sorted edges advances monotonically through the discs; a full circle is emitted at
 * every edge where the owner changes. Null when the shapes do not share a centre exactly: the general step runs.
 * Measured limit (ledger): the fast path does not apply once any other point shares the plot.
 */
function concentricMap(
  g: BubbleGeometry,
  outer: Float64Array,
  list: Uint32Array,
  S: number,
): PaintedMap | null {
  const n = list.length,
    cx = g.x[list[0]!]!,
    cy = g.y[list[0]!]!;
  for (let q = 1; q < n; q++) if (g.x[list[q]!] !== cx || g.y[list[q]!] !== cy) return null;
  // Distinct concentric discs are already sorted by increasing radius. Only the zero marker
  // has a hole; it is on top wherever its annulus is occupied.
  const ring = g.r[list[0]!] === 0 ? list[0]! : -1;
  const edges = new Float64Array(n * 2 + (ring >= 0 ? 2 : 0));
  let k = 0;
  for (const b of list) for (let c = 0; c < (g.r[b] ? 2 : 4); c++) edges[k++] = edge(g.r[b]!, c);
  edges.sort();
  const paths = new Paths(S);
  let next = ring >= 0 ? 1 : 0,
    before = NONE,
    at = 0,
    circles = 0;
  for (let e = 0; e <= edges.length; e++) {
    const hi = e < edges.length ? edges[e]! : Infinity;
    if (!(hi > at)) continue;
    const mid = hi === Infinity ? at + 1 : (at + hi) / 2;
    while (next < n && outer[list[next]!]! <= mid) next++;
    const top = ring >= 0 && at >= ringEdge(0) && mid < ringEdge(3) ? ring : list[next];
    let owner: number = NONE;
    if (top !== undefined) {
      if (top === ring ? mid >= ringEdge(1) && mid < ringEdge(2) : mid < g.r[top]!)
        owner = g.series[top]!;
    }
    if (owner !== before && at > 0) {
      circles++;
      paths.emit(cx, cy, at, 0, TAU, before, owner);
    }
    before = owner;
    at = hi;
  }
  return { series: paths.finish(), culled: 0, circles, painted: n, pairs: 0 };
}

/**
 * Bubbles of the geometry with exact duplicates (same x, y and radius, so the same shape) collapsed onto the one
 * with the highest rank, the one painted on top. Sorted by (x, y, r) so duplicates are adjacent: n log n.
 */
function distinctShapes(g: BubbleGeometry): Uint32Array {
  const n = g.count,
    { x, y, r, rank } = g;
  const byShape = new Uint32Array(n);
  const compare = (a: number, b: number) =>
    x[a]! - x[b]! || y[a]! - y[b]! || r[a]! - r[b]! || rank[b]! - rank[a]!;
  // A normalized single series is already in x order. Projection can round
  // neighbouring x values to the same Float32, so check the full tie order.
  for (let i = 0; i < n; i++) byShape[i] = i;
  for (let i = 0; i < n;) {
    let j = i + 1;
    while (j < n && x[j] === x[i]) j++;
    if (j < n && x[j]! < x[i]!) {
      byShape.sort(compare);
      break;
    }
    if (j > i + 1) sortRun(byShape, i, j, compare);
    i = j;
  }
  let m = 0;
  for (let i = 0; i < n; i++) {
    const b = byShape[i]!;
    if (m > 0) {
      const p = byShape[m - 1]!;
      if (x[p] === x[b] && y[p] === y[b] && r[p] === r[b]) continue;
    }
    byShape[m++] = b;
  }
  return byShape.subarray(0, m);
}
