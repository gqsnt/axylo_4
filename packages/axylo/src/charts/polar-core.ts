// Shared polar geometry for radar, polar-bar and gauge. Angles are radians measured clockwise from 12 o'clock,
// so a screen point is (cx + sin(a)·r, cy − cos(a)·r); the y axis points down in SVG.
export const TURN = 6.283185307179586;

export interface Centre {
  readonly x: number;
  readonly y: number;
}

/** Folds any finite angle into [0, TURN) so seams at 0 and 2π compare the same way. */
export function normalizeAngle(angle: number): number {
  const a = angle % TURN;
  // A tiny negative remainder plus TURN rounds up to TURN itself, which is the same direction as 0.
  const folded = a < 0 ? a + TURN : a;
  return folded >= TURN ? 0 : folded;
}

export function polarPoint(c: Centre, radius: number, angle: number): [number, number] {
  return [c.x + Math.sin(angle) * radius, c.y - Math.cos(angle) * radius];
}

const xy = (c: Centre, r: number, a: number): string => {
  const [x, y] = polarPoint(c, r, a);
  return `${x},${y}`;
};

/**
 * An annular sector from `from` to `to` (radians, clockwise). A sweep of a full turn or more is drawn as two
 * semicircles per ring, because a single SVG arc whose end equals its start draws nothing.
 */
export function sectorPath(c: Centre, inner: number, outer: number, from: number, to: number): string {
  const draw = (r: number, a: number, sweep: number, large: boolean): string =>
    `A${r},${r} 0 ${+large} ${sweep} ${xy(c, r, a)}`;
  if (to - from >= TURN - 1e-9) {
    const ring = (r: number, sweep: number): string =>
      `M${xy(c, r, from)}${draw(r, from + Math.PI, sweep, false)}${draw(r, from, sweep, false)}Z`;
    return inner > 0 ? ring(outer, 1) + ring(inner, 0) : ring(outer, 1);
  }
  const large = to - from > Math.PI;
  return (
    `M${xy(c, outer, from)}${draw(outer, to, 1, large)}` +
    (inner > 0 ? `L${xy(c, inner, to)}${draw(inner, from, 0, large)}Z` : `L${c.x},${c.y}Z`)
  );
}

/** An open arc stroke (gauge track and zones) along radius `r`. */
export function arcPath(c: Centre, r: number, from: number, to: number): string {
  if (to - from >= TURN - 1e-9)
    return `M${xy(c, r, from)}A${r},${r} 0 0 1 ${xy(c, r, from + Math.PI)}A${r},${r} 0 0 1 ${xy(c, r, from)}`;
  return `M${xy(c, r, from)}A${r},${r} 0 ${+(to - from > Math.PI)} 1 ${xy(c, r, to)}`;
}

/** Closed polygon through `count` spokes; `radius(i)` gives each vertex distance. */
export function polygonPoints(c: Centre, count: number, start: number, radius: (i: number) => number): string {
  let out = "";
  for (let i = 0; i < count; i++) out += (i ? " " : "") + xy(c, radius(i), start + (i * TURN) / count);
  return out;
}

/** Pointer position in polar terms, with the angle relative to `start` folded into [0, TURN). */
export function toPolar(c: Centre, x: number, y: number, start: number): [number, number] {
  const dx = x - c.x,
    dy = y - c.y;
  const r = Math.hypot(dx, dy);
  return [r, r === 0 ? 0 : normalizeAngle(Math.atan2(dx, -dy) - start)];
}

/** Whether a relative angle in [0, TURN) lies inside the sweep [from, to) also measured from the start. */
export function angleWithin(angle: number, from: number, to: number): boolean {
  if (to - from >= TURN - 1e-9) return true;
  const a = normalizeAngle(angle - from);
  return a < to - from || (a === 0 && to > from);
}

export const numberFormat = (locale: string | undefined): Intl.NumberFormat =>
  new Intl.NumberFormat(locale, { maximumSignificantDigits: 21 });
export const percentFormat = (locale: string | undefined): Intl.NumberFormat =>
  new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 });

/** Distinct dash per series so overlapping radar outlines stay tellable without colour. */
export const DASHES = ["none", "6 3", "2 3", "8 3 2 3", "1 2", "10 4", "4 2 1 2", "8 2 2 2 2 2"] as const;

export const finite = (v: number | null | undefined): v is number => typeof v === "number" && Number.isFinite(v);
