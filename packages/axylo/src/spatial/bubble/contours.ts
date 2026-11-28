import { TAU } from "./angles";
import { scaleFor, writeNum, writeRadius } from "./geometry";

export interface PaintedSeries {
  /** The `d` of this series' path ('' when it shows nothing). */
  readonly d: string;
  /** Pieces of circles in the path, and contours they were joined into. */
  readonly arcs: number;
  readonly contours: number;
  /** Contours that did not return to their start (closed by a straight segment); 0 for consistent input. */
  readonly open: number;
}

/** Packed circle and directed angle endpoints. Scratch belongs to one paint call. */
class Pieces {
  data: Float64Array;
  constructor(capacity = 0) {
    this.data = new Float64Array(5 * capacity);
  }
  length = 0;

  add(cx: number, cy: number, rho: number, from: number, to: number): void {
    const i = 5 * this.length++;
    if (i === this.data.length) {
      const grown = new Float64Array(Math.max(80, i * 2));
      grown.set(this.data);
      this.data = grown;
    }
    this.data[i] = cx;
    this.data[i + 1] = cy;
    this.data[i + 2] = rho;
    this.data[i + 3] = from;
    this.data[i + 4] = to;
  }
}

const JOIN = 2;
// Shorter than a semicircle so endpoint rounding cannot force SVG to enlarge the radius.
const ARC_LIMIT = 2.0943951023931953;
/** Adds visible angle pairs as pieces: increasing for the inner owner, decreasing for the outer owner. */
export class Paths {
  pieces: Pieces[];
  whole: Pieces[];
  constructor(count: number, capacity = 0) {
    this.pieces = Array.from({ length: count }, () => new Pieces(capacity));
    this.whole = Array.from({ length: count }, () => new Pieces());
  }
  emit(
    cx: number,
    cy: number,
    rho: number,
    a: number,
    b: number,
    inner: number,
    outer: number,
  ): void {
    const to = b - a >= TAU - 1e-12 ? this.whole : this.pieces;
    if (inner >= 0) to[inner]!.add(cx, cy, rho, a, b);
    if (outer >= 0) to[outer]!.add(cx, cy, rho, b, a);
  }
  finish(): PaintedSeries[] {
    return this.pieces.map((p, s) => assemble(p, this.whole[s]!));
  }
}

/** Write straight into ASCII storage. A long chain of SVG string fragments
 * otherwise keeps every number string and intermediate concatenation live. */
class PathWriter {
  bytes: Uint8Array;
  used = 0;
  constructor(pieces: number) {
    this.bytes = new Uint8Array(Math.max(128, pieces * 48));
  }
  text(s: string, trimFraction = false): void {
    let length = s.length;
    if (trimFraction) {
      while (s.charCodeAt(length - 1) === 48) length--;
      if (s.charCodeAt(length - 1) === 46) length--;
    }
    const need = this.used + length;
    if (need > this.bytes.length) {
      const grown = new Uint8Array(Math.max(need, this.bytes.length * 2));
      grown.set(this.bytes);
      this.bytes = grown;
    }
    for (let i = 0; i < length; i++) this.bytes[this.used++] = s.charCodeAt(i);
  }
  coordinate(value: number, scale: number): void {
    const rounded = Math.round(value * scale) / scale;
    const fixed = scale === 100 && Math.abs(rounded) < 1e4;
    this.text(fixed ? rounded.toFixed(2) : String(rounded), fixed);
  }
  arc(r: number, sweep: boolean): void {
    // At these radii seven significant digits always have a decimal point and no exponent.
    // Writing the unpadded prefix directly avoids an extra numeric string for each arc.
    const fixed = r >= 1 && r < 100;
    const rr = fixed ? r.toPrecision(7) : writeRadius(r);
    this.text("A");
    this.text(rr, fixed);
    this.text(" ");
    this.text(rr, fixed);
    this.text(sweep ? " 0 0 1 " : " 0 0 0 ");
  }
  point(x: number, y: number, scale: number): void {
    this.coordinate(x, scale);
    this.text(" ");
    this.coordinate(y, scale);
  }
  finish(): string {
    return new TextDecoder().decode(this.bytes.subarray(0, this.used));
  }
}

