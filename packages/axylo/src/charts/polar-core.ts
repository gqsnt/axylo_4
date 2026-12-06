// Shared polar geometry for radar, polar-bar and gauge. Angles are radians measured clockwise from 12 o'clock,
// so a screen point is (cx + sin(a)·r, cy − cos(a)·r); the y axis points down in SVG.
import type { ChartGeometry, Diagnostic, DiagnosticSink, FocusCoords, KeyboardReading, RenderEnv, SyncKey } from "../shell/contracts.js";
import { beginCursor, type SvgCursor } from "./cursor.js";
import { fastNumberFormatter, fastPercentFormatter } from "../format/fast.js";
import {
  beginSvg,
  clampIndex as clampSeries,
  dotFocus,
  inRange,
  indexKeys,
  luminance,
  noHit,
  resolveKeyMap,
  plotOf,
  rectFocus,
  report,
  wrapPrepared,
} from "./basic-core.js";
export { beginSvg, clampSeries, dotFocus, inRange, plotOf, rectFocus, wrapPrepared };

export const TURN = 6.283185307179586;

let cur: SvgCursor | null = null;

/** The next positional mark of the pass `open` started; see cursorRender. */
export const put = (tag: string, attrs: Record<string, string | number | null>, text?: string): Element => cur!.write(tag, attrs, text);

/** Rewinds the root cursor for a pass; false when the box is empty or not finite. */
export const open = (svg: SVGSVGElement, w: number, h: number): boolean => {
  cur = beginCursor(svg);
  const ok = w > 0 && h > 0 && Number.isFinite(w + h);
  // Positional reuse: stale marks go in finish(), and a zero-size pass must not keep the old viewBox either.
  if (ok) svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
  else svg.removeAttribute("viewBox");
  return ok;
};

/** Runs a positional draw and removes the marks it did not write this pass. Draws are synchronous, so one cursor slot serves every driver. */
export function cursorPass<S>(draw: (s: S, env: RenderEnv, svg: SVGSVGElement, dirty: number) => void, s: S, env: RenderEnv, svg: SVGSVGElement, dirty: number): void {
  // The slot is restored, not left set: a kept cursor holds its svg (and the marks cached for it) past destroy().
  const prev = cur;
  cur = null;
  try {
    draw(s, env, svg, dirty);
    (cur as SvgCursor | null)?.finish();
  } finally {
    cur = prev;
  }
}

export const isFullTurn = (from: number, to: number): boolean => to - from >= TURN - 1e-9;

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

export const polarXY = (c: Centre, r: number, a: number): string => polarPoint(c, r, a).join();

export const arcTo = (r: number | string, xy: string, large: boolean, sweep = 1): string =>
  `A${r},${r} 0 ${+large} ${sweep} ${xy}`;

/**
 * An annular sector from `from` to `to` (radians, clockwise). A sweep of a full turn or more is drawn as two
 * semicircles per ring, because a single SVG arc whose end equals its start draws nothing.
 */
const ring = (c: Centre, r: number, from: number, sweep = 1): string => {
  const start = polarXY(c, r, from);
  return `M${start}${arcTo(r, polarXY(c, r, from + Math.PI), false, sweep)}${arcTo(r, start, false, sweep)}`;
};

export function sectorPath(
  c: Centre,
  inner: number,
  outer: number,
  from: number,
  to: number,
  edge?: string[],
): string {
  if (isFullTurn(from, to)) {
    if (edge) edge.length = 0;
    return `${ring(c, outer, from)}Z${inner > 0 ? `${ring(c, inner, from, 0)}Z` : ""}`;
  }
  const large = to - from > Math.PI;
  const sin = Math.sin(to),
    cos = Math.cos(to);
  const outerEnd = `${c.x + sin * outer},${c.y - cos * outer}`;
  const innerEnd = inner > 0 ? `${c.x + sin * inner},${c.y - cos * inner}` : `${c.x},${c.y}`;
  const d = `M${edge?.[0] ?? polarXY(c, outer, from)}${arcTo(outer, outerEnd, large)}L${innerEnd}${inner > 0 ? arcTo(inner, edge?.[1] ?? polarXY(c, inner, from), large, 0) : ""}Z`;
  if (edge) {
    edge[0] = outerEnd;
    edge[1] = innerEnd;
  }
  return d;
}

/** An open arc stroke (gauge track and zones) along radius `r`. */
export const arcPath = (c: Centre, r: number, from: number, to: number): string =>
  isFullTurn(from, to)
    ? ring(c, r, from)
    : `M${polarXY(c, r, from)}${arcTo(r, polarXY(c, r, to), to - from > Math.PI)}`;

/** Closed polygon through `count` spokes; `radius(i)` gives each vertex distance. */
export function polygonPoints(c: Centre, count: number, start: number, radius: (i: number) => number): string {
  return Array.from({ length: count }, (_, i) => polarXY(c, radius(i), start + (i * TURN) / count)).join(" ");
}

/** Pointer position in polar terms, with the angle relative to `start` folded into [0, TURN). */
export function toPolar(c: Centre, x: number, y: number, start: number): [number, number] {
  const dx = x - c.x, dy = y - c.y, r = Math.hypot(dx, dy);
  return [r, r ? normalizeAngle(Math.atan2(dx, -dy) - start) : 0];
}

