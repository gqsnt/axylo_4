// Shared polar geometry for radar, polar-bar and gauge. Angles are radians measured clockwise from 12 o'clock,
// so a screen point is (cx + sin(a)·r, cy − cos(a)·r); the y axis points down in SVG.
import type { ChartGeometry, FocusCoords, KeyboardReading, SyncKey } from "../shell/contracts.js";
import { fastNumberFormatter, fastPercentFormatter } from "../format/fast.js";
import {
  beginSvg,
  clampIndex as clampSeries,
  dotFocus,
  inRange,
  plotOf,
  rectFocus,
  wrapPrepared,
} from "./basic-core.js";
export { beginSvg, clampSeries, dotFocus, inRange, plotOf, rectFocus, wrapPrepared };

export const TURN = 6.283185307179586;

export interface Centre {
  readonly x: number;
  readonly y: number;
}

export const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

export const readOf = <S, P>(
  n: number,
  index: number,
  s: S,
  pointOf: (s: S, i: number) => P,
  textOf: (s: S, p: P) => string,
): KeyboardReading<P> | null => {
  if (!inRange(index, n)) return null;
  const point = pointOf(s, index);
  return { index, point, text: textOf(s, point) };
};

/** Folds any finite angle into [0, TURN) so seams at 0 and 2π compare the same way. */
export function normalizeAngle(angle: number): number {
  const a = angle % TURN, f = a < 0 ? a + TURN : a;
  return f >= TURN ? 0 : f;
}

export function polarPoint(c: Centre, radius: number, angle: number): [number, number] {
  return [c.x + Math.sin(angle) * radius, c.y - Math.cos(angle) * radius];
}

export const polarXY = (c: Centre, r: number, a: number): string => {
  const [x, y] = polarPoint(c, r, a);
  return `${x},${y}`;
};

const arcSeg = (c: Centre, r: number, a: number, large: number | boolean, sweep = 1): string =>
  `A${r},${r} 0 ${+large} ${sweep} ${polarXY(c, r, a)}`;

/**
 * An annular sector from `from` to `to` (radians, clockwise). A sweep of a full turn or more is drawn as two
 * semicircles per ring, because a single SVG arc whose end equals its start draws nothing.
 */
export function sectorPath(c: Centre, inner: number, outer: number, from: number, to: number): string {
  if (to - from >= TURN - 1e-9) {
    const ring = (r: number, s: number): string =>
      `M${polarXY(c, r, from)}${arcSeg(c, r, from + Math.PI, 0, s)}${arcSeg(c, r, from, 0, s)}Z`;
    return inner > 0 ? ring(outer, 1) + ring(inner, 0) : ring(outer, 1);
  }
  const large = to - from > Math.PI;
  return `M${polarXY(c, outer, from)}${arcSeg(c, outer, to, large)}${inner > 0 ? `L${polarXY(c, inner, to)}${arcSeg(c, inner, from, large, 0)}` : `L${c.x},${c.y}`}Z`;
}

/** An open arc stroke (gauge track and zones) along radius `r`. */
export const arcPath = (c: Centre, r: number, from: number, to: number): string =>
  `M${polarXY(c, r, from)}` +
  (to - from >= TURN - 1e-9
    ? arcSeg(c, r, from + Math.PI, 0) + arcSeg(c, r, from, 0)
    : arcSeg(c, r, to, to - from > Math.PI));

/** Closed polygon through `count` spokes; `radius(i)` gives each vertex distance. */
export function polygonPoints(c: Centre, count: number, start: number, radius: (i: number) => number): string {
  let out = "";
  for (let i = 0; i < count; i++) out += (i ? " " : "") + polarXY(c, radius(i), start + (i * TURN) / count);
  return out;
}

/** Pointer position in polar terms, with the angle relative to `start` folded into [0, TURN). */
export function toPolar(c: Centre, x: number, y: number, start: number): [number, number] {
  const dx = x - c.x, dy = y - c.y, r = Math.hypot(dx, dy);
  return [r, r ? normalizeAngle(Math.atan2(dx, -dy) - start) : 0];
}

/** Whether a relative angle in [0, TURN) lies inside the sweep [from, to) also measured from the start. */
export function angleWithin(angle: number, from: number, to: number): boolean {
  if (to - from >= TURN - 1e-9) return true;
  const a = normalizeAngle(angle - from);
  return a < to - from || (!a && to > from);
}

type PolarFormatter = (locale: string | undefined) => { format(value: number): string };

export const numberFormat: PolarFormatter = fastNumberFormatter;
export const percentFormat: PolarFormatter = fastPercentFormatter;

/** Distinct dash per series so overlapping radar outlines stay tellable without colour. */
export const DASHES = ["none", "6 3", "2 3", "8 3 2 3", "1 2", "10 4", "4 2 1 2", "8 2 2 2 2 2"] as const;

export const GRID_INK = "var(--axylo-grid, var(--axylo-default-grid, #ddd))";
export const BG_INK = "var(--axylo-background, var(--axylo-default-background, #fff))";
export const INK = "var(--axylo-text, currentColor)";
export const MUTED_INK = "var(--axylo-muted, var(--axylo-default-muted, #555555))";
export const SURFACE_INK = "var(--axylo-background, var(--axylo-backdrop, var(--axylo-default-background, #ffffff)))";