/** Joins pieces into closed contours at shared end points and writes them; whole circles are their own. */
function assemble(list: Pieces, whole: Pieces): PaintedSeries {
  const out = new PathWriter(list.length + whole.length);
  let contours = 0,
    open = 0,
    count = 0;
  for (let k = 0; k < whole.length * 5; k += 5) {
    const a = whole.data,
      rho = a[k + 2]!,
      rr = writeRadius(rho),
      dd = String(2 * Number(rr)),
      sweep = a[k + 4]! > a[k + 3]! ? 1 : 0;
    out.text(
      `M${writeNum(a[k]! - Number(rr), scaleFor(rho))} ${writeNum(a[k + 1]!, scaleFor(rho))}a${rr} ${rr} 0 1 ${sweep} ${dd} 0a${rr} ${rr} 0 1 ${sweep} -${dd} 0Z`,
    );
    contours++;
    count++;
  }
  // End points are matched on the 0.01 px lattice they are written at, to JOIN lattice steps: a vertex shared by
  // two circles is computed from each and may round to neighbouring lattice points, and a piece shorter than the
  // precision moves its neighbours' meeting point by a step. A join within 0.02 px leaves every piece in place;
  // only the contours they are read into change, which the nonzero rule does not see.
  const m = list.length,
    a = list.data;
  const qx = new Int32Array(m * 2),
    qy = new Int32Array(m * 2);
  // Union-find makes the join transitive even when the middle endpoint belongs to a discarded short arc.
  const parent = new Int32Array(m * 2);
  for (let e = 0; e < m * 2; e++) {
    const k = 5 * (e >> 1),
      angle = a[k + 3 + (e & 1)]!,
      rho = a[k + 2]!;
    const x = Math.round((a[k]! + rho * Math.cos(angle)) * 100),
      y = Math.round((a[k + 1]! + rho * Math.sin(angle)) * 100);
    qx[e] = x;
    qy[e] = y;
    parent[e] = e;
  }
  const root = (e: number): number => {
    while (parent[e] !== e) {
      parent[e] = parent[parent[e]!]!;
      e = parent[e]!;
    }
    return e;
  };
  // A square of ±JOIN spans at most four buckets of side 2*JOIN.
  // Colliding buckets only add candidates; both coordinates must match.
  let size = 1;
  while (size < 2 * m) size *= 2;
  const seen = new Uint32Array(size),
    next = new Uint32Array(2 * m);
  const hash = (x: number, y: number) => (Math.imul(x, 2654435761) ^ y) & (size - 1);
  for (let e = 0; e < m * 2; e++) {
    const x = qx[e]!,
      y = qy[e]!;
    const home = hash(x >> 2, y >> 2);
    let same = seen[home]!;
    while (same && (qx[same - 1] !== x || qy[same - 1] !== y)) same = next[same - 1]!;
    if (same) {
      parent[e] = root(same - 1);
      continue;
    }
    const x0 = Math.floor((x - JOIN) / 4),
      x1 = Math.floor((x + JOIN) / 4);
    const y0 = Math.floor((y - JOIN) / 4),
      y1 = Math.floor((y + JOIN) / 4);
    for (let i = x0; i <= x1; i++)
      for (let j = y0; j <= y1; j++) {
        for (let k = seen[hash(i, j)]!; k; k = next[k - 1]!) {
          const dx = qx[k - 1]! - x,
            dy = qy[k - 1]! - y;
          if (Math.abs(dx) <= JOIN && Math.abs(dy) <= JOIN) {
            parent[root(k - 1)] = e;
          }
        }
      }
    next[e] = seen[home]!;
    seen[home] = e + 1;
  }
  // After unioning, the endpoint coordinates and hash chains can hold the contour links.
  const links = qy, starts = qx.fill(0), keep = next.fill(0, 0, m);
  for (let i = 0; i < m; i++) {
    const off = 5 * i;
    // A piece shorter than the precision joins its neighbours at one vertex.
    if (root(2 * i) === root(2 * i + 1) && Math.abs(a[off + 4]! - a[off + 3]!) < Math.PI) continue;
    keep[i] = 1;
    count++;
    const v = root(2 * i);
    links[i] = starts[v]!;
    starts[v] = i + 1;
  }
  for (let i = 0; i < m; i++) {
    if (!keep[i]) continue;
    const off = i * 5,
      rho = a[off + 2]!,
      from = a[off + 3]!;
    out.text("M");
    out.point(a[off]! + rho * Math.cos(from), a[off + 1]! + rho * Math.sin(from), scaleFor(rho));
    const first = root(2 * i);
    let k = i;
    for (;;) {
      keep[k] = 0;
      const off = k * 5,
        cx = a[off]!,
        cy = a[off + 1]!,
        rho = a[off + 2]!,
        from = a[off + 3]!;
      const span = a[off + 4]! - from,
        parts = Math.max(1, Math.ceil(Math.abs(span) / ARC_LIMIT - 1e-9));
      for (let j = 1; j <= parts; j++) {
        out.arc(rho, span > 0);
        const angle = from + (span * j) / parts;
        out.point(cx + rho * Math.cos(angle), cy + rho * Math.sin(angle), scaleFor(rho));
      }
      const end = root(2 * k + 1);
      if (end === first) break;
      let next = starts[end]! - 1;
      while (next >= 0 && !keep[next]) next = links[next]! - 1;
      if (next >= 0) starts[end] = links[next]!;
      if (next < 0) {
        open++;
        break;
      }
      k = next;
    }
    out.text("Z");
    contours++;
  }
  return { d: out.finish(), arcs: count, contours, open };
}
