/**
 * On an exposed rim the lower owner changes only where a visible lower
 * colour or gap edge meets that rim. The same intersection terminates a
 * visible lower arc. Register it on both circles, then walk the ordered
 * vertices and read one owner per interval. Only a transverse intersection
 * has an entering and leaving side. Unresolved contacts use the full scan.
 */
import type { BubbleGeometry } from "./geometry";
import { offsets, sortRun } from "./geometry";
import { BELOW, EPS, NONE, TAU, TOUCH, crossing, norm } from "./angles";
import { Paths } from "./contours";
import type { PaintedMap } from "./paint";

export function makeTiles(
  g: BubbleGeometry,
  list: Uint32Array,
  outer: Float64Array,
  left: number,
  top: number,
  width: number,
  height: number,
) {
  // Keep a covering disc this far beyond the tile, so a probe near a
  // contact can certify its whole uncertainty neighbourhood as covered.
  const coverMargin = 0.125;
  const cell = 4;
  const cols = Math.ceil(width / cell),
    rows = Math.ceil(height / cell);
  const heads = new Uint32Array(cols * rows + 1);
  const floor = new Int32Array(cols * rows).fill(-1);
  const words = Math.ceil(cols / 32),
    open = new Uint32Array(rows * words);
  const { x, y, r, rank } = g,
    n = g.count;
  const active = new Uint8Array(n);
  for (let i = 0; i < list.length; i++) active[list[i]!] = 1;
  let used = 0, count = 0;
  // Each bit is a tile still capable of showing a lower shape. A disc
  // containing all four corners closes the tile to every subsequent disc.
  // Count first, then replay the open tiles into exact-sized storage. A temporary list
  // of every (tile, bubble) pair would coexist with this index during compaction.
  function visit(items?: Uint32Array): boolean {
    open.fill(0xffffffff);
    for (let i = n - 1; i >= 0; i--) {
      const b = g.order[i]!;
      if (!active[b]) continue;
      const cx = x[b]! - left,
        cy = y[b]! - top,
        R = outer[b]!;
      const c0 = Math.floor((cx - R) / cell),
        c1 = Math.floor((cx + R) / cell);
      const r0 = Math.floor((cy - R) / cell),
        r1 = Math.floor((cy + R) / cell);
      const begin = used;
      const w0 = c0 >> 5,
        w1 = c1 >> 5,
        lo = -1 << (c0 & 31),
        hi = -1 >>> (31 - (c1 & 31));
      for (let row = r0; row <= r1; row++) {
        const dy = Math.abs((row + 0.5) * cell - cy) + cell / 2,
          nearY = Math.max(0, dy - cell);
        for (let w = w0; w <= w1; w++) {
          const at = row * words + w;
          let bits = open[at]! & (w === w0 ? lo : -1) & (w === w1 ? hi : -1);
          while (bits) {
            const bit = bits & -bits,
              col = w * 32 + 31 - Math.clz32(bit);
            bits ^= bit;
            const dx = Math.abs((col + 0.5) * cell - cx) + cell / 2,
              nearX = Math.max(0, dx - cell);
            if (nearX * nearX + nearY * nearY > (R + 8 * EPS) ** 2) continue;
            const c = row * cols + col;
            if (r[b] && dx * dx + dy * dy < (R - coverMargin) ** 2) {
              open[at]! ^= bit;
              floor[c] = i;
            }
            if (items) items[heads[c + 1]!++] = b;
            else {
              heads[c + 1]!++;
              used++;
            }
          }
        }
      }
      if (!items) {
        if (used > 32 * n + 32768) return false;
        if (used === begin) active[b] = 0;
        else count++;
      }
    }
    return true;
  }
  if (!visit()) return null;
  offsets(heads);
  const items = new Uint32Array(used);
  visit(items);
  // At an intersection between a lower edge and a higher rim, both
  // boundaries change only if no third, higher disc occupies the vertex.
  // Compute the two Cartesian candidates first. Only exposed vertices need
  // SVG angles; they are cuts on both incident circles.
  const cellAt = (px: number, py: number) =>
    Math.floor((py - top) / cell) * cols + Math.floor((px - left) / cell);
  const covered = (px: number, py: number, rb: number, exclude: number, margin: number) => {
    const c = cellAt(px, py);
    if (floor[c]! > rb && margin <= coverMargin) return 1;
    let close = false;
    for (let k = heads[c]!; k < heads[c + 1]!; k++) {
      const h = items[k]!;
      if (rank[h]! <= rb) break;
      if (h === exclude) continue;
      const dx = px - x[h]!,
        dy = py - y[h]!,
        d2 = dx * dx + dy * dy,
        R = outer[h]!;
      if (R > margin && d2 < (R - margin) ** 2) return 1;
      if (d2 <= (R + margin) ** 2) close = true;
    }
    return close ? -1 : 0;
  };
  return { active, count, heads, items, floor, cellAt, covered, left, top, cols, cell };
}
type Tiles = NonNullable<ReturnType<typeof makeTiles>>;

