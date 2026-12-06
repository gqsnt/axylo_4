/**
 * Radial partition (sunburst). The drilled root is the center disc and spans the full turn; each child takes
 * an arc of its parent's span exactly in proportion to its value, in the caller's order, clockwise from 12
 * o'clock (the donut convention: x = cx + sin(a)·r, y = cy − cos(a)·r). Every depth gets a ring of the same
 * thickness, so radii grow with depth. The last child of a parent ends exactly where the parent ends. Pure.
 */
import { arcTo, TURN } from '../../charts/polar-core';
import { pathNumber } from '../draw';
import { ratio, subtreeEnd, type HierarchyModel } from '../tree';

export { TURN };

export interface SunburstGeometry {
  readonly root: number;
  /** Model index of the first geometry slot. */
  readonly offset?: number;
  readonly cx: number;
  readonly cy: number;
  readonly radius: number;
  /** Thickness of one ring (and the radius of the center disc). */
  readonly ring: number;
  /** Per node; NaN outside the drilled subtree. Angles in radians, clockwise from 12 o'clock. */
  readonly a0: Float64Array;
  readonly a1: Float64Array;
  readonly r0: Float64Array;
  readonly r1: Float64Array;
}

export function layoutSunburst(m: HierarchyModel, root: number, cx: number, cy: number, radius: number): SunburstGeometry {
  return layoutRings(m, root, subtreeEnd(m, root), cx, cy, radius, 0, () => new Float64Array(m.count).fill(NaN));
}

/** Model indices stay stable for picking even when the visible branch starts at geometry slot zero. */
export function layoutRings(
  m: HierarchyModel, root: number, end: number, cx: number, cy: number, radius: number,
  offset = root, column = () => new Float64Array(end - root),
): SunburstGeometry {
  const first = root - offset;
  const a0 = column(), a1 = column(), r0 = column(), r1 = column();
  const base = m.depth[root]!;
  let levels = 0;
  for (let i = root; i < end; i++) levels = Math.max(levels, m.depth[i]! - base);
  const ring = Math.max(0, radius) / (levels + 1);
  a0[first] = 0; a1[first] = TURN; r0[first] = 0; r1[first] = ring;
  const { childStart, childList } = m;
  for (let p = root; p < end; p++) {
    const from = childStart[p]!, to = childStart[p + 1]!;
    if (from === to) continue;
    // Hold each cumulative share in its endpoint slot until the total is known.
    let total = 0;
    let last = -1;
    for (let c = from; c < to; c++) {
      const child = childList[c]!;
      const share = ratio(m, child, p) ?? 0;
      total += share;
      a1[child - offset] = total;
      if (share > 0) last = c;
    }
    const start = a0[p - offset]!, stop = last < 0 ? start : a1[p - offset]!, span = stop - start;
    let angle = start;
    for (let c = from; c < to; c++) {
      const child = childList[c]!;
      const slot = child - offset;
      a0[slot] = angle;
      // Trailing empty sectors share the exact end of the last positive sector, even when the sum rounds.
      a1[slot] = angle = c < last ? start + span * (a1[slot]! / total) : stop;
      const d = m.depth[child]! - base;
      r0[slot] = d * ring; r1[slot] = (d + 1) * ring;
    }
  }
  return { root, offset, cx, cy, radius, ring, a0, a1, r0, r1 };
}

/** Point at angle `a` (clockwise from 12 o'clock) and radius `r`. */
export const polar = (cx: number, cy: number, a: number, r: number): readonly [number, number] =>
  [cx + Math.sin(a) * r, cy - Math.cos(a) * r];

/** The node under a point, or -1: the deepest arc whose ring and span contain it. Follows child links from the drilled root only (one ring per step), never scanning the subtree. */
export function pickSunburst(m: HierarchyModel, g: SunburstGeometry, px: number, py: number): number {
  const { offset = 0, ring, a1, r1 } = g;
  const dx = px - g.cx, dy = py - g.cy;
  const r = Math.hypot(dx, dy);
  if (!(ring > 0) || r > g.radius) return -1;
  let node = g.root;
  if (r <= ring) return node;
  // atan2 measured clockwise from 12 o'clock, in [0, 2π).
  let a = Math.atan2(dx, -dy);
  if (a < 0) a += TURN;
  const { childStart, childList } = m;
  // Within the parent's span, the first end strictly beyond the angle owns it.
  // An empty sector repeats the previous end and is skipped at shared boundaries.
  for (;;) {
    const end = childStart[node + 1]!;
    let lo = childStart[node]!, hi = end;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (a < a1[childList[mid]! - offset]!) hi = mid;
      else lo = mid + 1;
    }
    if (lo === end) return -1;
    node = childList[lo]!;
    // The previous ring already checked this sector's inner edge.
    if (r < r1[node - offset]!) return node;
  }
}

function pathPoint(cx: number, cy: number, r: number, sin: number, cos: number): string {
  return pathNumber(cx + sin * r) + ',' + pathNumber(cy - cos * r);
}

/** SVG path of an annular sector; a full turn is drawn as two halves (an arc command cannot close on itself). */
export function sectorPath(cx: number, cy: number, r0: number, r1: number, a0: number, a1: number): string {
  const span = a1 - a0;
  if (!(span > 0) || !(r1 > r0)) return '';
  const full = span >= TURN - 1e-9;
  const to = full ? a0 + Math.PI : a1;
  const sin0 = Math.sin(a0), cos0 = Math.cos(a0), sin1 = Math.sin(to), cos1 = Math.cos(to);
  const large = span > Math.PI;
  const outArc = arcTo(pathNumber(r1), '', large);
  const out0 = pathPoint(cx, cy, r1, sin0, cos0), out1 = pathPoint(cx, cy, r1, sin1, cos1);
  let d = (full || r0 > 0 ? 'M' : `M${pathNumber(cx)},${pathNumber(cy)}L`) + out0 + outArc + out1;
  if (full) d += outArc + out0;
  if (r0 <= 0) return d + 'Z';
  const inArc = arcTo(pathNumber(r0), '', large, 0);
  const in0 = pathPoint(cx, cy, r0, sin0, cos0), in1 = pathPoint(cx, cy, r0, sin1, cos1);
  // Opposite winding keeps the hole in a full ring, including within a compound path.
  return d + (full ? 'ZM' + in0 + inArc : 'L') + in1 + inArc + in0 + 'Z';
}

/** Whether a point lies in the annular sector [r0, r1] × [a0, a1]. */
export function inSector(cx: number, cy: number, r0: number, r1: number, a0: number, a1: number, px: number, py: number): boolean {
  const dx = px - cx, dy = py - cy;
  const r = Math.hypot(dx, dy);
  if (r < r0 || r > r1) return false;
  if (a1 - a0 >= TURN - 1e-9) return true;
  let a = Math.atan2(dx, -dy);
  if (a < 0) a += TURN;
  return a >= a0 && a <= a1;
}