export const finite = (v: unknown): v is number => Number.isFinite(v);

/** A paint's literal colour: a hex, or the innermost hex fallback of nested `var()`s; null when unknowable. */
export function hexOf(paint: string): string | null {
  const m = /^(?:var\(\s*--[\w-]+\s*,\s*)*#([0-9a-f]{3}|[0-9a-f]{6})\s*\)*$/i.exec(paint.trim());
  if (!m) return null;
  const h = m[1]!;
  return h.length === 3 ? h[0]! + h[0] + h[1] + h[1] + h[2] + h[2] : h;
}
const luminance = (hex: string): number => {
  const rgb = parseInt(hex, 16);
  const linear = (n: number): number => {
    const v = (n & 255) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(rgb >> 16) + 0.7152 * linear(rgb >> 8) + 0.0722 * linear(rgb);
};
const contrast = (a: number, b: number): number => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
export const DARK_LABEL = "#111827";
/**
 * Text colour for a label drawn on all of `paints` (one fill as each scheme may resolve it): the dark or white
 * ink that reaches WCAG 4.5:1 on every one, or null when a paint is unknowable or neither ink reaches it.
 */
export function inkOn(paints: readonly string[]): string | null {
  let dark = true, white = true;
  for (const p of paints) {
    const hex = hexOf(p);
    if (!hex) return null;
    const l = luminance(hex);
    dark &&= contrast(l, luminance("111827")) >= 4.5;
    white &&= contrast(l, 1) >= 4.5;
  }
  return dark ? DARK_LABEL : white ? "#ffffff" : null;
}

export const circleGeom = (s: {
  readonly geometry: (Centre & { readonly radius?: number; readonly outer?: number }) | null;
}): ChartGeometry | null => {
  const g = s.geometry, r = g ? (g.radius ?? g.outer ?? 0) : 0;
  return g && r > 0 && finite(g.x + g.y + r)
    ? { plot: { left: g.x - r, top: g.y - r, width: r * 2, height: r * 2 } }
    : null;
};

export const polarFocus = (c: Centre, r: number, a: number, dot = 6): FocusCoords | null => {
  const [x, y] = polarPoint(c, r, a);
  return dotFocus(x, y, dot);
};

export interface LinkGraph {
  readonly ids: readonly string[];
  readonly labels: readonly string[];
  readonly source?: Int32Array;
  readonly target?: Int32Array;
  readonly pairs?: Int32Array;
}

const edgeEnd = (s: LinkGraph, e: number, t: 0 | 1): number =>
  s.source ? (t ? s.target! : s.source)[e]! : s.pairs![e * 2 + t]!;
const edgeLen = (s: LinkGraph): number => (s.source ? s.source.length : s.pairs!.length >> 1);

export const edgeKeyOf = (s: LinkGraph, index: number): SyncKey | null => {
  const n = s.ids.length;
  if (!inRange(index, n + edgeLen(s))) return null;
  if (index < n) return s.ids[index]!;
  const e = index - n;
  return `${s.ids[edgeEnd(s, e, 0)]!}->${s.ids[edgeEnd(s, e, 1)]!}`;
};

export function edgeResolveKey(s: LinkGraph, key: SyncKey): number {
  if (typeof key !== "string") return -1;
  const { ids, labels } = s;
  let i = ids.indexOf(key);
  if (i < 0) i = labels.indexOf(key);
  if (i >= 0) return i;
  const sep = key.indexOf("->");
  if (sep < 0) return -1;
  const a = key.slice(0, sep), b = key.slice(sep + 2);
  for (let e = 0, m = edgeLen(s); e < m; e++) {
    const u = edgeEnd(s, e, 0), v = edgeEnd(s, e, 1);
    if ((ids[u] === a || labels[u] === a) && (ids[v] === b || labels[v] === b)) return ids.length + e;
  }
  return -1;
}

export function indexNodes(
  given: readonly (string | { readonly id: string; readonly label?: string; readonly color?: string })[] | undefined,
  links: readonly { readonly source: string | number; readonly target: string | number }[],
): {
  readonly ids: string[];
  readonly labels: string[];
  readonly colors: (string | undefined)[];
  readonly resolve: (ref: string | number) => number;
} {
  const map = new Map<string, number>(), ids: string[] = [], labels: string[] = [], colors: (string | undefined)[] = [];
  const add = (id: string, label?: string, paint?: string): void => {
    if (!map.has(id)) (map.set(id, labels.length), ids.push(id), labels.push(label ?? id), colors.push(paint));
  };
  if (given) for (const g of given) typeof g === "string" ? add(g) : add(g.id, g.label, g.color);
  else for (const l of links) (add(String(l.source)), add(String(l.target)));
  const n = labels.length;
  return {
    ids, labels, colors,
    resolve: (ref) => (given && typeof ref === "number" ? (inRange(ref, n) ? ref : -1) : (map.get(String(ref)) ?? -1)),
  };
}