class Vertices {
  local = new Uint32Array(32);
  first: Uint32Array;
  links: Uint32Array;
  cuts: Float64Array;
  events = 0;
  compare = (a: number, b: number) => this.cuts[a]! - this.cuts[b]!;
  constructor(n: number, capacity: number) {
    this.first = new Uint32Array(2 * n);
    this.cuts = new Float64Array(capacity + 1);
    this.links = new Uint32Array(capacity + 1);
  }
  add(circle: number, t: number, visible: number): void {
    const e = ++this.events;
    if (e === this.cuts.length) {
      const c = new Float64Array(2 * e),
        l = new Uint32Array(c.length);
      c.set(this.cuts);
      l.set(this.links);
      this.cuts = c;
      this.links = l;
    }
    // Low two bits encode entering, leaving, or a change of lower owner.
    this.cuts[e] = t;
    this.links[e] = this.first[circle]! * 4 + visible + 1;
    this.first[circle] = e;
  }
}

function intersect(
  g: BubbleGeometry,
  outer: Float64Array,
  tiles: Tiles,
  vertices: Vertices,
  b: number,
  j: number,
) {
  const { x, y, r } = g,
    cx = x[b]!,
    cy = y[b]!,
    own = outer[b]!,
    rb = g.rank[b]!;
  const dx = x[j]! - cx,
    dy = y[j]! - cy,
    d2 = dx * dx + dy * dy,
    R = outer[j]!;
  const sum = own + R,
    inner = r[b]! - R;
  if (d2 > (sum + TOUCH) ** 2 || (inner > TOUCH && d2 < (inner - TOUCH) ** 2)) return true;
  const d = Math.sqrt(d2);
  if (d < TOUCH) return false;
  for (let ci = 0; ci < 2; ci++) {
    const rho = ci ? own : r[b]!,
      far = rho + R,
      near = Math.abs(rho - R);
    if (d > far + TOUCH || d < near - TOUCH) continue;
    if (d >= far - TOUCH || d <= near + TOUCH) {
      // The endpoint at a touch is not a crossing. If another higher
      // disc covers the whole uncertain neighbourhood the touch cannot
      // affect either boundary. Otherwise use the explicit tangent cut.
      const t = (d >= far - TOUCH || rho >= R ? rho : -rho) / d;
      // Chord² on this circle is rho/d times the change in squared
      // distance to the other centre. Grow the contact by the EPS band on
      // both circles, including roundoff, before certifying it as buried.
      const margin = 8 * EPS + Math.sqrt((40 * EPS * (R + 1) * rho) / d);
      if (tiles.covered(cx + t * dx, cy + t * dy, rb, j, margin) !== 1) return false;
      continue;
    }
    const along = (rho * rho + d2 - R * R) / (2 * d2);
    const across = Math.sqrt(Math.max(0, (rho * rho) / d2 - along * along));
    const px = cx + dx * along,
      py = cy + dy * along;
    const lo = tiles.covered(px + dy * across, py - dx * across, rb, j, 2 * EPS);
    const hi = tiles.covered(px - dy * across, py + dx * across, rb, j, 2 * EPS);
    if (lo < 0 || hi < 0) return false;
    if (lo && hi) continue;
    const half = crossing(rho, d, R),
      start = norm(Math.atan2(dy, dx) - half);
    const mid = Math.atan2(-dy, -dx),
      back = crossing(R, d, rho);
    if (!lo) {
      vertices.add(2 * b + ci, start, -1);
      vertices.add(2 * j + 1, norm(mid + back), 0);
    }
    if (!hi) {
      const end = start + 2 * half;
      vertices.add(2 * b + ci, end > TAU ? end - TAU : end, 1);
      vertices.add(2 * j + 1, norm(mid - back), 0);
    }
  }
  return true;
}