/** Whether a relative angle in [0, TURN) lies inside the sweep [from, to) also measured from the start. */
export function angleWithin(angle: number, from: number, to: number): boolean {
  if (isFullTurn(from, to)) return true;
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

export function flowError(
  sink: DiagnosticSink, code: Diagnostic["code"], field: string, index: number, message: string,
  severity: Diagnostic["severity"] = "error",
): null {
  report(sink, { code, severity, field, index }, message);
  return null;
}

/** A paint's literal colour: a hex, or the innermost hex fallback of nested `var()`s; null when unknowable. */
export function hexOf(paint: string): string | null {
  const m = /^(?:var\(\s*--[\w-]+\s*,\s*)*#([0-9a-f]{3}|[0-9a-f]{6})\s*\)*$/i.exec(paint.trim());
  if (!m) return null;
  const h = m[1]!;
  return h.length === 3 ? h.replace(/./g, "$&$&") : h;
}

export const DARK_LABEL = "#111827";
/**
 * Dark-ink choices for slots 1–8 in the light scheme, then the dark scheme, shifted by nine bits.
 * The stylesheet uses a different palette per scheme, so the literal fallback cannot select the label ink.
 * The slot-ink tests derive these choices from both palettes.
 */
const DARK_INK_SLOTS = 0b011001110_100000110;
const ink = (bit: number) => ((DARK_INK_SLOTS >> bit) & 1) ? DARK_LABEL : "#ffffff";

export function slotInk(slot: number): string {
  return `light-dark(${ink(slot)},${ink(slot + 9)})`;
}

/** Prefer white wherever it reaches 4.5:1. Pure black covers the gap before dark ink reaches 4.5:1. */
export function inkOn(paint: string): string | null {
  const hex = hexOf(paint);
  if (!hex) return null;
  const slot = +(/var\(\s*--axylo-default-series-([1-8])\s*,/.exec(paint)?.[1] ?? 0);
  if (slot) return slotInk(slot);
  const l = luminance(hex);
  // WCAG contrast is (lighter + .05) / (darker + .05). White is never the darker; the dark ink is asked only
  // once white has failed, which puts the paint above it.
  if (1.05 / (l + 0.05) >= 4.5) return "#ffffff";
  return (l + 0.05) / (luminance("111827") + 0.05) >= 4.5 ? DARK_LABEL : "#000000";
}

export const circleGeom = (s: {
  readonly geometry: (Centre & { readonly radius?: number; readonly outer?: number }) | null;
}): ChartGeometry | null => {
  const g = s.geometry, r = g ? (g.radius ?? g.outer ?? 0) : 0;
  return g && r > 0 && finite(g.x + g.y + r)
    ? { plot: { left: g.x - r, top: g.y - r, width: r * 2, height: r * 2 } }
    : null;
};

export const polarFocus = (c: Centre, r: number, a: number, dot = 6): FocusCoords | null => dotFocus(...polarPoint(c, r, a), dot);

export interface LinkGraph {
  readonly ids: readonly string[];
  readonly labels: readonly string[];
  readonly source?: Int32Array;
  readonly target?: Int32Array;
  readonly pairs?: Int32Array;
}

let edgeLinks: WeakMap<LinkGraph, Uint32Array> | undefined;

const edgeEnd = (s: LinkGraph, e: number, t: 0 | 1): number =>
  (t ? s.target : s.source)?.[e] ?? s.pairs![e * 2 + t]!;
const edgeLen = (s: LinkGraph): number => s.source?.length ?? (s.pairs!.length >> 1);

export const edgeKeyOf = (s: LinkGraph, index: number): SyncKey | null => {
  const { ids } = s, n = ids.length;
  if (!inRange(index, n + edgeLen(s))) return null;
  if (index < n) return ids[index]!;
  const e = index - n;
  return `${ids[edgeEnd(s, e, 0)]!}->${ids[edgeEnd(s, e, 1)]!}`;
};

export function edgeResolveKey(s: LinkGraph, key: SyncKey): number {
  if (typeof key !== "string") return -1;
  const { ids, labels } = s;
  const id = indexKeys(ids, ids, key);
  if (id >= 0) return id;
  const label = indexKeys(labels, labels, key);
  // Only a target alias can contain an arrow because the first one separates the endpoints.
  const arrow = key.indexOf("->");
  if (label >= 0 || arrow < 0) return label;

  // The key map stores one head per source alias. Links occupy two numeric slots per edge.
  const heads = resolveKeyMap(s, 0, noHit), links = edgeLinks ??= new WeakMap();
  let next = links.get(s);
  if (!next) {
    next = new Uint32Array(edgeLen(s) * 2);
    // Walk backwards so each source ID/label chain visits edges in original order.
    for (let p = next.length; p--;) {
      const source = (p & 1 ? labels : ids)[edgeEnd(s, p >>> 1, 0)]!;
      next[p] = heads.get(source) ?? 0;
      heads.set(source, p + 1);
    }
    links.set(s, next);
  }
  const target = key.slice(arrow + 2);
  for (let p = heads.get(key.slice(0, arrow)); p; p = next[p - 1]!) {
    const e = (p - 1) >>> 1, v = edgeEnd(s, e, 1);
    if (ids[v] === target || labels[v] === target) return ids.length + e;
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