export function solidMap(
  g: BubbleGeometry,
  list: Uint32Array,
  outer: Float64Array,
  S: number,
  tiles: Tiles,
): PaintedMap | null {
  const { x, y, rank } = g,
    n = g.count;
  const { heads, items, floor, left, top, cell, cols, active } = tiles;
  const vertices = new Vertices(n, 8 * tiles.count);
  const seen = new Int32Array(n);
  let pairs = 0;
  for (let q = 0; q < list.length; q++) {
    const b = list[q]!;
    if (!active[b]) continue;
    const cx = x[b]!,
      cy = y[b]!,
      own = outer[b]!,
      rb = rank[b]!;
    const c0 = Math.floor((cx - left - own) / cell),
      c1 = Math.floor((cx - left + own) / cell);
    const r0 = Math.floor((cy - top - own) / cell),
      r1 = Math.floor((cy - top + own) / cell);
    for (let row = r0; row <= r1; row++)
      for (let c = row * cols + c0; c <= row * cols + c1; c++) {
        if (floor[c]! > rb) continue;
        for (let k = heads[c]!; k < heads[c + 1]!; k++) {
          const j = items[k]!;
          if (rank[j]! <= rb) break;
          if (seen[j] === b + 1) continue;
          seen[j] = b + 1;
          pairs++;
          if (!intersect(g, outer, tiles, vertices, b, j)) return null;
        }
      }
  }
  const paths = new Paths(S, Math.floor(vertices.events / (2 * S)));
  let culled = 0;
  for (let q = 0; q < list.length; q++) {
    const b = list[q]!;
    if (!active[b]) {
      culled += 2;
      continue;
    }
    for (let ci = 0; ci < 2; ci++) {
      const result = solidCircle(g, outer, tiles, vertices, b, ci, paths);
      if (result < 0) return null;
      culled += result;
    }
  }
  const series = paths.finish();
  return series.some((path) => path.open)
    ? null
    : { series, culled, circles: 2 * list.length, painted: list.length, pairs };
}

function solidCircle(
  g: BubbleGeometry,
  outer: Float64Array,
  tiles: Tiles,
  vertices: Vertices,
  b: number,
  ci: number,
  paths: Paths,
): number {
  const { first, links, cuts } = vertices,
    { cellAt, covered, heads, items } = tiles,
    { x, y, r, rank } = g;
  let local = vertices.local;
  const cx = x[b]!,
    cy = y[b]!,
    rb = rank[b]!,
    s = g.series[b]!;
  let m = 0;
  for (let e = first[2 * b + ci]!; e; e = links[e]! >>> 2) {
    if (m === local.length) {
      const a = new Uint32Array(m * 2);
      a.set(local);
      local = vertices.local = a;
    }
    local[m++] = e;
  }
  sortRun(local, 0, m, vertices.compare);
  const rho = ci ? outer[b]! : r[b]!;
  let visible = true;
  if (!m) {
    const vis = covered(cx + rho, cy, rb, -1, EPS);
    if (vis < 0) return -1;
    if (vis) return 1;
  } else
    for (let i = 0; i < m; i++) {
      const change = (links[local[i]!]! & 3) - 1;
      if (change) {
        visible = change < 0;
        break;
      }
    }
  let run = 0,
    owner = BELOW,
    from = 0,
    head = 0;
  for (let i = 0; i <= m; i++) {
    const e = local[i]!,
      to = i < m ? cuts[e]! : TAU;
    if (to - from <= 1e-12) return -1;
    let region = NONE;
    if (visible) {
      if (!ci) region = s;
      else {
        // In a regular arrangement the lower owner is constant between
        // true vertices. Read it on the circle itself; near a lower
        // edge the reference's tangent/collapsed-edge rules decide.
        const mid = (from + to) / 2;
        const px = cx + rho * Math.cos(mid),
          py = cy + rho * Math.sin(mid),
          c = cellAt(px, py);
        for (let k = heads[c]!; k < heads[c + 1]!; k++) {
          const j = items[k]!;
          if (rank[j]! >= rb) continue;
          const dx = px - x[j]!,
            dy = py - y[j]!,
            d2 = dx * dx + dy * dy,
            R = outer[j]!,
            rr = r[j]!;
          if (d2 > (R + EPS) ** 2) continue;
          if (d2 >= (R - EPS) ** 2 || Math.abs(d2 - rr * rr) <= EPS * (2 * rr + EPS)) return -1;
          if (d2 < rr * rr) region = g.series[j]!;
          break;
        }
      }
    }
    if (region !== owner) {
      if (owner >= 0) {
        if (!ci && !run) head = from;
        else paths.emit(cx, cy, rho, run, from, ci ? NONE : owner, ci ? owner : NONE);
      }
      run = from;
      owner = region;
    }
    from = to;
    if (i < m && (links[e]! & 3) !== 1) visible = (links[e]! & 3) === 2;
  }
  if (owner >= 0) paths.emit(cx, cy, rho, run, TAU + head, ci ? NONE : owner, ci ? owner : NONE);
  else if (head) paths.emit(cx, cy, rho, 0, head, s, NONE);
  return 0;
}
